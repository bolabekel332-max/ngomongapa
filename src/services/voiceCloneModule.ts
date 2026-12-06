import type {
  AccentOption,
  ActorProfile,
  ActorTraits,
  AgeCategory,
  VoiceCloneProviderStatus,
  VoiceCloneRequest,
  VoiceCloneResult,
  VoiceLibraryItem,
} from "../types/studio";
import { apiFetch } from "./apiClient";
import { isTier1ErrorMessage, setTierBlocked } from "./tierState";

export const MAX_CLONE_SAMPLE_BYTES = 4.5 * 1024 * 1024;
export const MAX_REPLICATE_WAV_BYTES = 3 * 1024 * 1024;

export interface VoiceCloneProvider {
  getStatus(): VoiceCloneProviderStatus;
  cloneVoice(request: VoiceCloneRequest): Promise<VoiceCloneResult>;
  listClonedActors(actors: ActorProfile[]): ActorProfile[];
}

interface AnalyzeServerResponse {
  matchedBaseVoice?: string;
  age?: AgeCategory;
  accent?: AccentOption;
  traits?: ActorTraits;
  personalNotes?: string;
  analysisSummary?: string;
  error?: string;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      if (commaIdx < 0) {
        reject(new Error("Gagal membaca berkas audio sampel."));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => {
      reject(new Error("Gagal membaca berkas audio sampel."));
    };
    reader.readAsDataURL(blob);
  });
}

async function parseJsonOrThrow<T>(
  response: Response,
  fallbackError: string
): Promise<T> {
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    if (response.status === 413) {
      throw new Error("Berkas terlalu besar.");
    }
    throw new Error(
      `Server sedang memuat ulang atau belum siap merespons (status ${response.status}). Silakan tunggu beberapa detik lalu coba lagi.`
    );
  }
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string;
  };
  if (!response.ok) {
    const message =
      data.error || `${fallbackError} (status ${response.status}). Silakan coba lagi.`;
    if (isTier1ErrorMessage(message)) {
      setTierBlocked(true);
    }
    throw new Error(message);
  }
  return data;
}

export async function replicateVoice(params: {
  displayName: string;
  sourceAudioBase64: string;
  consentAudioBase64: string;
}): Promise<{ voiceId: string; displayName: string; model: string }> {
  const response = await apiFetch("/api/voices/replicate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{
    voiceId?: string;
    displayName?: string;
    model?: string;
  }>(response, "Gagal membuat replikasi suara");

  if (!data.voiceId) {
    throw new Error("Server tidak mengembalikan ID suara hasil replikasi.");
  }
  return {
    voiceId: data.voiceId,
    displayName: data.displayName || params.displayName,
    model: data.model || "gemini-3.8-flash-tts",
  };
}

export async function designVoice(params: {
  displayName: string;
  description: string;
  gender?: "male" | "female" | "neutral";
  languageCode?: string;
}): Promise<{
  voiceId: string;
  displayName: string;
  sampleAudio: string | null;
  sampleMimeType: string;
}> {
  const response = await apiFetch("/api/voices/design", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  const data = await parseJsonOrThrow<{
    voiceId?: string;
    displayName?: string;
    sampleAudio?: string | null;
    sampleMimeType?: string;
  }>(response, "Gagal membuat suara baru dari deskripsi");

  if (!data.voiceId) {
    throw new Error("Server tidak mengembalikan ID suara baru.");
  }
  return {
    voiceId: data.voiceId,
    displayName: data.displayName || params.displayName,
    sampleAudio: data.sampleAudio ?? null,
    sampleMimeType: data.sampleMimeType || "audio/wav",
  };
}

export async function fetchCustomVoiceCount(): Promise<number> {
  const response = await apiFetch("/api/voices/custom-count");
  const data = await parseJsonOrThrow<{ count?: number }>(
    response,
    "Gagal memeriksa jumlah suara kustom"
  );
  return typeof data.count === "number" ? data.count : 0;
}

export async function fetchVoiceLibrary(params?: {
  search?: string;
  gender?: string;
  pageToken?: string;
}): Promise<{ voices: VoiceLibraryItem[]; nextPageToken: string | null }> {
  const qs = new URLSearchParams();
  if (params?.search?.trim()) qs.set("search", params.search.trim());
  if (params?.gender?.trim()) qs.set("gender", params.gender.trim());
  if (params?.pageToken?.trim()) qs.set("page_token", params.pageToken.trim());

  const queryStr = qs.toString();
  const response = await apiFetch(
    `/api/voices/library${queryStr ? `?${queryStr}` : ""}`
  );
  const data = await parseJsonOrThrow<{
    voices?: VoiceLibraryItem[];
    nextPageToken?: string | null;
  }>(response, "Gagal memuat Perpustakaan Suara Indonesia");

  return {
    voices: Array.isArray(data.voices) ? data.voices : [],
    nextPageToken: data.nextPageToken ?? null,
  };
}

export async function deleteGoogleVoice(voiceId: string): Promise<void> {
  const cleanId = voiceId.replace(/^voices\//, "").trim();
  if (!cleanId) return;
  const response = await apiFetch(
    `/api/voices/${encodeURIComponent(cleanId)}`,
    { method: "DELETE" }
  );
  await parseJsonOrThrow<{ ok?: boolean }>(
    response,
    "Gagal menghapus suara dari akun Google"
  );
}

/**
 * Pencocok perkiraan menggunakan model Gemini:
 * menganalisis sampel audio lewat gemini-4-hydrogen, lalu memilih suara bawaan terdekat
 * untuk disintesis lewat gemini-3.8-flash-tts.
 */
class GeminiVoiceProfileCloneProvider implements VoiceCloneProvider {
  getStatus(): VoiceCloneProviderStatus {
    return {
      supported: true,
      mode: "gemini-replicated",
      providerName: "Replikasi Suara Asli Gemini",
      reasonId:
        "Rekam suara referensi dan frasa izin persis untuk membuat model replikasi suara asli di akun Gemini Anda.",
    };
  }

  async cloneVoice(request: VoiceCloneRequest): Promise<VoiceCloneResult> {
    const cleanName = request.actorName.trim();
    if (!cleanName) {
      throw new Error("Isi nama karakter terlebih dahulu.");
    }
    if (!request.consentConfirmed) {
      throw new Error(
        "Centang konfirmasi izin penggunaan sampel suara terlebih dahulu."
      );
    }
    if (!request.sampleBlob || request.sampleBlob.size === 0) {
      throw new Error("Sampel audio tidak boleh kosong.");
    }
    if (request.sampleBlob.size > MAX_CLONE_SAMPLE_BYTES) {
      throw new Error(
        "Ukuran sampel audio terlalu besar (maksimal 4,5 MB). Gunakan rekaman 5–30 detik."
      );
    }

    const sampleBase64 = await blobToBase64(request.sampleBlob);
    const mimeType =
      request.mimeType || request.sampleBlob.type || "audio/webm";

    const response = await apiFetch("/api/voice-clone/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actorName: cleanName,
        sampleBase64,
        mimeType,
        consentConfirmed: request.consentConfirmed,
        extraNotes: request.extraNotes?.trim() || "",
      }),
    });

    const data = await parseJsonOrThrow<AnalyzeServerResponse>(
      response,
      "Gagal menganalisis sampel suara"
    );

    if (!data.matchedBaseVoice || !data.traits) {
      throw new Error("Gagal menganalisis sampel suara. Silakan coba lagi.");
    }

    const id = `clone-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const analysisSummary =
      data.analysisSummary ||
      `Racikan dicocokkan ke suara ${data.matchedBaseVoice}.`;

    const actorProfile: ActorProfile = {
      id,
      name: cleanName,
      baseVoice: data.matchedBaseVoice,
      age: data.age ?? "dewasa",
      accent: data.accent ?? "Indonesia baku",
      traits: {
        weight: data.traits.weight,
        rasp: data.traits.rasp,
        pace: data.traits.pace,
        emotionRange: data.traits.emotionRange,
      },
      personalNotes: data.personalNotes || "",
      voiceSource: "gemini",
      cloneProvider: "Gemini Audio Matcher",
      cloneSampleSummary: analysisSummary,
    };

    return {
      id,
      mode: "gemini-profile-match",
      actorProfile,
      analysisSummary,
      createdAt: new Date().toISOString(),
    };
  }

  listClonedActors(actors: ActorProfile[]): ActorProfile[] {
    return actors.filter(
      (a) =>
        a.voiceSource === "replicated-gemini" ||
        a.voiceSource === "designed-gemini"
    );
  }
}

export const voiceCloneService: VoiceCloneProvider =
  new GeminiVoiceProfileCloneProvider();
