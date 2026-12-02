import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Info,
  Loader2,
  Mic,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserPlus,
} from "lucide-react";
import {
  ACCENT_OPTIONS,
  AGE_OPTIONS,
  GEMINI_VOICES,
} from "../data/presets";
import {
  generateClonedActorPreviewAudio,
  generateVoicePreviewAudio,
} from "../services/ttsClient";
import {
  MAX_CLONE_SAMPLE_BYTES,
  voiceCloneService,
} from "../services/voiceCloneModule";
import type {
  AccentOption,
  ActorProfile,
  AgeCategory,
  VoiceCloneResult,
} from "../types/studio";
import { buildAudioProfileText } from "../utils/promptBuilder";

interface VoiceCloneTabProps {
  actors: ActorProfile[];
  isAnyTtsRunning: boolean;
  onSaveActor: (actor: ActorProfile) => void;
  onDeleteActor: (actorId: string) => void;
  onUseActorInEditor: (actor: ActorProfile) => void;
  onPreviewRunningChange?: (running: boolean) => void;
}

const SAMPLE_DEMO_VOICES = [
  { voice: "Kore", label: "Kore (Wanita Jernih)" },
  { voice: "Fenrir", label: "Fenrir (Pria Berat)" },
  { voice: "Puck", label: "Puck (Pria Energik)" },
  { voice: "Aoede", label: "Aoede (Wanita Hangat)" },
] as const;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function revokeBlobUrl(url: string | null) {
  if (url && url.startsWith("blob:")) {
    URL.revokeObjectURL(url);
  }
}

function inferAudioMimeType(file: File): string | null {
  const rawType = file.type.split(";")[0].trim().toLowerCase();
  if (
    rawType &&
    rawType !== "application/octet-stream" &&
    (rawType.startsWith("audio/") || rawType === "video/webm")
  ) {
    return rawType === "video/webm" ? "audio/webm" : rawType;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const extMap: Record<string, string> = {
    wav: "audio/wav",
    mp3: "audio/mpeg",
    webm: "audio/webm",
    ogg: "audio/ogg",
    opus: "audio/ogg",
    m4a: "audio/mp4",
    mp4: "audio/mp4",
    aac: "audio/aac",
    flac: "audio/flac",
  };
  return extMap[ext] ?? null;
}

export function VoiceCloneTab({
  actors,
  isAnyTtsRunning,
  onSaveActor,
  onDeleteActor,
  onUseActorInEditor,
  onPreviewRunningChange,
}: VoiceCloneTabProps) {
  const status = voiceCloneService.getStatus();
  const clonedActors = voiceCloneService.listClonedActors(actors);

  // Input form state
  const [actorName, setActorName] = useState("");
  const [inputMode, setInputMode] = useState<"upload" | "record">("upload");
  const [sampleBlob, setSampleBlob] = useState<Blob | null>(null);
  const [sampleMimeType, setSampleMimeType] = useState<string>("");
  const [sampleLabel, setSampleLabel] = useState<string>("");
  const [samplePreviewUrl, setSamplePreviewUrl] = useState<string | null>(null);
  const [extraNotes, setExtraNotes] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  // Analysis & result state
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isLoadingDemoSample, setIsLoadingDemoSample] = useState(false);
  const [demoVoiceIdx, setDemoVoiceIdx] = useState(0);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [cloneResult, setCloneResult] = useState<VoiceCloneResult | null>(null);
  const [draftActor, setDraftActor] = useState<ActorProfile | null>(null);

  // Synthesized preview state
  const [previewSentence, setPreviewSentence] = useState(
    "Halo! Ini hasil racikan karakter suara saya dalam Bahasa Indonesia."
  );
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [generatedPreviewUrl, setGeneratedPreviewUrl] = useState<string | null>(
    null
  );
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const samplePreviewUrlRef = useRef<string | null>(null);
  const generatedPreviewUrlRef = useRef<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const recordingSecondsRef = useRef<number>(0);
  const isMountedRef = useRef<boolean>(true);
  const previewAbortRef = useRef<AbortController | null>(null);

  samplePreviewUrlRef.current = samplePreviewUrl;
  generatedPreviewUrlRef.current = generatedPreviewUrl;

  const stopRecordingResources = () => {
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        track.stop();
      }
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Abaikan jika sudah berhenti
        }
      }
      stopRecordingResources();
      revokeBlobUrl(samplePreviewUrlRef.current);
      revokeBlobUrl(generatedPreviewUrlRef.current);
      onPreviewRunningChange?.(false);
    };
  }, [onPreviewRunningChange]);

  const setNewSample = (blob: Blob | null, mime: string, label: string) => {
    revokeBlobUrl(samplePreviewUrlRef.current);
    if (!blob) {
      setSampleBlob(null);
      setSampleMimeType("");
      setSampleLabel("");
      setSamplePreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setSampleBlob(blob);
    setSampleMimeType(mime);
    setSampleLabel(label);
    setSamplePreviewUrl(url);
    setAnalyzeError(null);
    setMicError(null);
  };

  const clearGeneratedPreview = () => {
    revokeBlobUrl(generatedPreviewUrlRef.current);
    setGeneratedPreviewUrl(null);
    setPreviewError(null);
  };

  const handleLoadGeminiSample = async (voiceChoice?: string) => {
    if (isLoadingDemoSample || isAnalyzing) return;
    const target =
      SAMPLE_DEMO_VOICES.find((v) => v.voice === voiceChoice) ??
      SAMPLE_DEMO_VOICES[demoVoiceIdx % SAMPLE_DEMO_VOICES.length];

    setIsLoadingDemoSample(true);
    setAnalyzeError(null);
    try {
      const res = await generateVoicePreviewAudio(target.voice);
      if (!isMountedRef.current) return;
      const wavBlob = new Blob([res.wavBytes.slice().buffer], {
        type: "audio/wav",
      });
      if (!actorName.trim()) {
        setActorName(`Contoh ${target.voice}`);
      }
      setNewSample(
        wavBlob,
        "audio/wav",
        `sampel-gemini-${target.voice.toLowerCase()}.wav · ${formatFileSize(wavBlob.size)}`
      );
      setDemoVoiceIdx((prev) => (prev + 1) % SAMPLE_DEMO_VOICES.length);
    } catch (err) {
      if (!isMountedRef.current) return;
      setAnalyzeError(
        err instanceof Error
          ? err.message
          : "Gagal mengambil contoh suara dari Gemini. Coba lagi sebentar."
      );
    } finally {
      if (isMountedRef.current) {
        setIsLoadingDemoSample(false);
      }
    }
  };

  const handleFileSelected = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_CLONE_SAMPLE_BYTES) {
      setAnalyzeError(
        `Ukuran berkas (${formatFileSize(file.size)}) melebihi batas 4,5 MB. Gunakan klip suara 5–30 detik.`
      );
      return;
    }
    const mime = inferAudioMimeType(file);
    if (!mime) {
      setAnalyzeError(
        "Format berkas tidak didukung. Gunakan file audio .wav, .mp3, .m4a, .webm, .ogg, atau .flac."
      );
      return;
    }
    setNewSample(file, mime, `${file.name} · ${formatFileSize(file.size)}`);
  };

  const handleStartRecording = async () => {
    setMicError(null);
    setAnalyzeError(null);

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setMicError(
        "Browser ini belum mendukung rekaman mikrofon langsung. Silakan unggah berkas audio."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      recordChunksRef.current = [];

      const preferredTypes = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg",
      ];
      const supportedType = preferredTypes.find((t) =>
        MediaRecorder.isTypeSupported(t)
      );
      const recorder = supportedType
        ? new MediaRecorder(stream, { mimeType: supportedType })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          recordChunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || supportedType || "audio/webm";
        const recorded = new Blob(recordChunksRef.current, { type: mime });
        const elapsed = recordingSecondsRef.current;
        stopRecordingResources();
        if (!isMountedRef.current) return;
        setIsRecording(false);
        if (recorded.size > 0) {
          setNewSample(
            recorded,
            mime,
            `Rekaman mikrofon (${formatTimer(Math.max(1, elapsed))}) · ${formatFileSize(recorded.size)}`
          );
        }
      };

      recorder.start();
      setIsRecording(true);
      recordingSecondsRef.current = 0;
      setRecordingSeconds(0);
      recordTimerRef.current = setInterval(() => {
        setRecordingSeconds((sec) => {
          const next = sec + 1;
          recordingSecondsRef.current = next;
          if (next >= 45) {
            if (
              mediaRecorderRef.current &&
              mediaRecorderRef.current.state !== "inactive"
            ) {
              mediaRecorderRef.current.stop();
            }
          }
          return next;
        });
      }, 1000);
    } catch {
      stopRecordingResources();
      setIsRecording(false);
      setMicError(
        "Izin mikrofon ditolak atau tidak tersedia. Aktifkan izin mikrofon atau unggah berkas audio."
      );
    }
  };

  const handleStopRecording = () => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== "inactive"
    ) {
      mediaRecorderRef.current.stop();
    } else {
      stopRecordingResources();
      setIsRecording(false);
    }
  };

  const handleAnalyzeSample = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAnalyzing || isRecording || !sampleBlob) return;

    setIsAnalyzing(true);
    setAnalyzeError(null);
    setSavedNotice(null);
    clearGeneratedPreview();

    try {
      const result = await voiceCloneService.cloneVoice({
        actorName,
        sampleBlob,
        mimeType: sampleMimeType,
        fileName: sampleLabel,
        consentConfirmed,
        extraNotes,
      });
      setCloneResult(result);
      setDraftActor(result.actorProfile);
    } catch (err) {
      setAnalyzeError(
        err instanceof Error
          ? err.message
          : "Gagal menganalisis sampel suara. Coba lagi sebentar lagi."
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  const updateDraftActor = (patch: Partial<ActorProfile>) => {
    setDraftActor((prev) => {
      if (!prev) return prev;
      return { ...prev, ...patch };
    });
    clearGeneratedPreview();
    setSavedNotice(null);
  };

  const handleListenPreview = async () => {
    if (!draftActor || isPreviewLoading || isAnyTtsRunning) return;
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;

    setIsPreviewLoading(true);
    setPreviewError(null);
    onPreviewRunningChange?.(true);
    clearGeneratedPreview();

    try {
      const res = await generateClonedActorPreviewAudio(
        draftActor,
        previewSentence,
        controller.signal
      );
      if (!isMountedRef.current || controller.signal.aborted) {
        revokeBlobUrl(res.audioUrl);
        return;
      }
      setGeneratedPreviewUrl(res.audioUrl);
      requestAnimationFrame(() => {
        if (previewAudioRef.current) {
          previewAudioRef.current.currentTime = 0;
          void previewAudioRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (isMountedRef.current) {
        setPreviewError(
          err instanceof Error
            ? err.message
            : "Gagal memutar contoh suara racikan."
        );
      }
    } finally {
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsPreviewLoading(false);
      }
      onPreviewRunningChange?.(false);
    }
  };

  const handleSaveToBank = () => {
    if (!draftActor) return;
    const cleanActor: ActorProfile = {
      ...draftActor,
      name: draftActor.name.trim() || "Karakter Clone",
    };
    onSaveActor(cleanActor);
    setSavedNotice(`"${cleanActor.name}" disimpan ke Bank Aktor.`);
  };

  const handleSaveAndUse = () => {
    if (!draftActor) return;
    const cleanActor: ActorProfile = {
      ...draftActor,
      name: draftActor.name.trim() || "Karakter Clone",
    };
    onUseActorInEditor(cleanActor);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Info Mode Aktif */}
      <div className="flex items-start gap-3 rounded-xl border border-white/[0.08] bg-[#191C23] px-4 py-3.5 text-xs text-[#D1D5DB] leading-relaxed">
        <Info className="w-4 h-4 text-[#E5A93C] shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-[#F3F4F6]">
            Clone Suara · {status.providerName}:
          </span>{" "}
          <span>{status.reasonId}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Kolom Kiri: Input Sampel Rekaman */}
        <form
          onSubmit={handleAnalyzeSample}
          className="lg:col-span-6 rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-5"
        >
          <div className="pb-3 border-b border-white/[0.07]">
            <h2 className="font-display text-base md:text-lg font-semibold text-[#F3F4F6]">
              1. Siapkan Sampel Suara
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Unggah atau rekam suara referensi berdurasi 5–30 detik yang jernih tanpa musik latar.
            </p>
          </div>

          <div>
            <label
              htmlFor="clone-actor-name"
              className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
            >
              Nama Karakter
            </label>
            <input
              id="clone-actor-name"
              type="text"
              required
              value={actorName}
              onChange={(e) => setActorName(e.target.value)}
              placeholder="Misal: Bang Jali, Narator Dokumenter"
              className="w-full min-h-[44px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
            />
          </div>

          {/* Segmented Input Mode */}
          <div className="space-y-3">
            <div className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#0C0D10] p-1">
              <button
                type="button"
                onClick={() => {
                  if (isRecording) handleStopRecording();
                  setInputMode("upload");
                }}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  inputMode === "upload"
                    ? "bg-[#191C23] text-[#E5A93C]"
                    : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                }`}
              >
                Unggah File Audio
              </button>
              <button
                type="button"
                onClick={() => setInputMode("record")}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  inputMode === "record"
                    ? "bg-[#191C23] text-[#E5A93C]"
                    : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                }`}
              >
                Rekam Mikrofon
              </button>
            </div>

            {inputMode === "upload" ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-dashed border-white/[0.14] bg-[#13151A] p-5 text-center space-y-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="audio/wav,audio/mpeg,audio/mp3,audio/webm,audio/ogg,audio/mp4,audio/aac,audio/flac,.wav,.mp3,.webm,.ogg,.m4a,.aac,.flac"
                    onChange={(e) => {
                      handleFileSelected(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                    className="sr-only"
                  />
                  <Upload className="w-6 h-6 mx-auto text-[#E5A93C]" />
                  <div>
                    <p className="text-sm font-medium text-[#F3F4F6]">
                      Pilih berkas rekaman suara (.wav, .mp3, .m4a, .webm, .ogg)
                    </p>
                    <p className="text-xs text-[#9CA3AF] mt-1">
                      Maksimal 4,5 MB · disarankan 5–30 detik suara jelas
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-lg border border-[#E5A93C]/45 bg-[#E5A93C]/10 text-xs font-semibold text-[#FDE68A] hover:bg-[#E5A93C]/20 whitespace-nowrap transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    <span>{sampleBlob ? "Ganti File Audio" : "Pilih File Audio"}</span>
                  </button>
                </div>
                <div className="rounded-xl border border-white/[0.08] bg-[#13151A] px-3.5 py-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#D1D5DB]">
                      Belum ada rekaman? Pakai contoh suara bicara dari Gemini:
                    </span>
                    <button
                      type="button"
                      disabled={isLoadingDemoSample || isAnalyzing || isAnyTtsRunning}
                      onClick={() => void handleLoadGeminiSample()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5A93C]/40 bg-[#E5A93C]/10 text-xs font-semibold text-[#E5A93C] hover:bg-[#E5A93C]/20 disabled:opacity-50 transition-colors"
                    >
                      {isLoadingDemoSample ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Membuat Sampel...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Buat Contoh Sampel Gemini</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {SAMPLE_DEMO_VOICES.map((item) => (
                      <button
                        key={item.voice}
                        type="button"
                        disabled={isLoadingDemoSample || isAnalyzing || isAnyTtsRunning}
                        onClick={() => void handleLoadGeminiSample(item.voice)}
                        className="px-2.5 py-1 rounded-md border border-white/[0.08] bg-[#0C0D10] text-[11px] text-[#D1D5DB] hover:border-[#E5A93C]/45 hover:text-[#FDE68A] disabled:opacity-45 transition-colors"
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-white/[0.08] bg-[#13151A] p-5 text-center space-y-3">
                <Mic
                  className={`w-6 h-6 mx-auto ${
                    isRecording ? "text-red-400" : "text-[#E5A93C]"
                  }`}
                />
                <p className="font-mono tabular-nums text-lg font-semibold text-[#F3F4F6]">
                  {formatTimer(recordingSeconds)}
                  <span className="text-xs font-normal text-[#9CA3AF] ml-2">
                    / 00:45 maks
                  </span>
                </p>
                <div className="flex justify-center">
                  {isRecording ? (
                    <button
                      type="button"
                      onClick={handleStopRecording}
                      className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg border border-red-400/50 bg-red-500/20 text-xs font-semibold text-red-100 hover:bg-red-500/30 whitespace-nowrap"
                    >
                      <Square className="w-4 h-4 fill-current" />
                      <span>Selesai Rekam</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStartRecording()}
                      className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] whitespace-nowrap"
                    >
                      <Mic className="w-4 h-4" />
                      <span>Mulai Rekam Suara</span>
                    </button>
                  )}
                </div>
                {micError && (
                  <p className="text-xs text-red-300 leading-relaxed">
                    {micError}
                  </p>
                )}
              </div>
            )}

            {samplePreviewUrl && (
              <div className="rounded-lg border border-white/[0.08] bg-[#0C0D10] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[#D1D5DB] truncate">{sampleLabel}</span>
                  <button
                    type="button"
                    onClick={() => setNewSample(null, "", "")}
                    className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-red-300 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Hapus</span>
                  </button>
                </div>
                <audio
                  controls
                  src={samplePreviewUrl}
                  className="w-full h-9"
                />
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="clone-extra-notes"
              className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
            >
              Catatan Gaya Tambahan (Opsional)
            </label>
            <input
              id="clone-extra-notes"
              type="text"
              value={extraNotes}
              onChange={(e) => setExtraNotes(e.target.value)}
              placeholder="Misal: nada santai, agak serak, cocok buat obrolan malam"
              className="w-full min-h-[44px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
            />
          </div>

          <label className="flex items-start gap-2.5 text-xs text-[#D1D5DB] cursor-pointer select-none leading-relaxed">
            <input
              type="checkbox"
              checked={consentConfirmed}
              onChange={(e) => setConsentConfirmed(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#0C0D10] accent-[#E5A93C] shrink-0"
            />
            <span>
              Saya memiliki izin dari pemilik suara untuk menganalisis dan menggunakan karakter suara dari rekaman ini.
            </span>
          </label>

          {analyzeError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{analyzeError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={
              isAnalyzing ||
              isRecording ||
              !actorName.trim() ||
              !sampleBlob ||
              !consentConfirmed
            }
            className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-sm font-semibold hover:bg-[#F0B84E] disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Menganalisis sampel suara...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Analisis &amp; Racik Suara</span>
              </>
            )}
          </button>
        </form>

        {/* Kolom Kanan: Hasil Racikan & Daftar Suara Racikan */}
        <div className="lg:col-span-6 space-y-6">
          <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-4">
            <div className="pb-3 border-b border-white/[0.07]">
              <h2 className="font-display text-base md:text-lg font-semibold text-[#F3F4F6]">
                2. Hasil Racikan Suara
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Sesuaikan suara dasar atau penggeser karakter, lalu dengarkan hasilnya sebelum disimpan.
              </p>
            </div>

            {isAnalyzing ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#13151A] p-8 text-center space-y-2">
                <Loader2 className="w-7 h-7 mx-auto animate-spin text-[#E5A93C]" />
                <p className="text-sm font-medium text-[#F3F4F6]">
                  Sedang membaca karakter vokal sampel...
                </p>
                <p className="text-xs text-[#9CA3AF]">
                  Gemini sedang mencocokkan nada, tekstur, tempo, dan logat suara.
                </p>
              </div>
            ) : !draftActor ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#13151A] p-8 text-center space-y-2">
                <Sparkles className="w-7 h-7 mx-auto text-[#6B7280]" />
                <p className="text-sm font-medium text-[#F3F4F6]">
                  Belum Ada Racikan Aktif
                </p>
                <p className="text-xs text-[#9CA3AF] max-w-sm mx-auto leading-relaxed">
                  Isi nama karakter, unggah atau rekam sampel suara di sebelah kiri, lalu klik &ldquo;Analisis &amp; Racik Suara&rdquo;.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {cloneResult?.analysisSummary && (
                  <div className="rounded-lg border border-white/[0.07] bg-[#13151A] p-3.5 text-xs text-[#D1D5DB] leading-relaxed">
                    {cloneResult.analysisSummary}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="clone-result-name"
                    className="block text-[11px] font-medium text-[#9CA3AF] mb-1"
                  >
                    Nama Aktor di Bank Aktor
                  </label>
                  <input
                    id="clone-result-name"
                    type="text"
                    value={draftActor.name}
                    onChange={(e) =>
                      updateDraftActor({ name: e.target.value })
                    }
                    className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-1.5 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="clone-result-voice"
                      className="block text-[11px] font-medium text-[#9CA3AF] mb-1"
                    >
                      Suara Dasar Gemini
                    </label>
                    <select
                      id="clone-result-voice"
                      value={draftActor.baseVoice}
                      onChange={(e) =>
                        updateDraftActor({ baseVoice: e.target.value })
                      }
                      className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
                    >
                      {GEMINI_VOICES.map((voice) => (
                        <option key={voice} value={voice}>
                          {voice}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="clone-result-age"
                      className="block text-[11px] font-medium text-[#9CA3AF] mb-1"
                    >
                      Usia
                    </label>
                    <select
                      id="clone-result-age"
                      value={draftActor.age}
                      onChange={(e) =>
                        updateDraftActor({ age: e.target.value as AgeCategory })
                      }
                      className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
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
                      htmlFor="clone-result-accent"
                      className="block text-[11px] font-medium text-[#9CA3AF] mb-1"
                    >
                      Logat
                    </label>
                    <select
                      id="clone-result-accent"
                      value={draftActor.accent}
                      onChange={(e) =>
                        updateDraftActor({
                          accent: e.target.value as AccentOption,
                        })
                      }
                      className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-2.5 py-1.5 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
                    >
                      {ACCENT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* 4 Slider Ringkas */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    {
                      key: "weight" as const,
                      left: "Berat",
                      right: "Ringan",
                      val: draftActor.traits.weight,
                    },
                    {
                      key: "rasp" as const,
                      left: "Serak",
                      right: "Halus",
                      val: draftActor.traits.rasp,
                    },
                    {
                      key: "pace" as const,
                      left: "Cepat",
                      right: "Lambat",
                      val: draftActor.traits.pace,
                    },
                    {
                      key: "emotionRange" as const,
                      left: "Tenang",
                      right: "Emosional",
                      val: draftActor.traits.emotionRange,
                    },
                  ].map((slider) => (
                    <div
                      key={slider.key}
                      className="rounded-lg border border-white/[0.06] bg-[#13151A] p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#D1D5DB]">{slider.left}</span>
                        <span className="font-mono tabular-nums text-[#E5A93C]">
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
                          updateDraftActor({
                            traits: {
                              ...draftActor.traits,
                              [slider.key]: Number(e.target.value),
                            },
                          })
                        }
                        className="studio-range w-full"
                      />
                    </div>
                  ))}
                </div>

                <div className="rounded-lg border border-white/[0.06] bg-[#0C0D10] p-3">
                  <span className="block text-[11px] font-medium text-[#9CA3AF] mb-1">
                    Arahan AUDIO PROFILE yang terbentuk:
                  </span>
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#D1D5DB]">
                    {buildAudioProfileText(draftActor)}
                  </pre>
                </div>

                {/* Uji Dengar Hasil Racikan */}
                <div className="rounded-lg border border-white/[0.07] bg-[#13151A] p-3.5 space-y-2.5">
                  <label
                    htmlFor="clone-preview-text"
                    className="block text-[11px] font-medium text-[#9CA3AF]"
                  >
                    Kalimat uji coba hasil racikan
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="clone-preview-text"
                      type="text"
                      value={previewSentence}
                      onChange={(e) => setPreviewSentence(e.target.value)}
                      className="flex-1 min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-1.5 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={
                        isPreviewLoading ||
                        isAnyTtsRunning ||
                        !previewSentence.trim()
                      }
                      onClick={() => void handleListenPreview()}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg border border-[#E5A93C]/45 bg-[#E5A93C]/10 text-xs font-semibold text-[#FDE68A] hover:bg-[#E5A93C]/20 disabled:opacity-45 whitespace-nowrap shrink-0"
                    >
                      {isPreviewLoading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Membuat suara...</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          <span>Dengar Hasil Racikan</span>
                        </>
                      )}
                    </button>
                  </div>

                  {previewError && (
                    <p className="text-xs text-red-300">{previewError}</p>
                  )}

                  {generatedPreviewUrl && (
                    <audio
                      ref={previewAudioRef}
                      controls
                      src={generatedPreviewUrl}
                      className="w-full h-9"
                    />
                  )}
                </div>

                {savedNotice && (
                  <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                    <Check className="w-4 h-4 shrink-0" />
                    <span>{savedNotice}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={handleSaveToBank}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg border border-white/[0.12] text-xs font-semibold text-[#E5E7EB] hover:bg-white/[0.05] whitespace-nowrap"
                  >
                    <UserPlus className="w-4 h-4 text-[#E5A93C]" />
                    <span>Simpan ke Bank Aktor</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveAndUse}
                    className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] whitespace-nowrap"
                  >
                    <span>Simpan &amp; Pakai di Editor</span>
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Daftar Suara Racikan Tersimpan */}
          <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.07]">
              <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                Suara Racikan Tersimpan ({clonedActors.length})
              </h3>
              <span className="text-[11px] text-[#9CA3AF]">
                Tersedia juga di Bank Aktor
              </span>
            </div>

            {clonedActors.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">
                Belum ada suara racikan dari Clone Suara yang disimpan.
              </p>
            ) : (
              <div className="space-y-2.5">
                {clonedActors.map((actor) => (
                  <div
                    key={actor.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#13151A] px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#F3F4F6] truncate">
                        {actor.name}
                      </p>
                      <p className="text-[11px] text-[#9CA3AF] mt-0.5 truncate">
                        Suara {actor.baseVoice} · {actor.age} · {actor.accent}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onUseActorInEditor(actor)}
                        className="min-h-[36px] px-3 py-1 rounded-md border border-[#E5A93C]/40 bg-[#E5A93C]/10 text-[11px] font-medium text-[#FDE68A] hover:bg-[#E5A93C]/20 whitespace-nowrap"
                      >
                        Pakai di Editor
                      </button>
                      <button
                        type="button"
                        disabled={actors.length <= 1}
                        aria-label={`Hapus ${actor.name}`}
                        onClick={() => onDeleteActor(actor.id)}
                        className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] rounded-md border border-white/[0.08] text-[#9CA3AF] hover:text-red-400 disabled:opacity-30"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
