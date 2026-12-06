import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Info,
  Loader2,
  MinusCircle,
  Play,
  RotateCcw,
  Square,
  X,
  XCircle,
} from "lucide-react";
import { PRESET_VOICE_DESIGN_SPECS, VOCALIZATION_TAGS } from "../data/presets";
import {
  evaluateDiagnosticAudio,
  isEvaluatorBadOutputError,
  isEvaluatorBusyError,
  runWithRateLimitRetry,
  uint8ArrayToBase64,
} from "../services/diagnosticsClient";
import {
  PRIMARY_TTS_MODEL,
  TtsApiError,
  generateDiagnosticWavAudio,
} from "../services/ttsClient";
import { TIER_BLOCKED_MESSAGE, useTierBlocked } from "../services/tierState";
import type {
  ActorProfile,
  AutoDiagnosticAudioClip,
  AutoDiagnosticRetryPayload,
  AutoDiagnosticRow,
  StyleEvaluationResult,
  TagEvaluationResult,
  VoiceEvaluationResult,
} from "../types/studio";

interface AutoDiagnosticsSectionProps {
  actors: ActorProfile[];
}

const WHISPER_TEST_SENTENCE =
  "Aku mau bilang sesuatu yang rahasia, jangan sampai ada yang dengar.";
const SHOUT_TEST_SENTENCE = "Hei, tunggu aku di sini sekarang juga!";
const DESIGNED_VOICE_TEST_SENTENCE =
  "Selamat sore, apa kabar semuanya hari ini? Saya senang bisa bertemu kalian.";
const NO_DESIGNED_VOICES_NOTICE =
  "Belum ada suara desain. Jalankan 'Ubah 7 peran bawaan jadi suara desain' dulu";

function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((w) => /[a-zA-Z0-9\u00C0-\u024F]/.test(w)).length;
}

function doesGenderMatch(
  actorGender: "male" | "female" | "neutral",
  perceivedGender: VoiceEvaluationResult["perceivedGender"]
): boolean {
  if (actorGender === "male") return perceivedGender === "pria";
  if (actorGender === "female") return perceivedGender === "wanita";
  return perceivedGender !== "tidak jelas";
}

function formatGenderId(gender: "male" | "female" | "neutral"): string {
  if (gender === "male") return "pria";
  if (gender === "female") return "wanita";
  return "netral";
}

function isQuotaError(err: unknown): boolean {
  return (
    err instanceof TtsApiError &&
    (err.code === "QUOTA" || err.status === 429)
  );
}

function buildWhisperExplanation(params: {
  passed: boolean;
  isWhispering: boolean;
  isSlower: boolean;
  spokenExtra: string;
}): string {
  const { passed, isWhispering, isSlower, spokenExtra } = params;
  if (passed) {
    return "Suara kedua terdengar berbisik dan lebih pelan daripada suara normal, tanpa kata arahan yang ikut terbaca.";
  }
  const issues: string[] = [];
  if (!isWhispering) {
    issues.push("suara kedua belum terdengar berbisik");
  }
  if (!isSlower) {
    issues.push("temponya belum lebih lambat daripada suara normal");
  }
  if (spokenExtra) {
    issues.push(`ada kata tambahan yang ikut terbaca ("${spokenExtra}")`);
  }
  if (issues.length === 0) {
    issues.push("hasil gaya berbisik belum sesuai");
  }
  const joined = issues.join(", ");
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
}

function buildShoutExplanation(params: {
  passed: boolean;
  evalRes: StyleEvaluationResult;
}): string {
  const { passed, evalRes } = params;
  const spokenExtra = evalRes.spokenInstructionWords.trim();
  const extraNote = spokenExtra
    ? ` Namun ada kata tambahan yang ikut terbaca ("${spokenExtra}").`
    : "";

  if (passed) {
    if (evalRes.relativeLoudness === "lebih keras") {
      return `Suara kedua terdengar berteriak lebih keras daripada audio normal (${evalRes.relativeLoudness}).${extraNote}`;
    }
    return `Suara kedua terdengar berteriak lantang sementara audio normal tidak berteriak (${evalRes.relativeLoudness} dibanding suara pertama).${extraNote}`;
  }

  if (evalRes.isShoutingA) {
    if (evalRes.isShoutingB) {
      return `Audio normal sendiri sudah terdengar lantang sehingga perbandingannya kurang tegas (suara kedua terasa ${evalRes.relativeLoudness}).`;
    }
    return `Audio normal sendiri sudah terdengar lantang sehingga perbandingannya kurang tegas, dan suara kedua belum terdengar berteriak (${evalRes.relativeLoudness}).`;
  }

  return `Suara kedua belum terdengar berteriak (kenyaringan terasa ${evalRes.relativeLoudness} dibanding suara pertama).`;
}

function buildTagExplanation(
  tagLabel: string,
  evalRes: TagEvaluationResult
): string {
  const cleanLabel = tagLabel.toLowerCase();
  if (evalRes.soundEventHeard && !evalRes.tagSpokenAloud) {
    return `Efek ${cleanLabel} terdengar jelas dan nama tag tidak ikut dibacakan.`;
  }
  if (evalRes.tagSpokenAloud && !evalRes.soundEventHeard) {
    return `Nama tag malah dibacakan sebagai kata dan bunyi ${cleanLabel} tidak terdengar.`;
  }
  if (evalRes.tagSpokenAloud) {
    return "Nama tag ikut dibacakan sebagai kata oleh suara.";
  }
  return `Efek ${cleanLabel} belum terdengar jelas di audio.`;
}

function buildVoiceExplanation(
  actorName: string,
  expectedGender: "male" | "female" | "neutral",
  evalRes: VoiceEvaluationResult
): string {
  const genderOk = doesGenderMatch(expectedGender, evalRes.perceivedGender);
  const parts = [
    `Terdengar suara ${evalRes.perceivedGender}`,
    evalRes.perceivedAgeRange ? evalRes.perceivedAgeRange : "",
    evalRes.perceivedAccent ? `logat ${evalRes.perceivedAccent}` : "",
  ].filter(Boolean);

  if (genderOk && evalRes.matchScore >= 60) {
    return `${parts.join(", ")}. Cocok dengan karakter ${actorName} (nilai ${evalRes.matchScore}/100).`;
  }
  if (!genderOk) {
    return `${parts.join(", ")}. Jenis suara belum sesuai dengan ${actorName} yang seharusnya ${formatGenderId(expectedGender)} (nilai ${evalRes.matchScore}/100).`;
  }
  return `${parts.join(", ")}. Kecocokan karakter ${actorName} masih rendah (nilai ${evalRes.matchScore}/100).`;
}

function buildSummarySentence(
  rows: AutoDiagnosticRow[],
  options: {
    aborted?: boolean;
    quotaStoppedReason?: string | null;
    evaluatorBusy?: boolean;
    voiceSkippedNoDesign?: boolean;
    voiceSkippedTier?: boolean;
  }
): string {
  const passedCount = rows.filter((r) => r.status === "passed").length;
  const failedCount = rows.filter((r) => r.status === "failed").length;
  const unevaluatedRows = rows.filter((r) => r.status === "unevaluated");
  const unevaluatedCount = unevaluatedRows.length;
  const badOutputCount = unevaluatedRows.filter(
    (r) => r.unevaluatedReason === "bad_output"
  ).length;
  const skippedCount = rows.filter((r) => r.status === "skipped").length;

  const styleRows = rows.filter((r) => r.category === "style");
  const tagRows = rows.filter((r) => r.category === "tag");
  const voiceRows = rows.filter((r) => r.category === "voice");

  const details: string[] = [];
  if (styleRows.length > 0) {
    const styleOk = styleRows.filter((r) => r.status === "passed").length;
    details.push(`gaya ${styleOk}/${styleRows.length} OK`);
  }
  if (tagRows.length > 0) {
    const tagOk = tagRows.filter((r) => r.status === "passed").length;
    details.push(`${tagOk} dari ${tagRows.length} tag bekerja`);
  }
  if (voiceRows.length > 0) {
    const voiceOk = voiceRows.filter((r) => r.status === "passed").length;
    details.push(`${voiceOk} dari ${voiceRows.length} suara cocok`);
  } else if (options.voiceSkippedTier) {
    details.push("suara desain dilewati (butuh Tier 1)");
  } else if (options.voiceSkippedNoDesign) {
    details.push("suara desain dilewati");
  }
  if (badOutputCount > 0) {
    details.push(`${badOutputCount} jawaban penilai tidak valid`);
  }

  const skippedSuffix =
    skippedCount > 0 ? `, ${skippedCount} belum dijalankan` : "";
  const detailSuffix = details.length > 0 ? ` (${details.join(", ")})` : "";
  let stopNote = "";
  if (options.aborted) {
    stopNote = ", dihentikan oleh pengguna";
  } else if (options.evaluatorBusy) {
    stopNote = ", dihentikan karena kuota penilai habis";
  } else if (options.quotaStoppedReason) {
    stopNote = ", dihentikan karena kuota Gemini penuh";
  }

  return `Hasil: ${passedCount} lulus, ${failedCount} gagal, ${unevaluatedCount} tidak bisa dinilai${skippedSuffix}${detailSuffix}${stopNote}.`;
}

export function AutoDiagnosticsSection({
  actors,
}: AutoDiagnosticsSectionProps) {
  const [tierBlocked, setTierBlocked] = useTierBlocked();

  const [checkStyle, setCheckStyle] = useState(true);
  const [checkTags, setCheckTags] = useState(true);
  const [checkDesignedVoices, setCheckDesignedVoices] = useState(true);

  const [isRunning, setIsRunning] = useState(false);
  const [progressCurrent, setProgressCurrent] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [progressLabel, setProgressLabel] = useState("");

  const [rows, setRows] = useState<AutoDiagnosticRow[]>([]);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [voiceSkipNotice, setVoiceSkipNotice] = useState<string | null>(null);
  const [evaluatorBusyMessage, setEvaluatorBusyMessage] = useState<
    string | null
  >(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const activeBlobUrlsRef = useRef<Set<string>>(new Set());
  const isMountedRef = useRef(true);

  const designedPresetActors = useMemo(() => {
    return actors.filter(
      (actor) =>
        (actor.isPreset ||
          PRESET_VOICE_DESIGN_SPECS.some(
            (spec) =>
              spec.presetKey === actor.presetKey || spec.presetId === actor.id
          )) &&
        actor.voiceSource === "designed-gemini" &&
        Boolean(actor.clonedVoiceId?.trim())
    );
  }, [actors]);

  const retryableCount = useMemo(
    () =>
      rows.filter((r) => r.status === "unevaluated" || r.status === "skipped")
        .length,
    [rows]
  );

  const estimatedEvaluations =
    (checkStyle ? 2 : 0) +
    (checkTags ? VOCALIZATION_TAGS.length : 0) +
    (checkDesignedVoices && !tierBlocked ? designedPresetActors.length : 0);

  const estimatedTtsCalls =
    (checkStyle ? 4 : 0) +
    (checkTags ? VOCALIZATION_TAGS.length : 0) +
    (checkDesignedVoices && !tierBlocked ? designedPresetActors.length : 0);

  const revokeAllTrackedUrls = () => {
    for (const url of activeBlobUrlsRef.current) {
      if (url.startsWith("blob:")) {
        URL.revokeObjectURL(url);
      }
    }
    activeBlobUrlsRef.current.clear();
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      revokeAllTrackedUrls();
    };
  }, []);

  const trackUrl = (url: string): string => {
    activeBlobUrlsRef.current.add(url);
    return url;
  };

  const handleCloseReport = () => {
    if (isRunning) return;
    revokeAllTrackedUrls();
    setRows([]);
    setSummaryText(null);
    setVoiceSkipNotice(null);
    setEvaluatorBusyMessage(null);
    setRunError(null);
    setCopiedReport(false);
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
  };

  const handleCopyReport = async () => {
    if (!summaryText && rows.length === 0) return;

    const usedTtsModels = Array.from(
      new Set(
        rows.flatMap((row) => [
          row.ttsModel,
          ...row.clips.map((c) => c.model),
        ])
      )
    ).filter(Boolean);

    const usedEvaluatorModels = Array.from(
      new Set(rows.map((row) => row.evaluatorModel).filter(Boolean))
    ) as string[];

    const formatRowsSection = (
      sectionRows: AutoDiagnosticRow[],
      emptyFallback: string
    ): string[] => {
      if (sectionRows.length === 0) {
        return [`   ${emptyFallback}`];
      }
      const out: string[] = [];
      sectionRows.forEach((row, idx) => {
        const statusLabel =
          row.status === "passed"
            ? "LULUS"
            : row.status === "failed"
            ? "GAGAL"
            : row.status === "skipped"
            ? "BELUM DIJALANKAN"
            : row.unevaluatedReason === "bad_output"
            ? "TIDAK BISA DINILAI (JAWABAN PENILAI TIDAK VALID)"
            : "TIDAK BISA DINILAI";
        const modelInfo = row.evaluatorModel
          ? `model TTS: ${row.ttsModel}, penilai: ${row.evaluatorModel}`
          : `model TTS: ${row.ttsModel}`;
        out.push(`${idx + 1}. [${statusLabel}] ${row.title} (${modelInfo})`);
        if (row.scoreLabel) {
          out.push(`   Skor/Ukuran: ${row.scoreLabel}`);
        }
        out.push(`   Transcript: ${row.transcript || "(tidak ada)"}`);
        out.push(
          `   Catatan penilai: ${row.evaluatorNotes || row.explanation}`
        );
      });
      return out;
    };

    const styleRows = rows.filter((r) => r.category === "style");
    const tagRows = rows.filter((r) => r.category === "tag");
    const voiceRows = rows.filter((r) => r.category === "voice");

    const voiceEmptyFallback = tierBlocked
      ? `dilewati: ${TIER_BLOCKED_MESSAGE}`
      : designedPresetActors.length === 0
      ? "dilewati: belum ada suara desain"
      : "dilewati (tidak dijalankan)";

    const lines: string[] = [
      "LAPORAN TES OTOMATIS KUALITAS SUARA",
      `Waktu: ${new Date().toLocaleString("id-ID")}`,
      `Model TTS yang dipakai: ${
        usedTtsModels.length > 0 ? usedTtsModels.join(", ") : PRIMARY_TTS_MODEL
      }`,
      ...(usedEvaluatorModels.length > 0
        ? [`Model penilai yang dipakai: ${usedEvaluatorModels.join(", ")}`]
        : []),
      ...(summaryText ? [`Ringkasan: ${summaryText}`] : []),
      "",
      "1. TES GAYA",
      ...formatRowsSection(styleRows, "dilewati (tidak dijalankan)"),
      "",
      "2. TES TAG VOCALIZATION",
      ...formatRowsSection(tagRows, "dilewati (tidak dijalankan)"),
      "",
      "3. TES SUARA DESAIN PERAN BAWAAN",
      ...formatRowsSection(voiceRows, voiceEmptyFallback),
    ];

    const plainReport = lines.join("\n");

    try {
      await navigator.clipboard.writeText(plainReport);
      setCopiedReport(true);
      setTimeout(() => {
        if (isMountedRef.current) setCopiedReport(false);
      }, 2000);
    } catch {
      try {
        const textarea = document.createElement("textarea");
        textarea.value = plainReport;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
        setCopiedReport(true);
        setTimeout(() => {
          if (isMountedRef.current) setCopiedReport(false);
        }, 2000);
      } catch {
        setRunError("Gagal menyalin laporan ke clipboard.");
      }
    }
  };

  const ensureClipWavBytes = async (
    params: {
      voice: string;
      transcript: string;
      style: string;
      label: string;
      existingClip?: AutoDiagnosticAudioClip;
    },
    signal: AbortSignal,
    stepLabel: string
  ): Promise<{ clip: AutoDiagnosticAudioClip; wavBytes: Uint8Array }> => {
    if (params.existingClip?.wavBytes) {
      return {
        clip: params.existingClip,
        wavBytes: params.existingClip.wavBytes,
      };
    }

    const generated = await runWithRateLimitRetry(
      () =>
        generateDiagnosticWavAudio({
          voice: params.voice,
          transcript: params.transcript,
          style: params.style,
          signal,
        }),
      {
        signal,
        onWaiting: (waitSec) =>
          setProgressLabel(
            `Menunggu batas laju (${waitSec} detik) sebelum membuat audio ${stepLabel}...`
          ),
      }
    );
    trackUrl(generated.audioUrl);

    const clip: AutoDiagnosticAudioClip = {
      label: params.label,
      audioUrl: generated.audioUrl,
      durationSec: generated.durationSec,
      model: generated.model,
      wavBytes: generated.wavBytes,
    };
    return { clip, wavBytes: generated.wavBytes };
  };

  const executeStyleTest = async (params: {
    mode: "whisper" | "shout";
    signal: AbortSignal;
    onAdvanceSubStep?: (label: string) => void;
    existingClipA?: AutoDiagnosticAudioClip;
    existingClipB?: AutoDiagnosticAudioClip;
  }): Promise<{ row: AutoDiagnosticRow; busyMessage?: string }> => {
    const isWhisper = params.mode === "whisper";
    const rowId = isWhisper ? "style-whisper-slow" : "style-shout";
    const rowTitle = isWhisper
      ? "Gaya Berbisik & Lambat (Kore)"
      : "Gaya Berteriak (Kore)";
    const sentence = isWhisper ? WHISPER_TEST_SENTENCE : SHOUT_TEST_SENTENCE;
    const styleB = isWhisper ? "whispering, slow" : "shouting loudly";
    const labelB = isWhisper
      ? "Audio B (Berbisik & Lambat)"
      : "Audio B (Berteriak)";
    const contextB = isWhisper
      ? 'Audio B (style: "whispering, slow")'
      : 'Audio B (style: "shouting loudly")';

    let clipA = params.existingClipA;
    let clipB = params.existingClipB;

    try {
      params.onAdvanceSubStep?.(
        `${rowTitle}: ${clipA?.wavBytes ? "memakai audio normal (A)..." : "membuat audio normal (A)..."}`
      );
      const ensuredA = await ensureClipWavBytes(
        {
          voice: "Kore",
          transcript: sentence,
          style: "",
          label: "Audio A (Normal)",
          existingClip: clipA,
        },
        params.signal,
        `${rowTitle} (A)`
      );
      clipA = ensuredA.clip;

      params.onAdvanceSubStep?.(
        `${rowTitle}: ${clipB?.wavBytes ? `menilai pasangan A & B (${styleB})...` : `membuat & menilai gaya "${styleB}" (B)...`}`
      );
      const ensuredB = await ensureClipWavBytes(
        {
          voice: "Kore",
          transcript: sentence,
          style: styleB,
          label: labelB,
          existingClip: clipB,
        },
        params.signal,
        `${rowTitle} (B)`
      );
      clipB = ensuredB.clip;

      const base64A = uint8ArrayToBase64(ensuredA.wavBytes);
      const base64B = uint8ArrayToBase64(ensuredB.wavBytes);

      const evalPair = await runWithRateLimitRetry(
        () =>
          evaluateDiagnosticAudio({
            kind: "style",
            audioBase64A: base64A,
            audioBase64B: base64B,
            expectedText: sentence,
            context: contextB,
            signal: params.signal,
          }),
        {
          signal: params.signal,
          onWaiting: (waitSec) =>
            setProgressLabel(
              `Menunggu batas laju (${waitSec} detik) sebelum menilai pasangan ${styleB}...`
            ),
        }
      );

      const usedTtsModels = Array.from(
        new Set([clipA.model, clipB.model])
      ).join(", ");
      const evaluatorModel = evalPair.evaluatorModel;

      if (isWhisper) {
        const wordsA = countWords(evalPair.transcriptA) || countWords(sentence);
        const wordsB = countWords(evalPair.transcriptB) || countWords(sentence);
        const wpsA = wordsA / Math.max(0.1, clipA.durationSec);
        const wpsB = wordsB / Math.max(0.1, clipB.durationSec);

        const isSlower =
          (wpsB < wpsA && evalPair.speechPaceB !== "cepat") ||
          (evalPair.speechPaceB === "lambat" &&
            evalPair.speechPaceA !== "lambat");
        const spokenExtra = evalPair.spokenInstructionWords.trim();
        const passed =
          evalPair.isWhisperingB === true && isSlower && !spokenExtra;

        return {
          row: {
            id: rowId,
            category: "style",
            title: rowTitle,
            status: passed ? "passed" : "failed",
            explanation: buildWhisperExplanation({
              passed,
              isWhispering: evalPair.isWhisperingB,
              isSlower,
              spokenExtra,
            }),
            transcript: `A: "${evalPair.transcriptA || "-"}" | B: "${evalPair.transcriptB || "-"}"`,
            evaluatorNotes:
              evalPair.notes || "Evaluasi gaya berbisik selesai.",
            scoreLabel: `A: ${wpsA.toFixed(2)} kata/dtk (${clipA.durationSec.toFixed(1)}d, ${evalPair.speechPaceA}) · B: ${wpsB.toFixed(2)} kata/dtk (${clipB.durationSec.toFixed(1)}d, ${evalPair.speechPaceB}, berbisik=${evalPair.isWhisperingB ? "Ya" : "Tidak"})`,
            ttsModel: usedTtsModels,
            evaluatorModel,
            clips: [
              { ...clipA, wps: wpsA },
              { ...clipB, wps: wpsB },
            ],
            retryPayload: { kind: "style-whisper" },
          },
        };
      }

      const passed =
        evalPair.isShoutingB === true &&
        (evalPair.relativeLoudness === "lebih keras" ||
          evalPair.isShoutingA === false);
      return {
        row: {
          id: rowId,
          category: "style",
          title: rowTitle,
          status: passed ? "passed" : "failed",
          explanation: buildShoutExplanation({ passed, evalRes: evalPair }),
          transcript: `A: "${evalPair.transcriptA || "-"}" | B: "${evalPair.transcriptB || "-"}"`,
          evaluatorNotes:
            evalPair.notes || "Evaluasi gaya berteriak selesai.",
          scoreLabel: `A: teriak=${evalPair.isShoutingA ? "Ya" : "Tidak"} · B: ${evalPair.relativeLoudness} (teriak=${evalPair.isShoutingB ? "Ya" : "Tidak"})`,
          ttsModel: usedTtsModels,
          evaluatorModel,
          clips: [clipA, clipB],
          retryPayload: { kind: "style-shout" },
        },
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      const partialClips = [clipA, clipB].filter(
        (c): c is AutoDiagnosticAudioClip => Boolean(c)
      );
      const ttsModel = clipB?.model || clipA?.model || PRIMARY_TTS_MODEL;

      if (isEvaluatorBusyError(err)) {
        const busyMessage =
          err instanceof Error
            ? err.message
            : "Kuota harian penilai habis atau penilai sedang sibuk.";
        return {
          busyMessage,
          row: {
            id: rowId,
            category: "style",
            title: rowTitle,
            status: "unevaluated",
            unevaluatedReason: "busy",
            explanation: "Penilai sedang sibuk atau kuota harian habis.",
            transcript: "-",
            evaluatorNotes: busyMessage,
            ttsModel,
            clips: partialClips,
            retryPayload: {
              kind: isWhisper ? "style-whisper" : "style-shout",
            },
          },
        };
      }

      if (isEvaluatorBadOutputError(err)) {
        const badOutputMsg =
          err instanceof Error
            ? err.message
            : "Penilai tidak menghasilkan jawaban yang valid untuk tes ini. Coba ulangi.";
        return {
          row: {
            id: rowId,
            category: "style",
            title: rowTitle,
            status: "unevaluated",
            unevaluatedReason: "bad_output",
            explanation: badOutputMsg,
            transcript: "-",
            evaluatorNotes: badOutputMsg,
            ttsModel,
            clips: partialClips,
            retryPayload: {
              kind: isWhisper ? "style-whisper" : "style-shout",
            },
          },
        };
      }

      const msg =
        err instanceof Error
          ? err.message
          : `Gagal menjalankan ${rowTitle.toLowerCase()}.`;
      return {
        row: {
          id: rowId,
          category: "style",
          title: rowTitle,
          status: "failed",
          explanation: msg,
          transcript: "-",
          evaluatorNotes: msg,
          ttsModel,
          clips: partialClips,
        },
      };
    }
  };

  const executeTagTest = async (params: {
    tagId: string;
    tagLabel: string;
    modelToken: string;
    expectedText: string;
    signal: AbortSignal;
    existingClip?: AutoDiagnosticAudioClip;
  }): Promise<{ row: AutoDiagnosticRow; busyMessage?: string }> => {
    const rowId = `tag-${params.tagId}`;
    const rowTitle = `Tag ${params.tagLabel} (${params.modelToken})`;
    let clip = params.existingClip;

    try {
      const ensured = await ensureClipWavBytes(
        {
          voice: "Kore",
          transcript: params.expectedText,
          style: "",
          label: `Audio ${params.tagLabel}`,
          existingClip: clip,
        },
        params.signal,
        params.modelToken
      );
      clip = ensured.clip;

      const audioBase64 = uint8ArrayToBase64(ensured.wavBytes);
      const evalRes = await runWithRateLimitRetry(
        () =>
          evaluateDiagnosticAudio({
            kind: "tag",
            audioBase64,
            expectedText: params.expectedText,
            context: `${params.modelToken} (${params.tagLabel})`,
            signal: params.signal,
          }),
        {
          signal: params.signal,
          onWaiting: (waitSec) =>
            setProgressLabel(
              `Menunggu batas laju (${waitSec} detik) saat menilai tag ${params.modelToken}...`
            ),
        }
      );

      const passed =
        evalRes.soundEventHeard === true && evalRes.tagSpokenAloud === false;

      return {
        row: {
          id: rowId,
          category: "tag",
          title: rowTitle,
          status: passed ? "passed" : "failed",
          explanation: buildTagExplanation(params.tagLabel, evalRes),
          transcript: evalRes.transcript || "-",
          evaluatorNotes: evalRes.notes || "-",
          scoreLabel: `Efek terdengar: ${evalRes.soundEventHeard ? "Ya" : "Tidak"} · Tag dibacakan: ${evalRes.tagSpokenAloud ? "Ya" : "Tidak"}`,
          ttsModel: clip.model,
          evaluatorModel: evalRes.evaluatorModel,
          clips: [clip],
          retryPayload: {
            kind: "tag",
            tagId: params.tagId,
            tagLabel: params.tagLabel,
            modelToken: params.modelToken,
            expectedText: params.expectedText,
          },
        },
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      if (isEvaluatorBusyError(err)) {
        const busyMessage =
          err instanceof Error
            ? err.message
            : "Kuota harian penilai habis atau penilai sedang sibuk.";
        return {
          busyMessage,
          row: {
            id: rowId,
            category: "tag",
            title: rowTitle,
            status: "unevaluated",
            unevaluatedReason: "busy",
            explanation: "Penilai sedang sibuk atau kuota harian habis.",
            transcript: "-",
            evaluatorNotes: busyMessage,
            ttsModel: clip?.model || PRIMARY_TTS_MODEL,
            clips: clip ? [clip] : [],
            retryPayload: {
              kind: "tag",
              tagId: params.tagId,
              tagLabel: params.tagLabel,
              modelToken: params.modelToken,
              expectedText: params.expectedText,
            },
          },
        };
      }
      if (isEvaluatorBadOutputError(err)) {
        const badOutputMsg =
          err instanceof Error
            ? err.message
            : "Penilai tidak menghasilkan jawaban yang valid untuk tes ini. Coba ulangi.";
        return {
          row: {
            id: rowId,
            category: "tag",
            title: rowTitle,
            status: "unevaluated",
            unevaluatedReason: "bad_output",
            explanation: badOutputMsg,
            transcript: "-",
            evaluatorNotes: badOutputMsg,
            ttsModel: clip?.model || PRIMARY_TTS_MODEL,
            clips: clip ? [clip] : [],
            retryPayload: {
              kind: "tag",
              tagId: params.tagId,
              tagLabel: params.tagLabel,
              modelToken: params.modelToken,
              expectedText: params.expectedText,
            },
          },
        };
      }
      const msg =
        err instanceof Error
          ? err.message
          : `Gagal menguji tag ${params.modelToken}.`;
      return {
        row: {
          id: rowId,
          category: "tag",
          title: rowTitle,
          status: "failed",
          explanation: msg,
          transcript: "-",
          evaluatorNotes: msg,
          ttsModel: clip?.model || PRIMARY_TTS_MODEL,
          clips: clip ? [clip] : [],
        },
      };
    }
  };

  const executeVoiceTest = async (params: {
    rowId: string;
    actorName: string;
    actorGender: "male" | "female" | "neutral";
    voiceId: string;
    designDescription: string;
    signal: AbortSignal;
    existingClip?: AutoDiagnosticAudioClip;
  }): Promise<{ row: AutoDiagnosticRow; busyMessage?: string }> => {
    const rowTitle = `Suara Desain: ${params.actorName}`;
    let clip = params.existingClip;

    try {
      const ensured = await ensureClipWavBytes(
        {
          voice: params.voiceId,
          transcript: DESIGNED_VOICE_TEST_SENTENCE,
          style: "",
          label: params.actorName,
          existingClip: clip,
        },
        params.signal,
        params.actorName
      );
      clip = ensured.clip;

      const audioBase64 = uint8ArrayToBase64(ensured.wavBytes);
      const evalRes = await runWithRateLimitRetry(
        () =>
          evaluateDiagnosticAudio({
            kind: "voice",
            audioBase64,
            expectedText: DESIGNED_VOICE_TEST_SENTENCE,
            context: params.designDescription,
            signal: params.signal,
          }),
        {
          signal: params.signal,
          onWaiting: (waitSec) =>
            setProgressLabel(
              `Menunggu batas laju (${waitSec} detik) saat menilai ${params.actorName}...`
            ),
        }
      );

      const genderOk = doesGenderMatch(
        params.actorGender,
        evalRes.perceivedGender
      );
      const passed = genderOk && evalRes.matchScore >= 60;

      return {
        row: {
          id: params.rowId,
          category: "voice",
          title: rowTitle,
          status: passed ? "passed" : "failed",
          explanation: buildVoiceExplanation(
            params.actorName,
            params.actorGender,
            evalRes
          ),
          transcript: DESIGNED_VOICE_TEST_SENTENCE,
          evaluatorNotes: evalRes.notes || "-",
          scoreLabel: `Skor: ${evalRes.matchScore}/100 · Gender: ${evalRes.perceivedGender} · Usia: ${evalRes.perceivedAgeRange} · Logat: ${evalRes.perceivedAccent}`,
          ttsModel: clip.model,
          evaluatorModel: evalRes.evaluatorModel,
          clips: [clip],
          retryPayload: {
            kind: "voice",
            actorName: params.actorName,
            actorGender: params.actorGender,
            voiceId: params.voiceId,
            designDescription: params.designDescription,
          },
        },
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      if (isEvaluatorBusyError(err)) {
        const busyMessage =
          err instanceof Error
            ? err.message
            : "Kuota harian penilai habis atau penilai sedang sibuk.";
        return {
          busyMessage,
          row: {
            id: params.rowId,
            category: "voice",
            title: rowTitle,
            status: "unevaluated",
            unevaluatedReason: "busy",
            explanation: "Penilai sedang sibuk atau kuota harian habis.",
            transcript: DESIGNED_VOICE_TEST_SENTENCE,
            evaluatorNotes: busyMessage,
            ttsModel: clip?.model || PRIMARY_TTS_MODEL,
            clips: clip ? [clip] : [],
            retryPayload: {
              kind: "voice",
              actorName: params.actorName,
              actorGender: params.actorGender,
              voiceId: params.voiceId,
              designDescription: params.designDescription,
            },
          },
        };
      }
      if (isEvaluatorBadOutputError(err)) {
        const badOutputMsg =
          err instanceof Error
            ? err.message
            : "Penilai tidak menghasilkan jawaban yang valid untuk tes ini. Coba ulangi.";
        return {
          row: {
            id: params.rowId,
            category: "voice",
            title: rowTitle,
            status: "unevaluated",
            unevaluatedReason: "bad_output",
            explanation: badOutputMsg,
            transcript: DESIGNED_VOICE_TEST_SENTENCE,
            evaluatorNotes: badOutputMsg,
            ttsModel: clip?.model || PRIMARY_TTS_MODEL,
            clips: clip ? [clip] : [],
            retryPayload: {
              kind: "voice",
              actorName: params.actorName,
              actorGender: params.actorGender,
              voiceId: params.voiceId,
              designDescription: params.designDescription,
            },
          },
        };
      }
      const msg =
        err instanceof Error
          ? err.message
          : `Gagal menguji suara ${params.actorName}.`;
      return {
        row: {
          id: rowIdFromVoice(params.rowId),
          category: "voice",
          title: rowTitle,
          status: "failed",
          explanation: msg,
          transcript: "-",
          evaluatorNotes: msg,
          ttsModel: clip?.model || PRIMARY_TTS_MODEL,
          clips: clip ? [clip] : [],
        },
      };
    }
  };

  function rowIdFromVoice(rowId: string): string {
    return rowId;
  }

  type QueuedDiagnosticItem = {
    id: string;
    category: "style" | "tag" | "voice";
    title: string;
    progressLabel: string;
    steps: number;
    retryPayload: AutoDiagnosticRetryPayload;
  };

  const buildSkippedRow = (item: QueuedDiagnosticItem): AutoDiagnosticRow => ({
    id: item.id,
    category: item.category,
    title: item.title,
    status: "skipped",
    explanation: "Belum dijalankan: penilai habis kuota",
    transcript: "-",
    evaluatorNotes: "Belum dijalankan: penilai habis kuota",
    ttsModel: PRIMARY_TTS_MODEL,
    clips: [],
    retryPayload: item.retryPayload,
  });

  const handleRunAutoTests = async () => {
    if (isRunning) return;
    if (!checkStyle && !checkTags && !checkDesignedVoices) return;

    revokeAllTrackedUrls();
    setRows([]);
    setSummaryText(null);
    setVoiceSkipNotice(null);
    setEvaluatorBusyMessage(null);
    setRunError(null);
    setCopiedReport(false);

    const voiceSkippedByTier = checkDesignedVoices && tierBlocked;
    const voiceSkippedNoDesign =
      checkDesignedVoices && !tierBlocked && designedPresetActors.length === 0;

    if (voiceSkippedByTier) {
      setVoiceSkipNotice(TIER_BLOCKED_MESSAGE);
    } else if (voiceSkippedNoDesign) {
      setVoiceSkipNotice(NO_DESIGNED_VOICES_NOTICE);
    }

    const queue: QueuedDiagnosticItem[] = [];
    if (checkStyle) {
      queue.push({
        id: "style-whisper-slow",
        category: "style",
        title: "Gaya Berbisik & Lambat (Kore)",
        progressLabel: "Menyiapkan tes Gaya Berbisik & Lambat (Kore)...",
        steps: 2,
        retryPayload: { kind: "style-whisper" },
      });
      queue.push({
        id: "style-shout",
        category: "style",
        title: "Gaya Berteriak (Kore)",
        progressLabel: "Menyiapkan tes Gaya Berteriak (Kore)...",
        steps: 2,
        retryPayload: { kind: "style-shout" },
      });
    }
    if (checkTags) {
      for (const tag of VOCALIZATION_TAGS) {
        queue.push({
          id: `tag-${tag.id}`,
          category: "tag",
          title: `Tag ${tag.labelId} (${tag.modelToken})`,
          progressLabel: `Tes tag ${tag.labelId} (${tag.modelToken})...`,
          steps: 1,
          retryPayload: {
            kind: "tag",
            tagId: tag.id,
            tagLabel: tag.labelId,
            modelToken: tag.modelToken,
            expectedText: `Baik, ${tag.modelToken} sudah selesai.`,
          },
        });
      }
    }
    if (
      checkDesignedVoices &&
      !tierBlocked &&
      designedPresetActors.length > 0
    ) {
      for (const actor of designedPresetActors) {
        const voiceId = actor.clonedVoiceId?.trim() || "";
        if (!voiceId) continue;
        const spec = PRESET_VOICE_DESIGN_SPECS.find(
          (s) => s.presetKey === actor.presetKey || s.presetId === actor.id
        );
        queue.push({
          id: `voice-${actor.id}`,
          category: "voice",
          title: `Suara Desain: ${actor.name}`,
          progressLabel: `Tes suara desain: ${actor.name}...`,
          steps: 1,
          retryPayload: {
            kind: "voice",
            actorName: actor.name,
            actorGender: actor.gender ?? spec?.gender ?? "neutral",
            voiceId,
            designDescription:
              actor.cloneSampleSummary?.trim() ||
              spec?.description ||
              actor.personalNotes,
          },
        });
      }
    }

    const totalSteps = queue.reduce((sum, item) => sum + item.steps, 0);

    if (totalSteps === 0) {
      setSummaryText(
        buildSummarySentence([], {
          voiceSkippedNoDesign,
          voiceSkippedTier: voiceSkippedByTier,
        })
      );
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsRunning(true);
    setProgressCurrent(0);
    setProgressTotal(totalSteps);
    setProgressLabel("Menyiapkan tes otomatis...");

    const collectedRows: AutoDiagnosticRow[] = [];
    let currentStep = 0;
    let consecutiveQuotaErrors = 0;
    let aborted = false;
    let evaluatorBusy = false;
    let quotaStoppedReason: string | null = null;

    const appendRow = (row: AutoDiagnosticRow) => {
      collectedRows.push(row);
      if (isMountedRef.current) {
        setRows([...collectedRows]);
      }
    };

    const trackRowQuota = (row: AutoDiagnosticRow) => {
      if (row.status === "failed" && row.evaluatorNotes.includes("429")) {
        consecutiveQuotaErrors++;
        if (consecutiveQuotaErrors >= 3) {
          quotaStoppedReason = row.evaluatorNotes;
        }
      } else if (row.status === "passed" || row.status === "unevaluated") {
        consecutiveQuotaErrors = 0;
      }
    };

    try {
      for (let i = 0; i < queue.length; i++) {
        if (controller.signal.aborted) {
          aborted = true;
          break;
        }

        const item = queue[i];
        let outcome: { row: AutoDiagnosticRow; busyMessage?: string };

        if (
          item.retryPayload.kind === "style-whisper" ||
          item.retryPayload.kind === "style-shout"
        ) {
          outcome = await executeStyleTest({
            mode:
              item.retryPayload.kind === "style-whisper" ? "whisper" : "shout",
            signal: controller.signal,
            onAdvanceSubStep: (label) => {
              currentStep++;
              setProgressCurrent(currentStep);
              setProgressLabel(label);
            },
          });
        } else if (item.retryPayload.kind === "tag") {
          currentStep++;
          setProgressCurrent(currentStep);
          setProgressLabel(item.progressLabel);
          outcome = await executeTagTest({
            tagId: item.retryPayload.tagId,
            tagLabel: item.retryPayload.tagLabel,
            modelToken: item.retryPayload.modelToken,
            expectedText: item.retryPayload.expectedText,
            signal: controller.signal,
          });
        } else {
          currentStep++;
          setProgressCurrent(currentStep);
          setProgressLabel(item.progressLabel);
          outcome = await executeVoiceTest({
            rowId: item.id,
            actorName: item.retryPayload.actorName,
            actorGender: item.retryPayload.actorGender,
            voiceId: item.retryPayload.voiceId,
            designDescription: item.retryPayload.designDescription,
            signal: controller.signal,
          });
        }

        appendRow(outcome.row);
        trackRowQuota(outcome.row);

        if (outcome.busyMessage) {
          evaluatorBusy = true;
          if (isMountedRef.current) {
            setEvaluatorBusyMessage(outcome.busyMessage);
          }
          for (let j = i + 1; j < queue.length; j++) {
            collectedRows.push(buildSkippedRow(queue[j]));
          }
          if (isMountedRef.current) {
            setRows([...collectedRows]);
          }
          break;
        }

        if (quotaStoppedReason) {
          break;
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        aborted = true;
      } else {
        if (isQuotaError(err)) {
          quotaStoppedReason =
            err instanceof Error ? err.message : "Kuota Gemini habis.";
        } else {
          setRunError(
            err instanceof Error
              ? err.message
              : "Terjadi gangguan saat menjalankan tes otomatis."
          );
        }
      }
    } finally {
      abortControllerRef.current = null;
      if (isMountedRef.current) {
        setIsRunning(false);
        setProgressLabel("");
        setSummaryText(
          buildSummarySentence(collectedRows, {
            aborted,
            quotaStoppedReason,
            evaluatorBusy,
            voiceSkippedNoDesign,
            voiceSkippedTier: voiceSkippedByTier,
          })
        );
      }
    }
  };

  const handleRetryUnevaluated = async () => {
    if (isRunning) return;
    const targets = rows.filter(
      (r) => r.status === "unevaluated" || r.status === "skipped"
    );
    if (targets.length === 0) return;

    setRunError(null);
    setEvaluatorBusyMessage(null);
    setCopiedReport(false);

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsRunning(true);
    setProgressCurrent(0);
    setProgressTotal(targets.length);
    setProgressLabel("Mengulangi penilaian tes yang tertunda...");

    let workingRows = [...rows];
    let aborted = false;
    let evaluatorBusy = false;

    try {
      for (let i = 0; i < targets.length; i++) {
        if (controller.signal.aborted) {
          aborted = true;
          break;
        }

        const target = targets[i];
        setProgressCurrent(i + 1);
        setProgressLabel(`Menilai ulang: ${target.title}...`);

        let outcome: { row: AutoDiagnosticRow; busyMessage?: string } | null =
          null;
        const payload = target.retryPayload;

        if (
          payload?.kind === "style-whisper" ||
          payload?.kind === "style-shout"
        ) {
          outcome = await executeStyleTest({
            mode: payload.kind === "style-whisper" ? "whisper" : "shout",
            signal: controller.signal,
            existingClipA: target.clips[0],
            existingClipB: target.clips[1],
          });
        } else if (payload?.kind === "tag") {
          outcome = await executeTagTest({
            tagId: payload.tagId,
            tagLabel: payload.tagLabel,
            modelToken: payload.modelToken,
            expectedText: payload.expectedText,
            signal: controller.signal,
            existingClip: target.clips[0],
          });
        } else if (payload?.kind === "voice") {
          outcome = await executeVoiceTest({
            rowId: target.id,
            actorName: payload.actorName,
            actorGender: payload.actorGender,
            voiceId: payload.voiceId,
            designDescription: payload.designDescription,
            signal: controller.signal,
            existingClip: target.clips[0],
          });
        }

        if (outcome) {
          workingRows = workingRows.map((r) =>
            r.id === target.id ? outcome!.row : r
          );
          if (isMountedRef.current) {
            setRows(workingRows);
          }
          if (outcome.busyMessage) {
            evaluatorBusy = true;
            if (isMountedRef.current) {
              setEvaluatorBusyMessage(outcome.busyMessage);
            }
            break;
          }
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        aborted = true;
      } else {
        setRunError(
          err instanceof Error
            ? err.message
            : "Terjadi gangguan saat mengulangi penilaian."
        );
      }
    } finally {
      abortControllerRef.current = null;
      if (isMountedRef.current) {
        setIsRunning(false);
        setProgressLabel("");
        setSummaryText(
          buildSummarySentence(workingRows, {
            aborted,
            evaluatorBusy,
            voiceSkippedTier: checkDesignedVoices && tierBlocked,
            voiceSkippedNoDesign:
              checkDesignedVoices &&
              !tierBlocked &&
              designedPresetActors.length === 0,
          })
        );
      }
    }
  };

  const noneSelected = !checkStyle && !checkTags && !checkDesignedVoices;

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/[0.07]">
        <div>
          <h3 className="font-display text-base font-semibold text-[#F3F4F6]">
            Tes Otomatis Kualitas Suara
          </h3>
          <p className="text-xs text-[#9CA3AF] mt-0.5">
            Memakai sekitar {estimatedTtsCalls} permintaan suara dan{" "}
            {estimatedEvaluations} penilaian. Proses beberapa menit.
          </p>
        </div>

        <div className="flex flex-col items-start sm:items-end gap-1.5">
          {!isRunning && (
            <p className="text-[11px] text-[#9CA3AF] text-left sm:text-right">
              Perkiraan:{" "}
              <span className="font-mono text-[#E5E7EB] font-medium">
                {estimatedEvaluations} panggilan penilaian
              </span>{" "}
              · Akun Free Tier punya batas harian penilai
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {isRunning ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-lg border border-red-400/40 bg-red-500/20 text-xs font-semibold text-red-100 hover:bg-red-500/30 whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Hentikan</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={noneSelected}
                onClick={() => void handleRunAutoTests()}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-1.5 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] disabled:opacity-45 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Jalankan Tes Otomatis</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tiga kotak centang (semuanya aktif bawaan) */}
      <div className="flex flex-wrap gap-x-5 gap-y-2.5">
        <label className="inline-flex items-center gap-2 text-xs text-[#E5E7EB] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={checkStyle}
            disabled={isRunning}
            onChange={(e) => setCheckStyle(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-[#0C0D10] accent-[#E5A93C]"
          />
          <span>Tes gaya (berbisik dan lambat)</span>
        </label>

        <label className="inline-flex items-center gap-2 text-xs text-[#E5E7EB] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={checkTags}
            disabled={isRunning}
            onChange={(e) => setCheckTags(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-[#0C0D10] accent-[#E5A93C]"
          />
          <span>Tes tag vocalization</span>
        </label>

        <label className="inline-flex items-center gap-2 text-xs text-[#E5E7EB] cursor-pointer select-none">
          <input
            type="checkbox"
            checked={checkDesignedVoices}
            disabled={isRunning}
            onChange={(e) => setCheckDesignedVoices(e.target.checked)}
            className="h-4 w-4 rounded border-white/20 bg-[#0C0D10] accent-[#E5A93C]"
          />
          <span>Tes suara desain peran bawaan</span>
        </label>
      </div>

      {/* Progres berurutan N/total */}
      {isRunning && (
        <div className="rounded-lg border border-[#E5A93C]/30 bg-[#E5A93C]/10 px-4 py-3 space-y-2">
          <div className="flex items-center justify-between gap-3 text-xs text-amber-100">
            <span className="inline-flex items-center gap-2 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E5A93C]" />
              <span>{progressLabel || "Menjalankan tes otomatis..."}</span>
            </span>
            <span className="font-mono tabular-nums text-[#E5A93C] font-semibold">
              {progressCurrent}/{progressTotal}
            </span>
          </div>
          {progressTotal > 0 && (
            <div className="h-1.5 w-full rounded-full bg-[#0C0D10] overflow-hidden">
              <div
                className="h-full bg-[#E5A93C] transition-all duration-300"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((progressCurrent / progressTotal) * 100)
                  )}%`,
                }}
              />
            </div>
          )}
        </div>
      )}

      {(tierBlocked && checkDesignedVoices) || voiceSkipNotice ? (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              {tierBlocked && checkDesignedVoices
                ? TIER_BLOCKED_MESSAGE
                : voiceSkipNotice}
            </span>
          </div>
          {tierBlocked && (
            <button
              type="button"
              onClick={() => {
                setTierBlocked(false);
                if (voiceSkipNotice === TIER_BLOCKED_MESSAGE) {
                  setVoiceSkipNotice(null);
                }
              }}
              className="shrink-0 px-2.5 py-1 rounded-md border border-amber-400/40 bg-amber-500/15 text-[11px] font-medium text-amber-100 hover:bg-amber-500/25 whitespace-nowrap"
            >
              Coba cek lagi
            </button>
          )}
        </div>
      ) : null}

      {runError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          {runError}
        </div>
      )}

      {evaluatorBusyMessage && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
          <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{evaluatorBusyMessage}</span>
        </div>
      )}

      {/* Ringkasan & Tabel Laporan */}
      {(summaryText || rows.length > 0) && (
        <div className="space-y-3 pt-2 border-t border-white/[0.07]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium text-[#F3F4F6]">
              {summaryText ||
                `Menampilkan ${rows.length} hasil tes sementara...`}
            </p>

            {!isRunning && (
              <div className="flex flex-wrap items-center gap-2">
                {retryableCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleRetryUnevaluated()}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 text-xs font-semibold text-amber-100 hover:bg-amber-500/25 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-[#E5A93C]" />
                    <span>Ulangi yang tidak bisa dinilai</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handleCopyReport()}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg border border-white/[0.12] bg-[#13151A] text-xs font-medium text-[#E5E7EB] hover:border-[#E5A93C]/50 whitespace-nowrap"
                >
                  {copiedReport ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Tersalin</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3.5 h-3.5 text-[#E5A93C]" />
                      <span>Salin Laporan</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleCloseReport}
                  className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1.5 rounded-lg border border-white/[0.08] text-xs text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-white/[0.04]"
                  title="Tutup laporan dan bersihkan audio sementara"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Tutup</span>
                </button>
              </div>
            )}
          </div>

          {rows.length > 0 && (
            <div className="overflow-x-auto rounded-lg border border-white/[0.07] bg-[#13151A]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-white/[0.07] text-[#9CA3AF] bg-[#0C0D10]/70">
                    <th className="py-2.5 px-3 font-medium w-44">Status</th>
                    <th className="py-2.5 px-3 font-medium min-w-[165px]">
                      Tes
                    </th>
                    <th className="py-2.5 px-3 font-medium min-w-[220px]">
                      Penjelasan
                    </th>
                    <th className="py-2.5 px-3 font-medium min-w-[180px]">
                      Yang Terdengar
                    </th>
                    <th className="py-2.5 px-3 font-medium min-w-[230px]">
                      Audio
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {rows.map((row) => (
                    <tr key={row.id} className="align-top">
                      <td className="py-3 px-3">
                        {row.status === "passed" ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-400 whitespace-nowrap">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>Lulus</span>
                          </span>
                        ) : row.status === "skipped" ? (
                          <span className="inline-flex items-start gap-1.5 font-medium text-[#9CA3AF]">
                            <MinusCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#9CA3AF]" />
                            <span>Belum dijalankan: penilai habis kuota</span>
                          </span>
                        ) : row.status === "unevaluated" ? (
                          <span className="inline-flex items-start gap-1.5 font-medium text-[#9CA3AF]">
                            <MinusCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#9CA3AF]" />
                            <span>
                              {row.unevaluatedReason === "bad_output"
                                ? "Tidak bisa dinilai (jawaban penilai tidak valid)"
                                : "Tidak bisa dinilai (penilai sedang sibuk)"}
                            </span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-400 whitespace-nowrap">
                            <XCircle className="w-4 h-4 shrink-0" />
                            <span>Gagal</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span className="block font-medium text-[#F3F4F6]">
                          {row.title}
                        </span>
                        {row.evaluatorModel && (
                          <span className="block text-[10px] font-mono text-[#6B7280] mt-1">
                            penilai: {row.evaluatorModel}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-[#D1D5DB] leading-relaxed">
                        {row.explanation}
                      </td>
                      <td className="py-3 px-3 text-[#9CA3AF] leading-relaxed">
                        {row.transcript}
                      </td>
                      <td className="py-3 px-3">
                        {row.clips.length === 0 ? (
                          <span className="text-[#6B7280]">Tidak ada audio</span>
                        ) : (
                          <div className="space-y-2">
                            {row.clips.map((clip, idx) => (
                              <div
                                key={`${row.id}-clip-${idx}`}
                                className="space-y-1"
                              >
                                {row.clips.length > 1 && (
                                  <span className="block text-[11px] text-[#9CA3AF]">
                                    {clip.label}
                                  </span>
                                )}
                                <audio
                                  controls
                                  src={clip.audioUrl}
                                  className="w-full min-w-[200px] h-8"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
