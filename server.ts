import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import { GEMINI_VOICES } from "./src/data/presets";

// ============================================================================
// KONSTANTA MODEL TTS UTAMA — Ubah di sini untuk mengganti versi model
// ============================================================================
const TTS_MODEL = "gemini-3.1-flash-tts-preview";
const TTS_LANGUAGE_CODE = "id-ID";
const MAX_SCRIPT_BYTES = 4000;
const MAX_TOTAL_BYTES = 8000;
const MAX_RETRY_429 = 2;
const RATE_LIMIT_MAX_PER_MIN = 40;
const RATE_LIMIT_WINDOW_MS = 60_000;

const ALLOWED_VOICE_SET = new Set<string>(GEMINI_VOICES);
const ipRequestLog = new Map<string, number[]>();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("MISSING_API_KEY");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function utf8ByteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const timestamps = (ipRequestLog.get(ip) ?? []).filter(
    (ts) => ts > windowStart
  );
  if (timestamps.length >= RATE_LIMIT_MAX_PER_MIN) {
    ipRequestLog.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  ipRequestLog.set(ip, timestamps);
  // Bersihkan entri lama secara berkala agar memori tidak membengkak
  if (ipRequestLog.size > 500) {
    for (const [key, list] of ipRequestLog.entries()) {
      if (list.every((ts) => ts <= windowStart)) {
        ipRequestLog.delete(key);
      }
    }
  }
  return false;
}

function extractHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const record = err as Record<string, unknown>;
  if (typeof record.status === "number") return record.status;
  if (typeof record.statusCode === "number") return record.statusCode;
  if (typeof record.code === "number") return record.code;
  const msg = typeof record.message === "string" ? record.message : "";
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) return 429;
  if (msg.includes("503") || msg.includes("UNAVAILABLE")) return 503;
  if (msg.includes("500") || msg.includes("INTERNAL")) return 500;
  if (msg.includes("403") || msg.includes("PERMISSION_DENIED")) return 403;
  if (msg.includes("404") || msg.includes("NOT_FOUND")) return 404;
  if (msg.includes("400") || msg.includes("INVALID_ARGUMENT")) return 400;
  return undefined;
}

function formatIndonesianError(err: unknown): {
  status: number;
  message: string;
  code?: string;
} {
  if (err instanceof Error && err.message === "MISSING_API_KEY") {
    return {
      status: 500,
      message:
        "Kunci API Gemini (GEMINI_API_KEY) belum diatur di environment server.",
    };
  }

  const status = extractHttpStatus(err);

  if (status === 429) {
    return {
      status: 429,
      code: "QUOTA",
      message:
        "Batas kuota permintaan suara tercapai (429). Sistem sudah mencoba ulang otomatis 2 kali. Tunggu beberapa saat lalu coba lagi.",
    };
  }
  if (status === 403) {
    return {
      status: 403,
      message:
        "Akses API ditolak (403). Periksa izin atau kunci API Gemini di panel Settings > Secrets.",
    };
  }
  if (status === 404) {
    return {
      status: 404,
      message: `Model suara "${TTS_MODEL}" tidak ditemukan atau belum tersedia pada kunci API ini.`,
    };
  }
  if (status === 400) {
    return {
      status: 400,
      message:
        "Permintaan tidak valid untuk model TTS. Periksa teks naskah atau pilihan suara.",
    };
  }

  console.error("[TTS Server Error]", err);
  return {
    status: status && status >= 400 && status < 600 ? status : 500,
    message:
      "Terjadi gangguan sementara saat menghasilkan suara dari layanan Gemini. Silakan coba lagi sebentar lagi.",
  };
}

interface TtsRequestBody {
  directorBlock?: string;
  transcript?: string;
  voiceName?: string;
}

async function generateTtsWithRetry(
  finalPrompt: string,
  voiceName: string
): Promise<{ audioBase64: string; mimeType: string; retriesUsed: number }> {
  const ai = getAiClient();
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_RETRY_429; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: TTS_MODEL,
        contents: [
          {
            role: "user",
            parts: [{ text: finalPrompt }],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            languageCode: TTS_LANGUAGE_CODE,
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (part.inlineData?.data) {
          return {
            audioBase64: part.inlineData.data,
            mimeType: part.inlineData.mimeType || "audio/l16;rate=24000",
            retriesUsed: attempt,
          };
        }
      }

      throw new Error("EMPTY_AUDIO_RESPONSE");
    } catch (err) {
      lastError = err;
      const status = extractHttpStatus(err);
      const isEmptyAudio =
        err instanceof Error && err.message === "EMPTY_AUDIO_RESPONSE";
      const isQuotaOrUnavailable = status === 429 || status === 503;
      const isTransientOnce = isEmptyAudio || status === 500;

      if (isQuotaOrUnavailable && attempt < MAX_RETRY_429) {
        const delayMs = attempt === 0 ? 1800 : 3800;
        await sleep(delayMs);
        continue;
      }
      if (isTransientOnce && attempt < 1) {
        await sleep(1200);
        continue;
      }
      break;
    }
  }

  throw lastError;
}

async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({
      ok: true,
      model: TTS_MODEL,
      languageCode: TTS_LANGUAGE_CODE,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.post("/api/tts", async (req: Request, res: Response) => {
    const clientIp = getClientIp(req);
    if (isRateLimited(clientIp)) {
      res.status(429).json({
        code: "RATE_LIMIT",
        error:
          "Terlalu banyak permintaan dari alamat Anda (maksimal 40 permintaan per menit). Tunggu sebentar lalu coba lagi.",
      });
      return;
    }

    try {
      const body = req.body as Partial<TtsRequestBody>;
      const directorBlock =
        typeof body.directorBlock === "string"
          ? body.directorBlock.trim()
          : "";
      const transcript =
        typeof body.transcript === "string" ? body.transcript.trim() : "";
      const voiceName =
        typeof body.voiceName === "string" ? body.voiceName.trim() : "";

      if (!voiceName || !ALLOWED_VOICE_SET.has(voiceName)) {
        res.status(400).json({
          error:
            "Nama suara tidak valid. Pilih salah satu dari 30 suara bawaan Gemini yang tersedia.",
        });
        return;
      }

      if (!transcript) {
        res.status(400).json({
          error: "Teks naskah tidak boleh kosong.",
        });
        return;
      }

      const finalPrompt = directorBlock
        ? `${directorBlock}\n\n#### TRANSCRIPT\n${transcript}`
        : transcript;

      if (utf8ByteLength(transcript) > MAX_SCRIPT_BYTES) {
        res.status(400).json({
          error: `Teks naskah melebihi batas ${MAX_SCRIPT_BYTES} byte per permintaan.`,
        });
        return;
      }

      if (utf8ByteLength(finalPrompt) > MAX_TOTAL_BYTES) {
        res.status(400).json({
          error: `Gabungan arahan dan naskah melebihi batas ${MAX_TOTAL_BYTES} byte per permintaan.`,
        });
        return;
      }

      const result = await generateTtsWithRetry(finalPrompt, voiceName);
      res.json({
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        model: TTS_MODEL,
        retriesUsed: result.retriesUsed,
      });
    } catch (err) {
      const formatted = formatIndonesianError(err);
      res.status(formatted.status).json({
        error: formatted.message,
        ...(formatted.code ? { code: formatted.code } : {}),
      });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, "0.0.0.0", () => {
    console.log(
      `Ruang Sutradara Suara server listening on http://0.0.0.0:${port}`
    );
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
