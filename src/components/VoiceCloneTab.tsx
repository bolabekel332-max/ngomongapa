import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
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
import { generateClonedActorPreviewAudio } from "../services/ttsClient";
import {
  MAX_CLONE_SAMPLE_BYTES,
  MAX_REPLICATE_WAV_BYTES,
  blobToBase64,
  replicateVoice,
  voiceCloneService,
} from "../services/voiceCloneModule";
import { TIER_BLOCKED_MESSAGE, useTierBlocked } from "../services/tierState";
import type {
  AccentOption,
  ActorProfile,
  AgeCategory,
  VoiceCloneResult,
} from "../types/studio";
import { convertBlobToWav24kMono } from "../utils/audioEngine";
import { buildAudioProfileText } from "../utils/promptBuilder";

interface VoiceCloneTabProps {
  actors: ActorProfile[];
  isAnyTtsRunning: boolean;
  onSaveActor: (actor: ActorProfile) => void;
  onDeleteActor: (actorId: string) => void;
  onUseActorInEditor: (actor: ActorProfile) => void;
  onPreviewRunningChange?: (running: boolean) => void;
}

const EXACT_CONSENT_PHRASE =
  "Saya pemilik suara ini dan saya menyetujui Google menggunakan suara ini untuk membuat model suara sintetis.";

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

interface PreparedWavAudio {
  wavBlob: Blob;
  previewUrl: string;
  durationSec: number;
  label: string;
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
  const customActors = voiceCloneService.listClonedActors(actors);
  const [tierBlocked, setTierBlocked] = useTierBlocked();

  // =========================================================================
  // ALUR UTAMA: REPLIKASI SUARA ASLI (2 REKAMAN: REFERENSI + FRASA IZIN)
  // =========================================================================
  const [repActorName, setRepActorName] = useState("");
  const [refInputMode, setRefInputMode] = useState<"record" | "upload">("record");
  const [refAudio, setRefAudio] = useState<PreparedWavAudio | null>(null);
  const [refError, setRefError] = useState<string | null>(null);
  const [isConvertingRef, setIsConvertingRef] = useState(false);

  const [consentAudio, setConsentAudio] = useState<PreparedWavAudio | null>(null);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [isConvertingConsent, setIsConvertingConsent] = useState(false);
  const [repConsentChecked, setRepConsentChecked] = useState(false);

  const [activeRecTarget, setActiveRecTarget] = useState<
    "ref" | "consent" | "matcher" | null
  >(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const [isReplicating, setIsReplicating] = useState(false);
  const [replicateError, setReplicateError] = useState<string | null>(null);
  const [replicatedActor, setReplicatedActor] = useState<ActorProfile | null>(null);
  const [repPreviewSentence, setRepPreviewSentence] = useState(
    "Halo! Ini suara asli hasil replikasi di akun Gemini untuk proyek dialog Anda."
  );
  const [isRepPreviewLoading, setIsRepPreviewLoading] = useState(false);
  const [repPreviewError, setRepPreviewError] = useState<string | null>(null);
  const [repPreviewUrl, setRepPreviewUrl] = useState<string | null>(null);

  // =========================================================================
  // PENCOCOK LAMA (COLLAPSIBLE: PERKIRAAN KE SUARA BAWAAN)
  // =========================================================================
  const [matcherName, setMatcherName] = useState("");
  const [matcherMode, setMatcherMode] = useState<"upload" | "record">("upload");
  const [matcherBlob, setMatcherBlob] = useState<Blob | null>(null);
  const [matcherMimeType, setMatcherMimeType] = useState("");
  const [matcherLabel, setMatcherLabel] = useState("");
  const [matcherSampleUrl, setMatcherSampleUrl] = useState<string | null>(null);
  const [matcherExtraNotes, setMatcherExtraNotes] = useState("");
  const [matcherConsent, setMatcherConsent] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [cloneResult, setCloneResult] = useState<VoiceCloneResult | null>(null);
  const [draftActor, setDraftActor] = useState<ActorProfile | null>(null);
  const [matcherPreviewSentence, setMatcherPreviewSentence] = useState(
    "Halo! Ini hasil racikan karakter suara saya dalam Bahasa Indonesia."
  );
  const [isMatcherPreviewLoading, setIsMatcherPreviewLoading] = useState(false);
  const [matcherPreviewError, setMatcherPreviewError] = useState<string | null>(null);
  const [matcherPreviewUrl, setMatcherPreviewUrl] = useState<string | null>(null);
  const [matcherSavedNotice, setMatcherSavedNotice] = useState<string | null>(null);

  // Refs for cleanup and recording
  const refFileInputRef = useRef<HTMLInputElement | null>(null);
  const matcherFileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recordingSecondsRef = useRef(0);
  const activeRecTargetRef = useRef<"ref" | "consent" | "matcher" | null>(null);

  const refPreviewUrlRef = useRef<string | null>(null);
  const consentPreviewUrlRef = useRef<string | null>(null);
  const repPreviewUrlRef = useRef<string | null>(null);
  const matcherSampleUrlRef = useRef<string | null>(null);
  const matcherPreviewUrlRef = useRef<string | null>(null);
  const repPreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const matcherPreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);

  refPreviewUrlRef.current = refAudio?.previewUrl ?? null;
  consentPreviewUrlRef.current = consentAudio?.previewUrl ?? null;
  repPreviewUrlRef.current = repPreviewUrl;
  matcherSampleUrlRef.current = matcherSampleUrl;
  matcherPreviewUrlRef.current = matcherPreviewUrl;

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
          // Abaikan
        }
      }
      stopRecordingResources();
      revokeBlobUrl(refPreviewUrlRef.current);
      revokeBlobUrl(consentPreviewUrlRef.current);
      revokeBlobUrl(repPreviewUrlRef.current);
      revokeBlobUrl(matcherSampleUrlRef.current);
      revokeBlobUrl(matcherPreviewUrlRef.current);
      onPreviewRunningChange?.(false);
    };
  }, [onPreviewRunningChange]);

  useEffect(() => {
    if (replicatedActor && !actors.some((a) => a.id === replicatedActor.id)) {
      setReplicatedActor(null);
      revokeBlobUrl(repPreviewUrlRef.current);
      setRepPreviewUrl(null);
      setRepPreviewError(null);
    }
  }, [actors, replicatedActor]);

  const setPreparedRefAudio = (next: PreparedWavAudio | null) => {
    revokeBlobUrl(refPreviewUrlRef.current);
    setRefAudio(next);
  };

  const setPreparedConsentAudio = (next: PreparedWavAudio | null) => {
    revokeBlobUrl(consentPreviewUrlRef.current);
    setConsentAudio(next);
  };

  const handleProcessRefBlob = async (blob: Blob, sourceLabel: string) => {
    setIsConvertingRef(true);
    setRefError(null);
    setReplicateError(null);
    try {
      const { wavBlob, durationSec } = await convertBlobToWav24kMono(blob);
      if (!isMountedRef.current) return;
      if (durationSec < 10 || durationSec > 30) {
        setPreparedRefAudio(null);
        setRefError(
          `Durasi audio referensi ${durationSec.toFixed(1)} detik. Wajib antara 10 hingga 30 detik.`
        );
        return;
      }
      if (wavBlob.size > MAX_REPLICATE_WAV_BYTES) {
        setPreparedRefAudio(null);
        setRefError(
          `Ukuran WAV hasil konversi (${formatFileSize(wavBlob.size)}) melebihi batas 3 MB.`
        );
        return;
      }
      const url = URL.createObjectURL(wavBlob);
      setPreparedRefAudio({
        wavBlob,
        previewUrl: url,
        durationSec,
        label: `${sourceLabel} · ${durationSec.toFixed(1)}d · ${formatFileSize(wavBlob.size)} (WAV 24kHz mono)`,
      });
    } catch (err) {
      if (isMountedRef.current) {
        setPreparedRefAudio(null);
        setRefError(
          err instanceof Error
            ? err.message
            : "Gagal membaca atau mengonversi berkas audio referensi."
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsConvertingRef(false);
      }
    }
  };

  const handleProcessConsentBlob = async (blob: Blob) => {
    setIsConvertingConsent(true);
    setConsentError(null);
    setReplicateError(null);
    try {
      const { wavBlob, durationSec } = await convertBlobToWav24kMono(blob);
      if (!isMountedRef.current) return;
      if (durationSec < 1.5) {
        setPreparedConsentAudio(null);
        setConsentError(
          "Rekaman frasa izin terlalu singkat. Bacakan kalimat izin secara lengkap."
        );
        return;
      }
      if (durationSec > 20) {
        setPreparedConsentAudio(null);
        setConsentError(
          `Durasi rekaman izin ${durationSec.toFixed(1)} detik. Maksimal 20 detik.`
        );
        return;
      }
      if (wavBlob.size > MAX_REPLICATE_WAV_BYTES) {
        setPreparedConsentAudio(null);
        setConsentError(
          `Ukuran WAV rekaman izin (${formatFileSize(wavBlob.size)}) melebihi batas 3 MB.`
        );
        return;
      }
      const url = URL.createObjectURL(wavBlob);
      setPreparedConsentAudio({
        wavBlob,
        previewUrl: url,
        durationSec,
        label: `Rekaman izin · ${durationSec.toFixed(1)}d · ${formatFileSize(wavBlob.size)} (WAV 24kHz mono)`,
      });
    } catch (err) {
      if (isMountedRef.current) {
        setPreparedConsentAudio(null);
        setConsentError(
          err instanceof Error
            ? err.message
            : "Gagal mengonversi rekaman frasa izin."
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsConvertingConsent(false);
      }
    }
  };

  const handleRefFileSelected = (file: File | undefined) => {
    if (!file) return;
    const mime = inferAudioMimeType(file);
    if (!mime) {
      setRefError(
        "Format berkas tidak didukung. Gunakan file .wav, .mp3, .m4a, .webm, .ogg, atau .flac."
      );
      return;
    }
    void handleProcessRefBlob(file, file.name);
  };

  const handleStartRecording = async (target: "ref" | "consent" | "matcher") => {
    if (activeRecTargetRef.current) return;
    setMicError(null);
    if (target === "ref") setRefError(null);
    if (target === "consent") setConsentError(null);
    if (target === "matcher") setAnalyzeError(null);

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

    const maxSeconds = target === "consent" ? 20 : target === "ref" ? 30 : 45;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      recordChunksRef.current = [];
      activeRecTargetRef.current = target;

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
        const recTarget = activeRecTargetRef.current;
        activeRecTargetRef.current = null;
        stopRecordingResources();
        if (!isMountedRef.current) return;
        setActiveRecTarget(null);
        if (recorded.size > 0) {
          if (recTarget === "ref") {
            void handleProcessRefBlob(recorded, "Rekaman referensi");
          } else if (recTarget === "consent") {
            void handleProcessConsentBlob(recorded);
          } else if (recTarget === "matcher") {
            setMatcherSample(
              recorded,
              mime,
              `Rekaman mikrofon (${formatTimer(Math.max(1, elapsed))}) · ${formatFileSize(recorded.size)}`
            );
          }
        }
      };

      recorder.start();
      setActiveRecTarget(target);
      recordingSecondsRef.current = 0;
      setRecordingSeconds(0);
      recordTimerRef.current = setInterval(() => {
        setRecordingSeconds((sec) => {
          const next = sec + 1;
          recordingSecondsRef.current = next;
          if (next >= maxSeconds) {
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
      activeRecTargetRef.current = null;
      stopRecordingResources();
      setActiveRecTarget(null);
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
      activeRecTargetRef.current = null;
      stopRecordingResources();
      setActiveRecTarget(null);
    }
  };

  const handleSubmitReplicate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      tierBlocked ||
      isReplicating ||
      activeRecTarget !== null ||
      !refAudio ||
      !consentAudio ||
      !repConsentChecked
    ) {
      return;
    }

    const cleanName = repActorName.trim();
    if (!cleanName) {
      setReplicateError("Isi nama karakter terlebih dahulu.");
      return;
    }

    setIsReplicating(true);
    setReplicateError(null);
    revokeBlobUrl(repPreviewUrlRef.current);
    setRepPreviewUrl(null);
    setRepPreviewError(null);

    try {
      const [sourceAudioBase64, consentAudioBase64] = await Promise.all([
        blobToBase64(refAudio.wavBlob),
        blobToBase64(consentAudio.wavBlob),
      ]);

      const res = await replicateVoice({
        displayName: cleanName,
        sourceAudioBase64,
        consentAudioBase64,
      });

      const newActor: ActorProfile = {
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: res.displayName || cleanName,
        baseVoice: "Kore",
        age: "dewasa",
        accent: "Indonesia baku",
        traits: { weight: 50, rasp: 55, pace: 50, emotionRange: 55 },
        personalNotes: "Model replikasi suara asli di akun Gemini.",
        voiceSource: "replicated-gemini",
        clonedVoiceId: res.voiceId,
        cloneProvider: "Gemini Voice Replication",
        cloneSampleSummary: `ID Suara: ${res.voiceId}`,
      };

      onSaveActor(newActor);

      if (!isMountedRef.current) return;

      setReplicatedActor(newActor);
      setRepActorName("");
      setPreparedRefAudio(null);
      setPreparedConsentAudio(null);
      setRepConsentChecked(false);
    } catch (err) {
      if (isMountedRef.current) {
        setReplicateError(
          err instanceof Error
            ? err.message
            : "Gagal membuat replikasi suara. Silakan coba lagi."
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsReplicating(false);
      }
    }
  };

  const handleListenReplicatedPreview = async () => {
    if (!replicatedActor || isRepPreviewLoading || isAnyTtsRunning) return;
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;

    setIsRepPreviewLoading(true);
    setRepPreviewError(null);
    onPreviewRunningChange?.(true);
    revokeBlobUrl(repPreviewUrlRef.current);
    setRepPreviewUrl(null);

    try {
      const res = await generateClonedActorPreviewAudio(
        replicatedActor,
        repPreviewSentence,
        controller.signal
      );
      if (!isMountedRef.current || controller.signal.aborted) {
        revokeBlobUrl(res.audioUrl);
        return;
      }
      setRepPreviewUrl(res.audioUrl);
      requestAnimationFrame(() => {
        if (repPreviewAudioRef.current) {
          repPreviewAudioRef.current.currentTime = 0;
          void repPreviewAudioRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (isMountedRef.current) {
        setRepPreviewError(
          err instanceof Error
            ? err.message
            : "Gagal memutar contoh suara replikasi."
        );
      }
    } finally {
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsRepPreviewLoading(false);
      }
      onPreviewRunningChange?.(false);
    }
  };

  // =========================================================================
  // HANDLERS PENCOCOK LAMA (COLLAPSIBLE)
  // =========================================================================
  const setMatcherSample = (blob: Blob | null, mime: string, label: string) => {
    revokeBlobUrl(matcherSampleUrlRef.current);
    if (!blob) {
      setMatcherBlob(null);
      setMatcherMimeType("");
      setMatcherLabel("");
      setMatcherSampleUrl(null);
      return;
    }
    const url = URL.createObjectURL(blob);
    setMatcherBlob(blob);
    setMatcherMimeType(mime);
    setMatcherLabel(label);
    setMatcherSampleUrl(url);
    setAnalyzeError(null);
    setMicError(null);
  };

  const clearMatcherGeneratedPreview = () => {
    revokeBlobUrl(matcherPreviewUrlRef.current);
    setMatcherPreviewUrl(null);
    setMatcherPreviewError(null);
  };

  const handleMatcherFileSelected = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_CLONE_SAMPLE_BYTES) {
      setAnalyzeError(
        `Ukuran berkas (${formatFileSize(file.size)}) melebihi batas 4,5 MB.`
      );
      return;
    }
    const mime = inferAudioMimeType(file);
    if (!mime) {
      setAnalyzeError(
        "Format berkas tidak didukung. Gunakan .wav, .mp3, .m4a, .webm, .ogg, atau .flac."
      );
      return;
    }
    setMatcherSample(file, mime, `${file.name} · ${formatFileSize(file.size)}`);
  };

  const handleAnalyzeMatcher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAnalyzing || activeRecTarget !== null || !matcherBlob) return;

    setIsAnalyzing(true);
    setAnalyzeError(null);
    setMatcherSavedNotice(null);
    clearMatcherGeneratedPreview();

    try {
      const result = await voiceCloneService.cloneVoice({
        actorName: matcherName,
        sampleBlob: matcherBlob,
        mimeType: matcherMimeType,
        fileName: matcherLabel,
        consentConfirmed: matcherConsent,
        extraNotes: matcherExtraNotes,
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
    setDraftActor((prev) => (prev ? { ...prev, ...patch } : prev));
    clearMatcherGeneratedPreview();
    setMatcherSavedNotice(null);
  };

  const handleListenMatcherPreview = async () => {
    if (!draftActor || isMatcherPreviewLoading || isAnyTtsRunning) return;
    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;

    setIsMatcherPreviewLoading(true);
    setMatcherPreviewError(null);
    onPreviewRunningChange?.(true);
    clearMatcherGeneratedPreview();

    try {
      const res = await generateClonedActorPreviewAudio(
        draftActor,
        matcherPreviewSentence,
        controller.signal
      );
      if (!isMountedRef.current || controller.signal.aborted) {
        revokeBlobUrl(res.audioUrl);
        return;
      }
      setMatcherPreviewUrl(res.audioUrl);
      requestAnimationFrame(() => {
        if (matcherPreviewAudioRef.current) {
          matcherPreviewAudioRef.current.currentTime = 0;
          void matcherPreviewAudioRef.current.play().catch(() => {});
        }
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      if (isMountedRef.current) {
        setMatcherPreviewError(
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
        setIsMatcherPreviewLoading(false);
      }
      onPreviewRunningChange?.(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      {/* Info Mode Aktif */}
      <div className="flex items-start gap-3 rounded-xl border border-white/[0.08] bg-[#191C23] px-4 py-3.5 text-xs text-[#D1D5DB] leading-relaxed">
        <Info className="w-4 h-4 text-[#E5A93C] shrink-0 mt-0.5" />
        <div>
          <span className="font-semibold text-[#F3F4F6]">
            {status.providerName}:
          </span>{" "}
          <span>{status.reasonId}</span>
        </div>
      </div>

      {/* Alur Dua Rekaman Replikasi Asli */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-4">
          {tierBlocked && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{TIER_BLOCKED_MESSAGE}</span>
              </div>
              <button
                type="button"
                onClick={() => setTierBlocked(false)}
                className="shrink-0 px-2.5 py-1 rounded-md border border-amber-400/40 bg-amber-500/15 text-[11px] font-medium text-amber-100 hover:bg-amber-500/25 whitespace-nowrap"
              >
                Coba cek lagi
              </button>
            </div>
          )}

          <form
            onSubmit={handleSubmitReplicate}
            className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-5"
          >
          <div className="pb-3 border-b border-white/[0.07]">
            <h2 className="font-display text-base md:text-lg font-semibold text-[#F3F4F6]">
              Replikasi Suara Asli (Gemini)
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Butuh dua audio (24 kHz mono WAV otomatis di browser, maksimal 3 MB per berkas).
            </p>
          </div>

          <div>
            <label
              htmlFor="rep-actor-name"
              className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
            >
              Nama Karakter
            </label>
            <input
              id="rep-actor-name"
              type="text"
              required
              value={repActorName}
              onChange={(e) => setRepActorName(e.target.value)}
              placeholder="Misal: Suara Pribadi, Host Podcast"
              className="w-full min-h-[44px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-sm text-[#F3F4F6] placeholder-[#6B7280] focus:border-[#E5A93C] focus:outline-none"
            />
          </div>

          {/* Langkah 1: Suara Referensi 10–30 detik */}
          <div className="rounded-xl border border-white/[0.08] bg-[#13151A] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-[#F3F4F6]">
                  Langkah 1 · Suara Referensi (10–30 detik)
                </h3>
                <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                  Rekam langsung atau unggah rekaman suara bicara yang jernih tanpa musik latar.
                </p>
              </div>
              <div className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#0C0D10] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    if (activeRecTarget === "ref") handleStopRecording();
                    setRefInputMode("record");
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    refInputMode === "record"
                      ? "bg-[#191C23] text-[#E5A93C]"
                      : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                  }`}
                >
                  Rekam
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (activeRecTarget === "ref") handleStopRecording();
                    setRefInputMode("upload");
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    refInputMode === "upload"
                      ? "bg-[#191C23] text-[#E5A93C]"
                      : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                  }`}
                >
                  Unggah
                </button>
              </div>
            </div>

            {refInputMode === "record" ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0C0D10] p-3">
                <div className="flex items-center gap-2.5">
                  <Mic
                    className={`w-5 h-5 ${
                      activeRecTarget === "ref" ? "text-red-400" : "text-[#E5A93C]"
                    }`}
                  />
                  <span className="font-mono tabular-nums text-sm font-semibold text-[#F3F4F6]">
                    {activeRecTarget === "ref" ? formatTimer(recordingSeconds) : "00:00"}
                    <span className="text-[11px] font-normal text-[#9CA3AF] ml-1.5">
                      / 00:30 (min 10d)
                    </span>
                  </span>
                </div>
                {activeRecTarget === "ref" ? (
                  <button
                    type="button"
                    onClick={handleStopRecording}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-lg border border-red-400/50 bg-red-500/20 text-xs font-semibold text-red-100 hover:bg-red-500/30"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>Selesai Rekam</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={activeRecTarget !== null || isConvertingRef}
                    onClick={() => void handleStartRecording("ref")}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] disabled:opacity-45"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Rekam Referensi</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-white/[0.14] bg-[#0C0D10] p-3">
                <input
                  ref={refFileInputRef}
                  type="file"
                  accept="audio/wav,audio/mpeg,audio/mp3,audio/webm,audio/ogg,audio/mp4,audio/aac,audio/flac,.wav,.mp3,.webm,.ogg,.m4a,.aac,.flac"
                  onChange={(e) => {
                    handleRefFileSelected(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                  className="sr-only"
                />
                <span className="text-xs text-[#9CA3AF]">
                  Pilih file audio berdurasi 10–30 detik (.wav, .mp3, .m4a, .webm, .ogg)
                </span>
                <button
                  type="button"
                  disabled={isConvertingRef || activeRecTarget !== null}
                  onClick={() => refFileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#E5A93C]/45 bg-[#E5A93C]/10 text-xs font-semibold text-[#FDE68A] hover:bg-[#E5A93C]/20 disabled:opacity-45"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{refAudio ? "Ganti File" : "Pilih File Audio"}</span>
                </button>
              </div>
            )}

            {isConvertingRef && (
              <div className="flex items-center gap-2 text-xs text-[#E5A93C]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Mengonversi ke 24 kHz mono WAV...</span>
              </div>
            )}

            {refError && (
              <p className="text-xs text-red-300 leading-relaxed">{refError}</p>
            )}

            {refAudio && (
              <div className="rounded-lg border border-white/[0.08] bg-[#0C0D10] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-emerald-300 truncate">{refAudio.label}</span>
                  <button
                    type="button"
                    onClick={() => setPreparedRefAudio(null)}
                    className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-red-300 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Hapus</span>
                  </button>
                </div>
                <audio controls src={refAudio.previewUrl} className="w-full h-8" />
              </div>
            )}
          </div>

          {/* Langkah 2: Rekam Frasa Izin Persis */}
          <div className="rounded-xl border border-white/[0.08] bg-[#13151A] p-4 space-y-3">
            <div>
              <h3 className="text-xs font-semibold text-[#F3F4F6]">
                Langkah 2 · Rekam Frasa Izin (Maks 20 detik)
              </h3>
              <p className="text-[11px] text-[#9CA3AF] mt-0.5">
                Bacakan frasa berikut dengan lantang dan <strong>persis kata demi kata</strong>:
              </p>
            </div>

            <blockquote className="rounded-lg border border-[#E5A93C]/35 bg-[#0C0D10] px-4 py-3.5 text-sm sm:text-base font-semibold leading-relaxed text-[#FDE68A]">
              &ldquo;{EXACT_CONSENT_PHRASE}&rdquo;
            </blockquote>

            <p className="text-[11px] text-amber-200/90 leading-relaxed">
              Penting: Kedua rekaman (suara referensi dan frasa izin) harus berasal dari <strong>orang dewasa yang sama</strong> dan direkam menggunakan <strong>mikrofon yang sama</strong>.
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0C0D10] p-3">
              <div className="flex items-center gap-2.5">
                <Mic
                  className={`w-5 h-5 ${
                    activeRecTarget === "consent" ? "text-red-400" : "text-[#E5A93C]"
                  }`}
                />
                <span className="font-mono tabular-nums text-sm font-semibold text-[#F3F4F6]">
                  {activeRecTarget === "consent"
                    ? formatTimer(recordingSeconds)
                    : "00:00"}
                  <span className="text-[11px] font-normal text-[#9CA3AF] ml-1.5">
                    / 00:20 maks
                  </span>
                </span>
              </div>
              {activeRecTarget === "consent" ? (
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-lg border border-red-400/50 bg-red-500/20 text-xs font-semibold text-red-100 hover:bg-red-500/30"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Selesai Rekam</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={activeRecTarget !== null || isConvertingConsent}
                  onClick={() => void handleStartRecording("consent")}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] disabled:opacity-45"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>Rekam Frasa Izin</span>
                </button>
              )}
            </div>

            {isConvertingConsent && (
              <div className="flex items-center gap-2 text-xs text-[#E5A93C]">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Mengonversi rekaman izin ke 24 kHz mono WAV...</span>
              </div>
            )}

            {consentError && (
              <p className="text-xs text-red-300 leading-relaxed">{consentError}</p>
            )}

            {consentAudio && (
              <div className="rounded-lg border border-white/[0.08] bg-[#0C0D10] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-emerald-300 truncate">{consentAudio.label}</span>
                  <button
                    type="button"
                    onClick={() => setPreparedConsentAudio(null)}
                    className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-red-300 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Hapus</span>
                  </button>
                </div>
                <audio controls src={consentAudio.previewUrl} className="w-full h-8" />
              </div>
            )}
          </div>

          {micError && (
            <p className="text-xs text-red-300 leading-relaxed">{micError}</p>
          )}

          <label className="flex items-start gap-2.5 text-xs text-[#D1D5DB] cursor-pointer select-none leading-relaxed">
            <input
              type="checkbox"
              checked={repConsentChecked}
              onChange={(e) => setRepConsentChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#0C0D10] accent-[#E5A93C] shrink-0"
            />
            <span>
              Saya pemilik suara ini dan saya menyetujui Google menggunakan rekaman ini untuk membuat model suara sintetis.
            </span>
          </label>

          {replicateError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{replicateError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={
              tierBlocked ||
              isReplicating ||
              activeRecTarget !== null ||
              isConvertingRef ||
              isConvertingConsent ||
              !repActorName.trim() ||
              !refAudio ||
              !consentAudio ||
              !repConsentChecked
            }
            className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-sm font-semibold hover:bg-[#F0B84E] disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
          >
            {isReplicating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Membuat replikasi suara di akun Gemini...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Buat Replikasi Suara</span>
              </>
            )}
          </button>
        </form>
        </div>

        {/* Kolom Kanan: Hasil Replikasi & Daftar Suara Kustom */}
        <div className="lg:col-span-5 space-y-6">
          <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-4">
            <div className="pb-3 border-b border-white/[0.07]">
              <h2 className="font-display text-base md:text-lg font-semibold text-[#F3F4F6]">
                Hasil Replikasi Suara
              </h2>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Setelah berhasil, aktor otomatis tersimpan di Bank Aktor dan siap diuji dengar.
              </p>
            </div>

            {isReplicating ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#13151A] p-8 text-center space-y-2">
                <Loader2 className="w-7 h-7 mx-auto animate-spin text-[#E5A93C]" />
                <p className="text-sm font-medium text-[#F3F4F6]">
                  Memverifikasi izin &amp; membuat model suara...
                </p>
                <p className="text-xs text-[#9CA3AF]">
                  Proses ini dapat memakan waktu beberapa detik.
                </p>
              </div>
            ) : !replicatedActor ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#13151A] p-8 text-center space-y-2">
                <Sparkles className="w-7 h-7 mx-auto text-[#6B7280]" />
                <p className="text-sm font-medium text-[#F3F4F6]">
                  Belum Ada Replikasi Baru
                </p>
                <p className="text-xs text-[#9CA3AF] max-w-sm mx-auto leading-relaxed">
                  Lengkapi Langkah 1 dan Langkah 2 di sebelah kiri, lalu klik &ldquo;Buat Replikasi Suara&rdquo;.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2.5 text-xs text-emerald-200">
                  <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  <div>
                    <p className="font-semibold">
                      &ldquo;{replicatedActor.name}&rdquo; berhasil dibuat &amp; disimpan!
                    </p>
                    <p className="font-mono text-[11px] text-emerald-300/90 mt-0.5 break-all">
                      ID: {replicatedActor.clonedVoiceId}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-white/[0.07] bg-[#13151A] p-3.5 space-y-2.5">
                  <label
                    htmlFor="rep-preview-text"
                    className="block text-[11px] font-medium text-[#9CA3AF]"
                  >
                    Kalimat uji coba suara replikasi
                  </label>
                  <input
                    id="rep-preview-text"
                    type="text"
                    value={repPreviewSentence}
                    onChange={(e) => setRepPreviewSentence(e.target.value)}
                    className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-1.5 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        isRepPreviewLoading ||
                        isAnyTtsRunning ||
                        !repPreviewSentence.trim()
                      }
                      onClick={() => void handleListenReplicatedPreview()}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg border border-[#E5A93C]/45 bg-[#E5A93C]/10 text-xs font-semibold text-[#FDE68A] hover:bg-[#E5A93C]/20 disabled:opacity-45 whitespace-nowrap"
                    >
                      {isRepPreviewLoading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Membuat contoh...</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          <span>Dengar contoh</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onUseActorInEditor(replicatedActor)}
                      className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] whitespace-nowrap"
                    >
                      <span>Pakai di Editor</span>
                    </button>
                  </div>

                  {repPreviewError && (
                    <p className="text-xs text-red-300">{repPreviewError}</p>
                  )}

                  {repPreviewUrl && (
                    <audio
                      ref={repPreviewAudioRef}
                      controls
                      src={repPreviewUrl}
                      className="w-full h-9"
                    />
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Daftar Suara Kustom Tersimpan (Replikasi & Desain) */}
          <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.07]">
              <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                Suara Kustom Tersimpan ({customActors.length})
              </h3>
              <span className="text-[11px] text-[#9CA3AF]">
                Tersedia juga di Bank Aktor
              </span>
            </div>

            {customActors.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">
                Belum ada suara hasil replikasi atau desain suara yang disimpan.
              </p>
            ) : (
              <div className="space-y-2.5">
                {customActors.map((actor) => (
                  <div
                    key={actor.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#13151A] px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#F3F4F6] truncate">
                        {actor.name}
                      </p>
                      <p className="text-[11px] text-[#9CA3AF] mt-0.5 truncate">
                        {actor.voiceSource === "replicated-gemini"
                          ? "Replikasi Suara"
                          : "Desain Suara"}{" "}
                        · {actor.clonedVoiceId}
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

      {/* Collapsible Pencocok Lama: Cocokkan ke suara bawaan (perkiraan, bukan clone) */}
      <details className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 group">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-[#F3F4F6]">
          <span>Cocokkan ke suara bawaan (perkiraan, bukan clone)</span>
          <ChevronDown className="w-4 h-4 text-[#9CA3AF] transition-transform group-open:rotate-180" />
        </summary>

        <div className="mt-5 pt-4 border-t border-white/[0.07] grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleAnalyzeMatcher}
            className="lg:col-span-6 space-y-4"
          >
            <div>
              <label
                htmlFor="matcher-actor-name"
                className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
              >
                Nama Karakter
              </label>
              <input
                id="matcher-actor-name"
                type="text"
                required
                value={matcherName}
                onChange={(e) => setMatcherName(e.target.value)}
                placeholder="Misal: Bang Jali"
                className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
              />
            </div>

            <div className="space-y-2.5">
              <div className="inline-flex items-center rounded-lg border border-white/[0.08] bg-[#0C0D10] p-1">
                <button
                  type="button"
                  onClick={() => {
                    if (activeRecTarget === "matcher") handleStopRecording();
                    setMatcherMode("upload");
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-medium ${
                    matcherMode === "upload"
                      ? "bg-[#191C23] text-[#E5A93C]"
                      : "text-[#9CA3AF]"
                  }`}
                >
                  Unggah File Audio
                </button>
                <button
                  type="button"
                  onClick={() => setMatcherMode("record")}
                  className={`px-3 py-1 rounded-md text-xs font-medium ${
                    matcherMode === "record"
                      ? "bg-[#191C23] text-[#E5A93C]"
                      : "text-[#9CA3AF]"
                  }`}
                >
                  Rekam Mikrofon
                </button>
              </div>

              {matcherMode === "upload" ? (
                <div className="rounded-lg border border-dashed border-white/[0.14] bg-[#13151A] p-4 text-center space-y-2">
                  <input
                    ref={matcherFileInputRef}
                    type="file"
                    accept="audio/wav,audio/mpeg,audio/mp3,audio/webm,audio/ogg,audio/mp4,audio/aac,audio/flac,.wav,.mp3,.webm,.ogg,.m4a,.aac,.flac"
                    onChange={(e) => {
                      handleMatcherFileSelected(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                    className="sr-only"
                  />
                  <p className="text-xs text-[#9CA3AF]">
                    Maksimal 4,5 MB · pilih rekaman suara referensi
                  </p>
                  <button
                    type="button"
                    onClick={() => matcherFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#E5A93C]/45 bg-[#E5A93C]/10 text-xs font-semibold text-[#FDE68A]"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{matcherBlob ? "Ganti File Audio" : "Pilih File Audio"}</span>
                  </button>
                </div>
              ) : (
                <div className="rounded-lg border border-white/[0.08] bg-[#13151A] p-4 text-center space-y-2.5">
                  <p className="font-mono tabular-nums text-base font-semibold text-[#F3F4F6]">
                    {activeRecTarget === "matcher"
                      ? formatTimer(recordingSeconds)
                      : "00:00"}
                    <span className="text-xs font-normal text-[#9CA3AF] ml-1.5">
                      / 00:45 maks
                    </span>
                  </p>
                  {activeRecTarget === "matcher" ? (
                    <button
                      type="button"
                      onClick={handleStopRecording}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-lg border border-red-400/50 bg-red-500/20 text-xs font-semibold text-red-100"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Selesai Rekam</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={activeRecTarget !== null}
                      onClick={() => void handleStartRecording("matcher")}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold disabled:opacity-45"
                    >
                      <Mic className="w-3.5 h-3.5" />
                      <span>Mulai Rekam</span>
                    </button>
                  )}
                </div>
              )}

              {matcherSampleUrl && (
                <div className="rounded-lg border border-white/[0.08] bg-[#0C0D10] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#D1D5DB] truncate">{matcherLabel}</span>
                    <button
                      type="button"
                      onClick={() => setMatcherSample(null, "", "")}
                      className="text-[#9CA3AF] hover:text-red-300"
                    >
                      Hapus
                    </button>
                  </div>
                  <audio controls src={matcherSampleUrl} className="w-full h-8" />
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="matcher-extra-notes"
                className="block text-xs font-medium text-[#D1D5DB] mb-1.5"
              >
                Catatan Gaya Tambahan (Opsional)
              </label>
              <input
                id="matcher-extra-notes"
                type="text"
                value={matcherExtraNotes}
                onChange={(e) => setMatcherExtraNotes(e.target.value)}
                placeholder="Misal: nada santai, cocok buat obrolan malam"
                className="w-full min-h-[40px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-2 text-xs text-[#F3F4F6] focus:border-[#E5A93C] focus:outline-none"
              />
            </div>

            <label className="flex items-start gap-2 text-xs text-[#D1D5DB] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={matcherConsent}
                onChange={(e) => setMatcherConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-white/20 bg-[#0C0D10] accent-[#E5A93C] shrink-0"
              />
              <span>
                Saya memiliki izin untuk menganalisis sampel suara ini dan mencocokkannya ke suara bawaan Gemini.
              </span>
            </label>

            {analyzeError && (
              <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 p-2.5 text-xs text-red-200">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
                <span>{analyzeError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={
                isAnalyzing ||
                activeRecTarget !== null ||
                !matcherName.trim() ||
                !matcherBlob ||
                !matcherConsent
              }
              className="w-full inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-lg border border-[#E5A93C]/50 bg-[#E5A93C]/15 text-xs font-semibold text-[#FDE68A] hover:bg-[#E5A93C]/25 disabled:opacity-45"
            >
              {isAnalyzing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Menganalisis sampel suara...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Cocokkan ke Suara Bawaan</span>
                </>
              )}
            </button>
          </form>

          <div className="lg:col-span-6 space-y-4">
            {!draftActor ? (
              <div className="rounded-lg border border-white/[0.07] bg-[#13151A] p-6 text-center text-xs text-[#9CA3AF]">
                Hasil pencocokan perkiraan akan muncul di sini setelah sampel dianalisis.
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-white/[0.07] bg-[#13151A] p-4">
                {cloneResult?.analysisSummary && (
                  <p className="text-xs text-[#D1D5DB] leading-relaxed">
                    {cloneResult.analysisSummary}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label
                      htmlFor="matcher-result-voice"
                      className="block text-[11px] text-[#9CA3AF] mb-1"
                    >
                      Suara Bawaan
                    </label>
                    <select
                      id="matcher-result-voice"
                      value={draftActor.baseVoice}
                      onChange={(e) =>
                        updateDraftActor({ baseVoice: e.target.value })
                      }
                      className="w-full min-h-[36px] rounded-md border border-white/[0.08] bg-[#0C0D10] px-2 text-xs text-[#F3F4F6]"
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
                      htmlFor="matcher-result-age"
                      className="block text-[11px] text-[#9CA3AF] mb-1"
                    >
                      Usia
                    </label>
                    <select
                      id="matcher-result-age"
                      value={draftActor.age}
                      onChange={(e) =>
                        updateDraftActor({ age: e.target.value as AgeCategory })
                      }
                      className="w-full min-h-[36px] rounded-md border border-white/[0.08] bg-[#0C0D10] px-2 text-xs text-[#F3F4F6]"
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
                      htmlFor="matcher-result-accent"
                      className="block text-[11px] text-[#9CA3AF] mb-1"
                    >
                      Logat
                    </label>
                    <select
                      id="matcher-result-accent"
                      value={draftActor.accent}
                      onChange={(e) =>
                        updateDraftActor({
                          accent: e.target.value as AccentOption,
                        })
                      }
                      className="w-full min-h-[36px] rounded-md border border-white/[0.08] bg-[#0C0D10] px-2 text-xs text-[#F3F4F6]"
                    >
                      {ACCENT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <pre className="whitespace-pre-wrap rounded-md border border-white/[0.06] bg-[#0C0D10] p-2.5 font-sans text-[11px] text-[#9CA3AF]">
                  {buildAudioProfileText(draftActor)}
                </pre>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={matcherPreviewSentence}
                    onChange={(e) => setMatcherPreviewSentence(e.target.value)}
                    className="flex-1 min-h-[38px] rounded-lg border border-white/[0.08] bg-[#0C0D10] px-3 py-1.5 text-xs text-[#F3F4F6]"
                  />
                  <button
                    type="button"
                    disabled={
                      isMatcherPreviewLoading ||
                      isAnyTtsRunning ||
                      !matcherPreviewSentence.trim()
                    }
                    onClick={() => void handleListenMatcherPreview()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#E5A93C]/45 bg-[#E5A93C]/10 text-xs font-semibold text-[#FDE68A] disabled:opacity-45"
                  >
                    {isMatcherPreviewLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                    <span>Dengar contoh</span>
                  </button>
                </div>

                {matcherPreviewError && (
                  <p className="text-xs text-red-300">{matcherPreviewError}</p>
                )}

                {matcherPreviewUrl && (
                  <audio
                    ref={matcherPreviewAudioRef}
                    controls
                    src={matcherPreviewUrl}
                    className="w-full h-8"
                  />
                )}

                {matcherSavedNotice && (
                  <p className="text-xs text-emerald-300">{matcherSavedNotice}</p>
                )}

                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const clean: ActorProfile = {
                        ...draftActor,
                        name: draftActor.name.trim() || "Aktor Perkiraan",
                      };
                      onSaveActor(clean);
                      setMatcherSavedNotice(`"${clean.name}" disimpan ke Bank Aktor.`);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg border border-white/[0.12] text-xs font-semibold text-[#E5E7EB]"
                  >
                    <UserPlus className="w-3.5 h-3.5 text-[#E5A93C]" />
                    <span>Simpan ke Bank Aktor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUseActorInEditor({
                        ...draftActor,
                        name: draftActor.name.trim() || "Aktor Perkiraan",
                      })
                    }
                    className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold"
                  >
                    <span>Simpan &amp; Pakai di Editor</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
