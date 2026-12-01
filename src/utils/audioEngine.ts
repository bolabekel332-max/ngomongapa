import type { DialogueLine, MixedResult, MixedTimelineItem } from "../types/studio";

export const SAMPLE_RATE = 24000;
export const NUM_CHANNELS = 1;
export const BITS_PER_SAMPLE = 16;

function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

function isWavHeaderPresent(bytes: Uint8Array): boolean {
  if (bytes.length < 44) return false;
  return (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

/**
 * Membungkus PCM mentah 24000 Hz, 16-bit, mono dengan header WAV 44-byte.
 * Jika respons sudah ber-header RIFF/WAV, langsung dikembalikan apa adanya.
 */
export function wrapPcmWithWavHeader(pcmBytes: Uint8Array): Uint8Array {
  if (isWavHeaderPresent(pcmBytes)) {
    return pcmBytes;
  }

  const dataLength = pcmBytes.byteLength;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  const byteRate = (SAMPLE_RATE * NUM_CHANNELS * BITS_PER_SAMPLE) / 8;
  const blockAlign = (NUM_CHANNELS * BITS_PER_SAMPLE) / 8;

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, NUM_CHANNELS, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, BITS_PER_SAMPLE, true);
  writeString(36, "data");
  view.setUint32(40, dataLength, true);

  const output = new Uint8Array(buffer);
  output.set(pcmBytes, 44);
  return output;
}

export function extractPcmFromAudioBytes(bytes: Uint8Array): Uint8Array {
  if (!isWavHeaderPresent(bytes)) {
    return bytes;
  }
  // Cari chunk "data" agar aman meski ada subchunk tambahan
  let offset = 12;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (offset + 8 <= bytes.length) {
    const id = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const size = view.getUint32(offset + 4, true);
    if (id === "data") {
      return bytes.slice(offset + 8, offset + 8 + size);
    }
    offset += 8 + size;
  }
  return bytes.slice(44);
}

export function base64AudioToWavBytes(base64Audio: string): Uint8Array {
  const raw = base64ToUint8Array(base64Audio);
  return wrapPcmWithWavHeader(raw);
}

function bytesToInt16Array(pcmBytes: Uint8Array): Int16Array {
  const sampleCount = Math.floor(pcmBytes.byteLength / 2);
  const view = new DataView(
    pcmBytes.buffer,
    pcmBytes.byteOffset,
    sampleCount * 2
  );
  const samples = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    samples[i] = view.getInt16(i * 2, true);
  }
  return samples;
}

function int16ArrayToBytes(samples: Int16Array): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(i * 2, samples[i], true);
  }
  return bytes;
}

/**
 * Memangkas senyap berlebih di batas sambungan internal (menjaga jeda napas ~40ms)
 * dan menyambung dengan micro-crossfade 12ms agar bebas bunyi klik atau jeda aneh.
 */
function spliceInt16SegmentsCleanly(segments: Int16Array[]): Int16Array {
  if (segments.length === 0) return new Int16Array(0);
  if (segments.length === 1) return segments[0];

  const SILENCE_THRESHOLD = 180; // ~ -45 dBFS
  const KEEP_EDGE_SAMPLES = Math.round(SAMPLE_RATE * 0.04); // 40ms napas natural
  const CROSSFADE_SAMPLES = Math.round(SAMPLE_RATE * 0.012); // 12ms anti-klik

  const trimmed = segments.map((seg, idx) => {
    let start = 0;
    let end = seg.length;

    if (idx > 0) {
      let firstLoud = 0;
      while (firstLoud < seg.length && Math.abs(seg[firstLoud]) < SILENCE_THRESHOLD) {
        firstLoud++;
      }
      start = Math.max(0, firstLoud - KEEP_EDGE_SAMPLES);
    }

    if (idx < segments.length - 1) {
      let lastLoud = seg.length - 1;
      while (lastLoud > start && Math.abs(seg[lastLoud]) < SILENCE_THRESHOLD) {
        lastLoud--;
      }
      end = Math.min(seg.length, lastLoud + 1 + KEEP_EDGE_SAMPLES);
    }

    return seg.slice(start, Math.max(start, end));
  });

  let merged = trimmed[0];
  for (let i = 1; i < trimmed.length; i++) {
    const next = trimmed[i];
    if (next.length === 0) continue;
    if (merged.length === 0) {
      merged = next;
      continue;
    }

    const fadeLen = Math.min(
      CROSSFADE_SAMPLES,
      Math.floor(merged.length / 2),
      Math.floor(next.length / 2)
    );

    if (fadeLen <= 0) {
      const joined = new Int16Array(merged.length + next.length);
      joined.set(merged, 0);
      joined.set(next, merged.length);
      merged = joined;
      continue;
    }

    const outLen = merged.length + next.length - fadeLen;
    const out = new Int16Array(outLen);
    const tailStart = merged.length - fadeLen;

    out.set(merged.subarray(0, tailStart), 0);

    for (let k = 0; k < fadeLen; k++) {
      const t = k / fadeLen;
      const gainOut = 0.5 * (1 + Math.cos(Math.PI * t));
      const gainIn = 0.5 * (1 - Math.cos(Math.PI * t));
      const mixedSample =
        merged[tailStart + k] * gainOut + next[k] * gainIn;
      out[tailStart + k] = Math.max(
        -32768,
        Math.min(32767, Math.round(mixedSample))
      );
    }

    out.set(next.subarray(fadeLen), tailStart + fadeLen);
    merged = out;
  }

  return merged;
}

export function concatenateWavSegments(wavList: Uint8Array[]): Uint8Array {
  if (wavList.length === 1) return wavList[0];
  const sampleSegments = wavList.map((wav) =>
    bytesToInt16Array(extractPcmFromAudioBytes(wav))
  );
  const splicedSamples = spliceInt16SegmentsCleanly(sampleSegments);
  return wrapPcmWithWavHeader(int16ArrayToBytes(splicedSamples));
}

export function estimateWavDurationSec(wavBytes: Uint8Array): number {
  const pcm = extractPcmFromAudioBytes(wavBytes);
  const bytesPerSecond = (SAMPLE_RATE * NUM_CHANNELS * BITS_PER_SAMPLE) / 8;
  return pcm.byteLength / bytesPerSecond;
}

export function createWavBlobUrl(wavBytes: Uint8Array): string {
  const safeCopy = new Uint8Array(wavBytes.byteLength);
  safeCopy.set(wavBytes);
  const blob = new Blob([safeCopy.buffer], { type: "audio/wav" });
  return URL.createObjectURL(blob);
}

function encodeAudioBufferToWav(audioBuffer: AudioBuffer): Uint8Array {
  const channelData = audioBuffer.getChannelData(0);
  const pcmBytes = new Uint8Array(channelData.length * 2);
  const view = new DataView(pcmBytes.buffer);

  for (let i = 0; i < channelData.length; i++) {
    const clamped = Math.max(-1, Math.min(1, channelData[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, Math.round(int16), true);
  }

  return wrapPcmWithWavHeader(pcmBytes);
}

/**
 * Menggabungkan seluruh baris audio menggunakan Web Audio API OfflineAudioContext
 * dengan dukungan Overlap Speech (0 - 1500 ms) antarbaris di browser.
 */
export async function mixDialogueLinesWithOverlap(
  lines: DialogueLine[]
): Promise<MixedResult> {
  const readyLines = lines.filter(
    (l): l is DialogueLine & { audioWavBytes: Uint8Array } =>
      l.status === "done" && Boolean(l.audioWavBytes)
  );

  if (readyLines.length === 0) {
    throw new Error("Belum ada baris audio yang siap digabungkan.");
  }

  // Decode WAV bytes ke AudioBuffer memakai AudioContext sementara
  const TempCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const decodeCtx = new TempCtx({ sampleRate: SAMPLE_RATE });

  try {
    const decodedBuffers: AudioBuffer[] = [];
    for (const line of readyLines) {
      const copyBuffer = new Uint8Array(line.audioWavBytes.byteLength);
      copyBuffer.set(line.audioWavBytes);
      const decoded = await decodeCtx.decodeAudioData(copyBuffer.buffer);
      decodedBuffers.push(decoded);
    }

    const timeline: MixedTimelineItem[] = [];
    let prevEndSec = 0;
    let maxEndSec = 0;

    readyLines.forEach((line, idx) => {
      const buf = decodedBuffers[idx];
      const clampedOverlapMs = Math.min(1500, Math.max(0, line.overlapMs));
      const overlapSec = idx === 0 ? 0 : clampedOverlapMs / 1000;
      const startSec =
        idx === 0
          ? 0
          : overlapSec === 0
          ? Math.max(prevEndSec, maxEndSec)
          : Math.max(0, prevEndSec - overlapSec);
      const endSec = startSec + buf.duration;

      timeline.push({
        lineId: line.id,
        speakerName: line.speakerName,
        startSec,
        endSec,
        durationSec: buf.duration,
        overlapMs: idx === 0 ? 0 : clampedOverlapMs,
      });

      prevEndSec = endSec;
      if (endSec > maxEndSec) {
        maxEndSec = endSec;
      }
    });

    const totalSamples = Math.max(1, Math.ceil(maxEndSec * SAMPLE_RATE));
    const offlineCtx = new OfflineAudioContext(
      NUM_CHANNELS,
      totalSamples,
      SAMPLE_RATE
    );

    timeline.forEach((item, idx) => {
      const source = offlineCtx.createBufferSource();
      source.buffer = decodedBuffers[idx];
      source.connect(offlineCtx.destination);
      source.start(item.startSec);
    });

    const renderedBuffer = await offlineCtx.startRendering();
    const mixedWav = encodeAudioBufferToWav(renderedBuffer);
    const audioUrl = createWavBlobUrl(mixedWav);

    return {
      wavBytes: mixedWav,
      audioUrl,
      totalDurationSec: renderedBuffer.duration,
      timeline,
    };
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
}

export function triggerWavDownload(wavBytes: Uint8Array, filename: string): void {
  const url = createWavBlobUrl(wavBytes);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.endsWith(".wav") ? filename : `${filename}.wav`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
