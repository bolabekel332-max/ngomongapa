import { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, RotateCcw, Sliders, X } from "lucide-react";
import {
  EMOTION_OPTIONS,
  SCENE_PRESETS,
  VOCALIZATION_TAGS,
} from "../data/presets";
import type { ActorProfile, DialogueLine, EmotionId } from "../types/studio";
import {
  buildDirectorPromptParts,
  getScenePresetById,
  intensityToIndonesianAdverb,
} from "../utils/promptBuilder";

interface DirectorInspectorProps {
  line: DialogueLine | null;
  lineIndex: number;
  actor: ActorProfile | undefined;
  onUpdateLine: (lineId: string, patch: Partial<DialogueLine>) => void;
  onInsertVocalization: (lineId: string, editorToken: string) => void;
  onCloseMobile?: () => void;
}

export function DirectorInspector({
  line,
  lineIndex,
  actor,
  onUpdateLine,
  onInsertVocalization,
  onCloseMobile,
}: DirectorInspectorProps) {
  const [showRawPreview, setShowRawPreview] = useState(false);
  const [pendingSceneId, setPendingSceneId] = useState<string | null>(null);

  if (!line) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 text-sm text-[#9CA3AF]">
        <div className="flex items-center gap-2 text-[#F3F4F6] font-medium mb-1.5">
          <Sliders className="w-4 h-4 text-[#E5A93C]" />
          <span>Inspektor Sutradara</span>
        </div>
        <p className="leading-relaxed">
          Pilih salah satu baris dialog di sebelah kiri untuk mengatur panggung adegan, emosi, intensitas, dan sisipan vocalization.
        </p>
      </div>
    );
  }

  const activeScenePreset = getScenePresetById(line.sceneId);
  const emotionAdverb = intensityToIndonesianAdverb(line.emotionIntensity);
  const promptPreview = actor
    ? buildDirectorPromptParts(line, actor)
    : null;

  const isSceneTextEdited =
    line.customSceneText.trim() !== activeScenePreset.scenePrompt.trim() ||
    line.customDirectorNotes.trim() !== activeScenePreset.directorNotes.trim();

  const applyScenePreset = (sceneId: string) => {
    const preset = getScenePresetById(sceneId);
    onUpdateLine(line.id, {
      sceneId: preset.id,
      customSceneText: preset.scenePrompt,
      customDirectorNotes: preset.directorNotes,
    });
    setPendingSceneId(null);
  };

  const handleSelectScene = (sceneId: string) => {
    if (sceneId === line.sceneId) return;
    if (isSceneTextEdited) {
      setPendingSceneId(sceneId);
      return;
    }
    applyScenePreset(sceneId);
  };

  const handleResetSceneText = () => {
    onUpdateLine(line.id, {
      customSceneText: activeScenePreset.scenePrompt,
      customDirectorNotes: activeScenePreset.directorNotes,
    });
    setPendingSceneId(null);
  };

  const pendingScenePreset = pendingSceneId
    ? getScenePresetById(pendingSceneId)
    : null;

  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#191C23] p-4 md:p-5 space-y-5">
      {/* Header Inspektor */}
      <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/[0.07]">
        <div className="min-w-0">
          <p className="text-xs text-[#9CA3AF]">
            Baris #{String(lineIndex + 1).padStart(2, "0")} · {line.speakerName}
            {actor ? ` (${actor.name})` : ""}
          </p>
          <h3 className="font-display text-base font-semibold text-[#F3F4F6] truncate mt-0.5">
            Inspektor Adegan & Emosi
          </h3>
        </div>
        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Tutup inspektor"
            className="lg:hidden inline-flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg border border-white/[0.08] text-[#9CA3AF] hover:text-[#F3F4F6]"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* B. Panggung Adegan */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[#E5E7EB]">
            Panggung Adegan
          </label>
          <button
            type="button"
            onClick={handleResetSceneText}
            className="inline-flex items-center gap-1 text-xs text-[#9CA3AF] hover:text-[#E5A93C] transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset teks bawaan</span>
          </button>
        </div>

        {pendingScenePreset && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs text-amber-100">
            <p className="leading-relaxed">
              Teks adegan atau arahan sudah Anda ubah. Timpa dengan bawaan{" "}
              <strong>{pendingScenePreset.title}</strong>?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => applyScenePreset(pendingScenePreset.id)}
                className="px-3 py-1.5 rounded-md bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E]"
              >
                Ya, Timpa
              </button>
              <button
                type="button"
                onClick={() => setPendingSceneId(null)}
                className="px-3 py-1.5 rounded-md border border-white/[0.15] text-xs text-[#E5E7EB] hover:bg-white/[0.06]"
              >
                Batal
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
          {SCENE_PRESETS.map((preset) => {
            const isSelected = line.sceneId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectScene(preset.id)}
                className={`text-left px-3 py-2.5 rounded-lg border transition-colors ${
                  isSelected
                    ? "border-[#E5A93C]/60 bg-[#E5A93C]/10 text-[#F3F4F6]"
                    : "border-white/[0.06] bg-[#13151A] text-[#D1D5DB] hover:border-white/[0.14]"
                }`}
              >
                <div className="text-xs font-semibold flex items-center justify-between gap-2">
                  <span>{preset.title}</span>
                  {isSelected && (
                    <span className="text-[11px] font-normal text-[#E5A93C]">
                      Aktif
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#9CA3AF] mt-0.5 leading-snug">
                  {preset.subtitleId}
                </p>
              </button>
            );
          })}
        </div>

        <div className="space-y-2 pt-1">
          <div>
            <label
              htmlFor={`scene-text-${line.id}`}
              className="block text-[11px] font-medium text-[#9CA3AF] mb-1"
            >
              THE SCENE (Bisa diedit bebas)
            </label>
            <textarea
              id={`scene-text-${line.id}`}
              rows={2}
              value={line.customSceneText}
              onChange={(e) =>
                onUpdateLine(line.id, { customSceneText: e.target.value })
              }
              className="w-full rounded-lg border border-white/[0.08] bg-[#13151A] px-3 py-2 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor={`director-notes-${line.id}`}
              className="block text-[11px] font-medium text-[#9CA3AF] mb-1"
            >
              DIRECTOR&apos;S NOTES (Arahan gaya bicara)
            </label>
            <textarea
              id={`director-notes-${line.id}`}
              rows={3}
              value={line.customDirectorNotes}
              onChange={(e) =>
                onUpdateLine(line.id, { customDirectorNotes: e.target.value })
              }
              className="w-full rounded-lg border border-white/[0.08] bg-[#13151A] px-3 py-2 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* C. Emosi & Intensitas */}
      <section className="space-y-3 pt-3 border-t border-white/[0.07]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#E5E7EB]">
            Emosi Baris Ini
          </span>
          <span className="font-mono tabular-nums text-[11px] text-[#9CA3AF]">
            {line.emotion === "netral" || line.emotionIntensity === 0
              ? "Netral"
              : `${emotionAdverb} ${line.emotion} (${line.emotionIntensity}%)`}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {EMOTION_OPTIONS.map((emo) => {
            const active = line.emotion === emo.id;
            return (
              <button
                key={emo.id}
                type="button"
                onClick={() =>
                  onUpdateLine(line.id, { emotion: emo.id as EmotionId })
                }
                className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                  active
                    ? "border-[#E5A93C] bg-[#E5A93C]/15 text-[#FDE68A]"
                    : "border-white/[0.08] bg-[#13151A] text-[#D1D5DB] hover:border-white/20"
                }`}
              >
                {emo.label}
              </button>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
            <span>Intensitas Emosi</span>
            <span className="font-mono tabular-nums text-[#E5E7EB]">
              {line.emotionIntensity} / 100
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={line.emotionIntensity}
            disabled={line.emotion === "netral"}
            onChange={(e) =>
              onUpdateLine(line.id, {
                emotionIntensity: Number(e.target.value),
              })
            }
            className="studio-range w-full disabled:opacity-40"
          />
          <div className="flex justify-between text-[10px] text-[#6B7280]">
            <span>Sedikit (1–33)</span>
            <span>Cukup (34–68)</span>
            <span>Sangat (69–100)</span>
          </div>
        </div>
      </section>

      {/* C. Sisip Vocalization */}
      <section className="space-y-2.5 pt-3 border-t border-white/[0.07]">
        <span className="block text-xs font-semibold text-[#E5E7EB]">
          Sisip Vocalization ke Naskah
        </span>
        <div className="flex flex-wrap gap-1.5">
          {VOCALIZATION_TAGS.map((tag) => (
            <button
              key={tag.id}
              type="button"
              onClick={() => onInsertVocalization(line.id, tag.editorToken)}
              className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-[#13151A] text-xs text-[#E5E7EB] hover:border-[#E5A93C]/50 hover:text-[#FDE68A] whitespace-nowrap transition-colors"
            >
              + {tag.labelId}
            </button>
          ))}
        </div>
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-200/90 leading-relaxed">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span>
            Perhatian: sebagian tag ekspresi kadang malah ikut dibacakan oleh model, jadi disarankan tes dulu lewat tombol <strong>Dengar baris ini</strong>.
          </span>
        </div>
      </section>

      {/* Pratinjau Prompt Terstruktur yang Dikirim ke Gemini */}
      {promptPreview && (
        <section className="pt-2 border-t border-white/[0.07]">
          <button
            type="button"
            onClick={() => setShowRawPreview((v) => !v)}
            className="flex w-full items-center justify-between py-1.5 text-xs font-medium text-[#9CA3AF] hover:text-[#F3F4F6]"
          >
            <span>Lihat arahan final ke model ({promptPreview.totalBytes} byte)</span>
            {showRawPreview ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
          {showRawPreview && (
            <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-white/[0.07] bg-[#0C0D10] p-3 font-mono text-[11px] leading-relaxed text-[#9CA3AF]">
              {promptPreview.fullPrompt}
            </pre>
          )}
        </section>
      )}
    </div>
  );
}
