import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Info,
  Loader2,
  Play,
  Square,
  X,
  XCircle,
} from "lucide-react";
import { PRESET_VOICE_DESIGN_SPECS, VOCALIZATION_TAGS } from "../data/presets";
import {
  evaluateDiagnosticAudio,
  runWithRateLimitRetry,
  uint8ArrayToBase64,
} from "../services/diagnosticsClient";
import {
  PRIMARY_TTS_MODEL,
  TtsApiError,
  generateDiagnosticWavAudio,
} from "../services/ttsClient";
import type {
  ActorProfile,
  AutoDiagnosticAudioClip,
  AutoDiagnosticRow,
  StyleEvaluationResult,
  TagEvaluationResult,
  VoiceEvaluationResult,
} from "../types/studio";

interface AutoDiagnosticsSectionProps {
  actors: ActorProfile[];
}

const STYLE_TEST_SENTENCE =
  "Aku mau bilang sesuatu yang rahasia, jangan sampai ada yang dengar.";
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

function buildStyleExplanation(params: {
  passed: boolean;
  evalA: StyleEvaluationResult;
  evalB: StyleEvaluationResult;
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
    issues.push("hasil gaya suara belum sesuai");
  }
  const joined = issues.join(", ");
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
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
    return `Nama tag ikut dibacakan sebagai kata oleh suara.`;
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

export function AutoDiagnosticsSection({
  actors,
}: AutoDiagnosticsSectionProps) {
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

  const handleCloseReport = () => {
    if (isRunning) return;
    revokeAllTrackedUrls();
    setRows([]);
    setSummaryText(null);
    setVoiceSkipNotice(null);
    setRunError(null);
    setCopiedReport(false);
  };

  const handleStop = () => {
    abortControllerRef.current?.abort();
  };

  const handleCopyReport = async () => {
    if (!summaryText && rows.length === 0) return;

    const usedModels = Array.from(
      new Set(
        rows.flatMap((row) => [
          row.ttsModel,
          ...row.clips.map((c) => c.model),
        ])
      )
    ).filter(Boolean);

    const lines: string[] = [
      "LAPORAN TES OTOMATIS KUALITAS SUARA",
      `Waktu: ${new Date().toLocaleString("id-ID")}`,
      `Model TTS yang dipakai: ${
        usedModels.length > 0 ? usedModels.join(", ") : PRIMARY_TTS_MODEL
      }`,
      ...(summaryText ? [`Ringkasan: ${summaryText}`] : []),
      ...(voiceSkipNotice ? [`Catatan suara desain: ${voiceSkipNotice}`] : []),
      "",
    ];

    rows.forEach((row, index) => {
      lines.push(
        `${index + 1}. [${row.passed ? "LULUS" : "GAGAL"}] ${row.title} (model TTS: ${row.ttsModel})`
      );
      if (row.scoreLabel) {
        lines.push(`   Skor/Ukuran: ${row.scoreLabel}`);
      }
      lines.push(`   Transcript: ${row.transcript || "(tidak ada)"}`);
      lines.push(
        `   Catatan penilai: ${row.evaluatorNotes || row.explanation}`
      );
    });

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

  const handleRunAutoTests = async () => {
    if (isRunning) return;
    if (!checkStyle && !checkTags && !checkDesignedVoices) return;

    revokeAllTrackedUrls();
    setRows([]);
    setSummaryText(null);
    setVoiceSkipNotice(null);
    setRunError(null);
    setCopiedReport(false);

    const voiceSkipped = checkDesignedVoices && designedPresetActors.length === 0;
    if (voiceSkipped) {
      setVoiceSkipNotice(NO_DESIGNED_VOICES_NOTICE);
    }

    const totalSteps =
      (checkStyle ? 2 : 0) +
      (checkTags ? VOCALIZATION_TAGS.length : 0) +
      (checkDesignedVoices ? designedPresetActors.length : 0);

    if (totalSteps === 0) {
      setSummaryText("Suara desain belum dibuat.");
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
    let quotaStoppedReason: string | null = null;

    let stylePassed: boolean | null = null;
    let tagPassedCount = 0;
    let tagAttemptedCount = 0;
    let voicePassedCount = 0;
    let voiceAttemptedCount = 0;

    const trackUrl = (url: string) => {
      activeBlobUrlsRef.current.add(url);
      return url;
    };

    const appendRow = (row: AutoDiagnosticRow) => {
      collectedRows.push(row);
      if (isMountedRef.current) {
        setRows([...collectedRows]);
      }
    };

    const isQuotaError = (err: unknown): boolean =>
      err instanceof TtsApiError &&
      (err.code === "QUOTA" || err.status === 429);

    try {
      // a. Tes gaya (berbisik dan lambat)
      if (checkStyle) {
        let audioA: Awaited<ReturnType<typeof generateDiagnosticWavAudio>> | null =
          null;
        let audioB: Awaited<ReturnType<typeof generateDiagnosticWavAudio>> | null =
          null;

        try {
          currentStep++;
          setProgressCurrent(currentStep);
          setProgressLabel(
            "Tes gaya (1/2): membuat & menilai audio normal (A)..."
          );

          audioA = await runWithRateLimitRetry(
            () =>
              generateDiagnosticWavAudio({
                voice: "Kore",
                transcript: STYLE_TEST_SENTENCE,
                style: "",
                signal: controller.signal,
              }),
            {
              signal: controller.signal,
              onWaiting: (waitSec) =>
                setProgressLabel(
                  `Menunggu batas laju (${waitSec} detik) sebelum membuat audio normal...`
                ),
            }
          );
          trackUrl(audioA.audioUrl);

          const base64A = uint8ArrayToBase64(audioA.wavBytes);
          const evalA = await runWithRateLimitRetry(
            () =>
              evaluateDiagnosticAudio({
                kind: "style",
                audioBase64: base64A,
                expectedText: STYLE_TEST_SENTENCE,
                context: "Audio A (gaya normal tanpa arahan berbisik)",
                signal: controller.signal,
              }),
            {
              signal: controller.signal,
              onWaiting: (waitSec) =>
                setProgressLabel(
                  `Menunggu batas laju (${waitSec} detik) sebelum menilai audio normal...`
                ),
            }
          );

          currentStep++;
          setProgressCurrent(currentStep);
          setProgressLabel(
            'Tes gaya (2/2): membuat & menilai audio "whispering, slow" (B)...'
          );

          audioB = await runWithRateLimitRetry(
            () =>
              generateDiagnosticWavAudio({
                voice: "Kore",
                transcript: STYLE_TEST_SENTENCE,
                style: "whispering, slow",
                signal: controller.signal,
              }),
            {
              signal: controller.signal,
              onWaiting: (waitSec) =>
                setProgressLabel(
                  `Menunggu batas laju (${waitSec} detik) sebelum membuat audio berbisik...`
                ),
            }
          );
          trackUrl(audioB.audioUrl);

          const base64B = uint8ArrayToBase64(audioB.wavBytes);
          const evalB = await runWithRateLimitRetry(
            () =>
              evaluateDiagnosticAudio({
                kind: "style",
                audioBase64: base64B,
                expectedText: STYLE_TEST_SENTENCE,
                context: 'Audio B (style: "whispering, slow")',
                signal: controller.signal,
              }),
            {
              signal: controller.signal,
              onWaiting: (waitSec) =>
                setProgressLabel(
                  `Menunggu batas laju (${waitSec} detik) sebelum menilai audio berbisik...`
                ),
            }
          );

          const wordsA =
            countWords(evalA.transcript) || countWords(STYLE_TEST_SENTENCE);
          const wordsB =
            countWords(evalB.transcript) || countWords(STYLE_TEST_SENTENCE);
          const wpsA = wordsA / Math.max(0.1, audioA.durationSec);
          const wpsB = wordsB / Math.max(0.1, audioB.durationSec);

          const isSlower =
            (wpsB < wpsA && evalB.speechPace !== "cepat") ||
            (evalB.speechPace === "lambat" && evalA.speechPace !== "lambat");
          const spokenExtra =
            evalB.spokenInstructionWords.trim() ||
            evalA.spokenInstructionWords.trim();
          const passed =
            evalB.isWhispering === true && isSlower && !spokenExtra;

          stylePassed = passed;
          consecutiveQuotaErrors = 0;

          const clips: AutoDiagnosticAudioClip[] = [
            {
              label: "Audio A (Normal)",
              audioUrl: audioA.audioUrl,
              durationSec: audioA.durationSec,
              model: audioA.model,
              wps: wpsA,
            },
            {
              label: "Audio B (Berbisik & Lambat)",
              audioUrl: audioB.audioUrl,
              durationSec: audioB.durationSec,
              model: audioB.model,
              wps: wpsB,
            },
          ];

          const usedTtsModels = Array.from(
            new Set([audioA.model, audioB.model])
          ).join(", ");

          appendRow({
            id: "style-whisper-slow",
            category: "style",
            title: "Gaya Berbisik & Lambat (Kore)",
            passed,
            explanation: buildStyleExplanation({
              passed,
              evalA,
              evalB,
              isWhispering: evalB.isWhispering,
              isSlower,
              spokenExtra,
            }),
            transcript: `A: "${evalA.transcript || "-"}" | B: "${evalB.transcript || "-"}"`,
            evaluatorNotes:
              evalB.notes ||
              evalA.notes ||
              "Evaluasi gaya berbisik selesai.",
            scoreLabel: `A: ${wpsA.toFixed(2)} kata/dtk (${audioA.durationSec.toFixed(1)}d, ${evalA.speechPace}) · B: ${wpsB.toFixed(2)} kata/dtk (${audioB.durationSec.toFixed(1)}d, ${evalB.speechPace}, berbisik=${evalB.isWhispering ? "Ya" : "Tidak"})`,
            ttsModel: usedTtsModels,
            clips,
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") {
            aborted = true;
            throw err;
          }
          stylePassed = false;
          const msg =
            err instanceof Error
              ? err.message
              : "Gagal menjalankan tes gaya suara.";
          const partialClips: AutoDiagnosticAudioClip[] = [];
          if (audioA) {
            partialClips.push({
              label: "Audio A (Normal)",
              audioUrl: audioA.audioUrl,
              durationSec: audioA.durationSec,
              model: audioA.model,
            });
          }
          if (audioB) {
            partialClips.push({
              label: "Audio B (Berbisik & Lambat)",
              audioUrl: audioB.audioUrl,
              durationSec: audioB.durationSec,
              model: audioB.model,
            });
          }
          appendRow({
            id: "style-whisper-slow",
            category: "style",
            title: "Gaya Berbisik & Lambat (Kore)",
            passed: false,
            explanation: msg,
            transcript: "-",
            evaluatorNotes: msg,
            ttsModel:
              audioB?.model || audioA?.model || PRIMARY_TTS_MODEL,
            clips: partialClips,
          });
          if (isQuotaError(err)) {
            consecutiveQuotaErrors++;
            if (consecutiveQuotaErrors >= 3) {
              quotaStoppedReason = msg;
            }
          } else {
            consecutiveQuotaErrors = 0;
          }
        }
      }

      // b. Tes tag vocalization (9 tag)
      if (checkTags && !quotaStoppedReason) {
        for (const tag of VOCALIZATION_TAGS) {
          if (controller.signal.aborted) {
            aborted = true;
            break;
          }
          currentStep++;
          tagAttemptedCount++;
          setProgressCurrent(currentStep);
          setProgressLabel(
            `Tes tag ${tag.labelId} (${tag.modelToken})...`
          );

          const expectedSentence = `Baik, ${tag.modelToken} sudah selesai.`;
          let generatedAudio: Awaited<
            ReturnType<typeof generateDiagnosticWavAudio>
          > | null = null;

          try {
            generatedAudio = await runWithRateLimitRetry(
              () =>
                generateDiagnosticWavAudio({
                  voice: "Kore",
                  transcript: expectedSentence,
                  style: "",
                  signal: controller.signal,
                }),
              {
                signal: controller.signal,
                onWaiting: (waitSec) =>
                  setProgressLabel(
                    `Menunggu batas laju (${waitSec} detik) pada tag ${tag.modelToken}...`
                  ),
              }
            );
            trackUrl(generatedAudio.audioUrl);

            const audioBase64 = uint8ArrayToBase64(generatedAudio.wavBytes);
            const evalRes = await runWithRateLimitRetry(
              () =>
                evaluateDiagnosticAudio({
                  kind: "tag",
                  audioBase64,
                  expectedText: expectedSentence,
                  context: `${tag.modelToken} (${tag.labelId})`,
                  signal: controller.signal,
                }),
              {
                signal: controller.signal,
                onWaiting: (waitSec) =>
                  setProgressLabel(
                    `Menunggu batas laju (${waitSec} detik) saat menilai tag ${tag.modelToken}...`
                  ),
              }
            );

            const passed =
              evalRes.soundEventHeard === true &&
              evalRes.tagSpokenAloud === false;
            if (passed) tagPassedCount++;
            consecutiveQuotaErrors = 0;

            appendRow({
              id: `tag-${tag.id}`,
              category: "tag",
              title: `Tag ${tag.labelId} (${tag.modelToken})`,
              passed,
              explanation: buildTagExplanation(tag.labelId, evalRes),
              transcript: evalRes.transcript || "-",
              evaluatorNotes: evalRes.notes || "-",
              scoreLabel: `Efek terdengar: ${evalRes.soundEventHeard ? "Ya" : "Tidak"} · Tag dibacakan: ${evalRes.tagSpokenAloud ? "Ya" : "Tidak"}`,
              ttsModel: generatedAudio.model,
              clips: [
                {
                  label: `Audio ${tag.labelId}`,
                  audioUrl: generatedAudio.audioUrl,
                  durationSec: generatedAudio.durationSec,
                  model: generatedAudio.model,
                },
              ],
            });
          } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") {
              aborted = true;
              break;
            }
            const msg =
              err instanceof Error
                ? err.message
                : `Gagal menguji tag ${tag.modelToken}.`;
            appendRow({
              id: `tag-${tag.id}`,
              category: "tag",
              title: `Tag ${tag.labelId} (${tag.modelToken})`,
              passed: false,
              explanation: msg,
              transcript: "-",
              evaluatorNotes: msg,
              ttsModel: generatedAudio?.model || PRIMARY_TTS_MODEL,
              clips: generatedAudio
                ? [
                    {
                      label: `Audio ${tag.labelId}`,
                      audioUrl: generatedAudio.audioUrl,
                      durationSec: generatedAudio.durationSec,
                      model: generatedAudio.model,
                    },
                  ]
                : [],
            });
            if (isQuotaError(err)) {
              consecutiveQuotaErrors++;
              if (consecutiveQuotaErrors >= 3) {
                quotaStoppedReason = msg;
                break;
              }
            } else {
              consecutiveQuotaErrors = 0;
            }
          }
        }
      }

      // c. Tes suara desain peran bawaan
      if (
        checkDesignedVoices &&
        designedPresetActors.length > 0 &&
        !aborted &&
        !quotaStoppedReason
      ) {
        for (const actor of designedPresetActors) {
          if (controller.signal.aborted) {
            aborted = true;
            break;
          }
          const voiceId = actor.clonedVoiceId?.trim() || "";
          if (!voiceId) continue;

          currentStep++;
          voiceAttemptedCount++;
          setProgressCurrent(currentStep);
          setProgressLabel(`Tes suara desain: ${actor.name}...`);

          const spec = PRESET_VOICE_DESIGN_SPECS.find(
            (s) => s.presetKey === actor.presetKey || s.presetId === actor.id
          );
          const actorGender = actor.gender ?? spec?.gender ?? "neutral";
          const designDesc =
            actor.cloneSampleSummary?.trim() ||
            spec?.description ||
            actor.personalNotes;

          let generatedAudio: Awaited<
            ReturnType<typeof generateDiagnosticWavAudio>
          > | null = null;

          try {
            generatedAudio = await runWithRateLimitRetry(
              () =>
                generateDiagnosticWavAudio({
                  voice: voiceId,
                  transcript: DESIGNED_VOICE_TEST_SENTENCE,
                  style: "",
                  signal: controller.signal,
                }),
              {
                signal: controller.signal,
                onWaiting: (waitSec) =>
                  setProgressLabel(
                    `Menunggu batas laju (${waitSec} detik) pada suara ${actor.name}...`
                  ),
              }
            );
            trackUrl(generatedAudio.audioUrl);

            const audioBase64 = uint8ArrayToBase64(generatedAudio.wavBytes);
            const evalRes = await runWithRateLimitRetry(
              () =>
                evaluateDiagnosticAudio({
                  kind: "voice",
                  audioBase64,
                  expectedText: DESIGNED_VOICE_TEST_SENTENCE,
                  context: designDesc,
                  signal: controller.signal,
                }),
              {
                signal: controller.signal,
                onWaiting: (waitSec) =>
                  setProgressLabel(
                    `Menunggu batas laju (${waitSec} detik) saat menilai ${actor.name}...`
                  ),
              }
            );

            const genderOk = doesGenderMatch(
              actorGender,
              evalRes.perceivedGender
            );
            const passed = genderOk && evalRes.matchScore >= 60;
            if (passed) voicePassedCount++;
            consecutiveQuotaErrors = 0;

            appendRow({
              id: `voice-${actor.id}`,
              category: "voice",
              title: `Suara Desain: ${actor.name}`,
              passed,
              explanation: buildVoiceExplanation(
                actor.name,
                actorGender,
                evalRes
              ),
              transcript: DESIGNED_VOICE_TEST_SENTENCE,
              evaluatorNotes: evalRes.notes || "-",
              scoreLabel: `Skor: ${evalRes.matchScore}/100 · Gender: ${evalRes.perceivedGender} · Usia: ${evalRes.perceivedAgeRange} · Logat: ${evalRes.perceivedAccent}`,
              ttsModel: generatedAudio.model,
              clips: [
                {
                  label: actor.name,
                  audioUrl: generatedAudio.audioUrl,
                  durationSec: generatedAudio.durationSec,
                  model: generatedAudio.model,
                },
              ],
            });
          } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") {
              aborted = true;
              break;
            }
            const msg =
              err instanceof Error
                ? err.message
                : `Gagal menguji suara ${actor.name}.`;
            appendRow({
              id: `voice-${actor.id}`,
              category: "voice",
              title: `Suara Desain: ${actor.name}`,
              passed: false,
              explanation: msg,
              transcript: "-",
              evaluatorNotes: msg,
              ttsModel: generatedAudio?.model || PRIMARY_TTS_MODEL,
              clips: generatedAudio
                ? [
                    {
                      label: actor.name,
                      audioUrl: generatedAudio.audioUrl,
                      durationSec: generatedAudio.durationSec,
                      model: generatedAudio.model,
                    },
                  ]
                : [],
            });
            if (isQuotaError(err)) {
              consecutiveQuotaErrors++;
              if (consecutiveQuotaErrors >= 3) {
                quotaStoppedReason = msg;
                break;
              }
            } else {
              consecutiveQuotaErrors = 0;
            }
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
            : "Terjadi gangguan saat menjalankan tes otomatis."
        );
      }
    } finally {
      abortControllerRef.current = null;
      if (isMountedRef.current) {
        setIsRunning(false);
        setProgressLabel("");

        const summaryParts: string[] = [];
        if (checkStyle && stylePassed !== null) {
          summaryParts.push(
            stylePassed ? "Berbisik OK" : "Berbisik belum sesuai"
          );
        }
        if (checkTags && tagAttemptedCount > 0) {
          summaryParts.push(
            `${tagPassedCount} dari ${tagAttemptedCount} tag bekerja`
          );
        }
        if (checkDesignedVoices) {
          if (designedPresetActors.length === 0) {
            summaryParts.push("suara desain belum tersedia");
          } else if (voiceAttemptedCount > 0) {
            summaryParts.push(
              `${voicePassedCount} dari ${voiceAttemptedCount} suara cocok`
            );
          }
        }

        if (summaryParts.length > 0) {
          let finalSummary = summaryParts.join(", ");
          if (aborted) {
            finalSummary += " (dihentikan oleh pengguna)";
          } else if (quotaStoppedReason) {
            finalSummary += " (dihentikan karena kuota Gemini penuh)";
          }
          setSummaryText(finalSummary);
        }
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
            Memakai sekitar 20 permintaan suara dan 20 penilaian. Proses beberapa menit.
          </p>
        </div>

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

      {voiceSkipNotice && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
          <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{voiceSkipNotice}</span>
        </div>
      )}

      {runError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
          {runError}
        </div>
      )}

      {/* Ringkasan & Tabel Laporan */}
      {(summaryText || rows.length > 0) && (
        <div className="space-y-3 pt-2 border-t border-white/[0.07]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-medium text-[#F3F4F6]">
              {summaryText || `Menampilkan ${rows.length} hasil tes sementara...`}
            </p>

            {!isRunning && (
              <div className="flex items-center gap-2">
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
                    <th className="py-2.5 px-3 font-medium w-20">Status</th>
                    <th className="py-2.5 px-3 font-medium min-w-[160px]">Tes</th>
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
                      <td className="py-3 px-3 whitespace-nowrap">
                        {row.passed ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>Lulus</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-400">
                            <XCircle className="w-4 h-4 shrink-0" />
                            <span>Gagal</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-medium text-[#F3F4F6]">
                        {row.title}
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
                              <div key={`${row.id}-clip-${idx}`} className="space-y-1">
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
