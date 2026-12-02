import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Edit3,
  Info,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  ACCENT_OPTIONS,
  AGE_OPTIONS,
  DEFAULT_ACTOR_PRESETS,
  GEMINI_VOICES,
} from "../data/presets";
import type {
  AccentOption,
  ActorProfile,
  ActorTraits,
  AgeCategory,
} from "../types/studio";
import { buildAudioProfileText } from "../utils/promptBuilder";

interface ActorBankTabProps {
  actors: ActorProfile[];
  voiceNotes: Record<string, string>;
  voicePreviewUrls: Record<string, string>;
  previewLoadingVoice: string | null;
  voicePreviewErrors: Record<string, string>;
  isAnyTtsRunning: boolean;
  onPreviewVoice: (voiceName: string) => void;
  onUpdateVoiceNote: (voiceName: string, note: string) => void;
  onSaveActor: (actor: ActorProfile) => void;
  onDeleteActor: (actorId: string) => void;
  onRenameActor: (actorId: string, newName: string) => void;
  onRestorePresets: () => number;
}

const DEFAULT_TRAITS: ActorTraits = {
  weight: 50,
  rasp: 60,
  pace: 50,
  emotionRange: 55,
};

function playVoicePreviewElement(voiceName: string) {
  document
    .querySelectorAll<HTMLAudioElement>("audio[data-voice-preview='true']")
    .forEach((el) => {
      if (el.id !== `voice-audio-${voiceName}`) {
        el.pause();
      }
    });
  const audioEl = document.getElementById(
    `voice-audio-${voiceName}`
  ) as HTMLAudioElement | null;
  if (audioEl) {
    audioEl.currentTime = 0;
    audioEl.play().catch(() => undefined);
  }
}

export function ActorBankTab({
  actors,
  voiceNotes,
  voicePreviewUrls,
  previewLoadingVoice,
  voicePreviewErrors,
  isAnyTtsRunning,
  onPreviewVoice,
  onUpdateVoiceNote,
  onSaveActor,
  onDeleteActor,
  onRenameActor,
  onRestorePresets,
}: ActorBankTabProps) {
  // Builder State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("Aktor Baru");
  const [baseVoice, setBaseVoice] = useState("Kore");
  const [age, setAge] = useState<AgeCategory>("dewasa");
  const [accent, setAccent] = useState<AccentOption>("Indonesia baku");
  const [traits, setTraits] = useState<ActorTraits>(DEFAULT_TRAITS);
  const [personalNotes, setPersonalNotes] = useState("");
  const [builderSavedBanner, setBuilderSavedBanner] = useState<string | null>(
    null
  );

  // Rename inline state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // 30 Gemini voices search state + auto-play on first generate
  const [voiceSearch, setVoiceSearch] = useState("");
  const pendingAutoPlayVoiceRef = useRef<string | null>(null);

  useEffect(() => {
    const pending = pendingAutoPlayVoiceRef.current;
    if (pending && voicePreviewUrls[pending]) {
      pendingAutoPlayVoiceRef.current = null;
      requestAnimationFrame(() => {
        playVoicePreviewElement(pending);
      });
    }
  }, [voicePreviewUrls]);

  const previewDraftActor: ActorProfile = {
    id: editingId || "draft",
    name: name.trim() || "Aktor Tanpa Nama",
    baseVoice,
    age,
    accent,
    traits,
    personalNotes,
  };

  const handleLoadIntoBuilder = (actor: ActorProfile, asEdit: boolean) => {
    setEditingId(asEdit ? actor.id : null);
    setName(asEdit ? actor.name : `${actor.name} (Salinan)`);
    setBaseVoice(actor.baseVoice);
    setAge(actor.age);
    setAccent(actor.accent);
    setTraits({ ...actor.traits });
    setPersonalNotes(actor.personalNotes);
    setBuilderSavedBanner(null);
  };

  const handleResetBuilder = () => {
    setEditingId(null);
    setName("Aktor Baru");
    setBaseVoice("Kore");
    setAge("dewasa");
    setAccent("Indonesia baku");
    setTraits(DEFAULT_TRAITS);
    setPersonalNotes("");
  };

  const handleSubmitBuilder = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim() || "Aktor Tanpa Nama";
    const existing = editingId
      ? actors.find((a) => a.id === editingId)
      : undefined;
    const id =
      editingId ??
      `actor-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    // Pertahankan isPreset, presetKey, dan metadata clone saat mengedit aktor yang sudah ada
    const updatedActor: ActorProfile = existing
      ? {
          ...existing,
          id,
          name: cleanName,
          baseVoice,
          age,
          accent,
          traits: { ...traits },
          personalNotes: personalNotes.trim(),
        }
      : {
          id,
          name: cleanName,
          baseVoice,
          age,
          accent,
          traits: { ...traits },
          personalNotes: personalNotes.trim(),
          voiceSource: "gemini",
        };

    onSaveActor(updatedActor);
    setBuilderSavedBanner(
      editingId
        ? `Perubahan pada "${cleanName}" disimpan.`
        : `Aktor "${cleanName}" ditambahkan ke Bank Aktor.`
    );
    if (!editingId) {
      setName("Aktor Baru");
      setPersonalNotes("");
    }
  };

  const handlePreviewVoice = (voiceName: string) => {
    if (voicePreviewUrls[voiceName]) {
      playVoicePreviewElement(voiceName);
      return;
    }

    pendingAutoPlayVoiceRef.current = voiceName;
    onPreviewVoice(voiceName);
  };

  const missingPresetsCount = DEFAULT_ACTOR_PRESETS.filter(
    (p) =>
      !actors.some(
        (a) => a.id === p.id || (p.presetKey && a.presetKey === p.presetKey)
      )
  ).length;

  const filteredVoices = GEMINI_VOICES.filter((v) => {
    const q = voiceSearch.trim().toLowerCase();
    if (!q) return true;
    const note = (voiceNotes[v] || "").toLowerCase();
    return v.toLowerCase().includes(q) || note.includes(q);
  });

  return (
    <div className="space-y-8">
      {/* Bagian 1: Pembuat Aktor & Daftar Aktor Tersimpan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Pembuat Aktor */}
        <form
          onSubmit={handleSubmitBuilder}
          className="lg:col-span-7 rounded-xl border border-white/[0.08] bg-[#191C23] p-5 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
            <div>
              <h2 className="font-display text-base md:text-lg font-semibold text-[#F3F4F6]">
                {editingId ? "Ubah Profil Aktor" : "Pembuat Aktor"}
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Racik suara dasar, usia, logat, dan karakter untuk membentuk blok AUDIO PROFILE.
              </p>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={handleResetBuilder}
                className="text-xs text-[#E5A93C] hover:underline"
              >
                + Buat baru saja
              </button>
            )}
          </div>

          {/* 7 Peran Siap Pakai */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-[#E5E7EB]">
              Isi Cepat dari Peran Siap Pakai
            </span>
            <div className="flex flex-wrap gap-1.5">
              {DEFAULT_ACTOR_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleLoadIntoBuilder(preset, false)}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#13151A] text-xs font-medium text-[#E5E7EB] hover:border-[#E5A93C]/50 hover:text-[#FDE68A] whitespace-nowrap transition-colors"
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </div>

          {/* Nama & Suara Dasar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="actor-name-input"
                className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
              >
                Nama Aktor / Peran
              </label>
              <input
                id="actor-name-input"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Misal: Pak RT Tegas"
                className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="actor-voice-select"
                className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
              >
                Suara Dasar Gemini (30 Pilihan)
              </label>
              <select
                id="actor-voice-select"
                value={baseVoice}
                onChange={(e) => setBaseVoice(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
              >
                {GEMINI_VOICES.map((voice) => (
                  <option key={voice} value={voice}>
                    {voice}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Usia & Logat */}
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="actor-age-select"
                  className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
                >
                  Usia Karakter
                </label>
                <select
                  id="actor-age-select"
                  value={age}
                  onChange={(e) => setAge(e.target.value as AgeCategory)}
                  className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
                >
                  {AGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="actor-accent-select"
                  className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
                >
                  Logat Bahasa
                </label>
                <select
                  id="actor-accent-select"
                  value={accent}
                  onChange={(e) => setAccent(e.target.value as AccentOption)}
                  className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
                >
                  {ACCENT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <p className="flex items-center gap-1.5 text-[11px] text-[#9CA3AF]">
              <Info className="w-3.5 h-3.5 text-[#E5A93C] shrink-0" />
              <span>
                Logat dan usia dibuat lewat arahan teks ke model, hasilnya bisa bervariasi.
              </span>
            </p>
          </div>

          {/* 4 Slider Karakter */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            {[
              {
                key: "weight" as const,
                left: "Berat",
                right: "Ringan",
                val: traits.weight,
              },
              {
                key: "rasp" as const,
                left: "Serak",
                right: "Halus",
                val: traits.rasp,
              },
              {
                key: "pace" as const,
                left: "Cepat",
                right: "Lambat",
                val: traits.pace,
              },
              {
                key: "emotionRange" as const,
                left: "Tenang",
                right: "Emosional",
                val: traits.emotionRange,
              },
            ].map((slider) => (
              <div
                key={slider.key}
                className="rounded-lg border border-white/[0.06] bg-[#13151A] p-3 space-y-2"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#D1D5DB]">{slider.left}</span>
                  <span className="font-mono tabular-nums text-[11px] text-[#E5A93C]">
                    {slider.val}
                  </span>
                  <span className="text-[#D1D5DB]">{slider.right}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={slider.val}
                  onChange={(e) =>
                    setTraits((prev) => ({
                      ...prev,
                      [slider.key]: Number(e.target.value),
                    }))
                  }
                  className="studio-range w-full"
                />
              </div>
            ))}
          </div>

          {/* Catatan Pribadi */}
          <div>
            <label
              htmlFor="actor-note-input"
              className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
            >
              Catatan Pribadi (Opsional)
            </label>
            <input
              id="actor-note-input"
              type="text"
              value={personalNotes}
              onChange={(e) => setPersonalNotes(e.target.value)}
              placeholder="Misal: cocok buat narator video dokumenter"
              className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
            />
          </div>

          {/* Pratinjau AUDIO PROFILE */}
          <div className="rounded-lg border border-white/[0.06] bg-[#0C0D10] p-3">
            <span className="block text-[11px] font-medium text-[#9CA3AF] mb-1">
              Pratinjau kalimat arahan (AUDIO PROFILE):
            </span>
            <p className="text-xs leading-relaxed text-[#D1D5DB]">
              {buildAudioProfileText(previewDraftActor)}
            </p>
          </div>

          {builderSavedBanner && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <Check className="w-4 h-4 shrink-0" />
              <span>{builderSavedBanner}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-sm font-semibold hover:bg-[#F0B84E] transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              <span>
                {editingId ? "Simpan Perubahan Aktor" : "Simpan ke Bank Aktor"}
              </span>
            </button>
          </div>
        </form>

        {/* Daftar Aktor Tersimpan (localStorage) */}
        <div className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-[#191C23] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.07]">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                Aktor Tersimpan ({actors.length})
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Tersimpan otomatis di penyimpanan browser Anda.
              </p>
            </div>
            {missingPresetsCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  const restored = onRestorePresets();
                  if (restored > 0) {
                    setBuilderSavedBanner(
                      `${restored} peran bawaan dipulihkan tanpa menghapus aktor buatan Anda.`
                    );
                  }
                }}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E5A93C]/40 bg-[#E5A93C]/10 text-[11px] font-medium text-[#FDE68A] hover:bg-[#E5A93C]/20 whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Pulihkan 7 peran bawaan</span>
              </button>
            )}
          </div>

          <div className="space-y-2.5 max-h-[640px] overflow-y-auto pr-1">
            {actors.map((actor) => {
              const isRenaming = renamingId === actor.id;
              return (
                <div
                  key={actor.id}
                  className="rounded-lg border border-white/[0.07] bg-[#13151A] p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    {isRenaming ? (
                      <div className="flex items-center gap-1.5 flex-1">
                        <input
                          type="text"
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          className="flex-1 rounded-md border border-[#E5A93C] bg-[#0C0D10] px-2.5 py-1 text-xs text-[#F3F4F6] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (renameDraft.trim()) {
                              onRenameActor(actor.id, renameDraft.trim());
                            }
                            setRenamingId(null);
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold"
                        >
                          Simpan
                        </button>
                      </div>
                    ) : (
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#F3F4F6] truncate">
                          {actor.name}
                        </p>
                        <p className="text-xs text-[#9CA3AF] mt-0.5">
                          Suara {actor.baseVoice} · {actor.age} · {actor.accent}
                          {actor.voiceSource === "cloned-gemini"
                            ? " · Racikan Clone"
                            : actor.voiceSource === "external-clone"
                            ? " · Clone Eksternal"
                            : ""}
                        </p>
                      </div>
                    )}

                    {!isRenaming && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleLoadIntoBuilder(actor, true)}
                          className="px-2.5 py-1.5 rounded-md border border-white/[0.08] text-[11px] font-medium text-[#E5E7EB] hover:border-[#E5A93C]/50"
                        >
                          Ubah
                        </button>
                        <button
                          type="button"
                          aria-label={`Ganti nama ${actor.name}`}
                          onClick={() => {
                            setRenamingId(actor.id);
                            setRenameDraft(actor.name);
                          }}
                          className="p-1.5 rounded-md border border-white/[0.08] text-[#9CA3AF] hover:text-[#F3F4F6]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Hapus ${actor.name}`}
                          disabled={actors.length <= 1}
                          onClick={() => onDeleteActor(actor.id)}
                          className="p-1.5 rounded-md border border-white/[0.08] text-[#9CA3AF] hover:text-red-400 disabled:opacity-30"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  {actor.personalNotes && (
                    <p className="text-xs text-[#D1D5DB] leading-relaxed">
                      {actor.personalNotes}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bagian 2: Daftar 30 Suara Bawaan Gemini (Tanpa Deskripsi Karangan) */}
      <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
          <div>
            <h2 className="font-display text-base md:text-lg font-semibold text-[#F3F4F6]">
              30 Suara Bawaan Gemini
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Klik &ldquo;Dengar contoh&rdquo; untuk mendengar karakter aslinya dalam kalimat Bahasa Indonesia, lalu tulis catatan Anda sendiri.
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={voiceSearch}
              onChange={(e) => setVoiceSearch(e.target.value)}
              placeholder="Cari suara atau catatan..."
              className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] pl-9 pr-3 py-2 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {filteredVoices.map((voiceName) => {
            const isLoading = previewLoadingVoice === voiceName;
            const audioUrl = voicePreviewUrls[voiceName];
            const errorMsg = voicePreviewErrors[voiceName];

            return (
              <div
                key={voiceName}
                className="rounded-lg border border-white/[0.07] bg-[#13151A] p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-semibold text-[#F3F4F6]">
                    {voiceName}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setBaseVoice(voiceName);
                        setBuilderSavedBanner(
                          `Suara dasar "${voiceName}" dipilih di Pembuat Aktor.`
                        );
                      }}
                      className="min-h-[32px] px-2.5 py-1 rounded-md border border-white/[0.08] text-[11px] font-medium text-[#D1D5DB] hover:border-white/20"
                    >
                      <Plus className="w-3 h-3 inline mr-1" />
                      Pakai
                    </button>
                    <button
                      type="button"
                      disabled={
                        isLoading || (!audioUrl && isAnyTtsRunning)
                      }
                      onClick={() => handlePreviewVoice(voiceName)}
                      className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-md border border-[#E5A93C]/40 bg-[#E5A93C]/10 text-[11px] font-medium text-[#FDE68A] hover:bg-[#E5A93C]/20 disabled:opacity-50 whitespace-nowrap"
                    >
                      {isLoading ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>Memuat...</span>
                        </>
                      ) : audioUrl ? (
                        <>
                          <Play className="w-3 h-3" />
                          <span>Putar contoh</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3" />
                          <span>Dengar contoh</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <input
                  type="text"
                  value={voiceNotes[voiceName] ?? ""}
                  onChange={(e) => onUpdateVoiceNote(voiceName, e.target.value)}
                  placeholder="Catatan pribadi (misal: cocok buat kakek)"
                  aria-label={`Catatan pribadi untuk suara ${voiceName}`}
                  className="w-full rounded-md border border-white/[0.07] bg-[#0C0D10] px-2.5 py-1.5 text-xs text-[#E5E7EB] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
                />

                {errorMsg && (
                  <div className="flex items-start gap-1.5 text-[11px] text-red-300">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {audioUrl && (
                  <audio
                    id={`voice-audio-${voiceName}`}
                    data-voice-preview="true"
                    controls
                    src={audioUrl}
                    className="w-full h-8"
                  />
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
