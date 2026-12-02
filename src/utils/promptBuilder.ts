import {
  EMOTION_OPTIONS,
  SCENE_PRESETS,
  VOCALIZATION_TAGS,
} from "../data/presets";
import type {
  ActorProfile,
  DialogueLine,
  EmotionId,
  ScenePreset,
} from "../types/studio";

export const MAX_SCRIPT_BYTES = 4000;
export const MAX_TOTAL_BYTES = 8000;
export const WARNING_SCRIPT_BYTES = 3200;
export const WARNING_TOTAL_BYTES = 6800;

export function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function intensityToIndonesianAdverb(intensity: number): string {
  if (intensity <= 0) return "";
  if (intensity <= 33) return "sedikit";
  if (intensity <= 68) return "cukup";
  return "sangat";
}

function describeTraitPair(
  value: number,
  lowLabel: string,
  midLabel: string,
  highLabel: string
): string {
  if (value <= 30) return `sangat ${lowLabel}`;
  if (value <= 44) return `cenderung ${lowLabel}`;
  if (value <= 56) return midLabel;
  if (value <= 70) return `cenderung ${highLabel}`;
  return `sangat ${highLabel}`;
}

export function buildAudioProfileText(actor: ActorProfile): string {
  const weightDesc = describeTraitPair(
    actor.traits.weight,
    "berat dan dalam",
    "bobot vokal seimbang",
    "ringan dan tinggi"
  );
  const raspDesc = describeTraitPair(
    actor.traits.rasp,
    "serak berkarakter",
    "tekstur vokal natural",
    "halus dan jernih"
  );
  const paceDesc = describeTraitPair(
    actor.traits.pace,
    "cepat dan sigap",
    "tempo bicara sedang",
    "lambat dan santai"
  );
  const exprDesc = describeTraitPair(
    actor.traits.emotionRange,
    "tenang terkendali",
    "ekspresi dinamis wajar",
    "emosional dan ekspresif"
  );

  return [
    `Pembicara: ${actor.name}. Karakter usia: ${actor.age}. Gaya logat dan pelafalan: Bahasa Indonesia dengan sentuhan ${actor.accent} (dibentuk melalui arahan vokal).`,
    `Bobot suara: ${weightDesc}.`,
    `Tekstur suara: ${raspDesc}.`,
    `Tempo bicara: ${paceDesc}.`,
    `Ekspresi: ${exprDesc}.`,
  ].join("\n");
}

const INDONESIAN_TAG_SYNONYMS: Array<[RegExp, string]> = [
  [/\[\s*(tertawa|ketawa|tawa)\s*\]/gi, "[laughing]"],
  [/\[\s*(terkekeh|kekeh|cekikikan)\s*\]/gi, "[chuckles]"],
  [/\[\s*(menghela\s+napas|menghela\s+nafas|hela\s+napas|hela\s+nafas|napas)\s*\]/gi, "[sighs]"],
  [/\[\s*(terisak|menangis|isak|nangis)\s*\]/gi, "[crying]"],
  [/\[\s*(berbisik|bisik)\s*\]/gi, "[whispering]"],
  [/\[\s*(berteriak|teriak|membentak)\s*\]/gi, "[shouting]"],
  [/\[\s*(batuk\s+kecil|batuk|berdeham|deham)\s*\]/gi, "[clears throat]"],
  [/\[\s*(jeda\s+pendek|jeda\s+singkat)\s*\]/gi, "[short pause]"],
  [/\[\s*(jeda\s+panjang|jeda\s+lama|jeda)\s*\]/gi, "[long pause]"],
];

export function translateIndonesianTagsToEnglish(text: string): string {
  let result = text;
  for (const tag of VOCALIZATION_TAGS) {
    const inner = tag.editorToken.slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\[\\s*${inner}\\s*\\]`, "gi");
    result = result.replace(regex, tag.modelToken);
  }
  for (const [pattern, replacement] of INDONESIAN_TAG_SYNONYMS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/**
 * Menghapus awalan "Nama:" jika tidak sengaja tertulis di isi teks baris dialog,
 * agar model hanya menerima blok arahan dan kalimat yang diucapkan.
 */
export function stripSpeakerPrefix(text: string, speakerName?: string): string {
  let cleaned = text.trim();
  if (speakerName && speakerName.trim()) {
    const escapedSpeaker = speakerName
      .trim()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exactPrefixRegex = new RegExp(`^${escapedSpeaker}\\s*:\\s*`, "i");
    cleaned = cleaned.replace(exactPrefixRegex, "");
  }
  return cleaned.trim();
}

export function buildEmotionDirectorNote(
  emotion: EmotionId,
  intensity: number
): string {
  if (emotion === "netral" || intensity <= 0) {
    return "Emosi dasar: netral dan wajar.";
  }
  const found = EMOTION_OPTIONS.find((e) => e.id === emotion);
  const adverb = intensityToIndonesianAdverb(intensity);
  if (!found) return "";
  return `Nuansa emosi: ${adverb} ${found.label.toLowerCase()} (${found.promptDesc}) pada intensitas ${intensity}/100.`;
}

export function getScenePresetById(sceneId: string): ScenePreset {
  return (
    SCENE_PRESETS.find((s) => s.id === sceneId) ?? SCENE_PRESETS[0]
  );
}

export function buildDirectorPromptParts(
  line: DialogueLine,
  actor: ActorProfile,
  overrideScriptText?: string
): {
  fullPrompt: string;
  translatedScript: string;
  directorBlock: string;
  scriptBytes: number;
  totalBytes: number;
} {
  const audioProfile = buildAudioProfileText(actor);
  const scenePreset = getScenePresetById(line.sceneId);
  const sceneText = (line.customSceneText || scenePreset.scenePrompt).trim();
  const baseDirector = (
    line.customDirectorNotes || scenePreset.directorNotes
  ).trim();
  const emotionNote = buildEmotionDirectorNote(
    line.emotion,
    line.emotionIntensity
  );

  const directorBlock = [
    `AUDIO PROFILE:\n${audioProfile}`,
    `THE SCENE:\n${sceneText}`,
    `DIRECTOR'S NOTES:\n${baseDirector}${emotionNote ? `\n${emotionNote}` : ""}`,
  ].join("\n\n");

  const rawLineText = overrideScriptText ?? line.rawText;
  const withoutSpeakerPrefix = stripSpeakerPrefix(rawLineText, line.speakerName);
  const translatedScript = translateIndonesianTagsToEnglish(withoutSpeakerPrefix);
  const fullPrompt = `${directorBlock}\n\n#### TRANSCRIPT\n${translatedScript}`;

  return {
    fullPrompt,
    translatedScript,
    directorBlock,
    scriptBytes: getUtf8ByteLength(translatedScript),
    totalBytes: getUtf8ByteLength(fullPrompt),
  };
}

export function normalizeSpeakerKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function splitSentencesSafariSafe(paragraph: string): string[] {
  const parts = paragraph.split(/([.!?…]+)\s+/);
  const sentences: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const body = parts[i] ?? "";
    const punct = parts[i + 1] ?? "";
    const combined = `${body}${punct}`.trim();
    if (combined) {
      sentences.push(combined);
    }
  }
  return sentences.length > 0 ? sentences : [paragraph.trim()].filter(Boolean);
}

/**
 * Memecah teks panjang agar setiap potongan memenuhi batas 4.000 byte teks
 * dan 8.000 byte total (termasuk blok arahan).
 */
export function splitScriptForLimits(
  translatedScript: string,
  directorBlock: string
): string[] {
  const overheadBytes = getUtf8ByteLength(`${directorBlock}\n\n#### TRANSCRIPT\n`);
  const allowedByTotal = Math.max(400, MAX_TOTAL_BYTES - overheadBytes - 64);
  const maxChunkBytes = Math.min(MAX_SCRIPT_BYTES - 32, allowedByTotal);

  if (getUtf8ByteLength(translatedScript) <= maxChunkBytes) {
    return [translatedScript];
  }

  const paragraphs = translatedScript
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = "";

  const pushCurrent = () => {
    if (current.trim()) {
      chunks.push(current.trim());
      current = "";
    }
  };

  for (const para of paragraphs) {
    const candidate = current ? `${current}\n${para}` : para;
    if (getUtf8ByteLength(candidate) <= maxChunkBytes) {
      current = candidate;
      continue;
    }

    pushCurrent();

    if (getUtf8ByteLength(para) <= maxChunkBytes) {
      current = para;
      continue;
    }

    // Pecah per kalimat (kompatibel Safari iOS < 16.4 tanpa lookbehind)
    const sentences = splitSentencesSafariSafe(para);
    for (const sentence of sentences) {
      const sentCandidate = current ? `${current} ${sentence}` : sentence;
      if (getUtf8ByteLength(sentCandidate) <= maxChunkBytes) {
        current = sentCandidate;
        continue;
      }

      pushCurrent();

      if (getUtf8ByteLength(sentence) <= maxChunkBytes) {
        current = sentence;
        continue;
      }

      // Fallback: pecah per kata jika satu kalimat sangat panjang
      const words = sentence.split(/\s+/);
      for (const word of words) {
        const wordCandidate = current ? `${current} ${word}` : word;
        if (getUtf8ByteLength(wordCandidate) <= maxChunkBytes) {
          current = wordCandidate;
        } else {
          pushCurrent();
          current = word;
        }
      }
    }
  }

  pushCurrent();
  return chunks.length > 0 ? chunks : [translatedScript];
}

export function computeLineCacheKey(
  line: DialogueLine,
  actor: ActorProfile
): string {
  const payload = JSON.stringify({
    rawText: stripSpeakerPrefix(line.rawText, line.speakerName),
    voice: actor.baseVoice,
    voiceSource: actor.voiceSource ?? "gemini",
    clonedVoiceId: actor.clonedVoiceId ?? "",
    age: actor.age,
    accent: actor.accent,
    traits: actor.traits,
    sceneId: line.sceneId,
    customSceneText: line.customSceneText.trim(),
    customDirectorNotes: line.customDirectorNotes.trim(),
    emotion: line.emotion,
    emotionIntensity: line.emotionIntensity,
  });
  // FNV-1a lightweight deterministic hash
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `line-${(hash >>> 0).toString(16)}`;
}

export function isLineStale(
  line: DialogueLine,
  actor: ActorProfile
): boolean {
  if (line.status !== "done") return false;
  return line.cacheKey !== computeLineCacheKey(line, actor);
}

function isValidSpeakerCandidate(
  candidate: string,
  knownSpeakers: Set<string>
): boolean {
  const trimmed = candidate.trim();
  const normalized = normalizeSpeakerKey(trimmed);
  if (!normalized) return false;
  if (knownSpeakers.has(normalized)) return true;
  if (trimmed.length > 24) return false;
  const words = trimmed.split(/\s+/);
  if (words.length > 3) return false;
  if (/[,.!?;[\]()]/.test(trimmed)) return false;
  if (/\d/.test(trimmed)) return false;
  if (/^[a-zà-öø-ÿ]/.test(trimmed)) return false;
  return true;
}

function buildKnownSpeakerSet(
  existingLines: DialogueLine[],
  knownMapSpeakers: string[]
): Set<string> {
  const knownSpeakers = new Set<string>();
  for (const l of existingLines) {
    const k = normalizeSpeakerKey(l.speakerName);
    if (k) knownSpeakers.add(k);
  }
  for (const s of knownMapSpeakers) {
    const k = normalizeSpeakerKey(s);
    if (k) knownSpeakers.add(k);
  }
  return knownSpeakers;
}

function parseRawScriptRows(
  rawScript: string,
  knownSpeakers: Set<string>
): Array<{ speakerName: string; rawText: string }> {
  const rawRows = rawScript
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter(Boolean);

  return rawRows.map((row) => {
    const colonIdx = row.indexOf(":");
    let speakerName = "Narator";
    let rawText = row;

    if (colonIdx > 0) {
      const possibleSpeaker = row.slice(0, colonIdx).trim();
      const possibleText = row.slice(colonIdx + 1).trim();
      if (
        possibleSpeaker &&
        possibleText &&
        isValidSpeakerCandidate(possibleSpeaker, knownSpeakers)
      ) {
        speakerName = possibleSpeaker;
        rawText = possibleText;
      }
    }
    return { speakerName, rawText };
  });
}

export function detectSpeakersInRaw(
  rawScript: string,
  existingLines: DialogueLine[],
  knownMapSpeakers: string[] = []
): Array<{ name: string; isNew: boolean }> {
  const knownSpeakers = buildKnownSpeakerSet(existingLines, knownMapSpeakers);
  const rows = parseRawScriptRows(rawScript, knownSpeakers);
  const seen = new Set<string>();
  const detected: Array<{ name: string; isNew: boolean }> = [];

  for (const row of rows) {
    const key = normalizeSpeakerKey(row.speakerName);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    detected.push({
      name: row.speakerName.trim(),
      isNew: !knownSpeakers.has(key),
    });
  }

  return detected;
}

export function parseRawScriptToLines(
  rawScript: string,
  existingLines: DialogueLine[],
  knownMapSpeakers: string[] = []
): DialogueLine[] {
  const defaultScene = SCENE_PRESETS[0];
  const knownSpeakers = buildKnownSpeakerSet(existingLines, knownMapSpeakers);
  const parsedRows = parseRawScriptRows(rawScript, knownSpeakers);

  const usedOldIndices = new Set<number>();
  const results: Array<DialogueLine | null> = new Array(parsedRows.length).fill(null);

  // (a) Cocokkan persis speakerName + rawText terlebih dahulu (tiap baris lama maks 1x)
  parsedRows.forEach((parsed, newIdx) => {
    const matchIdx = existingLines.findIndex(
      (old, oldIdx) =>
        !usedOldIndices.has(oldIdx) &&
        old.speakerName.trim() === parsed.speakerName.trim() &&
        old.rawText.trim() === parsed.rawText.trim()
    );
    if (matchIdx >= 0) {
      usedOldIndices.add(matchIdx);
      results[newIdx] = existingLines[matchIdx];
    }
  });

  // (b) & (c) Untuk yang belum cocok: cek indeks sama dengan pembicara sama, atau buat baris baru
  return parsedRows.map((parsed, idx) => {
    const exactReuse = results[idx];
    if (exactReuse) return exactReuse;

    const oldAtSameIdx = existingLines[idx];
    if (
      oldAtSameIdx &&
      !usedOldIndices.has(idx) &&
      normalizeSpeakerKey(oldAtSameIdx.speakerName) ===
        normalizeSpeakerKey(parsed.speakerName)
    ) {
      usedOldIndices.add(idx);
      return {
        id: oldAtSameIdx.id,
        speakerName: parsed.speakerName,
        rawText: parsed.rawText,
        sceneId: oldAtSameIdx.sceneId,
        customSceneText: oldAtSameIdx.customSceneText,
        customDirectorNotes: oldAtSameIdx.customDirectorNotes,
        emotion: oldAtSameIdx.emotion,
        emotionIntensity: oldAtSameIdx.emotionIntensity,
        overlapMs: oldAtSameIdx.overlapMs,
        status: "idle",
      };
    }

    return {
      id: `line-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      speakerName: parsed.speakerName,
      rawText: parsed.rawText,
      sceneId: defaultScene.id,
      customSceneText: defaultScene.scenePrompt,
      customDirectorNotes: defaultScene.directorNotes,
      emotion: "netral",
      emotionIntensity: 50,
      overlapMs: idx === 0 ? 0 : -200,
      status: "idle",
    };
  });
}

export function serializeLinesToRawScript(lines: DialogueLine[]): string {
  return lines
    .map((line) => `${line.speakerName}: ${line.rawText}`)
    .join("\n");
}
