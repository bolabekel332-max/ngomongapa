import type { DialogueLine, MixedResult, MixedTimelineItem } from "../types/studio";

export const DEFAULT_SAMPLE_RATE = 24000;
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

export function parseSampleRateFromMimeType(mimeType?: string): number {
  if (!mimeType) return DEFAULT_SAMPLE_RATE;
  const match = mimeType.match(/rate=(\d+)/i);
  if (!match) return DEFAULT_SAMPLE_RATE;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed < 8000 || parsed > 192000) {
    return DEFAULT_SAMPLE_RATE;
  }
  return Math.round(parsed);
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

export function readWavSampleRate(bytes: Uint8Array): number {
  if (!isWavHeaderPresent(bytes)) return DEFAULT_SAMPLE_RATE;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rate = view.getUint32(24, true);
  if (!Number.isFinite(rate) || rate < 8000 || rate > 192000) {
    return DEFAULT_SAMPLE_RATE;
  }
  return rate;
}

/**
 * Membungkus PCM mentah 16-bit mono dengan header WAV 44-byte sesuai sampleRate.
 * Jika respons sudah ber-header RIFF/WAV, langsung dikembalikan apa adanya.
 */
export function wrapPcmWithWavHeader(
  pcmBytes: Uint8Array,
  sampleRate = DEFAULT_SAMPLE_RATE
): Uint8Array {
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

  const byteRate = (sampleRate * NUM_CHANNELS * BITS_PER_SAMPLE) / 8;
  const blockAlign = (NUM_CHANNELS * BITS_PER_SAMPLE) / 8;

  writeString(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeString(8, "WAVE");
  writeString(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, NUM_CHANNELS, true);
  view.setUint32(24, sampleRate, true);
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

export function base64AudioToWavBytes(
  base64Audio: string,
  mimeType?: string
): { wavBytes: Uint8Array; sampleRate: number } {
  const raw = base64ToUint8Array(base64Audio);
  const parsedRate = parseSampleRateFromMimeType(mimeType);
  const wavBytes = wrapPcmWithWavHeader(raw, parsedRate);
  const actualRate = isWavHeaderPresent(wavBytes)
    ? readWavSampleRate(wavBytes)
    : parsedRate;
  return { wavBytes, sampleRate: actualRate };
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
function spliceInt16SegmentsCleanly(
  segments: Int16Array[],
  sampleRate: number
): Int16Array {
  if (segments.length === 0) return new Int16Array(0);
  if (segments.length === 1) return segments[0];

  const SILENCE_THRESHOLD = 180;
  const KEEP_EDGE_SAMPLES = Math.round(sampleRate * 0.04);
  const CROSSFADE_SAMPLES = Math.round(sampleRate * 0.012);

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

export function concatenateWavSegments(
  wavList: Uint8Array[],
  sampleRate = DEFAULT_SAMPLE_RATE
): Uint8Array {
  if (wavList.length === 1) return wavList[0];
  const resolvedRate = wavList[0]
    ? readWavSampleRate(wavList[0])
    : sampleRate;
  const sampleSegments = wavList.map((wav) =>
    bytesToInt16Array(extractPcmFromAudioBytes(wav))
  );
  const splicedSamples = spliceInt16SegmentsCleanly(
    sampleSegments,
    resolvedRate
  );
  return wrapPcmWithWavHeader(int16ArrayToBytes(splicedSamples), resolvedRate);
}

export function estimateWavDurationSec(wavBytes: Uint8Array): number {
  const sampleRate = readWavSampleRate(wavBytes);
  const pcm = extractPcmFromAudioBytes(wavBytes);
  const bytesPerSecond = (sampleRate * NUM_CHANNELS * BITS_PER_SAMPLE) / 8;
  return pcm.byteLength / bytesPerSecond;
}

export function createWavBlobUrl(wavBytes: Uint8Array): string {
  const safeCopy = new Uint8Array(wavBytes.byteLength);
  safeCopy.set(wavBytes);
  const blob = new Blob([safeCopy.buffer], { type: "audio/wav" });
  return URL.createObjectURL(blob);
}

function encodeAudioBufferToWav(
  audioBuffer: AudioBuffer,
  sampleRate: number
): Uint8Array {
  const channelData = audioBuffer.getChannelData(0);
  const pcmBytes = new Uint8Array(channelData.length * 2);
  const view = new DataView(pcmBytes.buffer);

  for (let i = 0; i < channelData.length; i++) {
    const clamped = Math.max(-1, Math.min(1, channelData[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, Math.round(int16), true);
  }

  return wrapPcmWithWavHeader(pcmBytes, sampleRate);
}

/**
 * Mengonversi Blob audio apa pun menjadi WAV 24kHz mono 16-bit PCM
 * dan mengembalikan byte WAV, Blob audio/wav, serta durasi asli dalam detik.
 */
export async function convertBlobToWav24kMono(blob: Blob): Promise<{
  wavBytes: Uint8Array;
  wavBlob: Blob;
  durationSec: number;
}> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("Browser ini tidak mendukung dekode audio (Web Audio API).");
  }

  const arrayBuffer = await blob.arrayBuffer();
  const audioCtx = new AudioCtx();
  let decodedBuffer: AudioBuffer;
  try {
    decodedBuffer = await audioCtx.decodeAudioData(arrayBuffer);
  } catch {
    throw new Error(
      "Berkas audio tidak dapat didekode. Pastikan rekaman atau file audio valid."
    );
  } finally {
    await audioCtx.close().catch(() => {});
  }

  const durationSec = decodedBuffer.duration;
  const targetSamples = Math.max(
    1,
    Math.ceil(durationSec * DEFAULT_SAMPLE_RATE)
  );
  const offlineCtx = new OfflineAudioContext(
    NUM_CHANNELS,
    targetSamples,
    DEFAULT_SAMPLE_RATE
  );
  const source = offlineCtx.createBufferSource();
  source.buffer = decodedBuffer;
  source.connect(offlineCtx.destination);
  source.start(0);

  const renderedBuffer = await offlineCtx.startRendering();
  const wavBytes = encodeAudioBufferToWav(renderedBuffer, DEFAULT_SAMPLE_RATE);
  const safeCopy = new Uint8Array(wavBytes.byteLength);
  safeCopy.set(wavBytes);
  const wavBlob = new Blob([safeCopy.buffer], { type: "audio/wav" });

  return { wavBytes, wavBlob, durationSec };
}

function resampleFloat32Linear(
  input: Float32Array,
  fromRate: number,
  toRate: number
): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const s0 = input[Math.min(idx, input.length - 1)];
    const s1 = input[Math.min(idx + 1, input.length - 1)];
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

/**
 * Memangkas keheningan di awal dan akhir baris (ambang ~120 Int16)
 * sambil menyisakan margin awal 30 ms dan margin akhir 80 ms untuk proses mixing.
 */
function trimEdgeSilenceForMix(
  samples: Float32Array,
  sampleRate: number
): Float32Array {
  if (samples.length === 0) return samples;
  const THRESHOLD = 120 / 32768;
  const START_MARGIN = Math.round(sampleRate * 0.03); // 30 ms
  const END_MARGIN = Math.round(sampleRate * 0.08); // 80 ms

  let firstLoud = 0;
  while (firstLoud < samples.length && Math.abs(samples[firstLoud]) < THRESHOLD) {
    firstLoud++;
  }
  if (firstLoud >= samples.length) {
    // Seluruh klip sangat pelan: kembalikan potongan singkat apa adanya
    return samples;
  }

  let lastLoud = samples.length - 1;
  while (lastLoud > firstLoud && Math.abs(samples[lastLoud]) < THRESHOLD) {
    lastLoud--;
  }

  const start = Math.max(0, firstLoud - START_MARGIN);
  const end = Math.min(samples.length, lastLoud + 1 + END_MARGIN);
  return samples.slice(start, end);
}

/**
 * Menormalkan puncak ke sekitar -3 dBFS tanpa menaikkan lebih dari +3 dB.
 */
function normalizePeakForMix(samples: Float32Array): Float32Array {
  if (samples.length === 0) return samples;
  const TARGET_PEAK = Math.pow(10, -3 / 20); // ~0.7079 (-3 dBFS)
  const MAX_BOOST_GAIN = Math.pow(10, 3 / 20); // ~1.4125 (+3 dB)

  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  if (peak < 1e-5) return samples;

  const gain = Math.min(MAX_BOOST_GAIN, TARGET_PEAK / peak);
  if (Math.abs(gain - 1) < 0.01) return samples;

  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = Math.max(-1, Math.min(1, samples[i] * gain));
  }
  return out;
}

export interface MixLineInput {
  line: DialogueLine;
  lineNumber: number;
}

export interface MixOptions {
  normalizeVolume?: boolean;
}

/**
 * Menggabungkan baris audio yang siap (done & tidak usang) dengan Web Audio API OfflineAudioContext:
 * - Pangkas hening awal/akhir (margin 30 ms / 80 ms) khusus mixing
 * - Opsional normalisasi puncak ke -3 dBFS (maks +3 dB) + DynamicsCompressorNode anti-clipping
 * - Mendukung jeda (-1500 ms) hingga tumpang tindih (+1500 ms)
 * - Resample otomatis jika sample rate antar baris berbeda
 */
export async function mixDialogueLinesWithOverlap(
  entries: MixLineInput[],
  options: MixOptions = {}
): Promise<MixedResult> {
  const { normalizeVolume = true } = options;
  const readyEntries = entries.filter(
    (entry): entry is { line: DialogueLine & { audioWavBytes: Uint8Array }; lineNumber: number } =>
      entry.line.status === "done" && Boolean(entry.line.audioWavBytes)
  );

  if (readyEntries.length === 0) {
    throw new Error("Belum ada baris audio yang siap digabungkan.");
  }

  const targetRate = readWavSampleRate(readyEntries[0].line.audioWavBytes);

  const preparedSignals: Float32Array[] = readyEntries.map(({ line }) => {
    const lineRate = line.sampleRate || readWavSampleRate(line.audioWavBytes);
    const int16 = bytesToInt16Array(extractPcmFromAudioBytes(line.audioWavBytes));
    const rawFloat = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      rawFloat[i] = int16[i] / 32768;
    }
    const resampled = resampleFloat32Linear(rawFloat, lineRate, targetRate);
    const trimmed = trimEdgeSilenceForMix(resampled, targetRate);
    return normalizeVolume ? normalizePeakForMix(trimmed) : trimmed;
  });

  const timeline: MixedTimelineItem[] = [];
  let prevStartSec = 0;
  let prevEndSec = 0;
  let maxEndSec = 0;

  readyEntries.forEach(({ line, lineNumber }, idx) => {
    const sig = preparedSignals[idx];
    const durationSec = sig.length / targetRate;
    const clampedOverlapMs = Math.min(1500, Math.max(-1500, line.overlapMs));
    const deltaSec = idx === 0 ? 0 : clampedOverlapMs / 1000;

    // Nilai positif = tumpang tindih, nilai negatif = jeda hening, 0 = tepat setelah baris sebelumnya
    const anchorEnd = deltaSec <= 0 ? Math.max(prevEndSec, maxEndSec) : prevEndSec;
    const startSec =
      idx === 0
        ? 0
        : Math.max(0, prevStartSec, anchorEnd - deltaSec);
    const endSec = startSec + durationSec;

    timeline.push({
      lineId: line.id,
      lineNumber,
      speakerName: line.speakerName,
      startSec,
      endSec,
      durationSec,
      overlapMs: idx === 0 ? 0 : clampedOverlapMs,
    });

    prevStartSec = startSec;
    prevEndSec = endSec;
    if (endSec > maxEndSec) {
      maxEndSec = endSec;
    }
  });

  const totalSamples = Math.max(1, Math.ceil(maxEndSec * targetRate));
  const offlineCtx = new OfflineAudioContext(
    NUM_CHANNELS,
    totalSamples,
    targetRate
  );

  // Kompresor + master gain 0.88 mencegah distorsi saat dua suara bertumpuk
  const compressor = offlineCtx.createDynamicsCompressor();
  compressor.threshold.value = -6;
  compressor.knee.value = 12;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.15;

  const masterGain = offlineCtx.createGain();
  masterGain.gain.value = 0.88;

  compressor.connect(masterGain);
  masterGain.connect(offlineCtx.destination);

  timeline.forEach((item, idx) => {
    const sig = preparedSignals[idx];
    if (sig.length === 0) return;
    const audioBuf = offlineCtx.createBuffer(1, sig.length, targetRate);
    audioBuf.copyToChannel(sig as Float32Array<ArrayBuffer>, 0);

    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuf;
    source.connect(compressor);
    source.start(item.startSec);
  });

  const renderedBuffer = await offlineCtx.startRendering();
  const mixedWav = encodeAudioBufferToWav(renderedBuffer, targetRate);
  const audioUrl = createWavBlobUrl(mixedWav);

  return {
    wavBytes: mixedWav,
    audioUrl,
    totalDurationSec: renderedBuffer.duration,
    timeline,
  };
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
