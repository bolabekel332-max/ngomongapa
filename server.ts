import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

// ============================================================================
// KONSTANTA MODEL TTS UTAMA — Ubah di sini untuk mengganti versi model
// ============================================================================
const TTS_MODEL = "gemini-3.1-flash-tts-preview";
const TTS_LANGUAGE_CODE = "id-ID";
const MAX_SCRIPT_BYTES = 4000;
const MAX_TOTAL_BYTES = 8000;
const MAX_RETRY_429 = 2;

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

function extractHttpStatus(err: unknown): number | undefined {
  if (!err || typeof err !== "object") return undefined;
  const record = err as Record<string, unknown>;
  if (typeof record.status === "number") return record.status;
  if (typeof record.statusCode === "number") return record.statusCode;
  if (typeof record.code === "number") return record.code;
  const msg = typeof record.message === "string" ? record.message : "";
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) return 429;
  if (msg.includes("403") || msg.includes("PERMISSION_DENIED")) return 403;
  if (msg.includes("404") || msg.includes("NOT_FOUND")) return 404;
  if (msg.includes("400") || msg.includes("INVALID_ARGUMENT")) return 400;
  return undefined;
}

function formatIndonesianError(err: unknown): { status: number; message: string } {
  if (err instanceof Error && err.message === "MISSING_API_KEY") {
    return {
      status: 500,
      message:
        "Kunci API Gemini (GEMINI_API_KEY) belum diatur di environment server.",
    };
  }

  const status = extractHttpStatus(err);
  const rawMessage = err instanceof Error ? err.message : String(err);

  if (status === 429) {
    return {
      status: 429,
      message:
        "Batas kuota permintaan suara tercapai (429). Sistem sudah mencoba ulang otomatis 2 kali. Tunggu sekitar 10–30 detik lalu coba lagi.",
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

  return {
    status: status && status >= 400 && status < 600 ? status : 500,
    message: `Gagal menghasilkan suara dari Gemini TTS: ${rawMessage}`,
  };
}

interface TtsRequestBody {
  prompt: string;
  scriptText?: string;
  voiceName: string;
}

async function generateTtsWithRetry(
  prompt: string,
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
            parts: [{ text: prompt }],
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

      throw new Error("Respons model tidak berisi data audio.");
    } catch (err) {
      lastError = err;
      const status = extractHttpStatus(err);
      const isRetryable = status === 429 || status === 503;

      if (isRetryable && attempt < MAX_RETRY_429) {
        const delayMs = attempt === 0 ? 1800 : 3800;
        await sleep(delayMs);
        continue;
      }
      break;
    }
  }

  throw lastError;
}

async function startServer() {
  const app = express();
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
    try {
      const body = req.body as Partial<TtsRequestBody>;
      const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
      const scriptText =
        typeof body.scriptText === "string" ? body.scriptText.trim() : "";
      const voiceName =
        typeof body.voiceName === "string" && body.voiceName.trim()
          ? body.voiceName.trim()
          : "Kore";

      if (!prompt) {
        res.status(400).json({
          error: "Teks arahan dan naskah tidak boleh kosong.",
        });
        return;
      }

      if (scriptText && utf8ByteLength(scriptText) > MAX_SCRIPT_BYTES) {
        res.status(400).json({
          error: `Teks naskah melebihi batas ${MAX_SCRIPT_BYTES} byte per permintaan.`,
        });
        return;
      }

      if (utf8ByteLength(prompt) > MAX_TOTAL_BYTES) {
        res.status(400).json({
          error: `Gabungan arahan dan naskah melebihi batas ${MAX_TOTAL_BYTES} byte per permintaan.`,
        });
        return;
      }

      const result = await generateTtsWithRetry(prompt, voiceName);
      res.json({
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        model: TTS_MODEL,
        retriesUsed: result.retriesUsed,
      });
    } catch (err) {
      const formatted = formatIndonesianError(err);
      res.status(formatted.status).json({ error: formatted.message });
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
    console.log(`Ruang Sutradara Suara server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
