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
  transcript: string;
  isWhispering: boolean;
  speechPace: "lambat" | "normal" | "cepat";
  spokenInstructionWords: string;
  notes: string;
  evaluationModel?: string;
}

export interface TagEvaluationResult {
  transcript: string;
  tagSpokenAloud: boolean;
  soundEventHeard: boolean;
  notes: string;
  evaluationModel?: string;
}

export interface VoiceEvaluationResult {
  perceivedGender: "pria" | "wanita" | "tidak jelas";
  perceivedAgeRange: string;
  perceivedAccent: string;
  matchScore: number;
  notes: string;
  evaluationModel?: string;
}

export interface AutoDiagnosticAudioClip {
  label: string;
  audioUrl: string;
  durationSec: number;
  model: string;
  wps?: number;
}

export interface AutoDiagnosticRow {
  id: string;
  category: "style" | "tag" | "voice";
  title: string;
  passed: boolean;
  explanation: string;
  transcript: string;
  evaluatorNotes: string;
  scoreLabel?: string;
  ttsModel: string;
  clips: AutoDiagnosticAudioClip[];
}

