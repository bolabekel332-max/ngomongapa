import type {
  AccentOption,
  ActorProfile,
  ActorTraits,
  AgeCategory,
  VoiceCloneProviderStatus,
  VoiceCloneRequest,
  VoiceCloneResult,
} from "../types/studio";

export const MAX_CLONE_SAMPLE_BYTES = 4.5 * 1024 * 1024;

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

function blobToBase64(blob: Blob): Promise<string> {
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

/**
 * Implementasi aktif menggunakan model Gemini bawaan:
 * menganalisis sampel audio lewat gemini-4-hydrogen, lalu meracik
 * ActorProfile yang cocok untuk disintesis lewat gemini-3.1-flash-tts-preview.
 * Kontrak VoiceCloneProvider tetap modular agar mudah diganti ke API eksternal nanti.
 */
class GeminiVoiceProfileCloneProvider implements VoiceCloneProvider {
  getStatus(): VoiceCloneProviderStatus {
    return {
      supported: true,
      mode: "gemini-profile-match",
      providerName: "Gemini Audio Matcher",
      reasonId:
        "Aktif memakai Gemini bawaan: sistem menganalisis sampel suara Anda lalu mencocokkannya ke suara dasar dan racikan AUDIO PROFILE terdekat.",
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

    const response = await fetch("/api/voice-clone/analyze", {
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

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error(
        `Server sedang memuat ulang atau belum siap merespons (status ${response.status}). Silakan tunggu beberapa detik lalu coba lagi.`
      );
    }

    const data = (await response
      .json()
      .catch(() => ({}))) as AnalyzeServerResponse;

    if (!response.ok || !data.matchedBaseVoice || !data.traits) {
      throw new Error(
        data.error ||
          `Gagal menganalisis sampel suara (status ${response.status}). Silakan coba lagi.`
      );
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
      voiceSource: "cloned-gemini",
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
        a.voiceSource === "cloned-gemini" || a.voiceSource === "external-clone"
    );
  }
}

export const voiceCloneService: VoiceCloneProvider =
  new GeminiVoiceProfileCloneProvider();
