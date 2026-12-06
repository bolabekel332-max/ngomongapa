import {
  EMOTION_OPTIONS,
  SCENE_PRESETS,
  VOCALIZATION_TAGS,
} from "../data/presets";
import type {
  AccentOption,
  ActorProfile,
  ActorTraits,
  AgeCategory,
  DialogueLine,
  EmotionId,
  ScenePreset,
} from "../types/studio";

export const MAX_SCRIPT_BYTES = 4000;
export const WARNING_SCRIPT_BYTES = 3200;
export const MAX_STYLE_CHARS = 200;

export function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function resolveSynthesisVoice(actor: ActorProfile): string {
  return actor.clonedVoiceId?.trim() || actor.baseVoice;
}

export function intensityToIndonesianAdverb(intensity: number): string {
  if (intensity <= 0) return "";
  if (intensity <= 33) return "sedikit";
  if (intensity <= 68) return "cukup";
  return "sangat";
}

export function intensityToEnglishAdverb(intensity: number): string {
  if (intensity <= 0) return "";
  if (intensity <= 33) return "slightly";
  if (intensity <= 68) return "fairly";
  return "very";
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
    "seimbang",
    "ringan dan tinggi"
  );
  const raspDesc = describeTraitPair(
    actor.traits.rasp,
    "serak berkarakter",
    "natural",
    "halus dan jernih"
  );
  const paceDesc = describeTraitPair(
    actor.traits.pace,
    "cepat dan sigap",
    "sedang",
    "lambat dan santai"
  );
  const exprDesc = describeTraitPair(
    actor.traits.emotionRange,
    "tenang terkendali",
    "dinamis wajar",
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

export function buildVoiceDesignDescription(params: {
  age: AgeCategory;
  accent: AccentOption;
  traits: ActorTraits;
  gender?: "male" | "female" | "neutral";
}): string {
  const { age, accent, traits, gender = "neutral" } = params;

  const ageMap: Record<AgeCategory, string> = {
    anak: "child",
    remaja: "teenage",
    "anak muda": "young adult",
    dewasa: "adult",
    "paruh baya": "middle-aged",
    lansia: "elderly",
  };

  const genderNoun =
    gender === "male"
      ? age === "anak" || age === "remaja"
        ? "boy"
        : "man"
      : gender === "female"
      ? age === "anak" || age === "remaja"
        ? "girl"
        : "woman"
      : "speaker";

  const accentMap: Record<AccentOption, string> = {
    "Indonesia baku": "standard Indonesian",
    Jawa: "Javanese-accented Indonesian",
    Sunda: "Sundanese-accented Indonesian",
    Betawi: "Betawi-accented Indonesian",
    Batak: "Batak-accented Indonesian",
    Minang: "Minang-accented Indonesian",
    Bugis: "Bugis-accented Indonesian",
    Medan: "Medan-accented Indonesian",
  };

  const parts: string[] = [];
  if (traits.weight <= 30) parts.push("deep, resonant voice");
  else if (traits.weight <= 44) parts.push("warm, slightly deep voice");
  else if (traits.weight >= 70) parts.push("light, high-pitched voice");
  else if (traits.weight >= 57) parts.push("bright, slightly light voice");

  if (traits.rasp <= 30) parts.push("raspy and gravelly texture");
  else if (traits.rasp <= 44) parts.push("slightly gravelly");
  else if (traits.rasp >= 70) parts.push("smooth and clear texture");
  else if (traits.rasp >= 57) parts.push("clean, gentle tone");

  if (traits.pace <= 30) parts.push("speaking rapidly");
  else if (traits.pace >= 70) parts.push("speaking slowly");
  else parts.push("measured pace");

  if (traits.emotionRange <= 30) parts.push("calm and restrained");
  else if (traits.emotionRange >= 70) parts.push("expressive and lively");

  const ageWord = ageMap[age];
  const article = /^[aeiou]/i.test(ageWord) ? "An" : "A";
  const lead = `${article} ${ageWord} ${accentMap[accent]} ${genderNoun}`;
  const detail = parts.length > 0 ? `, ${parts.join(", ")}` : "";
  return `${lead}${detail}.`.slice(0, 500);
}

const INDONESIAN_TAG_SYNONYMS: Array<[RegExp, string]> = [
  [/\[\s*(tertawa|ketawa|tawa)\s*\]/gi, "<laugh>"],
  [/\[\s*(terkekeh|kekeh|cekikikan)\s*\]/gi, "<chuckle>"],
  [/\[\s*(menghela\s+napas|menghela\s+nafas|hela\s+napas|hela\s+nafas|napas)\s*\]/gi, "<sigh>"],
  [/\[\s*(terisak|menangis|isak|nangis)\s*\]/gi, "<cry>"],
  [/\[\s*(berbisik|bisik)\s*\]/gi, "<whispers>"],
  [/\[\s*(batuk\s+kecil|batuk|berdeham|deham)\s*\]/gi, "<cough>"],
  [/\[\s*(jeda\s+pendek|jeda\s+singkat)\s*\]/gi, "<short pause>"],
  [/\[\s*(jeda\s+panjang|jeda\s+lama|jeda)\s*\]/gi, "<long pause>"],
];

const LEGACY_ENGLISH_BRACKET_TAGS: Array<[RegExp, string]> = [
  [/\[\s*laughing\s*\]/gi, "<laugh>"],
  [/\[\s*chuckles?\s*\]/gi, "<chuckle>"],
  [/\[\s*sighs?\s*\]/gi, "<sigh>"],
  [/\[\s*crying\s*\]/gi, "<cry>"],
  [/\[\s*whispers?\s*\]/gi, "<whispers>"],
  [/\[\s*whispering\s*\]/gi, "<whispers>"],
  [/\[\s*clears\s+throat\s*\]/gi, "<throat-clearing>"],
  [/\[\s*short\s+pause\s*\]/gi, "<short pause>"],
  [/\[\s*long\s+pause\s*\]/gi, "<long pause>"],
];

const SHOUT_MARKER_REGEX =
  /\[\s*(?:berteriak|teriak|membentak|shouting)\s*\]|<\s*shout\s*>/gi;

export function hasShoutMarker(text: string): boolean {
  SHOUT_MARKER_REGEX.lastIndex = 0;
  return SHOUT_MARKER_REGEX.test(text);
}

export function stripShoutMarkers(text: string): string {
  return text
    .replace(SHOUT_MARKER_REGEX, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.;!?])/g, "$1")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    .trim();
}

export function translateIndonesianTagsToEnglish(text: string): string {
  let result = text;
  for (const tag of VOCALIZATION_TAGS) {
    const inner = tag.editorToken
      .slice(1, -1)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`\\[\\s*${inner}\\s*\\]`, "gi");
    result = result.replace(regex, tag.modelToken);
  }
  for (const [pattern, replacement] of INDONESIAN_TAG_SYNONYMS) {
    result = result.replace(pattern, replacement);
  }
  for (const [pattern, replacement] of LEGACY_ENGLISH_BRACKET_TAGS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/**
 * Menghapus awalan "Nama:" jika tidak sengaja tertulis di isi teks baris dialog,
 * agar model hanya menerima kalimat yang diucapkan.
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

export function getScenePresetById(sceneId: string): ScenePreset {
  return (
    SCENE_PRESETS.find((s) => s.id === sceneId) ?? SCENE_PRESETS[0]
  );
}

export function buildEmotionStylePhrase(
  emotion: EmotionId,
  intensity: number
): string {
  if (emotion === "netral" || intensity <= 0) return "";
  const found = EMOTION_OPTIONS.find((e) => e.id === emotion);
  if (!found || !found.styleEn) return "";
  const adverb = intensityToEnglishAdverb(intensity);
  return adverb ? `${adverb} ${found.styleEn}` : found.styleEn;
}

function normalizeStyleWhitespace(raw: string): string {
  return raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
}

function truncateAtBoundary(text: string, maxLen: number): string {
  const clean = normalizeStyleWhitespace(text);
  if (maxLen <= 0 || !clean) return "";
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen).replace(/[\s,]+$/, "");
  if (!sliced) return "";
  const lastComma = sliced.lastIndexOf(",");
  if (lastComma > 0 && lastComma >= Math.floor(maxLen * 0.5)) {
    return sliced.slice(0, lastComma).trim();
  }
  const lastSpace = sliced.lastIndexOf(" ");
  if (lastSpace > 0) {
    return sliced.slice(0, lastSpace).replace(/[\s,]+$/, "").trim();
  }
  if (clean.includes(" ")) {
    return "";
  }
  return sliced.trim();
}

export function buildDirectorPromptParts(
  line: DialogueLine,
  actor: ActorProfile,
  overrideScriptText?: string
): {
  translatedScript: string;
  styleText: string;
} {
  const rawLineText = overrideScriptText ?? line.rawText;
  const withoutSpeakerPrefix = stripSpeakerPrefix(rawLineText, line.speakerName);
  const hasShout = hasShoutMarker(withoutSpeakerPrefix);
  const translatedWithShoutRemoved = stripShoutMarkers(
    translateIndonesianTagsToEnglish(withoutSpeakerPrefix)
  );

  const scenePreset = getScenePresetById(line.sceneId);
  const sceneStyle = normalizeStyleWhitespace(
    line.customStyleText || scenePreset.styleEn
  );
  const emotionStyle = buildEmotionStylePhrase(
    line.emotion,
    line.emotionIntensity
  );

  const trailingMandatoryParts: string[] = [];
  if (emotionStyle) trailingMandatoryParts.push(emotionStyle);

  if (actor.traits.pace <= 30) {
    trailingMandatoryParts.push("speaking rapidly");
  } else if (actor.traits.pace >= 70) {
    trailingMandatoryParts.push("speaking slowly");
  }

  if (actor.traits.emotionRange <= 30) {
    trailingMandatoryParts.push("restrained delivery");
  } else if (actor.traits.emotionRange >= 70) {
    trailingMandatoryParts.push("expressive");
  }

  const shoutPrefix = hasShout ? "shouting loudly" : "";
  const trailingMandatory = normalizeStyleWhitespace(
    trailingMandatoryParts.join(", ")
  );
  const mandatoryOnly = normalizeStyleWhitespace(
    [shoutPrefix, trailingMandatory].filter(Boolean).join(", ")
  );

  let styleText = "";
  if (!sceneStyle) {
    styleText =
      mandatoryOnly.length <= MAX_STYLE_CHARS
        ? mandatoryOnly
        : truncateAtBoundary(mandatoryOnly, MAX_STYLE_CHARS);
  } else if (!mandatoryOnly) {
    styleText = truncateAtBoundary(sceneStyle, MAX_STYLE_CHARS);
  } else {
    const reservedLen =
      (shoutPrefix ? shoutPrefix.length + 2 : 0) +
      (trailingMandatory ? trailingMandatory.length + 2 : 0);
    const remainingBudget = MAX_STYLE_CHARS - reservedLen;

    if (remainingBudget <= 0) {
      styleText =
        mandatoryOnly.length <= MAX_STYLE_CHARS
          ? mandatoryOnly
          : truncateAtBoundary(mandatoryOnly, MAX_STYLE_CHARS);
    } else {
      const trimmedScene =
        sceneStyle.length <= remainingBudget
          ? sceneStyle
          : truncateAtBoundary(sceneStyle, remainingBudget);
      styleText = [shoutPrefix, trimmedScene, trailingMandatory]
        .filter(Boolean)
        .join(", ");
    }
  }

  return {
    translatedScript: translatedWithShoutRemoved,
    styleText,
  };
}

export function prepareLineChunksForTts(
  line: DialogueLine,
  actor: ActorProfile
): Array<{ translatedScript: string; styleText: string }> {
  const withoutSpeakerPrefix = stripSpeakerPrefix(line.rawText, line.speakerName);
  const translatedWithMarkers =
    translateIndonesianTagsToEnglish(withoutSpeakerPrefix);
  const rawChunks = splitScriptForLimits(translatedWithMarkers);
  const prepared = rawChunks
    .map((rawChunk) => buildDirectorPromptParts(line, actor, rawChunk))
    .filter((chunk) => chunk.translatedScript.length > 0);
  if (prepared.length > 0) return prepared;
  return [buildDirectorPromptParts(line, actor)];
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
 * Memecah teks panjang agar setiap potongan memenuhi batas 4.000 byte teks per permintaan.
 */
export function splitScriptForLimits(translatedScript: string): string[] {
  const maxChunkBytes = MAX_SCRIPT_BYTES - 32;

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
  const { translatedScript, styleText } = buildDirectorPromptParts(line, actor);
  const voice = resolveSynthesisVoice(actor);
  const payload = JSON.stringify({
    rawText: translatedScript,
    voice,
    styleText,
  });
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
        customStyleText: oldAtSameIdx.customStyleText,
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
      customStyleText: defaultScene.styleEn,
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
