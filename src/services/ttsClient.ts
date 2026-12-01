import type { ActorProfile, DialogueLine } from "../types/studio";
import {
  base64AudioToWavBytes,
  concatenateWavSegments,
  createWavBlobUrl,
  estimateWavDurationSec,
} from "../utils/audioEngine";
import {
  buildDirectorPromptParts,
  splitScriptForLimits,
} from "../utils/promptBuilder";

interface ServerTtsResponse {
  audioBase64?: string;
  mimeType?: string;
  error?: string;
}

async function callServerTts(
  prompt: string,
  scriptText: string,
  voiceName: string
): Promise<Uint8Array> {
  const response = await fetch("/api/tts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, scriptText, voiceName }),
  });

  const data = (await response.json().catch(() => ({}))) as ServerTtsResponse;

  if (!response.ok || !data.audioBase64) {
    throw new Error(
      data.error ||
        `Gagal memproses suara (status ${response.status}). Silakan coba lagi.`
    );
  }

  return base64AudioToWavBytes(data.audioBase64);
}

/**
 * Menghasilkan audio untuk satu baris dialog.
 * Bila melebihi 4.000 byte teks atau 8.000 byte total, otomatis dipecah per kalimat/paragraf,
 * di-generate berurutan, lalu digabung menjadi satu file WAV.
 */
export async function generateDialogueLineAudio(
  line: DialogueLine,
  actor: ActorProfile,
  onChunkProgress?: (chunkIndex: number, totalChunks: number) => void
): Promise<{
  wavBytes: Uint8Array;
  audioUrl: string;
  durationSec: number;
  chunksUsed: number;
}> {
  const { translatedScript, directorBlock } = buildDirectorPromptParts(
    line,
    actor
  );

  const chunks = splitScriptForLimits(translatedScript, directorBlock);
  const chunkWavs: Uint8Array[] = [];

  for (let i = 0; i < chunks.length; i++) {
    onChunkProgress?.(i + 1, chunks.length);
    const chunkText = chunks[i];
    const chunkPrompt = `${directorBlock}\n\n#### TRANSCRIPT\n${chunkText}`;
    const wavBytes = await callServerTts(
      chunkPrompt,
      chunkText,
      actor.baseVoice
    );
    chunkWavs.push(wavBytes);
  }

  const combinedWav = concatenateWavSegments(chunkWavs);
  const audioUrl = createWavBlobUrl(combinedWav);
  const durationSec = estimateWavDurationSec(combinedWav);

  return {
    wavBytes: combinedWav,
    audioUrl,
    durationSec,
    chunksUsed: chunks.length,
  };
}

/**
 * Menghasilkan contoh singkat Bahasa Indonesia untuk suara bawaan Gemini di Bank Aktor.
 */
export async function generateVoicePreviewAudio(
  voiceName: string
): Promise<{ wavBytes: Uint8Array; audioUrl: string }> {
  const sampleText =
    "Halo! Ini contoh karakter suara saya dalam Bahasa Indonesia untuk proyek audio Anda.";
  const prompt = [
    "AUDIO PROFILE:\nPembicara uji coba suara berbahasa Indonesia.",
    "THE SCENE:\nStudio rekaman suara yang jernih dan tenang.",
    "DIRECTOR'S NOTES:\nBacakan kalimat berikut dengan artikulasi bersih, alami, dan ramah.",
    `#### TRANSCRIPT\n${sampleText}`,
  ].join("\n\n");

  const wavBytes = await callServerTts(prompt, sampleText, voiceName);
  const audioUrl = createWavBlobUrl(wavBytes);
  return { wavBytes, audioUrl };
}
