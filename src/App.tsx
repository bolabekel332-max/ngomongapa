import { useCallback, useEffect, useRef, useState } from "react";
import { ActorBankTab } from "./components/ActorBankTab";
import { ResultsTab } from "./components/ResultsTab";
import { ScriptEditorTab } from "./components/ScriptEditorTab";
import { TopBar } from "./components/TopBar";
import { TutorialTooltip } from "./components/TutorialTooltip";
import { VoiceCloneTab } from "./components/VoiceCloneTab";
import {
  DEFAULT_ACTOR_PRESETS,
  SAMPLE_DIALOGUE_SCRIPT,
  SCENE_PRESETS,
} from "./data/presets";
import {
  generateDialogueLineAudio,
  generateVoicePreviewAudio,
} from "./services/ttsClient";
import type {
  ActorProfile,
  DialogueLine,
  MainTabId,
  MixedResult,
} from "./types/studio";
import { mixDialogueLinesWithOverlap } from "./utils/audioEngine";
import {
  computeLineCacheKey,
  parseRawScriptToLines,
} from "./utils/promptBuilder";

const STORAGE_ACTORS_KEY = "rss_bank_aktor_v1";
const STORAGE_VOICE_NOTES_KEY = "rss_voice_notes_v1";
const STORAGE_TUTORIAL_KEY = "rss_tutorial_seen_v1";

function loadInitialActors(): ActorProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_ACTORS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as ActorProfile[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed;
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
    customSceneText: defaultScene.scenePrompt,
    customDirectorNotes: defaultScene.directorNotes,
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
        customSceneText: overlapScene.scenePrompt,
        customDirectorNotes: overlapScene.directorNotes,
        emotion: "marah",
        emotionIntensity: 75,
        overlapMs: 450,
      };
    }
    return line;
  });
}

export default function App() {
  const [activeTab, setActiveTab] = useState<MainTabId>("editor");
  const [actors, setActors] = useState<ActorProfile[]>(loadInitialActors);
  const [voiceNotes, setVoiceNotes] = useState<Record<string, string>>(
    loadInitialVoiceNotes
  );

  const [lines, setLines] = useState<DialogueLine[]>(() => [createEmptyLine()]);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [speakerActorMap, setSpeakerActorMap] = useState<
    Record<string, string>
  >({
    "Pak Budi": "preset-bapak-warung",
    "Bu Ratna": "preset-ibu-kos",
    Raka: "preset-abang-ojol",
    Narator: "preset-penyiar-radio",
  });

  // Tutorial Tooltip state (muncul otomatis saat kunjungan pertama)
  const [tutorialOpen, setTutorialOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_TUTORIAL_KEY) !== "true";
    } catch {
      return true;
    }
  });
  const [tutorialStep, setTutorialStep] = useState(0);

  // Generation & Mixing state
  const [isGeneratingAll, setIsGeneratingAll] = useState(false);
  const [generationProgress, setGenerationProgress] = useState("");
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

  const linesRef = useRef(lines);
  linesRef.current = lines;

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

  // Pastikan setiap pembicara terpetakan ke aktor yang valid
  const resolveActorForLine = useCallback(
    (speakerName: string): ActorProfile => {
      const mappedId = speakerActorMap[speakerName.trim()];
      return (
        actors.find((a) => a.id === mappedId) ??
        actors[0]
      );
    },
    [actors, speakerActorMap]
  );

  const runMix = useCallback(async (currentLines: DialogueLine[]) => {
    const ready = currentLines.filter(
      (l) => l.status === "done" && l.audioWavBytes
    );
    if (ready.length === 0) {
      setMixedResult(null);
      return;
    }
    setIsMixing(true);
    setMixError(null);
    try {
      const mixed = await mixDialogueLinesWithOverlap(currentLines);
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
  }, []);

  useEffect(() => {
    if (activeTab === "results") {
      const hasReady = linesRef.current.some(
        (l) => l.status === "done" && l.audioWavBytes
      );
      if (hasReady) {
        void runMix(linesRef.current);
      }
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
    const sample = createSampleLines();
    setLines(sample);
    setSelectedLineId(sample[0]?.id ?? null);
    setSpeakerActorMap((prev) => ({
      ...prev,
      "Pak Budi":
        actors.find((a) => a.id === "preset-bapak-warung")?.id ?? actors[0].id,
      "Bu Ratna":
        actors.find((a) => a.id === "preset-ibu-kos")?.id ?? actors[0].id,
      Raka:
        actors.find((a) => a.id === "preset-abang-ojol")?.id ?? actors[0].id,
    }));
    setMixedResult(null);
  };

  const handleUpdateLine = (lineId: string, patch: Partial<DialogueLine>) => {
    setLines((prev) =>
      prev.map((item) => (item.id === lineId ? { ...item, ...patch } : item))
    );
  };

  const handleAddLine = () => {
    const next = createEmptyLine();
    setLines((prev) => [...prev, next]);
    setSelectedLineId(next.id);
  };

  const handleDeleteLine = (lineId: string) => {
    setLines((prev) => {
      const filtered = prev.filter((l) => l.id !== lineId);
      if (selectedLineId === lineId) {
        setSelectedLineId(filtered[0]?.id ?? null);
      }
      return filtered;
    });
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

  const handleDeleteActor = (actorId: string) => {
    setActors((prev) => {
      if (prev.length <= 1) return prev;
      return prev.filter((a) => a.id !== actorId);
    });
  };

  const handleRenameActor = (actorId: string, newName: string) => {
    setActors((prev) =>
      prev.map((a) => (a.id === actorId ? { ...a, name: newName } : a))
    );
  };

  const generateSingleLineInternal = async (
    line: DialogueLine,
    onChunkProgress?: (chunkIdx: number, totalChunks: number) => void
  ): Promise<DialogueLine> => {
    const actor = resolveActorForLine(line.speakerName);
    const cacheKey = computeLineCacheKey(line, actor);

    // Pakai cache jika konten, aktor, adegan, dan emosi tidak berubah
    if (
      line.status === "done" &&
      line.audioWavBytes &&
      line.audioUrl &&
      line.cacheKey === cacheKey
    ) {
      return line;
    }

    handleUpdateLine(line.id, { status: "generating", errorMessage: undefined });

    try {
      const res = await generateDialogueLineAudio(
        line,
        actor,
        onChunkProgress
      );
      const updated: DialogueLine = {
        ...line,
        status: "done",
        errorMessage: undefined,
        audioWavBytes: res.wavBytes,
        audioUrl: res.audioUrl,
        durationSec: res.durationSec,
        cacheKey,
        chunksUsed: res.chunksUsed,
      };
      handleUpdateLine(line.id, updated);
      return updated;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Terjadi kesalahan saat menghasilkan suara.";
      const errored: DialogueLine = {
        ...line,
        status: "error",
        errorMessage: msg,
      };
      handleUpdateLine(line.id, errored);
      return errored;
    }
  };

  const handlePreviewSingleLine = async (lineId: string) => {
    const target = linesRef.current.find((l) => l.id === lineId);
    if (!target || !target.rawText.trim()) return;
    const updated = await generateSingleLineInternal(target);
    const nextSnapshot = linesRef.current.map((l) =>
      l.id === lineId ? updated : l
    );
    await runMix(nextSnapshot);
  };

  const handlePreviewVoice = async (voiceName: string) => {
    if (voicePreviewUrls[voiceName] || previewLoadingVoice === voiceName) {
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

  const handleGenerateAll = async () => {
    const validLines = linesRef.current.filter((l) => l.rawText.trim().length > 0);
    if (validLines.length === 0 || isGeneratingAll) return;

    setIsGeneratingAll(true);
    setBatchSummary(null);
    setActiveTab("editor");
    const updatedSnapshot = [...linesRef.current];
    let successCount = 0;
    let errorCount = 0;

    try {
      for (let i = 0; i < updatedSnapshot.length; i++) {
        const currentLine = updatedSnapshot[i];
        if (!currentLine.rawText.trim()) continue;

        const actor = resolveActorForLine(currentLine.speakerName);
        const cacheKey = computeLineCacheKey(currentLine, actor);

        if (
          currentLine.status === "done" &&
          currentLine.audioWavBytes &&
          currentLine.cacheKey === cacheKey
        ) {
          successCount++;
          setGenerationProgress(
            `Baris ${i + 1}/${updatedSnapshot.length} (${currentLine.speakerName}) menggunakan cache hemat kuota...`
          );
          continue;
        }

        setGenerationProgress(
          `Memproses baris ${i + 1} dari ${updatedSnapshot.length} (${currentLine.speakerName})...`
        );

        const resultLine = await generateSingleLineInternal(
          currentLine,
          (chunkIdx, totalChunks) => {
            if (totalChunks > 1) {
              setGenerationProgress(
                `Memproses baris ${i + 1}/${updatedSnapshot.length} · bagian ${chunkIdx}/${totalChunks}...`
              );
            }
          }
        );
        updatedSnapshot[i] = resultLine;
        if (resultLine.status === "done") {
          successCount++;
        } else if (resultLine.status === "error") {
          errorCount++;
        }
      }

      setGenerationProgress("Menggabungkan audio di browser...");
      await runMix(updatedSnapshot);

      if (errorCount === 0 && successCount > 0) {
        setBatchSummary({
          type: "success",
          text: `Semua ${successCount} baris berhasil dibuat dan digabungkan. Buka tab Hasil untuk memutar atau mengunduh WAV.`,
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
      setIsGeneratingAll(false);
      setGenerationProgress("");
    }
  };

  const readyCount = lines.filter(
    (l) => l.status === "done" && l.audioWavBytes
  ).length;

  return (
    <div className="min-h-screen bg-[#0C0D10] text-[#F3F4F6] pb-20 md:pb-10">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onGenerateAll={handleGenerateAll}
        isGeneratingAll={isGeneratingAll}
        progressText={
          isGeneratingAll ? "Memproses..." : undefined
        }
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
              selectedLineId={selectedLineId}
              onSelectLine={setSelectedLineId}
              onUpdateLine={handleUpdateLine}
              onAddLine={handleAddLine}
              onDeleteLine={handleDeleteLine}
              onReplaceAllLines={setLines}
              onMapSpeakerActor={(speaker, actorId) =>
                setSpeakerActorMap((prev) => ({ ...prev, [speaker]: actorId }))
              }
              onPreviewSingleLine={handlePreviewSingleLine}
              onLoadSampleScript={handleLoadSampleScript}
              onOpenTutorial={() => {
                setTutorialStep(0);
                setTutorialOpen(true);
              }}
              isGeneratingAll={isGeneratingAll}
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
            onPreviewVoice={handlePreviewVoice}
            onUpdateVoiceNote={(voiceName, note) =>
              setVoiceNotes((prev) => ({ ...prev, [voiceName]: note }))
            }
            onSaveActor={handleSaveActor}
            onDeleteActor={handleDeleteActor}
            onRenameActor={handleRenameActor}
          />
        )}

        {activeTab === "results" && (
          <ResultsTab
            lines={lines}
            mixedResult={mixedResult}
            isMixing={isMixing}
            mixError={mixError}
            onRemix={() => runMix(lines)}
            onGoToEditor={() => setActiveTab("editor")}
          />
        )}

        {activeTab === "clone" && <VoiceCloneTab />}
      </main>
    </div>
  );
}
