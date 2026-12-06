import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActorBankTab } from "./components/ActorBankTab";
import { ResultsTab } from "./components/ResultsTab";
import { ScriptEditorTab } from "./components/ScriptEditorTab";
import { TopBar } from "./components/TopBar";
import { TutorialTooltip } from "./components/TutorialTooltip";
import { VoiceCloneTab } from "./components/VoiceCloneTab";
import {
  ACCENT_OPTIONS,
  AGE_OPTIONS,
  DEFAULT_ACTOR_PRESETS,
  EMOTION_OPTIONS,
  GEMINI_VOICES,
  PRESET_VOICE_DESIGN_SPECS,
  SAMPLE_DIALOGUE_SCRIPT,
  SCENE_PRESETS,
} from "./data/presets";
import { registerAccessCodePromptHandler } from "./services/apiClient";
import {
  TtsApiError,
  clearChunkCacheForLine,
  generateDialogueLineAudio,
  generateVoicePreviewAudio,
} from "./services/ttsClient";
import { deleteGoogleVoice, designVoice } from "./services/voiceCloneModule";
import type {
  ActorProfile,
  DialogueLine,
  MainTabId,
  MixedResult,
  PresetUpgradeProgress,
  PresetUpgradeSummary,
} from "./types/studio";
import { mixDialogueLinesWithOverlap } from "./utils/audioEngine";
import {
  computeLineCacheKey,
  isLineStale,
  normalizeSpeakerKey,
  parseRawScriptToLines,
} from "./utils/promptBuilder";

const STORAGE_ACTORS_KEY = "rss_bank_aktor_v1";
const STORAGE_VOICE_NOTES_KEY = "rss_voice_notes_v1";
const STORAGE_SCRIPT_KEY = "rss_naskah_v1";
const STORAGE_TUTORIAL_KEY = "rss_tutorial_seen_v1";

const VALID_VOICE_SET = new Set<string>(GEMINI_VOICES);
const VALID_AGE_SET = new Set<string>(AGE_OPTIONS.map((o) => o.value));
const VALID_ACCENT_SET = new Set<string>(ACCENT_OPTIONS.map((o) => o.value));
const VALID_EMOTION_SET = new Set<string>(EMOTION_OPTIONS.map((o) => o.id));

const VALID_VOICE_ID_REGEX = /^[A-Za-z0-9_\-.:+=\/]{3,8000}$/;

function isPermissionOrQuotaError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes("tier 1") ||
    lower.includes("401") ||
    lower.includes("403") ||
    lower.includes("429") ||
    lower.includes("kuota") ||
    lower.includes("batas laju") ||
    lower.includes("permission_denied") ||
    lower.includes("access_denied") ||
    lower.includes("kode akses") ||
    lower.includes("izin") ||
    lower.includes("gemini_api_key")
  );
}

function isValidActorProfile(item: unknown): item is ActorProfile {
  if (!item || typeof item !== "object") return false;
  const a = item as Record<string, unknown>;
  const voiceSource = a.voiceSource;
  if (
    voiceSource !== undefined &&
    voiceSource !== "gemini" &&
    voiceSource !== "replicated-gemini" &&
    voiceSource !== "designed-gemini"
  ) {
    return false;
  }

  const isCustomVoice =
    voiceSource === "replicated-gemini" || voiceSource === "designed-gemini";
  if (
    typeof a.id !== "string" ||
    !a.id.trim() ||
    typeof a.name !== "string" ||
    !a.name.trim() ||
    typeof a.baseVoice !== "string" ||
    (!isCustomVoice &&
      !VALID_VOICE_SET.has(a.baseVoice) &&
      !VALID_VOICE_ID_REGEX.test(a.baseVoice)) ||
    (isCustomVoice &&
      (typeof a.clonedVoiceId !== "string" || !a.clonedVoiceId.trim())) ||
    typeof a.age !== "string" ||
    !VALID_AGE_SET.has(a.age) ||
    typeof a.accent !== "string" ||
    !VALID_ACCENT_SET.has(a.accent)
  ) {
    return false;
  }
  const t = a.traits as Record<string, unknown> | undefined;
  if (!t || typeof t !== "object") return false;
  const traitNums = [t.weight, t.rasp, t.pace, t.emotionRange];
  if (
    traitNums.some(
      (n) => typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100
    )
  ) {
    return false;
  }
  return true;
}

function loadInitialActors(): ActorProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_ACTORS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const migrated = parsed.map((item) => {
          if (item && typeof item === "object") {
            const rec = item as Record<string, unknown>;
            if (rec.voiceSource === "cloned-gemini") {
              return { ...rec, voiceSource: "gemini" };
            }
          }
          return item;
        });
        const valid = migrated.filter(isValidActorProfile);
        if (valid.length > 0) {
          return valid;
        }
      }
    }
  } catch {
    // Abaikan jika storage korup
  }
  return DEFAULT_ACTOR_PRESETS;
}

function loadInitialVoiceNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_VOICE_NOTES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, string>;
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // Abaikan jika storage korup
  }
  return {};
}

function createEmptyLine(): DialogueLine {
  const defaultScene = SCENE_PRESETS[0];
  return {
    id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    speakerName: "Narator",
    rawText: "",
    sceneId: defaultScene.id,
    customStyleText: defaultScene.styleEn,
    emotion: "netral",
    emotionIntensity: 50,
    overlapMs: 0,
    status: "idle",
  };
}

function createSampleLines(): DialogueLine[] {
  const base = parseRawScriptToLines(SAMPLE_DIALOGUE_SCRIPT, []);
  return base.map((line, idx) => {
    if (idx === 1) {
      return {
        ...line,
        emotion: "lembut",
        emotionIntensity: 45,
        overlapMs: 150,
      };
    }
    if (idx === 2) {
      return {
        ...line,
        emotion: "senang",
        emotionIntensity: 65,
        overlapMs: 250,
      };
    }
    if (idx === 3) {
      const overlapScene =
        SCENE_PRESETS.find((s) => s.id === "overlap-speech") ??
        SCENE_PRESETS[0];
      return {
        ...line,
        sceneId: overlapScene.id,
        customStyleText: overlapScene.styleEn,
        emotion: "marah",
        emotionIntensity: 75,
        overlapMs: 450,
      };
    }
    return line;
  });
}

function normalizeSpeakerMap(
  rawMap: Record<string, string>
): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawMap)) {
    const normKey = normalizeSpeakerKey(k);
    if (normKey && typeof v === "string" && v.trim()) {
      normalized[normKey] = v;
    }
  }
  return normalized;
}

const DEFAULT_SPEAKER_MAP: Record<string, string> = {
  "pak budi": "preset-bapak-warung",
  "bu ratna": "preset-ibu-kos",
  raka: "preset-abang-ojol",
  narator: "preset-penyiar-radio",
};

interface SavedScriptPayload {
  lines?: unknown[];
  speakerActorMap?: Record<string, string>;
}

function loadInitialScriptState(): {
  lines: DialogueLine[];
  speakerActorMap: Record<string, string>;
} {
  try {
    const raw = localStorage.getItem(STORAGE_SCRIPT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedScriptPayload;
      const restoredLines: DialogueLine[] = Array.isArray(parsed.lines)
        ? parsed.lines
            .filter(
              (item): item is Record<string, unknown> =>
                Boolean(item) && typeof item === "object"
            )
            .map((item, idx) => {
              const sceneId =
                typeof item.sceneId === "string"
                  ? item.sceneId
                  : SCENE_PRESETS[0].id;
              const scenePreset =
                SCENE_PRESETS.find((s) => s.id === sceneId) ?? SCENE_PRESETS[0];
              return {
                id:
                  typeof item.id === "string" && item.id
                    ? item.id
                    : `line-${Date.now()}-${idx}`,
                speakerName:
                  typeof item.speakerName === "string" && item.speakerName.trim()
                    ? item.speakerName
                    : "Narator",
                rawText: typeof item.rawText === "string" ? item.rawText : "",
                sceneId: scenePreset.id,
                customStyleText:
                  typeof item.customStyleText === "string"
                    ? item.customStyleText
                    : scenePreset.styleEn,
                emotion:
                  typeof item.emotion === "string" &&
                  VALID_EMOTION_SET.has(item.emotion)
                    ? (item.emotion as DialogueLine["emotion"])
                    : "netral",
                emotionIntensity:
                  typeof item.emotionIntensity === "number"
                    ? Math.min(100, Math.max(0, item.emotionIntensity))
                    : 50,
                overlapMs:
                  typeof item.overlapMs === "number"
                    ? Math.min(1500, Math.max(-1500, item.overlapMs))
                    : idx === 0
                    ? 0
                    : -200,
                status: "idle",
              };
            })
        : [];

      const restoredMap =
        parsed.speakerActorMap && typeof parsed.speakerActorMap === "object"
          ? normalizeSpeakerMap(parsed.speakerActorMap)
          : { ...DEFAULT_SPEAKER_MAP };

      if (restoredLines.length > 0) {
        const usedKeys = new Set(
          restoredLines
            .map((l) => normalizeSpeakerKey(l.speakerName))
            .filter(Boolean)
        );
        const filteredMap: Record<string, string> = {};
        for (const [k, v] of Object.entries(restoredMap)) {
          if (usedKeys.has(k) || k in DEFAULT_SPEAKER_MAP) {
            filteredMap[k] = v;
          }
        }
        return {
          lines: restoredLines,
          speakerActorMap: filteredMap,
        };
      }
    }
  } catch {
    // Abaikan jika localStorage korup
  }

  return {
    lines: [createEmptyLine()],
    speakerActorMap: { ...DEFAULT_SPEAKER_MAP },
  };
}

function revokeLineUrl(url?: string) {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export default function App() {
  const [initialScript] = useState(() => loadInitialScriptState());

  const [activeTab, setActiveTab] = useState<MainTabId>("editor");
  const [actors, setActors] = useState<ActorProfile[]>(loadInitialActors);
  const [voiceNotes, setVoiceNotes] = useState<Record<string, string>>(
    loadInitialVoiceNotes
  );

  const [lines, setLines] = useState<DialogueLine[]>(initialScript.lines);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(
    initialScript.lines[0]?.id ?? null
  );
  const [speakerActorMap, setSpeakerActorMap] = useState<
    Record<string, string>
  >(initialScript.speakerActorMap);
  const [autoAssignedSpeakers, setAutoAssignedSpeakers] = useState<Set<string>>(
    () => new Set()
  );
  const [normalizeVolume, setNormalizeVolume] = useState<boolean>(true);
  const [pendingAutoPlayLineId, setPendingAutoPlayLineId] = useState<
    string | null
  >(null);
  const [deletedUndoBanner, setDeletedUndoBanner] = useState<{
    lineNumber: number;
  } | null>(null);
  const [pendingRenameAll, setPendingRenameAll] = useState<{
    oldName: string;
    newName: string;
    otherCount: number;
  } | null>(null);

  // Tutorial Tooltip state (muncul otomatis saat kunjungan pertama)
  const [tutorialOpen, setTutorialOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_TUTORIAL_KEY) !== "true";
    } catch {
      return true;
    }
  });
  const [tutorialStep, setTutorialStep] = useState(0);

  // Delete Custom Voice Modal state
  const [pendingDeleteActor, setPendingDeleteActor] = useState<{
    actor: ActorProfile;
    deleteFromGoogle: boolean;
    isDeleting: boolean;
    error: string | null;
  } | null>(null);

  // Access Code Modal state
  const [accessCodePromptOpen, setAccessCodePromptOpen] = useState(false);
  const [accessCodeDraft, setAccessCodeDraft] = useState("");
  const [accessCodeError, setAccessCodeError] = useState<string | null>(null);
  const accessCodeResolverRef = useRef<((code: string | null) => void) | null>(
    null
  );

  // Generation & Mixing state
  const [isGeneratingAll, setIsGeneratingAll] = useState(false);
  const [generationProgress, setGenerationProgress] = useState("");
  const [topBarProgress, setTopBarProgress] = useState("");
  const [batchSummary, setBatchSummary] = useState<{
    type: "success" | "partial" | "error";
    text: string;
  } | null>(null);
  const [mixedResult, setMixedResult] = useState<MixedResult | null>(null);
  const [isMixing, setIsMixing] = useState(false);
  const [mixError, setMixError] = useState<string | null>(null);

  // Cache contoh 30 suara Bank Aktor agar tidak di-generate ulang saat ganti tab
  const [voicePreviewUrls, setVoicePreviewUrls] = useState<
    Record<string, string>
  >({});
  const [previewLoadingVoice, setPreviewLoadingVoice] = useState<string | null>(
    null
  );
  const [voicePreviewErrors, setVoicePreviewErrors] = useState<
    Record<string, string>
  >({});
  const [isClonePreviewRunning, setIsClonePreviewRunning] = useState(false);

  // Batch Upgrade 7 Preset Roles State (disimpan di App agar tetap berjalan saat pindah tab)
  const [isUpgradingPresets, setIsUpgradingPresets] = useState(false);
  const [presetUpgradeProgress, setPresetUpgradeProgress] =
    useState<PresetUpgradeProgress | null>(null);
  const [presetUpgradeSummary, setPresetUpgradeSummary] =
    useState<PresetUpgradeSummary | null>(null);

  const actorsRef = useRef(actors);
  actorsRef.current = actors;

  const isUpgradingPresetsRef = useRef(false);
  const stopUpgradeRef = useRef(false);

  const linesRef = useRef(lines);
  linesRef.current = lines;

  const voicePreviewUrlsRef = useRef(voicePreviewUrls);
  voicePreviewUrlsRef.current = voicePreviewUrls;

  const mixedResultRef = useRef(mixedResult);
  mixedResultRef.current = mixedResult;

  const autoPlayAttemptedIdRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastMixSignatureRef = useRef<string>("");
  const pendingDeleteRef = useRef<{
    line: DialogueLine;
    index: number;
    audioUrlToRevoke?: string;
    timerId: ReturnType<typeof setTimeout>;
  } | null>(null);

  useLayoutEffect(() => {
    registerAccessCodePromptHandler(({ rejected }) => {
      return new Promise<string | null>((resolve) => {
        accessCodeResolverRef.current = resolve;
        setAccessCodeDraft("");
        setAccessCodeError(
          rejected ? "Kode akses salah, coba lagi." : null
        );
        setAccessCodePromptOpen(true);
      });
    });
    return () => {
      registerAccessCodePromptHandler(null);
      if (accessCodeResolverRef.current) {
        accessCodeResolverRef.current(null);
        accessCodeResolverRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pendingDeleteRef.current) {
        clearTimeout(pendingDeleteRef.current.timerId);
        revokeLineUrl(pendingDeleteRef.current.audioUrlToRevoke);
        pendingDeleteRef.current = null;
      }
      for (const line of linesRef.current) {
        revokeLineUrl(line.audioUrl);
      }
      for (const url of Object.values(voicePreviewUrlsRef.current)) {
        revokeLineUrl(url);
      }
      if (mixedResultRef.current?.audioUrl) {
        revokeLineUrl(mixedResultRef.current.audioUrl);
      }
    };
  }, []);

  // Simpan Bank Aktor & catatan suara ke localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ACTORS_KEY, JSON.stringify(actors));
    } catch {
      // Abaikan jika kuota storage penuh
    }
  }, [actors]);

  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_VOICE_NOTES_KEY,
        JSON.stringify(voiceNotes)
      );
    } catch {
      // Abaikan
    }
  }, [voiceNotes]);

  // Simpan naskah (tanpa kolom audio) & pemetaan pembicara dengan jeda 500 ms
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const cleanLines = lines.map((l) => ({
          id: l.id,
          speakerName: l.speakerName,
          rawText: l.rawText,
          sceneId: l.sceneId,
          customStyleText: l.customStyleText,
          emotion: l.emotion,
          emotionIntensity: l.emotionIntensity,
          overlapMs: l.overlapMs,
        }));
        localStorage.setItem(
          STORAGE_SCRIPT_KEY,
          JSON.stringify({
            lines: cleanLines,
            speakerActorMap,
          })
        );
      } catch {
        // Abaikan jika kuota storage penuh
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [lines, speakerActorMap]);

  // Pastikan setiap pembicara yang belum terpetakan otomatis mendapat aktor yang belum dipakai pembicara lain
  useEffect(() => {
    const speakerKeys: string[] = [];
    for (const line of lines) {
      const key = normalizeSpeakerKey(line.speakerName);
      if (key && !speakerKeys.includes(key)) {
        speakerKeys.push(key);
      }
    }

    const validActorIds = new Set(actors.map((a) => a.id));
    let changed = false;
    const nextMap = { ...speakerActorMap };

    // Kumpulkan aktor yang sudah terpakai oleh pembicara aktif
    const usedActorIds = new Set<string>();
    for (const key of speakerKeys) {
      const assigned = nextMap[key];
      if (assigned && validActorIds.has(assigned)) {
        usedActorIds.add(assigned);
      }
    }

    // Urutan kandidat: aktor bawaan (isPreset) yang belum dipakai dulu, baru aktor lain
    const orderedCandidates = [
      ...actors.filter((a) => a.isPreset),
      ...actors.filter((a) => !a.isPreset),
    ];

    const newlyAutoAssigned: string[] = [];
    for (const key of speakerKeys) {
      const existing = nextMap[key];
      if (!existing || !validActorIds.has(existing)) {
        const unusedActor =
          orderedCandidates.find((a) => !usedActorIds.has(a.id)) ??
          orderedCandidates[0];
        if (unusedActor) {
          nextMap[key] = unusedActor.id;
          usedActorIds.add(unusedActor.id);
          newlyAutoAssigned.push(key);
          changed = true;
        }
      }
    }

    if (changed) {
      setSpeakerActorMap(nextMap);
      if (newlyAutoAssigned.length > 0) {
        setAutoAssignedSpeakers((prev) => {
          const next = new Set(prev);
          for (const k of newlyAutoAssigned) {
            next.add(k);
          }
          return next;
        });
      }
    }
  }, [lines, actors, speakerActorMap]);

  // Pastikan setiap pembicara terpetakan ke aktor yang valid
  const resolveActorForLine = useCallback(
    (speakerName: string): ActorProfile => {
      const key = normalizeSpeakerKey(speakerName);
      const mappedId = speakerActorMap[key];
      return actors.find((a) => a.id === mappedId) ?? actors[0];
    },
    [actors, speakerActorMap]
  );

  const computeReadySignature = useCallback(
    (currentLines: DialogueLine[]): string => {
      const linesSig = currentLines
        .map((line, idx) => ({ line, idx }))
        .filter(({ line }) => {
          const actor = resolveActorForLine(line.speakerName);
          return (
            line.status === "done" &&
            Boolean(line.audioWavBytes) &&
            !isLineStale(line, actor)
          );
        })
        .map(
          ({ line, idx }) =>
            `${idx}:${line.id}:${line.cacheKey ?? ""}:${line.overlapMs}`
        )
        .join("|");
      return `${normalizeVolume ? "norm1" : "norm0"}::${linesSig}`;
    },
    [resolveActorForLine, normalizeVolume]
  );

  const runMix = useCallback(
    async (currentLines: DialogueLine[], force = false) => {
      const readyEntries = currentLines
        .map((line, idx) => ({ line, lineNumber: idx + 1 }))
        .filter(({ line }) => {
          const actor = resolveActorForLine(line.speakerName);
          return (
            line.status === "done" &&
            Boolean(line.audioWavBytes) &&
            !isLineStale(line, actor)
          );
        });

      if (readyEntries.length === 0) {
        lastMixSignatureRef.current = "";
        if (mixedResultRef.current?.audioUrl) {
          revokeLineUrl(mixedResultRef.current.audioUrl);
        }
        mixedResultRef.current = null;
        setMixedResult(null);
        return;
      }

      const signature = computeReadySignature(currentLines);
      if (!force && signature && signature === lastMixSignatureRef.current) {
        return;
      }

      setIsMixing(true);
      setMixError(null);
      try {
        const mixed = await mixDialogueLinesWithOverlap(readyEntries, {
          normalizeVolume,
        });
        lastMixSignatureRef.current = signature;
        if (
          mixedResultRef.current?.audioUrl &&
          mixedResultRef.current.audioUrl !== mixed.audioUrl
        ) {
          revokeLineUrl(mixedResultRef.current.audioUrl);
        }
        mixedResultRef.current = mixed;
        setMixedResult(mixed);
      } catch (err) {
        setMixError(
          err instanceof Error
            ? err.message
            : "Gagal menggabungkan audio di browser."
        );
      } finally {
        setIsMixing(false);
      }
    },
    [computeReadySignature, resolveActorForLine, normalizeVolume]
  );

  // Saat buka tab Hasil atau toggle normalisasi volume, gabungkan hanya jika tanda tangan berubah
  useEffect(() => {
    if (activeTab === "results") {
      void runMix(linesRef.current, false);
    }
  }, [activeTab, runMix]);

  const handleCloseTutorial = () => {
    setTutorialOpen(false);
    try {
      localStorage.setItem(STORAGE_TUTORIAL_KEY, "true");
    } catch {
      // Abaikan
    }
  };

  const handleLoadSampleScript = () => {
    for (const line of linesRef.current) {
      revokeLineUrl(line.audioUrl);
    }
    const sample = createSampleLines();
    setLines(sample);
    setSelectedLineId(sample[0]?.id ?? null);
    setSpeakerActorMap((prev) => ({
      ...prev,
      [normalizeSpeakerKey("Pak Budi")]:
        actors.find((a) => a.id === "preset-bapak-warung")?.id ?? actors[0].id,
      [normalizeSpeakerKey("Bu Ratna")]:
        actors.find((a) => a.id === "preset-ibu-kos")?.id ?? actors[0].id,
      [normalizeSpeakerKey("Raka")]:
        actors.find((a) => a.id === "preset-abang-ojol")?.id ?? actors[0].id,
    }));
    lastMixSignatureRef.current = "";
    if (mixedResultRef.current?.audioUrl) {
      revokeLineUrl(mixedResultRef.current.audioUrl);
    }
    mixedResultRef.current = null;
    setMixedResult(null);
    setPendingRenameAll(null);
    setBatchSummary(null);
  };

  const handleUpdateLine = (lineId: string, patch: Partial<DialogueLine>) => {
    setLines((prev) =>
      prev.map((item) => (item.id === lineId ? { ...item, ...patch } : item))
    );
  };

  const handleCommitSpeakerRename = (
    lineId: string,
    oldSpeakerName: string,
    newSpeakerName: string
  ) => {
    setPendingRenameAll(null);
    const trimmedNew = newSpeakerName.trim() || "Narator";
    const oldKey = normalizeSpeakerKey(oldSpeakerName);
    const newKey = normalizeSpeakerKey(trimmedNew);
    handleUpdateLine(lineId, { speakerName: trimmedNew });

    if (oldKey && newKey && oldKey !== newKey) {
      const prevActorId = speakerActorMap[oldKey];
      if (!speakerActorMap[newKey] && prevActorId) {
        setSpeakerActorMap((prev) => {
          if (prev[newKey] || !prev[oldKey]) return prev;
          return { ...prev, [newKey]: prev[oldKey] };
        });
        if (autoAssignedSpeakers.has(oldKey)) {
          setAutoAssignedSpeakers((prev) => {
            const next = new Set(prev);
            next.add(newKey);
            return next;
          });
        }
      }
    }

    if (oldKey) {
      const otherCount = linesRef.current.filter(
        (l) =>
          l.id !== lineId &&
          normalizeSpeakerKey(l.speakerName) === oldKey &&
          l.speakerName.trim() !== trimmedNew
      ).length;
      if (otherCount > 0) {
        setPendingRenameAll({
          oldName: oldSpeakerName.trim() || oldSpeakerName,
          newName: trimmedNew,
          otherCount,
        });
      }
    }
  };

  const handleConfirmRenameAll = () => {
    if (!pendingRenameAll) return;
    const oldKey = normalizeSpeakerKey(pendingRenameAll.oldName);
    const newName = pendingRenameAll.newName;
    const newKey = normalizeSpeakerKey(newName);

    if (oldKey) {
      setLines((prev) =>
        prev.map((item) =>
          normalizeSpeakerKey(item.speakerName) === oldKey
            ? { ...item, speakerName: newName }
            : item
        )
      );
      if (newKey && oldKey !== newKey) {
        setSpeakerActorMap((prev) => {
          const next = { ...prev };
          if (!next[newKey] && next[oldKey]) {
            next[newKey] = next[oldKey];
          }
          delete next[oldKey];
          return next;
        });
        setAutoAssignedSpeakers((prev) => {
          if (!prev.has(oldKey)) return prev;
          const next = new Set(prev);
          next.delete(oldKey);
          if (!speakerActorMap[newKey]) {
            next.add(newKey);
          }
          return next;
        });
      }
    }
    setPendingRenameAll(null);
  };

  const handleAddLine = () => {
    const next = createEmptyLine();
    next.overlapMs = linesRef.current.length === 0 ? 0 : -200;
    setLines((prev) => [...prev, next]);
    setSelectedLineId(next.id);
  };

  const handleDeleteLine = (lineId: string) => {
    const targetIndex = linesRef.current.findIndex((l) => l.id === lineId);
    if (targetIndex < 0) return;
    const target = linesRef.current[targetIndex];

    if (pendingDeleteRef.current) {
      clearTimeout(pendingDeleteRef.current.timerId);
      revokeLineUrl(pendingDeleteRef.current.audioUrlToRevoke);
      pendingDeleteRef.current = null;
    }

    const strippedLine: DialogueLine = {
      ...target,
      status: "idle",
      audioWavBytes: undefined,
      audioUrl: undefined,
      durationSec: undefined,
      cacheKey: undefined,
      chunksUsed: undefined,
      ttsModel: undefined,
      errorMessage: undefined,
    };

    const timerId = setTimeout(() => {
      if (pendingDeleteRef.current) {
        revokeLineUrl(pendingDeleteRef.current.audioUrlToRevoke);
        pendingDeleteRef.current = null;
      }
      setDeletedUndoBanner(null);
    }, 6000);

    pendingDeleteRef.current = {
      line: strippedLine,
      index: targetIndex,
      audioUrlToRevoke: target.audioUrl,
      timerId,
    };
    setDeletedUndoBanner({ lineNumber: targetIndex + 1 });

    const filtered = linesRef.current.filter((l) => l.id !== lineId);
    setLines(filtered);
    if (selectedLineId === lineId) {
      setSelectedLineId(filtered[0]?.id ?? null);
    }
  };

  const handleUndoDeleteLine = () => {
    const pending = pendingDeleteRef.current;
    if (!pending) return;
    clearTimeout(pending.timerId);
    revokeLineUrl(pending.audioUrlToRevoke);
    pendingDeleteRef.current = null;
    setDeletedUndoBanner(null);

    setLines((prev) => {
      const next = [...prev];
      const insertAt = Math.min(pending.index, next.length);
      next.splice(insertAt, 0, pending.line);
      return next;
    });
    setSelectedLineId(pending.line.id);
  };

  const handleReplaceAllLines = (nextLines: DialogueLine[]) => {
    const nextAudioUrls = new Set(
      nextLines.map((l) => l.audioUrl).filter(Boolean)
    );
    for (const old of linesRef.current) {
      if (old.audioUrl && !nextAudioUrls.has(old.audioUrl)) {
        revokeLineUrl(old.audioUrl);
      }
    }
    setLines(nextLines);
  };

  const handleSaveActor = (actor: ActorProfile) => {
    setActors((prev) => {
      const exists = prev.some((a) => a.id === actor.id);
      if (exists) {
        return prev.map((a) => (a.id === actor.id ? actor : a));
      }
      return [actor, ...prev];
    });
  };

  const handleUseClonedActorInEditor = (actor: ActorProfile) => {
    handleSaveActor(actor);
    const targetLine =
      linesRef.current.find((l) => l.id === selectedLineId) ??
      linesRef.current[0];
    if (targetLine) {
      const key = normalizeSpeakerKey(targetLine.speakerName);
      if (key) {
        setSpeakerActorMap((prev) => ({
          ...prev,
          [key]: actor.id,
        }));
        setAutoAssignedSpeakers((prev) => {
          if (!prev.has(key)) return prev;
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    }
    setActiveTab("editor");
  };

  const handleDeleteActor = (actorId: string) => {
    if (actors.length <= 1) return;
    const target = actors.find((a) => a.id === actorId);
    if (!target) return;

    if (
      (target.voiceSource === "replicated-gemini" ||
        target.voiceSource === "designed-gemini") &&
      target.clonedVoiceId
    ) {
      setPendingDeleteActor({
        actor: target,
        deleteFromGoogle: true,
        isDeleting: false,
        error: null,
      });
      return;
    }

    setActors((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((a) => a.id !== actorId);
    });
  };

  const handleConfirmDeleteCustomActor = async () => {
    if (!pendingDeleteActor || pendingDeleteActor.isDeleting) return;
    const { actor, deleteFromGoogle } = pendingDeleteActor;

    if (deleteFromGoogle && actor.clonedVoiceId) {
      setPendingDeleteActor((prev) =>
        prev ? { ...prev, isDeleting: true, error: null } : prev
      );
      try {
        await deleteGoogleVoice(actor.clonedVoiceId);
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : "Gagal menghapus model suara dari akun Google.";
        if (!msg.toLowerCase().includes("tidak ditemukan")) {
          setPendingDeleteActor((prev) =>
            prev ? { ...prev, isDeleting: false, error: msg } : prev
          );
          return;
        }
      }
    }

    setActors((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((a) => a.id !== actor.id);
    });
    setPendingDeleteActor(null);
  };

  const handleRenameActor = (actorId: string, newName: string) => {
    setActors((prev) =>
      prev.map((a) => (a.id === actorId ? { ...a, name: newName } : a))
    );
  };

  const handleRestorePresets = (): number => {
    const existingKeys = new Set(
      actors.map((a) => a.presetKey || a.id)
    );
    const missing = DEFAULT_ACTOR_PRESETS.filter(
      (p) => !existingKeys.has(p.presetKey || p.id) && !existingKeys.has(p.id)
    );
    if (missing.length > 0) {
      setActors((prev) => [...prev, ...missing]);
    }
    return missing.length;
  };

  const handleStopUpgradePresets = () => {
    stopUpgradeRef.current = true;
  };

  const handleUpgradePresets = async () => {
    if (isUpgradingPresetsRef.current) return;

    const currentActors = actorsRef.current;
    const targets = PRESET_VOICE_DESIGN_SPECS.flatMap((spec) => {
      const actor = currentActors.find(
        (a) => a.presetKey === spec.presetKey || a.id === spec.presetId
      );
      if (!actor || (actor.voiceSource && actor.voiceSource !== "gemini")) {
        return [];
      }
      return [{ spec, actor }];
    });

    if (targets.length === 0) return;

    stopUpgradeRef.current = false;
    isUpgradingPresetsRef.current = true;
    setIsUpgradingPresets(true);
    setPresetUpgradeSummary(null);

    const succeeded: string[] = [];
    const failed: Array<{ name: string; reason: string }> = [];
    let stoppedEarlyReason: string | undefined;
    let stoppedByUser = false;

    try {
      for (let i = 0; i < targets.length; i++) {
        if (stopUpgradeRef.current) {
          stoppedByUser = true;
          break;
        }
        const { spec, actor } = targets[i];
        setPresetUpgradeProgress({
          current: i + 1,
          total: targets.length,
          currentName: actor.name,
        });

        try {
          const res = await designVoice({
            displayName: actor.name,
            description: spec.description,
            gender: spec.gender,
            languageCode: "id-ID",
          });

          handleSaveActor({
            ...actor,
            id: actor.id,
            presetKey: actor.presetKey ?? spec.presetKey,
            isPreset: actor.isPreset ?? true,
            gender: spec.gender,
            voiceSource: "designed-gemini",
            clonedVoiceId: res.voiceId,
            cloneProvider: "Gemini Voice Design",
            cloneSampleSummary: spec.description,
          });
          succeeded.push(actor.name);
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : "Gagal membuat suara desain.";
          failed.push({ name: actor.name, reason: msg });

          if (isPermissionOrQuotaError(msg)) {
            stoppedEarlyReason = msg;
            for (let j = i + 1; j < targets.length; j++) {
              failed.push({
                name: targets[j].actor.name,
                reason: "Dihentikan otomatis (tetap memakai suara bawaan).",
              });
            }
            break;
          }
        }
      }

      setPresetUpgradeSummary({
        succeeded,
        failed,
        stoppedEarlyReason,
        ...(stoppedByUser ? { stoppedByUser: true } : {}),
      });
    } finally {
      stopUpgradeRef.current = false;
      isUpgradingPresetsRef.current = false;
      setIsUpgradingPresets(false);
      setPresetUpgradeProgress(null);
    }
  };

  const generateSingleLineInternal = async (
    line: DialogueLine,
    options?: {
      onChunkProgress?: (chunkIdx: number, totalChunks: number) => void;
      signal?: AbortSignal;
      forceRegenerate?: boolean;
      onStatusMessage?: (msg: string) => void;
    }
  ): Promise<{
    outcome: "done" | "error" | "aborted";
    errorCode?: string;
    resultPatch?: Partial<DialogueLine>;
  }> => {
    const { onChunkProgress, signal, forceRegenerate = false, onStatusMessage } =
      options ?? {};
    const actor = resolveActorForLine(line.speakerName);
    const cacheKey = computeLineCacheKey(line, actor);

    if (forceRegenerate) {
      clearChunkCacheForLine(line, actor);
    } else if (
      line.status === "done" &&
      line.audioWavBytes &&
      line.audioUrl &&
      line.cacheKey === cacheKey
    ) {
      // Pakai cache jika konten, aktor, adegan, dan emosi tidak berubah
      return { outcome: "done" };
    }

    handleUpdateLine(line.id, { status: "generating", errorMessage: undefined });

    const MAX_RATE_LIMIT_RETRIES = 2;

    for (let rateAttempt = 0; rateAttempt <= MAX_RATE_LIMIT_RETRIES; rateAttempt++) {
      try {
        const res = await generateDialogueLineAudio(
          line,
          actor,
          onChunkProgress,
          signal
        );

        // Lepas audioUrl lama bila ada
        const currentLineState = linesRef.current.find((l) => l.id === line.id);
        if (currentLineState?.audioUrl && currentLineState.audioUrl !== res.audioUrl) {
          revokeLineUrl(currentLineState.audioUrl);
        }

        // Hanya perbarui kolom hasil agar ketikan pengguna selama proses tidak tertimpa
        const resultPatch: Partial<DialogueLine> = {
          status: "done",
          errorMessage: undefined,
          audioWavBytes: res.wavBytes,
          audioUrl: res.audioUrl,
          durationSec: res.durationSec,
          cacheKey,
          chunksUsed: res.chunksUsed,
          sampleRate: res.sampleRate,
          mimeType: res.mimeType,
          ttsModel: res.model,
        };
        handleUpdateLine(line.id, resultPatch);
        return { outcome: "done", resultPatch };
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          const current = linesRef.current.find((l) => l.id === line.id);
          const hasPreviousAudio = Boolean(
            current?.audioWavBytes && current?.audioUrl
          );
          handleUpdateLine(line.id, {
            status: hasPreviousAudio ? "done" : "idle",
            errorMessage: undefined,
          });
          return { outcome: "aborted" };
        }

        const code = err instanceof TtsApiError ? err.code : undefined;

        if (code === "RATE_LIMIT" && rateAttempt < MAX_RATE_LIMIT_RETRIES) {
          const retryAfterSec =
            err instanceof TtsApiError &&
            typeof err.retryAfterSec === "number" &&
            Number.isFinite(err.retryAfterSec) &&
            err.retryAfterSec > 0
              ? err.retryAfterSec
              : 20;
          const waitMs = (retryAfterSec + 2) * 1000;
          onStatusMessage?.("Menunggu batas laju...");
          try {
            await sleepWithAbort(waitMs, signal);
            onStatusMessage?.("Mencoba ulang baris...");
            continue;
          } catch (sleepErr) {
            if (sleepErr instanceof DOMException && sleepErr.name === "AbortError") {
              const current = linesRef.current.find((l) => l.id === line.id);
              const hasPreviousAudio = Boolean(
                current?.audioWavBytes && current?.audioUrl
              );
              handleUpdateLine(line.id, {
                status: hasPreviousAudio ? "done" : "idle",
                errorMessage: undefined,
              });
              return { outcome: "aborted" };
            }
          }
        }

        const msg =
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat menghasilkan suara.";

        handleUpdateLine(line.id, {
          status: "error",
          errorMessage: msg,
        });
        return { outcome: "error", errorCode: code };
      }
    }

    return { outcome: "error" };
  };

  useEffect(() => {
    if (activeTab !== "editor") {
      setPendingRenameAll(null);
    }
  }, [activeTab]);

  useEffect(() => {
    if (!pendingAutoPlayLineId) {
      autoPlayAttemptedIdRef.current = null;
      return;
    }
    if (activeTab !== "editor") {
      setPendingAutoPlayLineId(null);
      return;
    }
    const timerId = setTimeout(() => {
      setPendingAutoPlayLineId(null);
    }, 4000);
    return () => clearTimeout(timerId);
  }, [pendingAutoPlayLineId, activeTab]);

  useEffect(() => {
    if (!pendingAutoPlayLineId || activeTab !== "editor") return;
    if (autoPlayAttemptedIdRef.current === pendingAutoPlayLineId) return;
    const target = lines.find((l) => l.id === pendingAutoPlayLineId);
    if (!target) {
      setPendingAutoPlayLineId(null);
      return;
    }
    const actor = resolveActorForLine(target.speakerName);
    if (target.status === "done" && target.audioUrl && !isLineStale(target, actor)) {
      const audioEl = document.getElementById(
        `line-audio-${pendingAutoPlayLineId}`
      ) as HTMLAudioElement | null;
      if (audioEl) {
        autoPlayAttemptedIdRef.current = pendingAutoPlayLineId;
        audioEl.currentTime = 0;
        void audioEl.play().catch(() => {});
        setPendingAutoPlayLineId(null);
      }
    }
  }, [lines, pendingAutoPlayLineId, activeTab, resolveActorForLine]);

  const isAnyTtsRunning =
    isGeneratingAll ||
    lines.some((l) => l.status === "generating") ||
    previewLoadingVoice !== null ||
    isClonePreviewRunning;

  const handlePreviewSingleLine = async (
    lineId: string,
    forceRegenerate = false
  ) => {
    if (isAnyTtsRunning) return;
    const target = linesRef.current.find((l) => l.id === lineId);
    if (!target || !target.rawText.trim()) return;
    setBatchSummary(null);
    const res = await generateSingleLineInternal(target, {
      forceRegenerate,
    });
    if (res.outcome === "done") {
      autoPlayAttemptedIdRef.current = null;
      setPendingAutoPlayLineId(lineId);
    }
  };

  const handleRegenerateLine = (lineId: string) => {
    void handlePreviewSingleLine(lineId, true);
  };

  const handlePreviewVoice = async (voiceName: string) => {
    if (voicePreviewUrls[voiceName] || isAnyTtsRunning) {
      return;
    }
    setPreviewLoadingVoice(voiceName);
    setVoicePreviewErrors((prev) => {
      const next = { ...prev };
      delete next[voiceName];
      return next;
    });

    try {
      const res = await generateVoicePreviewAudio(voiceName);
      setVoicePreviewUrls((prev) => ({ ...prev, [voiceName]: res.audioUrl }));
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Gagal memutar contoh suara.";
      setVoicePreviewErrors((prev) => ({ ...prev, [voiceName]: message }));
    } finally {
      setPreviewLoadingVoice(null);
    }
  };

  const handleStopGenerateAll = () => {
    abortControllerRef.current?.abort();
  };

  const handleGenerateAll = async () => {
    const validLines = linesRef.current.filter((l) => l.rawText.trim().length > 0);
    if (validLines.length === 0 || isAnyTtsRunning) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsGeneratingAll(true);
    setBatchSummary(null);
    setActiveTab("editor");

    const targetIds = linesRef.current
      .filter((l) => l.rawText.trim().length > 0)
      .map((l) => l.id);
    const totalCount = targetIds.length;
    let successCount = 0;
    let errorCount = 0;
    let consecutiveQuotaErrors = 0;
    let stoppedByQuota = false;
    let stoppedByUser = false;

    try {
      for (let i = 0; i < targetIds.length; i++) {
        if (controller.signal.aborted) {
          stoppedByUser = true;
          break;
        }

        const currentLine = linesRef.current.find((l) => l.id === targetIds[i]);
        if (!currentLine || !currentLine.rawText.trim()) continue;

        const actor = resolveActorForLine(currentLine.speakerName);
        const cacheKey = computeLineCacheKey(currentLine, actor);

        if (
          currentLine.status === "done" &&
          currentLine.audioWavBytes &&
          currentLine.cacheKey === cacheKey
        ) {
          successCount++;
          consecutiveQuotaErrors = 0;
          setTopBarProgress(`Baris ${i + 1}/${totalCount}`);
          setGenerationProgress(
            `Baris ${i + 1}/${totalCount} (${currentLine.speakerName}) menggunakan cache hemat kuota...`
          );
          continue;
        }

        setTopBarProgress(`Baris ${i + 1}/${totalCount}`);
        setGenerationProgress(
          `Memproses baris ${i + 1} dari ${totalCount} (${currentLine.speakerName})...`
        );

        const res = await generateSingleLineInternal(currentLine, {
          onChunkProgress: (chunkIdx, totalChunks) => {
            if (totalChunks > 1) {
              setGenerationProgress(
                `Memproses baris ${i + 1}/${totalCount} · bagian ${chunkIdx}/${totalChunks}...`
              );
            }
          },
          signal: controller.signal,
          onStatusMessage: (statusMsg) => {
            setGenerationProgress(
              `Baris ${i + 1}/${totalCount}: ${statusMsg}`
            );
          },
        });

        if (res.outcome === "aborted") {
          stoppedByUser = true;
          break;
        }

        if (res.outcome === "done") {
          successCount++;
          consecutiveQuotaErrors = 0;
        } else {
          errorCount++;
          if (res.errorCode === "QUOTA") {
            consecutiveQuotaErrors++;
            if (consecutiveQuotaErrors >= 3) {
              stoppedByQuota = true;
              break;
            }
          } else {
            consecutiveQuotaErrors = 0;
          }
        }
      }

      if (stoppedByUser) {
        setBatchSummary({
          type: "partial",
          text: `Dihentikan: ${successCount} berhasil.`,
        });
      } else if (stoppedByQuota) {
        setBatchSummary({
          type: "error",
          text: "Kuota Gemini habis atau penuh. Proses dihentikan, tunggu beberapa menit lalu klik Generate Semua lagi; baris yang sudah jadi tidak diulang.",
        });
      } else if (errorCount === 0 && successCount > 0) {
        setBatchSummary({
          type: "success",
          text: `Semua ${successCount} baris berhasil dibuat. Buka tab Hasil untuk menggabungkan, memutar, atau mengunduh WAV.`,
        });
      } else if (errorCount > 0 && successCount > 0) {
        setBatchSummary({
          type: "partial",
          text: `${successCount} baris berhasil, ${errorCount} baris gagal (proses tetap dilanjutkan). Klik "Coba lagi" hanya pada baris yang gagal.`,
        });
      } else if (errorCount > 0) {
        setBatchSummary({
          type: "error",
          text: `Semua ${errorCount} baris gagal diproses. Periksa pesan error lalu klik "Coba lagi" per baris.`,
        });
      }
    } finally {
      abortControllerRef.current = null;
      setIsGeneratingAll(false);
      setGenerationProgress("");
      setTopBarProgress("");
    }
  };

  const readyCount = lines.filter((l) => {
    const actor = resolveActorForLine(l.speakerName);
    return l.status === "done" && Boolean(l.audioWavBytes) && !isLineStale(l, actor);
  }).length;

  return (
    <div className="min-h-screen bg-[#0C0D10] text-[#F3F4F6] pb-24 md:pb-10">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onGenerateAll={handleGenerateAll}
        onStopGenerateAll={handleStopGenerateAll}
        isGeneratingAll={isGeneratingAll}
        progressText={topBarProgress}
        hasLines={lines.some((l) => l.rawText.trim().length > 0)}
        readyCount={readyCount}
      />

      <main className="mx-auto max-w-[1440px] px-4 md:px-6 pt-5 md:pt-6">
        {activeTab === "editor" && (
          <>
            <TutorialTooltip
              isOpen={tutorialOpen}
              stepIndex={tutorialStep}
              onStepChange={setTutorialStep}
              onClose={handleCloseTutorial}
              onLoadSampleAndAdvance={() => {
                handleLoadSampleScript();
                setTutorialStep(1);
              }}
            />

            <ScriptEditorTab
              lines={lines}
              actors={actors}
              speakerActorMap={speakerActorMap}
              autoAssignedSpeakers={autoAssignedSpeakers}
              selectedLineId={selectedLineId}
              onSelectLine={setSelectedLineId}
              onUpdateLine={handleUpdateLine}
              onCommitSpeakerRename={handleCommitSpeakerRename}
              pendingRenameAll={pendingRenameAll}
              onConfirmRenameAll={handleConfirmRenameAll}
              onDismissRenameAll={() => setPendingRenameAll(null)}
              onAddLine={handleAddLine}
              onDeleteLine={handleDeleteLine}
              deletedUndoBanner={deletedUndoBanner}
              onUndoDeleteLine={handleUndoDeleteLine}
              onReplaceAllLines={handleReplaceAllLines}
              onMapSpeakerActor={(speaker, actorId) => {
                const key = normalizeSpeakerKey(speaker);
                setSpeakerActorMap((prev) => ({
                  ...prev,
                  [key]: actorId,
                }));
                setAutoAssignedSpeakers((prev) => {
                  if (!prev.has(key)) return prev;
                  const next = new Set(prev);
                  next.delete(key);
                  return next;
                });
              }}
              onPreviewSingleLine={(lineId) =>
                void handlePreviewSingleLine(lineId, false)
              }
              onRegenerateLine={handleRegenerateLine}
              onLoadSampleScript={handleLoadSampleScript}
              onOpenTutorial={() => {
                setTutorialStep(0);
                setTutorialOpen(true);
              }}
              isGeneratingAll={isGeneratingAll}
              isAnyTtsRunning={isAnyTtsRunning}
              generationProgress={generationProgress}
              batchSummary={batchSummary}
            />
          </>
        )}

        {activeTab === "actors" && (
          <ActorBankTab
            actors={actors}
            voiceNotes={voiceNotes}
            voicePreviewUrls={voicePreviewUrls}
            previewLoadingVoice={previewLoadingVoice}
            voicePreviewErrors={voicePreviewErrors}
            isAnyTtsRunning={isAnyTtsRunning}
            isUpgradingPresets={isUpgradingPresets}
            presetUpgradeProgress={presetUpgradeProgress}
            presetUpgradeSummary={presetUpgradeSummary}
            onUpgradePresets={() => void handleUpgradePresets()}
            onStopUpgradePresets={handleStopUpgradePresets}
            onClearPresetUpgradeSummary={() => setPresetUpgradeSummary(null)}
            onPreviewVoice={handlePreviewVoice}
            onUpdateVoiceNote={(voiceName, note) =>
              setVoiceNotes((prev) => ({ ...prev, [voiceName]: note }))
            }
            onSaveActor={handleSaveActor}
            onDeleteActor={handleDeleteActor}
            onRenameActor={handleRenameActor}
            onRestorePresets={handleRestorePresets}
          />
        )}

        {activeTab === "results" && (
          <ResultsTab
            lines={lines}
            actors={actors}
            resolveActorForLine={resolveActorForLine}
            mixedResult={mixedResult}
            isMixing={isMixing}
            mixError={mixError}
            normalizeVolume={normalizeVolume}
            onToggleNormalizeVolume={setNormalizeVolume}
            onRemix={() => void runMix(linesRef.current, true)}
            onGoToEditor={() => setActiveTab("editor")}
          />
        )}

        {activeTab === "clone" && (
          <VoiceCloneTab
            actors={actors}
            isAnyTtsRunning={isAnyTtsRunning}
            onSaveActor={handleSaveActor}
            onDeleteActor={handleDeleteActor}
            onUseActorInEditor={handleUseClonedActorInEditor}
            onPreviewRunningChange={setIsClonePreviewRunning}
          />
        )}
      </main>

      {pendingDeleteActor && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => {
            if (!pendingDeleteActor.isDeleting) {
              setPendingDeleteActor(null);
            }
          }}
        >
          <div
            className="w-full max-w-md rounded-xl border border-white/[0.1] bg-[#191C23] p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <h3 className="font-display text-base font-semibold text-[#F3F4F6]">
                Hapus Aktor &ldquo;{pendingDeleteActor.actor.name}&rdquo;?
              </h3>
              <p className="text-xs text-[#9CA3AF] mt-1">
                Aktor ini terhubung ke model suara kustom di akun Google ({pendingDeleteActor.actor.clonedVoiceId}).
              </p>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#D1D5DB] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={pendingDeleteActor.deleteFromGoogle}
                disabled={pendingDeleteActor.isDeleting}
                onChange={(e) =>
                  setPendingDeleteActor((prev) =>
                    prev
                      ? { ...prev, deleteFromGoogle: e.target.checked, error: null }
                      : prev
                  )
                }
                className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#0C0D10] accent-[#E5A93C] shrink-0"
              />
              <span>Hapus juga model suaranya dari akun Google</span>
            </label>

            {pendingDeleteActor.error && (
              <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {pendingDeleteActor.error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={pendingDeleteActor.isDeleting}
                onClick={() => setPendingDeleteActor(null)}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-white/[0.12] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.05] disabled:opacity-45"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={pendingDeleteActor.isDeleting}
                onClick={() => void handleConfirmDeleteCustomActor()}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-red-500 text-white text-xs font-semibold hover:bg-red-600 disabled:opacity-45"
              >
                {pendingDeleteActor.isDeleting ? "Menghapus..." : "Hapus Aktor"}
              </button>
            </div>
          </div>
        </div>
      )}

      {accessCodePromptOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="access-code-modal-title"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = accessCodeDraft.trim();
              if (!clean) {
                setAccessCodeError("Masukkan kode akses terlebih dahulu.");
                return;
              }
              setAccessCodePromptOpen(false);
              setAccessCodeDraft("");
              setAccessCodeError(null);
              const resolve = accessCodeResolverRef.current;
              accessCodeResolverRef.current = null;
              resolve?.(clean);
            }}
            className="w-full max-w-sm rounded-xl border border-white/[0.1] bg-[#191C23] p-5 space-y-4 shadow-xl"
          >
            <div>
              <h3
                id="access-code-modal-title"
                className="font-display text-base font-semibold text-[#F3F4F6]"
              >
                Kode Akses Diperlukan
              </h3>
              <p className="text-xs text-[#9CA3AF] mt-1 leading-relaxed">
                Server meminta kode akses untuk memanggil layanan suara. Kode disimpan hanya selama sesi tab ini.
              </p>
            </div>

            <div>
              <label
                htmlFor="app-access-code-input"
                className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
              >
                Kode Akses
              </label>
              <input
                id="app-access-code-input"
                type="password"
                autoFocus
                value={accessCodeDraft}
                onChange={(e) => {
                  setAccessCodeDraft(e.target.value);
                  setAccessCodeError(null);
                }}
                placeholder="Masukkan kode akses..."
                className="w-full min-h-[40px] rounded-lg border border-white/[0.1] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
              />
            </div>

            {accessCodeError && (
              <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
                {accessCodeError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setAccessCodePromptOpen(false);
                  setAccessCodeDraft("");
                  setAccessCodeError(null);
                  const resolve = accessCodeResolverRef.current;
                  accessCodeResolverRef.current = null;
                  resolve?.(null);
                }}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-white/[0.12] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.05]"
              >
                Batal
              </button>
              <button
                type="submit"
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E]"
              >
                Lanjutkan
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
