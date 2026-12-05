import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileText,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Sliders,
  Trash2,
} from "lucide-react";
import { PRIMARY_TTS_MODEL } from "../services/ttsClient";
import type { ActorProfile, DialogueLine } from "../types/studio";
import {
  MAX_SCRIPT_BYTES,
  WARNING_SCRIPT_BYTES,
  buildDirectorPromptParts,
  detectSpeakersInRaw,
  getScenePresetById,
  getUtf8ByteLength,
  isLineStale,
  normalizeSpeakerKey,
  parseRawScriptToLines,
  resolveSynthesisVoice,
  serializeLinesToRawScript,
} from "../utils/promptBuilder";
import { DirectorInspector } from "./DirectorInspector";

interface ScriptEditorTabProps {
  lines: DialogueLine[];
  actors: ActorProfile[];
  speakerActorMap: Record<string, string>;
  autoAssignedSpeakers: Set<string>;
  selectedLineId: string | null;
  onSelectLine: (lineId: string) => void;
  onUpdateLine: (lineId: string, patch: Partial<DialogueLine>) => void;
  onCommitSpeakerRename: (
    lineId: string,
    oldSpeakerName: string,
    newSpeakerName: string
  ) => void;
  pendingRenameAll: {
    oldName: string;
    newName: string;
    otherCount: number;
  } | null;
  onConfirmRenameAll: () => void;
  onDismissRenameAll: () => void;
  onAddLine: () => void;
  onDeleteLine: (lineId: string) => void;
  deletedUndoBanner: { lineNumber: number } | null;
  onUndoDeleteLine: () => void;
  onReplaceAllLines: (nextLines: DialogueLine[]) => void;
  onMapSpeakerActor: (speakerName: string, actorId: string) => void;
  onPreviewSingleLine: (lineId: string) => void;
  onRegenerateLine: (lineId: string) => void;
  onLoadSampleScript: () => void;
  onOpenTutorial: () => void;
  isGeneratingAll: boolean;
  isAnyTtsRunning: boolean;
  generationProgress: string;
  batchSummary: { type: "success" | "partial" | "error"; text: string } | null;
}

function formatOverlapLabel(ms: number): string {
  if (ms < 0) return `jeda ${Math.abs(ms)} ms`;
  if (ms === 0) return "tanpa jeda";
  return `tumpang tindih ${ms} ms`;
}

function formatActorVoiceLabel(actor: ActorProfile): string {
  if (actor.voiceSource === "replicated-gemini") return "Replikasi";
  if (actor.voiceSource === "designed-gemini") return "Desain Suara";
  return actor.baseVoice;
}

function SpeakerNameInput({
  value,
  ariaLabel,
  onCommit,
  onEditStart,
}: {
  value: string;
  ariaLabel: string;
  onCommit: (nextValue: string) => void;
  onEditStart?: () => void;
}) {
  const [draft, setDraft] = useState(value);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  const commitIfChanged = () => {
    const trimmed = draft.trim() || value || "Narator";
    setDraft(trimmed);
    if (trimmed !== value) {
      onCommit(trimmed);
    }
  };

  return (
    <input
      type="text"
      value={draft}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        setDraft(e.target.value);
        onEditStart?.();
      }}
      onBlur={commitIfChanged}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      aria-label={ariaLabel}
      className="w-32 sm:w-36 rounded-md border border-white/[0.08] bg-[#0C0D10] px-2.5 py-1 text-xs font-semibold text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
    />
  );
}

export function ScriptEditorTab({
  lines,
  actors,
  speakerActorMap,
  autoAssignedSpeakers,
  selectedLineId,
  onSelectLine,
  onUpdateLine,
  onCommitSpeakerRename,
  pendingRenameAll,
  onConfirmRenameAll,
  onDismissRenameAll,
  onAddLine,
  onDeleteLine,
  deletedUndoBanner,
  onUndoDeleteLine,
  onReplaceAllLines,
  onMapSpeakerActor,
  onPreviewSingleLine,
  onRegenerateLine,
  onLoadSampleScript,
  onOpenTutorial,
  isGeneratingAll,
  isAnyTtsRunning,
  generationProgress,
  batchSummary,
}: ScriptEditorTabProps) {
  const [editorMode, setEditorMode] = useState<"cards" | "raw">("cards");
  const [rawDraft, setRawDraft] = useState("");
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<
    "sample" | "apply-raw" | null
  >(null);

  const linesRef = useRef(lines);
  linesRef.current = lines;

  // Hanya isi rawDraft saat editorMode berubah menjadi "raw" (tidak tertimpa generate di belakang layar)
  useEffect(() => {
    if (editorMode === "raw") {
      setRawDraft(serializeLinesToRawScript(linesRef.current));
      setConfirmAction(null);
    }
  }, [editorMode]);

  // Daftar pembicara unik berdasarkan kunci ternormalisasi
  const uniqueSpeakers: { key: string; displayName: string }[] = [];
  const seenKeys = new Set<string>();
  for (const line of lines) {
    const key = normalizeSpeakerKey(line.speakerName);
    if (key && !seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueSpeakers.push({ key, displayName: line.speakerName.trim() });
    }
  }

  const selectedLineIndex = lines.findIndex((l) => l.id === selectedLineId);
  const selectedLine =
    selectedLineIndex >= 0 ? lines[selectedLineIndex] : lines[0] ?? null;
  const resolvedSelectedIndex =
    selectedLineIndex >= 0 ? selectedLineIndex : lines.length > 0 ? 0 : -1;

  const getActorForSpeaker = (speakerName: string): ActorProfile => {
    const key = normalizeSpeakerKey(speakerName);
    const mappedId = speakerActorMap[key];
    return actors.find((a) => a.id === mappedId) ?? actors[0];
  };

  // Deteksi dua pembicara berbeda yang memakai suara sintesis yang sama
  const voiceUsageMap = new Map<string, string[]>();
  for (const sp of uniqueSpeakers) {
    const act = getActorForSpeaker(sp.displayName);
    const voiceKey = resolveSynthesisVoice(act);
    const list = voiceUsageMap.get(voiceKey) ?? [];
    list.push(sp.displayName);
    voiceUsageMap.set(voiceKey, list);
  }
  const duplicateVoiceWarnings = Array.from(voiceUsageMap.entries())
    .filter(([, speakers]) => speakers.length > 1)
    .map(([voice, speakers]) => `${speakers.join(" dan ")} (${voice})`);

  const hasNonEmptyLines = lines.some((l) => l.rawText.trim().length > 0);
  const detectedRawSpeakers =
    editorMode === "raw"
      ? detectSpeakersInRaw(rawDraft, lines, Object.keys(speakerActorMap))
      : [];

  const requestLoadSample = () => {
    if (hasNonEmptyLines) {
      setConfirmAction("sample");
      return;
    }
    onLoadSampleScript();
  };

  const executeApplyRawScript = () => {
    const parsed = parseRawScriptToLines(
      rawDraft,
      lines,
      Object.keys(speakerActorMap)
    );
    onReplaceAllLines(parsed);
    if (parsed[0]) {
      onSelectLine(parsed[0].id);
    }
    setConfirmAction(null);
    setEditorMode("cards");
  };

  const requestApplyRawScript = () => {
    if (hasNonEmptyLines) {
      setConfirmAction("apply-raw");
      return;
    }
    executeApplyRawScript();
  };

  const handleInsertVocalization = (lineId: string, editorToken: string) => {
    const target = lines.find((l) => l.id === lineId);
    if (!target) return;
    const textarea = document.getElementById(
      `line-text-${lineId}`
    ) as HTMLTextAreaElement | null;

    if (
      textarea &&
      typeof textarea.selectionStart === "number" &&
      typeof textarea.selectionEnd === "number"
    ) {
      const start = textarea.selectionStart;
      const end = textarea.selectionEnd;
      const before = target.rawText.slice(0, start);
      const after = target.rawText.slice(end);
      const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
      const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);
      const insertStr = `${needsLeadingSpace ? " " : ""}${editorToken}${
        needsTrailingSpace ? " " : ""
      }`;
      const nextText = `${before}${insertStr}${after}`;
      onUpdateLine(lineId, { rawText: nextText });
      requestAnimationFrame(() => {
        textarea.focus();
        const cursorPos = start + insertStr.length;
        textarea.setSelectionRange(cursorPos, cursorPos);
      });
    } else {
      const separator =
        target.rawText.trim().length > 0 && !/\s$/.test(target.rawText)
          ? " "
          : "";
      onUpdateLine(lineId, {
        rawText: `${target.rawText}${separator}${editorToken}`,
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Workspace Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#13151A] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#0C0D10] p-1">
            <button
              type="button"
              onClick={() => setEditorMode("cards")}
              className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                editorMode === "cards"
                  ? "bg-[#191C23] text-[#E5A93C]"
                  : "text-[#9CA3AF] hover:text-[#F3F4F6]"
              }`}
            >
              Kartu Baris ({lines.length})
            </button>
            <button
              type="button"
              onClick={() => setEditorMode("raw")}
              className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                editorMode === "raw"
                  ? "bg-[#191C23] text-[#E5A93C]"
                  : "text-[#9CA3AF] hover:text-[#F3F4F6]"
              }`}
            >
              Naskah Teks (Nama: kalimat)
            </button>
          </div>

          {editorMode === "cards" && (
            <button
              type="button"
              onClick={onAddLine}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#191C23] text-xs font-medium text-[#F3F4F6] hover:border-[#E5A93C]/50 whitespace-nowrap transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-[#E5A93C]" />
              <span>Tambah Baris</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={requestLoadSample}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-white/[0.08] text-xs font-medium text-[#D1D5DB] hover:bg-white/[0.05] whitespace-nowrap transition-colors"
          >
            <FileText className="w-3.5 h-3.5 text-[#E5A93C]" />
            <span>Muat Contoh Dialog</span>
          </button>
          <button
            type="button"
            onClick={onOpenTutorial}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-white/[0.08] text-xs font-medium text-[#D1D5DB] hover:bg-white/[0.05] whitespace-nowrap transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#E5A93C]" />
            <span>Panduan</span>
          </button>
        </div>
      </div>

      {/* Konfirmasi Muat Contoh Dialog / Terapkan Naskah */}
      {confirmAction === "sample" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          <span>
            Naskah yang ada sekarang akan diganti dengan contoh dialog 3 karakter. Lanjutkan?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirmAction(null);
                onLoadSampleScript();
              }}
              className="px-3 py-1.5 rounded-md bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E]"
            >
              Ya, Ganti
            </button>
            <button
              type="button"
              onClick={() => setConfirmAction(null)}
              className="px-3 py-1.5 rounded-md border border-white/[0.15] text-xs text-[#E5E7EB] hover:bg-white/[0.06]"
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {/* Progress Bar Berurutan Saat Generate Semua */}
      {isGeneratingAll && generationProgress && (
        <div className="flex items-center gap-3 rounded-xl border border-[#E5A93C]/30 bg-[#E5A93C]/10 px-4 py-3 text-xs text-[#FDE68A]">
          <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#E5A93C]" />
          <span className="font-medium">{generationProgress}</span>
        </div>
      )}

      {!isGeneratingAll && batchSummary && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs ${
            batchSummary.type === "success"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : batchSummary.type === "partial"
              ? "border-amber-500/30 bg-amber-500/10 text-amber-200"
              : "border-red-500/30 bg-red-500/10 text-red-200"
          }`}
        >
          {batchSummary.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
          )}
          <span>{batchSummary.text}</span>
        </div>
      )}

      {/* Pemetaan Karakter ke Aktor */}
      {uniqueSpeakers.length > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-[#191C23] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
              Pemetaan Karakter ke Bank Aktor
            </h2>
            <span className="text-xs text-[#9CA3AF]">
              {uniqueSpeakers.length} karakter terdeteksi · diproses berurutan per baris
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {uniqueSpeakers.map(({ key, displayName }) => {
              const assignedActor = getActorForSpeaker(displayName);
              const isAutoAssigned = autoAssignedSpeakers.has(key);
              return (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#13151A] px-3 py-2"
                >
                  <div className="min-w-0 max-w-[120px]">
                    <span className="block text-xs font-semibold text-[#F3F4F6] truncate">
                      {displayName}
                    </span>
                    {isAutoAssigned && (
                      <span className="block text-[10px] font-medium text-amber-300 truncate">
                        otomatis, cek dulu
                      </span>
                    )}
                  </div>
                  <select
                    aria-label={`Pilih aktor untuk ${displayName}`}
                    value={assignedActor?.id ?? ""}
                    onChange={(e) =>
                      onMapSpeakerActor(displayName, e.target.value)
                    }
                    className="min-w-0 flex-1 rounded-md border border-white/[0.1] bg-[#0C0D10] px-2.5 py-1.5 text-xs text-[#E5E7EB] focus:border-[#E5A93C] focus:outline-none"
                  >
                    {actors.map((actor) => (
                      <option key={actor.id} value={actor.id}>
                        {actor.name} ({formatActorVoiceLabel(actor)})
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>

          {duplicateVoiceWarnings.length > 0 && (
            <div className="flex items-start gap-2 text-[11px] text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
              <span>
                Perhatian: Pembicara berbeda memakai suara yang sama ({duplicateVoiceWarnings.join("; ")}). Ganti aktor salah satu karakter jika ingin suara terdengar berbeda.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Studio Split: Editor Kiri/Tengah + Inspektor Kanan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Area Utama Kiri */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-3">
          {editorMode === "raw" ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#191C23] p-4 md:p-5 space-y-3">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                  Editor Naskah Format &ldquo;Nama: kalimat&rdquo;
                </h3>
                <p className="text-xs text-[#9CA3AF] mt-1">
                  Tulis satu baris per giliran bicara. Tag seperti [Tertawa] atau [Berbisik] bisa ditulis langsung di dalam kalimat.
                </p>
              </div>
              <textarea
                rows={12}
                value={rawDraft}
                onChange={(e) => setRawDraft(e.target.value)}
                placeholder={`Contoh:\nPak Budi: Kopi satu lagi ya!\nBu Ratna: [Menghela napas] Sebentar, lagi diseduh.`}
                className="w-full rounded-lg border border-white/[0.08] bg-[#0C0D10] p-3.5 font-sans text-sm leading-relaxed text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
              />

              {detectedRawSpeakers.length > 0 && (
                <div className="rounded-lg border border-white/[0.07] bg-[#13151A] px-3 py-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-[#9CA3AF]">
                      Karakter terdeteksi:
                    </span>
                    {detectedRawSpeakers.map((sp) => (
                      <span
                        key={sp.name}
                        className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium ${
                          sp.isNew
                            ? "border border-amber-500/40 bg-amber-500/15 text-amber-200"
                            : "border border-white/[0.1] bg-[#191C23] text-[#E5E7EB]"
                        }`}
                      >
                        {sp.name}
                        {sp.isNew && (
                          <span className="text-[10px] text-amber-300">
                            (baru)
                          </span>
                        )}
                      </span>
                    ))}
                  </div>
                  <p className="text-[11px] text-[#9CA3AF]">
                    Bukan nama karakter? Hapus titik duanya di baris itu.
                  </p>
                </div>
              )}

              {confirmAction === "apply-raw" && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
                  <span>
                    Terapkan naskah teks ini ke kartu baris? Baris yang teksnya berubah akan disetel ulang audionya.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={executeApplyRawScript}
                      className="px-3 py-1.5 rounded-md bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E]"
                    >
                      Ya, Terapkan
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmAction(null)}
                      className="px-3 py-1.5 rounded-md border border-white/[0.15] text-xs text-[#E5E7EB]"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono tabular-nums text-xs text-[#9CA3AF]">
                  {
                    rawDraft
                      .split(/\r?\n/)
                      .map((r) => r.trim())
                      .filter(Boolean).length
                  }{" "}
                  baris terdeteksi
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmAction(null);
                      setEditorMode("cards");
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-white/[0.08] text-xs font-medium text-[#D1D5DB] hover:bg-white/[0.05]"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={requestApplyRawScript}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E]"
                  >
                    Terapkan ke Kartu Baris
                  </button>
                </div>
              </div>
            </div>
          ) : lines.length === 0 ? (
            <div className="rounded-xl border border-white/[0.08] bg-[#191C23] p-8 text-center">
              <p className="font-display text-base font-semibold text-[#F3F4F6]">
                Belum Ada Baris Dialog
              </p>
              <p className="mt-1.5 text-sm text-[#9CA3AF] max-w-md mx-auto">
                Tambahkan baris dialog pertama Anda atau muat contoh dialog 3 karakter untuk langsung menguji suara dan tumpang tindih.
              </p>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                <button
                  type="button"
                  onClick={onAddLine}
                  className="min-h-[44px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E]"
                >
                  + Tambah Baris Pertama
                </button>
                <button
                  type="button"
                  onClick={onLoadSampleScript}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-white/[0.1] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.05]"
                >
                  Muat Contoh Dialog 3 Karakter
                </button>
              </div>
            </div>
          ) : (
            <>
              {pendingRenameAll && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5A93C]/35 bg-[#191C23] px-4 py-2.5 text-xs text-[#F3F4F6]">
                  <span>
                    Ganti juga &apos;{pendingRenameAll.oldName}&apos; menjadi &apos;{pendingRenameAll.newName}&apos; di {pendingRenameAll.otherCount} baris lain?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onConfirmRenameAll}
                      className="px-3 py-1 rounded-md bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] whitespace-nowrap"
                    >
                      Ya, ganti semua
                    </button>
                    <button
                      type="button"
                      onClick={onDismissRenameAll}
                      className="px-3 py-1 rounded-md border border-white/[0.15] text-xs text-[#E5E7EB] hover:bg-white/[0.06] whitespace-nowrap"
                    >
                      Tidak
                    </button>
                  </div>
                </div>
              )}
              {deletedUndoBanner && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E5A93C]/35 bg-[#191C23] px-4 py-2.5 text-xs text-[#F3F4F6]">
                  <span>
                    Baris #{String(deletedUndoBanner.lineNumber).padStart(2, "0")} dihapus
                  </span>
                  <button
                    type="button"
                    onClick={onUndoDeleteLine}
                    className="font-semibold text-[#E5A93C] hover:text-[#FDE68A] whitespace-nowrap"
                  >
                    Urungkan
                  </button>
                </div>
              )}
              {lines.map((line, index) => {
                const actor = getActorForSpeaker(line.speakerName);
                const isSelected = selectedLine?.id === line.id;
                const stale = isLineStale(line, actor);
                const isLineReady =
                  line.status === "done" && !stale && Boolean(line.audioUrl);
                const { translatedScript } = buildDirectorPromptParts(line, actor);
                const scriptBytes = getUtf8ByteLength(translatedScript);
                const nearScriptLimit = scriptBytes > WARNING_SCRIPT_BYTES;
                const overScriptLimit = scriptBytes > MAX_SCRIPT_BYTES;
                const scenePreset = getScenePresetById(line.sceneId);
                const usedFallbackModel =
                  isLineReady &&
                  Boolean(line.ttsModel) &&
                  line.ttsModel !== PRIMARY_TTS_MODEL;

                return (
                  <div key={line.id} className="space-y-2.5">
                    {/* Pengatur Jeda / Overlap Speech di antara dua baris */}
                    {index > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#13151A] px-3.5 py-2">
                        <span className="text-[11px] font-medium text-[#9CA3AF]">
                          Jeda / Tumpang tindih dengan baris #{String(index).padStart(2, "0")}
                        </span>
                        <div className="flex items-center gap-3 flex-1 sm:flex-initial sm:min-w-[280px]">
                          <input
                            type="range"
                            min={-1500}
                            max={1500}
                            step={50}
                            aria-label={`Jeda atau tumpang tindih baris ${index + 1}`}
                            value={line.overlapMs}
                            onChange={(e) =>
                              onUpdateLine(line.id, {
                                overlapMs: Number(e.target.value),
                              })
                            }
                            className="studio-range flex-1"
                          />
                          <span className="font-mono tabular-nums text-xs text-[#E5A93C] min-w-[138px] text-right shrink-0">
                            {formatOverlapLabel(line.overlapMs)}
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Kartu Baris Dialog */}
                    <div
                      onClick={() => onSelectLine(line.id)}
                      className={`rounded-xl border p-4 transition-colors cursor-pointer ${
                        isSelected
                          ? "border-[#E5A93C]/55 bg-[#191C23]"
                          : "border-white/[0.08] bg-[#191C23]/75 hover:border-white/[0.16]"
                      }`}
                    >
                      {/* Header Baris */}
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="font-mono tabular-nums text-xs font-semibold text-[#E5A93C]">
                            #{String(index + 1).padStart(2, "0")}
                          </span>
                          <SpeakerNameInput
                            value={line.speakerName}
                            ariaLabel={`Nama pembicara baris ${index + 1}`}
                            onEditStart={onDismissRenameAll}
                            onCommit={(nextName) =>
                              onCommitSpeakerRename(
                                line.id,
                                line.speakerName,
                                nextName
                              )
                            }
                          />
                          <span className="text-xs text-[#9CA3AF] truncate">
                            {actor.name} ({formatActorVoiceLabel(actor)}) · {scenePreset.title}
                            {line.emotion !== "netral" && line.emotionIntensity > 0
                              ? ` · ${line.emotion} ${line.emotionIntensity}%`
                              : ""}
                          </span>
                        </div>

                        <div
                          className="flex flex-wrap items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              onSelectLine(line.id);
                              setMobileInspectorOpen(true);
                            }}
                            className="lg:hidden inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-lg border border-white/[0.1] text-xs font-medium text-[#E5E7EB]"
                          >
                            <Sliders className="w-3.5 h-3.5 text-[#E5A93C]" />
                            <span>Arahan</span>
                          </button>

                          <button
                            type="button"
                            disabled={
                              !line.rawText.trim() ||
                              (!isLineReady && isAnyTtsRunning)
                            }
                            onClick={() => {
                              if (isLineReady) {
                                const audioEl = document.getElementById(
                                  `line-audio-${line.id}`
                                ) as HTMLAudioElement | null;
                                if (audioEl) {
                                  audioEl.currentTime = 0;
                                  void audioEl.play().catch(() => {});
                                  return;
                                }
                              }
                              onPreviewSingleLine(line.id);
                            }}
                            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E5A93C]/40 bg-[#E5A93C]/10 text-xs font-medium text-[#FDE68A] hover:bg-[#E5A93C]/20 disabled:opacity-45 whitespace-nowrap transition-colors"
                          >
                            {line.status === "generating" ? (
                              <>
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>Memproses</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3.5 h-3.5" />
                                <span>Dengar baris ini</span>
                              </>
                            )}
                          </button>

                          {isLineReady && (
                            <button
                              type="button"
                              disabled={isAnyTtsRunning}
                              onClick={() => onRegenerateLine(line.id)}
                              className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1.5 rounded-lg border border-white/[0.12] bg-[#13151A] text-xs font-medium text-[#D1D5DB] hover:border-[#E5A93C]/45 hover:text-[#F3F4F6] disabled:opacity-45 whitespace-nowrap transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-[#E5A93C]" />
                              <span>Buat ulang</span>
                            </button>
                          )}

                          <button
                            type="button"
                            aria-label={`Hapus baris ${index + 1}`}
                            onClick={() => onDeleteLine(line.id)}
                            className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] rounded-lg border border-white/[0.06] text-[#9CA3AF] hover:text-red-400 hover:border-red-500/30 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Input Teks Kalimat */}
                      <textarea
                        id={`line-text-${line.id}`}
                        rows={2}
                        value={line.rawText}
                        onFocus={() => onSelectLine(line.id)}
                        onChange={(e) =>
                          onUpdateLine(line.id, { rawText: e.target.value })
                        }
                        placeholder="Tulis kalimat dialog di sini..."
                        className="w-full rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2.5 text-sm leading-relaxed text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
                      />

                      {/* Hitungan Byte & Status Baris */}
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[#9CA3AF]">
                          <span
                            className={
                              overScriptLimit
                                ? "text-amber-300"
                                : nearScriptLimit
                                ? "text-amber-400"
                                : ""
                            }
                          >
                            Teks: {scriptBytes.toLocaleString("id-ID")} / 4.000 B
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {usedFallbackModel && (
                            <span className="text-[11px] text-amber-300/90">
                              memakai model cadangan
                            </span>
                          )}

                          {line.status === "done" && stale && (
                            <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                              <span>Usang, perlu generate ulang</span>
                            </span>
                          )}

                          {line.status === "done" &&
                            !stale &&
                            line.durationSec !== undefined && (
                              <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span className="font-mono tabular-nums">
                                  Siap ({line.durationSec.toFixed(1)}d
                                  {line.chunksUsed && line.chunksUsed > 1
                                    ? `, ${line.chunksUsed} bagian`
                                    : ""}
                                  )
                                </span>
                              </span>
                            )}
                        </div>
                      </div>

                      {overScriptLimit && (
                        <div className="mt-2 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                          <span>
                            Melebihi batas 4.000 byte per permintaan. Sistem akan memotong naskah per kalimat/paragraf secara otomatis, men-generate berurutan, lalu menyambungnya.
                          </span>
                        </div>
                      )}

                      {!overScriptLimit && nearScriptLimit && (
                        <div className="mt-2 flex items-center gap-1.5 text-[11px] text-amber-300">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Mendekati batas 4.000 byte per permintaan.
                          </span>
                        </div>
                      )}

                      {line.status === "error" && line.errorMessage && (
                        <div
                          className="mt-2.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                            <span>{line.errorMessage}</span>
                          </div>
                          <button
                            type="button"
                            disabled={isAnyTtsRunning}
                            onClick={() => onPreviewSingleLine(line.id)}
                            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-md border border-red-400/40 bg-red-500/20 text-xs font-semibold text-red-100 hover:bg-red-500/30 disabled:opacity-45 whitespace-nowrap shrink-0 transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Coba lagi</span>
                          </button>
                        </div>
                      )}

                      {/* Sembunyikan pemutar audio lama bila baris sudah usang */}
                      {line.status === "done" && !stale && line.audioUrl && (
                        <div
                          className="mt-3 pt-2.5 border-t border-white/[0.06]"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <audio
                            id={`line-audio-${line.id}`}
                            controls
                            src={line.audioUrl}
                            className="w-full h-9"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </>
          )}
        </div>

        {/* Panel Inspektor Desktop (Kanan) */}
        <aside className="hidden lg:block lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20">
          <DirectorInspector
            line={selectedLine}
            lineIndex={resolvedSelectedIndex}
            actor={
              selectedLine
                ? getActorForSpeaker(selectedLine.speakerName)
                : undefined
            }
            onUpdateLine={onUpdateLine}
            onInsertVocalization={handleInsertVocalization}
          />
        </aside>
      </div>

      {/* Bottom Sheet Inspektor Khusus HP */}
      {mobileInspectorOpen && selectedLine && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm"
          onClick={() => setMobileInspectorOpen(false)}
        >
          <div
            className="w-full max-h-[86vh] overflow-y-auto rounded-t-2xl bg-[#191C23] p-4 pb-8"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-white/20 mx-auto mb-3" />
            <DirectorInspector
              line={selectedLine}
              lineIndex={resolvedSelectedIndex}
              actor={getActorForSpeaker(selectedLine.speakerName)}
              onUpdateLine={onUpdateLine}
              onInsertVocalization={handleInsertVocalization}
              onCloseMobile={() => setMobileInspectorOpen(false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
