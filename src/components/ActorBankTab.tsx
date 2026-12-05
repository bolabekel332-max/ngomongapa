import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Edit3,
  Globe,
  Info,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
} from "lucide-react";
import {
  ACCENT_OPTIONS,
  AGE_OPTIONS,
  DEFAULT_ACTOR_PRESETS,
  GEMINI_VOICES,
} from "../data/presets";
import {
  designVoice,
  fetchCustomVoiceCount,
  fetchVoiceLibrary,
} from "../services/voiceCloneModule";
import type {
  AccentOption,
  ActorProfile,
  ActorTraits,
  AgeCategory,
  VoiceLibraryItem,
} from "../types/studio";
import {
  base64AudioToWavBytes,
  createWavBlobUrl,
} from "../utils/audioEngine";
import { buildVoiceDesignDescription } from "../utils/promptBuilder";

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

const MAX_CUSTOM_VOICES_QUOTA = 200;

const PRESET_VOICE_DESIGN_SPECS: Array<{
  presetKey: string;
  presetId: string;
  defaultName: string;
  gender: "male" | "female";
  description: string;
}> = [
  {
    presetKey: "bapak-warung",
    presetId: "preset-bapak-warung",
    defaultName: "Bapak Warung",
    gender: "male",
    description:
      "A friendly middle-aged Javanese-accented Indonesian man in his 50s, warm slightly gravelly voice, relaxed and chatty.",
  },
  {
    presetKey: "ibu-kos",
    presetId: "preset-ibu-kos",
    defaultName: "Ibu Kos Cerewet",
    gender: "female",
    description:
      "A sharp-tongued middle-aged Betawi-accented Indonesian woman in her 50s, quick and nagging, very expressive.",
  },
  {
    presetKey: "abang-ojol",
    presetId: "preset-abang-ojol",
    defaultName: "Abang Ojol",
    gender: "male",
    description:
      "A cheerful young Betawi-accented Indonesian man in his 20s, casual street slang, energetic and friendly.",
  },
  {
    presetKey: "kakek-bijak",
    presetId: "preset-kakek-bijak",
    defaultName: "Kakek Bijak",
    gender: "male",
    description:
      "An elderly Javanese-accented Indonesian grandfather in his 70s, deep gravelly voice, slow, calm and wise.",
  },
  {
    presetKey: "penyiar-radio",
    presetId: "preset-penyiar-radio",
    defaultName: "Penyiar Radio",
    gender: "female",
    description:
      "A warm, clear Indonesian radio announcer in her 30s, smooth and friendly, standard Indonesian.",
  },
  {
    presetKey: "mc-acara",
    presetId: "preset-mc-acara",
    defaultName: "MC Acara",
    gender: "male",
    description:
      "A loud, lively Indonesian male master of ceremonies in his 30s, charismatic, fast and energetic, standard Indonesian.",
  },
  {
    presetKey: "tokoh-antagonis",
    presetId: "preset-tokoh-antagonis",
    defaultName: "Tokoh Antagonis",
    gender: "male",
    description:
      "A cold, menacing Indonesian man in his 40s, low and slow, quiet intimidation, standard Indonesian.",
  },
];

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

function playVoicePreviewElement(elementId: string) {
  document
    .querySelectorAll<HTMLAudioElement>("audio[data-voice-preview='true']")
    .forEach((el) => {
      if (el.id !== elementId) {
        el.pause();
      }
    });
  const audioEl = document.getElementById(
    elementId
  ) as HTMLAudioElement | null;
  if (audioEl) {
    audioEl.currentTime = 0;
    audioEl.play().catch(() => undefined);
  }
}

function getActorSourceSubtitle(actor: ActorProfile): string {
  if (actor.voiceSource === "replicated-gemini") {
    return "Replikasi Suara Gemini";
  }
  if (actor.voiceSource === "designed-gemini") {
    return `Desain Suara Gemini · ${actor.age} · ${actor.accent}`;
  }
  const baseLabel = GEMINI_VOICES.includes(actor.baseVoice)
    ? `Suara ${actor.baseVoice}`
    : `Perpustakaan (${actor.baseVoice.slice(0, 18)})`;
  return `${baseLabel} · ${actor.age} · ${actor.accent}`;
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
  const [gender, setGender] = useState<"male" | "female" | "neutral">("neutral");
  const [traits, setTraits] = useState<ActorTraits>(DEFAULT_TRAITS);
  const [personalNotes, setPersonalNotes] = useState("");
  const [builderSavedBanner, setBuilderSavedBanner] = useState<string | null>(
    null
  );

  // Voice Design State
  const [designDescription, setDesignDescription] = useState(() =>
    buildVoiceDesignDescription({
      age: "dewasa",
      accent: "Indonesia baku",
      traits: DEFAULT_TRAITS,
      gender: "neutral",
    })
  );
  const [isDesignDescEdited, setIsDesignDescEdited] = useState(false);
  const [isDesigningVoice, setIsDesigningVoice] = useState(false);
  const [designError, setDesignError] = useState<string | null>(null);
  const [designSampleUrl, setDesignSampleUrl] = useState<string | null>(null);
  const designSampleUrlRef = useRef<string | null>(null);
  designSampleUrlRef.current = designSampleUrl;
  const designDescriptionRef = useRef(designDescription);
  designDescriptionRef.current = designDescription;

  // Batch Upgrade 7 Preset Roles State
  const [showPresetUpgradeConfirm, setShowPresetUpgradeConfirm] = useState(false);
  const [isUpgradingPresets, setIsUpgradingPresets] = useState(false);
  const [presetUpgradeProgress, setPresetUpgradeProgress] = useState<{
    current: number;
    total: number;
    currentName: string;
  } | null>(null);
  const [presetUpgradeSummary, setPresetUpgradeSummary] = useState<{
    succeeded: string[];
    failed: Array<{ name: string; reason: string }>;
    stoppedEarlyReason?: string;
  } | null>(null);

  // Custom Voices Quota Counter
  const [customVoiceCount, setCustomVoiceCount] = useState<number | null>(null);

  // Rename inline state
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // 30 Gemini voices search state + auto-play on first generate
  const [voiceSearch, setVoiceSearch] = useState("");
  const pendingAutoPlayVoiceRef = useRef<string | null>(null);

  // Indonesian Voice Library State
  const [libraryVoices, setLibraryVoices] = useState<VoiceLibraryItem[]>([]);
  const [librarySearch, setLibrarySearch] = useState("");
  const [libraryGender, setLibraryGender] = useState<string>("");
  const [libraryNextToken, setLibraryNextToken] = useState<string | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryLoadingMore, setLibraryLoadingMore] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);

  const isMountedRef = useRef(true);

  const refreshCustomCount = async () => {
    try {
      const count = await fetchCustomVoiceCount();
      if (isMountedRef.current) {
        setCustomVoiceCount(count);
      }
    } catch {
      // Abaikan diam-diam bila API custom-count belum tersedia atau belum Tier 1
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    void refreshCustomCount();
    return () => {
      isMountedRef.current = false;
      if (designSampleUrlRef.current?.startsWith("blob:")) {
        URL.revokeObjectURL(designSampleUrlRef.current);
      }
    };
  }, []);

  // Refresh custom count when actors length changes (e.g., after deletion)
  useEffect(() => {
    void refreshCustomCount();
  }, [actors.length]);

  const clearDesignSample = () => {
    if (designSampleUrlRef.current?.startsWith("blob:")) {
      URL.revokeObjectURL(designSampleUrlRef.current);
    }
    setDesignSampleUrl(null);
  };

  useEffect(() => {
    if (!isDesignDescEdited) {
      const nextDesc = buildVoiceDesignDescription({
        age,
        accent,
        traits,
        gender,
      });
      if (nextDesc !== designDescriptionRef.current) {
        clearDesignSample();
        setDesignDescription(nextDesc);
      }
    }
  }, [age, accent, traits, gender, isDesignDescEdited]);

  useEffect(() => {
    const pending = pendingAutoPlayVoiceRef.current;
    if (pending && voicePreviewUrls[pending]) {
      pendingAutoPlayVoiceRef.current = null;
      requestAnimationFrame(() => {
        playVoicePreviewElement(`voice-audio-${pending}`);
      });
    }
  }, [voicePreviewUrls]);

  // Load Indonesian Voice Library (debounced on search/gender)
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLibraryLoading(true);
      setLibraryError(null);
      try {
        const res = await fetchVoiceLibrary({
          search: librarySearch,
          gender: libraryGender,
        });
        if (!cancelled && isMountedRef.current) {
          setLibraryVoices(res.voices);
          setLibraryNextToken(res.nextPageToken);
        }
      } catch (err) {
        if (!cancelled && isMountedRef.current) {
          setLibraryError(
            err instanceof Error
              ? err.message
              : "Gagal memuat Perpustakaan Suara Indonesia."
          );
        }
      } finally {
        if (!cancelled && isMountedRef.current) {
          setLibraryLoading(false);
        }
      }
    }, 280);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [librarySearch, libraryGender]);

  const handleLoadMoreLibrary = async () => {
    if (!libraryNextToken || libraryLoadingMore) return;
    setLibraryLoadingMore(true);
    setLibraryError(null);
    try {
      const res = await fetchVoiceLibrary({
        search: librarySearch,
        gender: libraryGender,
        pageToken: libraryNextToken,
      });
      if (isMountedRef.current) {
        setLibraryVoices((prev) => [...prev, ...res.voices]);
        setLibraryNextToken(res.nextPageToken);
      }
    } catch (err) {
      if (isMountedRef.current) {
        setLibraryError(
          err instanceof Error
            ? err.message
            : "Gagal memuat halaman berikutnya."
        );
      }
    } finally {
      if (isMountedRef.current) {
        setLibraryLoadingMore(false);
      }
    }
  };

  const handleLoadIntoBuilder = (actor: ActorProfile, asEdit: boolean) => {
    setEditingId(asEdit ? actor.id : null);
    setName(asEdit ? actor.name : `${actor.name} (Salinan)`);
    setBaseVoice(actor.baseVoice);
    setAge(actor.age);
    setAccent(actor.accent);
    setGender(actor.gender ?? "neutral");
    setTraits({ ...actor.traits });
    setPersonalNotes(actor.personalNotes);
    setIsDesignDescEdited(false);
    setBuilderSavedBanner(null);
    setDesignError(null);
  };

  const handleResetBuilder = () => {
    setEditingId(null);
    setName("Aktor Baru");
    setBaseVoice("Kore");
    setAge("dewasa");
    setAccent("Indonesia baku");
    setGender("neutral");
    setTraits(DEFAULT_TRAITS);
    setPersonalNotes("");
    setIsDesignDescEdited(false);
    setDesignError(null);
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

    const updatedActor: ActorProfile = existing
      ? {
          ...existing,
          id,
          name: cleanName,
          baseVoice,
          age,
          accent,
          gender,
          traits: { ...traits },
          personalNotes: personalNotes.trim(),
        }
      : {
          id,
          name: cleanName,
          baseVoice,
          age,
          accent,
          gender,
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

  const handleDesignVoice = async () => {
    if (isDesigningVoice || isUpgradingPresets) return;
    const cleanName = name.trim() || "Suara Deskripsi Baru";
    const cleanDesc = designDescription.trim();
    if (!cleanDesc) {
      setDesignError("Isi deskripsi suara terlebih dahulu.");
      return;
    }

    setIsDesigningVoice(true);
    setDesignError(null);
    setBuilderSavedBanner(null);

    try {
      const res = await designVoice({
        displayName: cleanName,
        description: cleanDesc.slice(0, 500),
        gender,
        languageCode: "id-ID",
      });
      if (!isMountedRef.current) return;

      if (res.sampleAudio) {
        const { wavBytes } = base64AudioToWavBytes(
          res.sampleAudio,
          res.sampleMimeType
        );
        const url = createWavBlobUrl(wavBytes);
        if (designSampleUrlRef.current?.startsWith("blob:")) {
          URL.revokeObjectURL(designSampleUrlRef.current);
        }
        setDesignSampleUrl(url);
        requestAnimationFrame(() => {
          const el = document.getElementById(
            "designed-voice-sample-audio"
          ) as HTMLAudioElement | null;
          if (el) {
            el.currentTime = 0;
            void el.play().catch(() => {});
          }
        });
      }

      const newActor: ActorProfile = {
        id: `designed-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: res.displayName || cleanName,
        baseVoice,
        age,
        accent,
        gender,
        traits: { ...traits },
        personalNotes: personalNotes.trim() || cleanDesc,
        voiceSource: "designed-gemini",
        clonedVoiceId: res.voiceId,
        cloneProvider: "Gemini Voice Design",
        cloneSampleSummary: cleanDesc,
      };
      onSaveActor(newActor);
      setEditingId(newActor.id);
      setBuilderSavedBanner(
        `Suara kustom "${newActor.name}" berhasil dibuat dari deskripsi dan disimpan ke Bank Aktor.`
      );
      void refreshCustomCount();
    } catch (err) {
      if (isMountedRef.current) {
        setDesignError(
          err instanceof Error
            ? err.message
            : "Gagal membuat suara dari deskripsi."
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsDesigningVoice(false);
      }
    }
  };

  const upgradablePresetTargets = PRESET_VOICE_DESIGN_SPECS.flatMap((spec) => {
    const actor = actors.find(
      (a) => a.presetKey === spec.presetKey || a.id === spec.presetId
    );
    if (!actor || (actor.voiceSource && actor.voiceSource !== "gemini")) {
      return [];
    }
    return [{ spec, actor }];
  });

  const handleUpgradePresets = async () => {
    if (isUpgradingPresets || upgradablePresetTargets.length === 0) return;

    const targets = [...upgradablePresetTargets];
    setShowPresetUpgradeConfirm(false);
    setIsUpgradingPresets(true);
    setPresetUpgradeSummary(null);

    const succeeded: string[] = [];
    const failed: Array<{ name: string; reason: string }> = [];
    let stoppedEarlyReason: string | undefined;

    try {
      for (let i = 0; i < targets.length; i++) {
        if (!isMountedRef.current) break;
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

          if (!isMountedRef.current) break;

          onSaveActor({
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

      if (isMountedRef.current) {
        setPresetUpgradeSummary({
          succeeded,
          failed,
          stoppedEarlyReason,
        });
        void refreshCustomCount();
      }
    } finally {
      if (isMountedRef.current) {
        setIsUpgradingPresets(false);
        setPresetUpgradeProgress(null);
      }
    }
  };

  const handlePreviewVoice = (voiceIdOrName: string) => {
    if (voicePreviewUrls[voiceIdOrName]) {
      playVoicePreviewElement(`voice-audio-${voiceIdOrName}`);
      return;
    }

    pendingAutoPlayVoiceRef.current = voiceIdOrName;
    onPreviewVoice(voiceIdOrName);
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

  const isBaseVoiceInDefault30 = GEMINI_VOICES.includes(baseVoice);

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
                Pilih suara dasar atau buat suara baru dari deskripsi bahasa Inggris untuk akun Gemini Anda.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono tabular-nums text-[11px] text-[#E5A93C]">
                {customVoiceCount !== null
                  ? `${customVoiceCount}/${MAX_CUSTOM_VOICES_QUOTA} suara kustom di akun`
                  : `—/${MAX_CUSTOM_VOICES_QUOTA} suara kustom di akun`}
              </span>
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
                Suara Dasar Gemini
              </label>
              <select
                id="actor-voice-select"
                value={baseVoice}
                onChange={(e) => setBaseVoice(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
              >
                {!isBaseVoiceInDefault30 && (
                  <option value={baseVoice}>
                    Perpustakaan: {baseVoice}
                  </option>
                )}
                {GEMINI_VOICES.map((voice) => (
                  <option key={voice} value={voice}>
                    {voice}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Usia, Logat, & Gender */}
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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

              <div>
                <label
                  htmlFor="actor-gender-select"
                  className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
                >
                  Gender (Desain Suara)
                </label>
                <select
                  id="actor-gender-select"
                  value={gender}
                  onChange={(e) =>
                    setGender(e.target.value as "male" | "female" | "neutral")
                  }
                  className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
                >
                  <option value="neutral">Netral</option>
                  <option value="male">Pria</option>
                  <option value="female">Wanita</option>
                </select>
              </div>
            </div>

            <p className="flex items-start gap-1.5 text-[11px] text-[#9CA3AF]">
              <Info className="w-3.5 h-3.5 text-[#E5A93C] shrink-0 mt-0.5" />
              <span>
                Berat/tekstur/usia/logat hanya dipakai saat membuat suara dari deskripsi; suara bawaan menentukan identitasnya. Hanya Tempo (cepat/lambat) dan Ekspresi yang masuk ke gaya sintesis.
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

          {/* Desain Suara Baru dari Deskripsi (Voice Design Gemini 3.8) */}
          <div className="rounded-xl border border-[#E5A93C]/25 bg-[#13151A] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F3F4F6]">
                Deskripsi Suara Baru (Bahasa Inggris, untuk Voice Design)
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const nextDesc = buildVoiceDesignDescription({
                      age,
                      accent,
                      traits,
                      gender,
                    });
                    if (nextDesc !== designDescription) {
                      clearDesignSample();
                    }
                    setIsDesignDescEdited(false);
                    setDesignDescription(nextDesc);
                  }}
                  className="text-[11px] text-[#9CA3AF] hover:text-[#E5A93C]"
                >
                  Susun dari pengaturan
                </button>
                <span className="font-mono tabular-nums text-[11px] text-[#9CA3AF]">
                  {designDescription.length}/500
                </span>
              </div>
            </div>
            <textarea
              rows={2}
              maxLength={500}
              value={designDescription}
              onChange={(e) => {
                const nextDesc = e.target.value.slice(0, 500);
                if (nextDesc !== designDescription) {
                  clearDesignSample();
                }
                setIsDesignDescEdited(true);
                setDesignDescription(nextDesc);
              }}
              placeholder="A middle-aged Javanese-accented Indonesian man, warm deep voice, measured pace."
              className="w-full rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
            />

            {designError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <span>{designError}</span>
              </div>
            )}

            {designSampleUrl && (
              <div className="rounded-lg border border-white/[0.08] bg-[#0C0D10] p-2.5 space-y-1.5">
                <span className="block text-[11px] text-[#9CA3AF]">
                  Contoh audio suara hasil deskripsi:
                </span>
                <audio
                  id="designed-voice-sample-audio"
                  controls
                  src={designSampleUrl}
                  className="w-full h-9"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[#9CA3AF]">
                Menghasilkan ID suara kustom tersimpan di akun Gemini Anda.
              </span>
              <button
                type="button"
                disabled={isDesigningVoice || !designDescription.trim()}
                onClick={() => void handleDesignVoice()}
                className="inline-flex items-center gap-2 min-h-[38px] px-4 py-2 rounded-lg border border-[#E5A93C]/50 bg-[#E5A93C]/15 text-xs font-semibold text-[#FDE68A] hover:bg-[#E5A93C]/25 disabled:opacity-45 whitespace-nowrap transition-colors"
              >
                {isDesigningVoice ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Membuat suara...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Buat suara baru dari deskripsi</span>
                  </>
                )}
              </button>
            </div>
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
            <div className="flex flex-wrap items-center gap-2">
              {upgradablePresetTargets.length > 0 && (
                <button
                  type="button"
                  disabled={isUpgradingPresets || isDesigningVoice}
                  onClick={() => {
                    setPresetUpgradeSummary(null);
                    setShowPresetUpgradeConfirm((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E5A93C]/50 bg-[#E5A93C]/15 text-[11px] font-medium text-[#FDE68A] hover:bg-[#E5A93C]/25 disabled:opacity-45 whitespace-nowrap"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Ubah 7 peran bawaan jadi suara desain</span>
                </button>
              )}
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
          </div>

          {showPresetUpgradeConfirm && !isUpgradingPresets && (
            <div className="rounded-lg border border-[#E5A93C]/40 bg-[#13151A] p-3.5 space-y-2.5">
              <p className="text-xs text-[#F3F4F6] leading-relaxed">
                Ini membuat sampai 7 suara kustom di akun Gemini (memakai 7 dari 200 slot, butuh akun berbayar Tier 1)
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPresetUpgradeConfirm(false)}
                  className="min-h-[32px] px-3 py-1 rounded-md border border-white/[0.12] text-xs font-medium text-[#D1D5DB] hover:bg-white/[0.05]"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={() => void handleUpgradePresets()}
                  className="min-h-[32px] px-3.5 py-1 rounded-md bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E]"
                >
                  Lanjutkan
                </button>
              </div>
            </div>
          )}

          {isUpgradingPresets && presetUpgradeProgress && (
            <div className="flex items-center gap-2.5 rounded-lg border border-[#E5A93C]/35 bg-[#13151A] px-3 py-2.5 text-xs text-[#FDE68A]">
              <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[#E5A93C]" />
              <span className="font-mono tabular-nums font-semibold">
                {presetUpgradeProgress.current}/{presetUpgradeProgress.total}
              </span>
              <span className="truncate">
                Membuat suara desain untuk {presetUpgradeProgress.currentName}...
              </span>
            </div>
          )}

          {presetUpgradeSummary && (
            <div className="rounded-lg border border-white/[0.1] bg-[#13151A] p-3 space-y-2 text-xs">
              {presetUpgradeSummary.succeeded.length > 0 && (
                <p className="text-emerald-300 leading-relaxed">
                  Berhasil ({presetUpgradeSummary.succeeded.length}):{" "}
                  {presetUpgradeSummary.succeeded.join(", ")}.
                </p>
              )}
              {presetUpgradeSummary.failed.length > 0 && (
                <div className="space-y-1 text-red-300">
                  <p className="font-medium">
                    Gagal ({presetUpgradeSummary.failed.length}):{" "}
                    {presetUpgradeSummary.failed
                      .map((f) => f.name)
                      .join(", ")}
                    .
                  </p>
                  {presetUpgradeSummary.stoppedEarlyReason && (
                    <p className="text-[11px] text-red-200/90">
                      {presetUpgradeSummary.stoppedEarlyReason}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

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
                        <p className="text-xs text-[#9CA3AF] mt-0.5 truncate">
                          {getActorSourceSubtitle(actor)}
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

      {/* Bagian 2: Perpustakaan Suara Indonesia (Google Voice Library id-ID) */}
      <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
          <div>
            <h2 className="font-display text-base md:text-lg font-semibold text-[#F3F4F6] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#E5A93C]" />
              <span>Perpustakaan Suara Indonesia</span>
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Suara bawaan katalog Google berbahasa Indonesia (id-ID). Dengarkan contoh lalu klik &ldquo;Pakai&rdquo; untuk memasukkan ID-nya ke Pembuat Aktor.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <select
              aria-label="Filter gender perpustakaan suara"
              value={libraryGender}
              onChange={(e) => setLibraryGender(e.target.value)}
              className="min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
            >
              <option value="">Semua Gender</option>
              <option value="male">Pria</option>
              <option value="female">Wanita</option>
              <option value="neutral">Netral</option>
            </select>

            <div className="relative flex-1 sm:w-56">
              <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder="Cari suara Indonesia..."
                className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] pl-9 pr-3 py-2 text-xs text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {libraryError && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
            <span>{libraryError}</span>
          </div>
        )}

        {libraryLoading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9CA3AF]">
            <Loader2 className="w-4 h-4 animate-spin text-[#E5A93C]" />
            <span>Memuat Perpustakaan Suara Indonesia...</span>
          </div>
        ) : libraryVoices.length === 0 ? (
          <p className="text-xs text-[#9CA3AF] py-4">
            Tidak ada suara ditemukan untuk pencarian atau filter saat ini.
          </p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {libraryVoices.map((item) => {
                const isLoading = previewLoadingVoice === item.id;
                const audioUrl = voicePreviewUrls[item.id];
                const errorMsg = voicePreviewErrors[item.id];

                return (
                  <div
                    key={item.id}
                    className="rounded-lg border border-white/[0.07] bg-[#13151A] p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-display text-sm font-semibold text-[#F3F4F6] truncate">
                          {item.displayName}
                        </p>
                        <p className="text-[11px] text-[#9CA3AF] mt-0.5 truncate">
                          {[item.gender, item.accent, item.languageCode]
                            .filter(Boolean)
                            .join(" · ") || item.id}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setBaseVoice(item.id);
                            setBuilderSavedBanner(
                              `Suara "${item.displayName}" dari Perpustakaan Indonesia dipilih di Pembuat Aktor.`
                            );
                          }}
                          className="min-h-[32px] px-2.5 py-1 rounded-md border border-white/[0.08] text-[11px] font-medium text-[#D1D5DB] hover:border-white/20"
                        >
                          <Plus className="w-3 h-3 inline mr-1" />
                          Pakai
                        </button>
                        <button
                          type="button"
                          disabled={isLoading || (!audioUrl && isAnyTtsRunning)}
                          onClick={() => handlePreviewVoice(item.id)}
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

                    {item.description && (
                      <p className="text-[11px] text-[#D1D5DB] leading-relaxed line-clamp-2">
                        {item.description}
                      </p>
                    )}

                    {errorMsg && (
                      <div className="flex items-start gap-1.5 text-[11px] text-red-300">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-400" />
                        <span>{errorMsg}</span>
                      </div>
                    )}

                    {audioUrl && (
                      <audio
                        id={`voice-audio-${item.id}`}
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

            {libraryNextToken && (
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={libraryLoadingMore}
                  onClick={() => void handleLoadMoreLibrary()}
                  className="inline-flex items-center gap-2 min-h-[38px] px-4 py-2 rounded-lg border border-white/[0.1] bg-[#13151A] text-xs font-medium text-[#E5E7EB] hover:border-[#E5A93C]/45 disabled:opacity-45"
                >
                  {libraryLoadingMore && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>Muat lebih banyak</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Bagian 3: Daftar 30 Suara Bawaan Gemini */}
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
