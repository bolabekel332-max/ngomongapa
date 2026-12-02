import type { ActorProfile, DialogueLine } from "../types/studio";
import {
  base64AudioToWavBytes,
  concatenateWavSegments,
  createWavBlobUrl,
  estimateWavDurationSec,
} from "../utils/audioEngine";
import {
  buildAudioProfileText,
  buildDirectorPromptParts,
  splitScriptForLimits,
} from "../utils/promptBuilder";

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
  error?: string;
  code?: string;
  retryAfterSec?: number;
}

interface CachedChunkAudio {
  wavBytes: Uint8Array;
  sampleRate: number;
  mimeType: string;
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
  voiceName: string,
  voiceSource: string | undefined,
  clonedVoiceId: string | undefined,
  openRouterModel: string | undefined,
  directorBlock: string,
  transcript: string
): string {
  const raw = `${voiceName}::${voiceSource ?? "gemini"}::${clonedVoiceId ?? ""}::${openRouterModel ?? ""}::${directorBlock}::${transcript}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `chunk-${(hash >>> 0).toString(16)}`;
}

async function callServerTts(params: {
  directorBlock: string;
  transcript: string;
  voiceName: string;
  voiceSource?: string;
  clonedVoiceId?: string;
  openRouterModel?: string;
  signal?: AbortSignal;
}): Promise<CachedChunkAudio> {
  const response = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      directorBlock: params.directorBlock,
      transcript: params.transcript,
      voiceName: params.voiceName,
      ...(params.voiceSource ? { voiceSource: params.voiceSource } : {}),
      ...(params.clonedVoiceId ? { clonedVoiceId: params.clonedVoiceId } : {}),
      ...(params.voiceSource === "openrouter" && params.openRouterModel
        ? { openRouterModel: params.openRouterModel }
        : {}),
    }),
    signal: params.signal,
  });

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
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
  const { wavBytes, sampleRate } = base64AudioToWavBytes(
    data.audioBase64,
    mimeType
  );
  return { wavBytes, sampleRate, mimeType };
}

/**
 * Menghasilkan audio untuk satu baris dialog.
 * - Mengirim { directorBlock, transcript, voiceName } ke server.
 * - Bila melebihi batas byte, dipecah per kalimat/paragraf dan tiap potongan di-cache di memori.
 */
export async function generateDialogueLineAudio(
  line: DialogueLine,
  actor: ActorProfile,
  openRouterModel?: string,
  onChunkProgress?: (chunkIndex: number, totalChunks: number) => void,
  signal?: AbortSignal
): Promise<{
  wavBytes: Uint8Array;
  audioUrl: string;
  durationSec: number;
  chunksUsed: number;
  sampleRate: number;
  mimeType: string;
}> {
  const { translatedScript, directorBlock } = buildDirectorPromptParts(
    line,
    actor
  );

  const chunks = splitScriptForLimits(translatedScript, directorBlock);
  const chunkResults: CachedChunkAudio[] = [];

  for (let i = 0; i < chunks.length; i++) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    onChunkProgress?.(i + 1, chunks.length);
    const chunkText = chunks[i];
    const cacheKey = hashChunkKey(
      actor.baseVoice,
      actor.voiceSource,
      actor.clonedVoiceId,
      openRouterModel,
      directorBlock,
      chunkText
    );
    const cached = chunkMemoryCache.get(cacheKey);
    if (cached) {
      chunkResults.push(cached);
      continue;
    }

    const res = await callServerTts({
      directorBlock,
      transcript: chunkText,
      voiceName: actor.baseVoice,
      voiceSource: actor.voiceSource,
      clonedVoiceId: actor.clonedVoiceId,
      openRouterModel,
      signal,
    });
    setChunkMemoryCache(cacheKey, res);
    chunkResults.push(res);
  }

  const primaryRate = chunkResults[0]?.sampleRate ?? 24000;
  const primaryMime = chunkResults[0]?.mimeType ?? "audio/l16;rate=24000";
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
  };
}

/**
 * Menghapus entri cache chunk memori untuk satu baris tertentu saat pengguna memilih "Buat ulang".
 */
export function clearChunkCacheForLine(
  line: DialogueLine,
  actor: ActorProfile,
  openRouterModel?: string
): void {
  const { translatedScript, directorBlock } = buildDirectorPromptParts(
    line,
    actor
  );
  const chunks = splitScriptForLimits(translatedScript, directorBlock);
  for (const chunkText of chunks) {
    const cacheKey = hashChunkKey(
      actor.baseVoice,
      actor.voiceSource,
      actor.clonedVoiceId,
      openRouterModel,
      directorBlock,
      chunkText
    );
    chunkMemoryCache.delete(cacheKey);
  }
}

/**
 * Menghasilkan contoh singkat Bahasa Indonesia untuk suara bawaan Gemini di Bank Aktor.
 */
export async function generateVoicePreviewAudio(
  voiceName: string
): Promise<{ wavBytes: Uint8Array; audioUrl: string; sampleRate: number; mimeType: string }> {
  const transcript =
    "Halo! Ini contoh karakter suara saya dalam Bahasa Indonesia untuk proyek audio Anda.";
  const directorBlock = [
    "AUDIO PROFILE:\nPembicara uji coba suara berbahasa Indonesia.",
    "THE SCENE:\nStudio rekaman suara yang jernih dan tenang.",
    "DIRECTOR'S NOTES:\nBacakan kalimat berikut dengan artikulasi bersih, alami, dan ramah.",
  ].join("\n\n");

  const res = await callServerTts({
    directorBlock,
    transcript,
    voiceName,
  });
  const audioUrl = createWavBlobUrl(res.wavBytes);
  return {
    wavBytes: res.wavBytes,
    audioUrl,
    sampleRate: res.sampleRate,
    mimeType: res.mimeType,
  };
}

/**
 * Menghasilkan pratinjau suara untuk profil aktor hasil Clone Suara (memakai AUDIO PROFILE lengkap).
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
}> {
  const transcript =
    sampleText?.trim() ||
    "Halo! Ini contoh suara hasil racikan karakter untuk proyek naskah dialog Anda.";
  const directorBlock = [
    `AUDIO PROFILE:\n${buildAudioProfileText(actor)}`,
    "THE SCENE:\nStudio rekaman suara yang hangat, akrab, dan bersih.",
    `DIRECTOR'S NOTES:\nBacakan kalimat berikut dengan pembawaan alami mengikuti karakter vokal pada AUDIO PROFILE.${
      actor.personalNotes ? ` ${actor.personalNotes}` : ""
    }`,
  ].join("\n\n");

  const res = await callServerTts({
    directorBlock,
    transcript,
    voiceName: actor.baseVoice,
    voiceSource: actor.voiceSource,
    clonedVoiceId: actor.clonedVoiceId,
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
  };
}

/**
 * Fungsi uji khusus untuk panel "Mode uji" di tab Hasil.
 */
export async function generateDiagnosticTestAudio(params: {
  directorBlock: string;
  transcript: string;
  voiceName: string;
}): Promise<{
  audioUrl: string;
  mimeType: string;
  sampleRate: number;
  durationSec: number;
}> {
  const res = await callServerTts(params);
  const audioUrl = createWavBlobUrl(res.wavBytes);
  const durationSec = estimateWavDurationSec(res.wavBytes);
  return {
    audioUrl,
    mimeType: res.mimeType,
    sampleRate: res.sampleRate,
    durationSec,
  };
}
