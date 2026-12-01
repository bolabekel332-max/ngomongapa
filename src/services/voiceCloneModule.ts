import type { VoiceCloneProviderStatus } from "../types/studio";

export interface VoiceCloneRequest {
  actorName: string;
  sampleFile: File;
}

export interface VoiceCloneProvider {
  getStatus(): VoiceCloneProviderStatus;
  cloneVoice(request: VoiceCloneRequest): Promise<never>;
}

/**
 * Modul terpisah untuk fitur Clone Suara.
 * Sengaja dipisah agar mudah disambungkan ke layanan eksternal di masa depan
 * ketika model suara mendukung kloning suara dari sampel rekaman.
 */
class UnsupportedGeminiVoiceCloneProvider implements VoiceCloneProvider {
  getStatus(): VoiceCloneProviderStatus {
    return {
      supported: false,
      providerName: "Gemini TTS (Prebuilt Voices)",
      reasonId:
        "Fitur ini belum aktif karena model suara belum mendukung clone dari sampel rekaman.",
    };
  }

  async cloneVoice(_request: VoiceCloneRequest): Promise<never> {
    throw new Error(this.getStatus().reasonId);
  }
}

export const voiceCloneService: VoiceCloneProvider =
  new UnsupportedGeminiVoiceCloneProvider();
