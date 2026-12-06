import type { ActorProfile, DialogueLine } from "../types/studio";
import {
  base64AudioToWavBytes,
  concatenateWavSegments,
  createWavBlobUrl,
  estimateWavDurationSec,
} from "../utils/audioEngine";
import { apiFetch } from "./apiClient";
import {
  buildDirectorPromptParts,
  resolveSynthesisVoice,
  splitScriptForLimits,
} from "../utils/promptBuilder";

export const PRIMARY_TTS_MODEL = "gemini-3.8-flash-tts";

export class TtsApiError extends Error {
  status: number;
  code?: string;
  retryAfterSec?: number;

  constructor(
    message: string,
    status: number,
    code?: string,
    retryAfterSec?: number
  ) {
    super(message);
    this.name = "TtsApiError";
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

interface ServerTtsResponse {
  audioBase64?: string;
  mimeType?: string;
  model?: string;
  error?: string;
  code?: string;
  retryAfterSec?: number;
}

interface CachedChunkAudio {
  wavBytes: Uint8Array;
  sampleRate: number;
  mimeType: string;
  model: string;
}

const MAX_CHUNK_CACHE_SIZE = 40;
const chunkMemoryCache = new Map<string, CachedChunkAudio>();

function setChunkMemoryCache(key: string, value: CachedChunkAudio): void {
  if (!chunkMemoryCache.has(key) && chunkMemoryCache.size >= MAX_CHUNK_CACHE_SIZE) {
    const oldestKey = chunkMemoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      chunkMemoryCache.delete(oldestKey);
    }
  }
  chunkMemoryCache.set(key, value);
}

function hashChunkKey(
  model: string,
  voice: string,
  styleText: string,
  transcript: string
): string {
  const raw = `${model}::${voice}::${styleText}::${transcript}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `chunk-${(hash >>> 0).toString(16)}`;
}

async function callServerTts(params: {
  transcript: string;
  style?: string;
  voice: string;
  signal?: AbortSignal;
}): Promise<CachedChunkAudio> {
  const cleanStyle = params.style?.trim() || "";
  const response = await apiFetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      transcript: params.transcript,
      ...(cleanStyle ? { style: cleanStyle } : {}),
      voice: params.voice,
    }),
    signal: params.signal,
  });

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    if (response.status === 413) {
      throw new TtsApiError("Berkas terlalu besar.", 413);
    }
    throw new TtsApiError(
      `Server sedang memuat ulang atau belum siap merespons (status ${response.status}). Silakan coba lagi sebentar.`,
      response.status
    );
  }

  const data = (await response.json().catch(() => ({}))) as ServerTtsResponse;

  if (!response.ok || !data.audioBase64) {
    const retryAfterHeader = response.headers.get("Retry-After");
    const parsedHeaderRetry = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    const retryAfterSec =
      typeof data.retryAfterSec === "number" && Number.isFinite(data.retryAfterSec)
        ? data.retryAfterSec
        : Number.isFinite(parsedHeaderRetry)
        ? parsedHeaderRetry
        : undefined;

    throw new TtsApiError(
      data.error ||
        `Gagal memproses suara (status ${response.status}). Silakan coba lagi.`,
      response.status,
      data.code,
      retryAfterSec
    );
  }

  const mimeType = data.mimeType || "audio/l16;rate=24000";
  const model = data.model || PRIMARY_TTS_MODEL;
  const { wavBytes, sampleRate } = base64AudioToWavBytes(
    data.audioBase64,
    mimeType
  );
  return { wavBytes, sampleRate, mimeType, model };
}

/**
 * Menghasilkan audio untuk satu baris dialog.
 * - Mengirim { transcript, style?, voice } ke server.
 * - Bila melebihi batas 4.000 byte, dipecah per kalimat/paragraf dan tiap potongan di-cache di memori.
 */
export async function generateDialogueLineAudio(
  line: DialogueLine,
  actor: ActorProfile,
  onChunkProgress?: (chunkIndex: number, totalChunks: number) => void,
  signal?: AbortSignal
): Promise<{
  wavBytes: Uint8Array;
  audioUrl: string;
  durationSec: number;
  chunksUsed: number;
  sampleRate: number;
  mimeType: string;
  model: string;
}> {
  const { translatedScript, styleText } = buildDirectorPromptParts(line, actor);
  const voice = resolveSynthesisVoice(actor);
  const chunks = splitScriptForLimits(translatedScript);
  const chunkResults: CachedChunkAudio[] = [];

  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    onChunkProgress?.(i + 1, chunks.length);
    const chunkText = chunks[i];
    const cacheKey = hashChunkKey(
      PRIMARY_TTS_MODEL,
      voice,
      styleText,
      chunkText
    );
    const cached = chunkMemoryCache.get(cacheKey);
    if (cached) {
      chunkResults.push(cached);
      continue;
    }

    const res = await callServerTts({
      transcript: chunkText,
      style: styleText,
      voice,
      signal,
    });
    if (res.model === PRIMARY_TTS_MODEL) {
      setChunkMemoryCache(cacheKey, res);
    }
    chunkResults.push(res);
  }

  const primaryRate = chunkResults[0]?.sampleRate ?? 24000;
  const primaryMime = chunkResults[0]?.mimeType ?? "audio/l16;rate=24000";
  const fallbackChunk = chunkResults.find((c) => c.model !== PRIMARY_TTS_MODEL);
  const usedModel = fallbackChunk?.model ?? chunkResults[0]?.model ?? PRIMARY_TTS_MODEL;

  const combinedWav = concatenateWavSegments(
    chunkResults.map((c) => c.wavBytes),
    primaryRate
  );
  const audioUrl = createWavBlobUrl(combinedWav);
  const durationSec = estimateWavDurationSec(combinedWav);

  return {
    wavBytes: combinedWav,
    audioUrl,
    durationSec,
    chunksUsed: chunks.length,
    sampleRate: primaryRate,
    mimeType: primaryMime,
    model: usedModel,
  };
}

/**
 * Menghapus entri cache chunk memori untuk satu baris tertentu saat pengguna memilih "Buat ulang".
 */
export function clearChunkCacheForLine(
  line: DialogueLine,
  actor: ActorProfile
): void {
  const { translatedScript, styleText } = buildDirectorPromptParts(line, actor);
  const voice = resolveSynthesisVoice(actor);
  const chunks = splitScriptForLimits(translatedScript);
  for (const chunkText of chunks) {
    const cacheKey = hashChunkKey(
      PRIMARY_TTS_MODEL,
      voice,
      styleText,
      chunkText
    );
    chunkMemoryCache.delete(cacheKey);
  }
}

/**
 * Menghasilkan contoh singkat Bahasa Indonesia untuk suara bawaan / Voice Library.
 */
export async function generateVoicePreviewAudio(
  voice: string
): Promise<{
  wavBytes: Uint8Array;
  audioUrl: string;
  sampleRate: number;
  mimeType: string;
  model: string;
}> {
  const transcript =
    "Halo! Ini contoh karakter suara saya dalam Bahasa Indonesia untuk proyek audio Anda.";

  const res = await callServerTts({
    transcript,
    style: "natural and conversational",
    voice,
  });
  const audioUrl = createWavBlobUrl(res.wavBytes);
  return {
    wavBytes: res.wavBytes,
    audioUrl,
    sampleRate: res.sampleRate,
    mimeType: res.mimeType,
    model: res.model,
  };
}

/**
 * Menghasilkan pratinjau suara untuk profil aktor hasil replikasi/desain/pencocokan.
 */
export async function generateClonedActorPreviewAudio(
  actor: ActorProfile,
  sampleText?: string,
  signal?: AbortSignal
): Promise<{
  wavBytes: Uint8Array;
  audioUrl: string;
  durationSec: number;
  sampleRate: number;
  mimeType: string;
  model: string;
}> {
  const transcript =
    sampleText?.trim() ||
    "Halo! Ini contoh suara hasil kloning dan racikan karakter untuk proyek naskah dialog Anda.";

  const styleParts: string[] = ["natural and conversational"];
  if (actor.traits.pace <= 30) styleParts.push("speaking rapidly");
  else if (actor.traits.pace >= 70) styleParts.push("speaking slowly");

  const res = await callServerTts({
    transcript,
    style: styleParts.join(", "),
    voice: resolveSynthesisVoice(actor),
    signal,
  });
  const audioUrl = createWavBlobUrl(res.wavBytes);
  const durationSec = estimateWavDurationSec(res.wavBytes);
  return {
    wavBytes: res.wavBytes,
    audioUrl,
    durationSec,
    sampleRate: res.sampleRate,
    mimeType: res.mimeType,
    model: res.model,
  };
}

/**
 * Fungsi uji khusus untuk panel "Mode uji" di tab Hasil.
 */
export async function generateDiagnosticTestAudio(params: {
  style?: string;
  transcript: string;
  voice: string;
}): Promise<{
  audioUrl: string;
  mimeType: string;
  sampleRate: number;
  durationSec: number;
  model: string;
}> {
  const res = await callServerTts(params);
  const audioUrl = createWavBlobUrl(res.wavBytes);
  const durationSec = estimateWavDurationSec(res.wavBytes);
  return {
    audioUrl,
    mimeType: res.mimeType,
    sampleRate: res.sampleRate,
    durationSec,
    model: res.model,
  };
}

export async function generateDiagnosticWavAudio(params: {
  style?: string;
  transcript: string;
  voice: string;
  signal?: AbortSignal;
}): Promise<{
  wavBytes: Uint8Array;
  audioUrl: string;
  mimeType: string;
  sampleRate: number;
  durationSec: number;
  model: string;
}> {
  const res = await callServerTts(params);
  const audioUrl = createWavBlobUrl(res.wavBytes);
  const durationSec = estimateWavDurationSec(res.wavBytes);
  return {
    wavBytes: res.wavBytes,
    audioUrl,
    mimeType: res.mimeType,
    sampleRate: res.sampleRate,
    durationSec,
    model: res.model,
  };
}
