export type MainTabId = "editor" | "actors" | "results" | "clone";

export type AgeCategory =
  | "anak"
  | "remaja"
  | "anak muda"
  | "dewasa"
  | "paruh baya"
  | "lansia";

export type AccentOption =
  | "Indonesia baku"
  | "Jawa"
  | "Sunda"
  | "Betawi"
  | "Batak"
  | "Minang"
  | "Bugis"
  | "Medan";

export type EmotionId =
  | "netral"
  | "senang"
  | "sedih"
  | "marah"
  | "takut"
  | "jijik"
  | "kaget"
  | "sinis"
  | "lembut";

export interface ActorTraits {
  /** 0 = Berat/Dalam, 100 = Ringan/Tinggi */
  weight: number;
  /** 0 = Serak/Bertekstur, 100 = Halus/Bersih */
  rasp: number;
  /** 0 = Cepat/Sigap, 100 = Lambat/Santai */
  pace: number;
  /** 0 = Tenang/Datar, 100 = Emosional/Ekspresif */
  emotionRange: number;
}

export type ActorVoiceSource = "gemini" | "replicated-gemini" | "designed-gemini";

export interface ActorProfile {
  id: string;
  name: string;
  baseVoice: string;
  age: AgeCategory;
  accent: AccentOption;
  traits: ActorTraits;
  personalNotes: string;
  isPreset?: boolean;
  presetKey?: string;
  voiceSource?: ActorVoiceSource;
  clonedVoiceId?: string;
  cloneProvider?: string;
  cloneSampleSummary?: string;
  gender?: "male" | "female" | "neutral";
}

export interface ScenePreset {
  id: string;
  title: string;
  subtitleId: string;
  styleEn: string;
}

export interface VocalizationTagDef {
  id: string;
  labelId: string;
  editorToken: string;
  modelToken: string;
}

export type LineStatus = "idle" | "generating" | "done" | "error";

export interface DialogueLine {
  id: string;
  speakerName: string;
  rawText: string;
  sceneId: string;
  customStyleText: string;
  emotion: EmotionId;
  emotionIntensity: number; // 0 to 100
  /** Jeda (<0) atau Tumpang tindih (>0) terhadap baris sebelumnya dalam ms (-1500..+1500) */
  overlapMs: number;
  status: LineStatus;
  errorMessage?: string;
  audioWavBytes?: Uint8Array;
  audioUrl?: string;
  durationSec?: number;
  cacheKey?: string;
  chunksUsed?: number;
  mimeType?: string;
  sampleRate?: number;
  ttsModel?: string;
}

export interface MixedTimelineItem {
  lineId: string;
  lineNumber: number;
  speakerName: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  overlapMs: number;
}

export interface MixedResult {
  wavBytes: Uint8Array;
  audioUrl: string;
  totalDurationSec: number;
  timeline: MixedTimelineItem[];
}

export type VoiceCloneMode = "gemini-replicated" | "gemini-profile-match";

export interface VoiceCloneProviderStatus {
  supported: boolean;
  mode: VoiceCloneMode;
  providerName: string;
  reasonId: string;
}

export interface VoiceCloneRequest {
  actorName: string;
  sampleBlob: Blob;
  mimeType: string;
  fileName?: string;
  consentConfirmed: boolean;
  extraNotes?: string;
}

export interface VoiceCloneResult {
  id: string;
  mode: VoiceCloneMode;
  actorProfile: ActorProfile;
  analysisSummary: string;
  createdAt: string;
}

export interface VoiceLibraryItem {
  id: string;
  displayName: string;
  description?: string;
  gender?: string;
  accent?: string;
  languageCode?: string;
}

export interface PresetUpgradeProgress {
  current: number;
  total: number;
  currentName: string;
}

export interface PresetUpgradeSummary {
  succeeded: string[];
  failed: Array<{ name: string; reason: string }>;
  stoppedEarlyReason?: string;
  stoppedByUser?: boolean;
}

export type DiagnosticEvalKind = "style" | "tag" | "voice";

export interface StyleEvaluationResult {
  transcriptA: string;
  transcriptB: string;
  isWhisperingA: boolean;
  isWhisperingB: boolean;
  isShoutingA: boolean;
  isShoutingB: boolean;
  speechPaceA: "lambat" | "normal" | "cepat";
  speechPaceB: "lambat" | "normal" | "cepat";
  relativeLoudness: "lebih pelan" | "sama" | "lebih keras";
  spokenInstructionWords: string;
  notes: string;
  evaluatorModel?: string;
}

export interface TagEvaluationResult {
  transcript: string;
  tagSpokenAloud: boolean;
  soundEventHeard: boolean;
  notes: string;
  evaluatorModel?: string;
}

export interface VoiceEvaluationResult {
  perceivedGender: "pria" | "wanita" | "tidak jelas";
  perceivedAgeRange: string;
  perceivedAccent: string;
  matchScore: number;
  notes: string;
  evaluatorModel?: string;
}

export type AutoDiagnosticStatus =
  | "passed"
  | "failed"
  | "unevaluated"
  | "skipped";

export interface AutoDiagnosticAudioClip {
  label: string;
  audioUrl: string;
  durationSec: number;
  model: string;
  wavBytes?: Uint8Array;
  wps?: number;
}

export type AutoDiagnosticRetryPayload =
  | {
      kind: "style-whisper";
    }
  | {
      kind: "style-shout";
    }
  | {
      kind: "tag";
      tagId: string;
      tagLabel: string;
      modelToken: string;
      expectedText: string;
    }
  | {
      kind: "voice";
      actorName: string;
      actorGender: "male" | "female" | "neutral";
      voiceId: string;
      designDescription: string;
    };

export interface AutoDiagnosticRow {
  id: string;
  category: "style" | "tag" | "voice";
  title: string;
  status: AutoDiagnosticStatus;
  unevaluatedReason?: "busy" | "bad_output";
  explanation: string;
  transcript: string;
  evaluatorNotes: string;
  scoreLabel?: string;
  ttsModel: string;
  evaluatorModel?: string;
  clips: AutoDiagnosticAudioClip[];
  retryPayload?: AutoDiagnosticRetryPayload;
}

