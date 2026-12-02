import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Download,
  FlaskConical,
  Info,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Volume2,
} from "lucide-react";
import { VOCALIZATION_TAGS } from "../data/presets";
import { generateDiagnosticTestAudio } from "../services/ttsClient";
import type { ActorProfile, DialogueLine, MixedResult } from "../types/studio";
import { triggerWavDownload } from "../utils/audioEngine";
import { isLineStale } from "../utils/promptBuilder";

interface ResultsTabProps {
  lines: DialogueLine[];
  resolveActorForLine: (speakerName: string) => ActorProfile;
  mixedResult: MixedResult | null;
  isMixing: boolean;
  mixError: string | null;
  normalizeVolume: boolean;
  onToggleNormalizeVolume: (next: boolean) => void;
  onRemix: () => void;
  onGoToEditor: () => void;
}

function formatSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem.toFixed(1).padStart(4, "0")}`;
}

interface DiagnosticResult {
  id: string;
  label: string;
  audioUrl: string;
  mimeType: string;
  sampleRate: number;
  durationSec: number;
}

export function ResultsTab({
  lines,
  resolveActorForLine,
  mixedResult,
  isMixing,
  mixError,
  normalizeVolume,
  onToggleNormalizeVolume,
  onRemix,
  onGoToEditor,
}: ResultsTabProps) {
  const [testModeOpen, setTestModeOpen] = useState(false);
  const [testLoadingKey, setTestLoadingKey] = useState<string | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<DiagnosticResult[]>([]);
  const testResultsRef = useRef<DiagnosticResult[]>([]);
  testResultsRef.current = testResults;

  useEffect(() => {
    return () => {
      for (const item of testResultsRef.current) {
        if (item.audioUrl.startsWith("blob:")) {
          URL.revokeObjectURL(item.audioUrl);
        }
      }
    };
  }, []);

  const readyEntries = lines
    .map((line, idx) => ({ line, lineNumber: idx + 1 }))
    .filter(({ line }) => {
      const actor = resolveActorForLine(line.speakerName);
      return (
        line.status === "done" &&
        Boolean(line.audioWavBytes) &&
        Boolean(line.audioUrl) &&
        !isLineStale(line, actor)
      );
    });

  const excludedEntries = lines
    .map((line, idx) => {
      const actor = resolveActorForLine(line.speakerName);
      const stale = isLineStale(line, actor);
      const isReady =
        line.status === "done" &&
        Boolean(line.audioWavBytes) &&
        Boolean(line.audioUrl) &&
        !stale;
      return { line, lineNumber: idx + 1, isReady, stale };
    })
    .filter(
      ({ line, isReady }) =>
        line.rawText.trim().length > 0 && !isReady
    );

  const runDiagnosticTest = async (
    key: string,
    label: string,
    directorBlock: string,
    transcript: string
  ) => {
    setTestLoadingKey(key);
    setTestError(null);
    try {
      const res = await generateDiagnosticTestAudio({
        directorBlock,
        transcript,
        voiceName: "Kore",
      });
      const prevResults = testResultsRef.current;
      for (const oldItem of prevResults) {
        if (
          oldItem.id.startsWith(`${key}-`) &&
          oldItem.audioUrl.startsWith("blob:")
        ) {
          URL.revokeObjectURL(oldItem.audioUrl);
        }
      }
      const nextResults: DiagnosticResult[] = [
        {
          id: `${key}-${Date.now()}`,
          label,
          ...res,
        },
        ...prevResults.filter((item) => !item.id.startsWith(`${key}-`)),
      ];
      testResultsRef.current = nextResults;
      setTestResults(nextResults);
    } catch (err) {
      setTestError(
        err instanceof Error ? err.message : "Gagal menjalankan uji suara."
      );
    } finally {
      setTestLoadingKey(null);
    }
  };

  const handleToggleTestMode = () => {
    if (testModeOpen) {
      for (const item of testResultsRef.current) {
        if (item.audioUrl.startsWith("blob:")) {
          URL.revokeObjectURL(item.audioUrl);
        }
      }
      testResultsRef.current = [];
      setTestResults([]);
      setTestError(null);
      setTestModeOpen(false);
    } else {
      setTestModeOpen(true);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Info SynthID */}
      <div className="flex items-start gap-3 rounded-xl border border-white/[0.08] bg-[#191C23] px-4 py-3.5 text-xs text-[#D1D5DB] leading-relaxed">
        <ShieldCheck className="w-4 h-4 text-[#E5A93C] shrink-0 mt-0.5" />
        <span>
          <strong>Info SynthID:</strong> Audio dari model suara Gemini otomatis ber-watermark tak terdengar <strong>SynthID</strong> sebagai penanda konten AI, jadi Anda tidak perlu menambahkannya sendiri.
        </span>
      </div>

      {/* Peringatan jika ada baris gagal, belum digenerate, atau usang */}
      {excludedEntries.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-100">
          <div className="flex items-start gap-2.5 flex-1 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              Baris{" "}
              <strong className="font-mono">
                {excludedEntries.map((e) => `#${e.lineNumber}`).join(", ")}
              </strong>{" "}
              tidak ikut digabung karena{" "}
              {excludedEntries.some((e) => e.stale)
                ? "ada yang usang, gagal, atau belum digenerate."
                : "gagal atau belum digenerate."}
            </span>
          </div>
          <button
            type="button"
            onClick={onGoToEditor}
            className="min-h-[34px] px-3 py-1.5 rounded-lg border border-amber-400/40 bg-amber-500/20 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 whitespace-nowrap"
          >
            Ke Editor
          </button>
        </div>
      )}

      {/* Pemutar Audio Gabungan */}
      <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F3F4F6]">
              Audio Dialog Gabungan
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Digabung langsung di browser (16-bit Mono WAV) sesuai jeda atau tumpang tindih tiap baris.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-[#D1D5DB] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={normalizeVolume}
                onChange={(e) => onToggleNormalizeVolume(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#0C0D10] accent-[#E5A93C]"
              />
              <span>Samakan volume antar baris</span>
            </label>

            <button
              type="button"
              disabled={readyEntries.length === 0 || isMixing}
              onClick={onRemix}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-white/[0.1] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.05] disabled:opacity-40 whitespace-nowrap"
            >
              {isMixing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Gabung Ulang</span>
            </button>

            <button
              type="button"
              disabled={!mixedResult || isMixing}
              onClick={() =>
                mixedResult &&
                triggerWavDownload(
                  mixedResult.wavBytes,
                  "ruang-sutradara-suara-gabungan.wav"
                )
              }
              className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] disabled:opacity-40 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>Unduh WAV Gabungan</span>
            </button>
          </div>
        </div>

        {mixError && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
            {mixError}
          </div>
        )}

        {readyEntries.length === 0 ? (
          <div className="rounded-lg border border-white/[0.06] bg-[#13151A] p-8 text-center">
            <Volume2 className="w-8 h-8 mx-auto text-[#6B7280]" />
            <p className="mt-2.5 text-sm font-medium text-[#F3F4F6]">
              Belum Ada Audio Siap Gabung
            </p>
            <p className="mt-1 text-xs text-[#9CA3AF]">
              Buka Editor Naskah lalu tekan &ldquo;Dengar baris ini&rdquo; atau &ldquo;Generate Semua&rdquo; untuk mendengarkan dan mengunduh hasilnya.
            </p>
            <button
              type="button"
              onClick={onGoToEditor}
              className="mt-4 min-h-[40px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E]"
            >
              Kembali ke Editor Naskah
            </button>
          </div>
        ) : mixedResult ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-white/[0.07] bg-[#0C0D10] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
                <span>{readyEntries.length} baris tergabung</span>
                <span className="font-mono tabular-nums text-[#E5A93C]">
                  Durasi total: {formatSec(mixedResult.totalDurationSec)}
                </span>
              </div>
              <audio
                controls
                src={mixedResult.audioUrl}
                className="w-full h-10"
              />
            </div>

            {/* Peta Timeline Jeda & Overlap (pakai nomor baris asli) */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#9CA3AF]">
                Susunan Waktu &amp; Tumpang Tindih Baris
              </span>
              <div className="space-y-1.5">
                {mixedResult.timeline.map((item) => {
                  const total = Math.max(0.1, mixedResult.totalDurationSec);
                  const leftPct = (item.startSec / total) * 100;
                  const widthPct = Math.max(
                    3,
                    (item.durationSec / total) * 100
                  );
                  return (
                    <div
                      key={item.lineId}
                      className="grid grid-cols-12 items-center gap-3 text-xs"
                    >
                      <div className="col-span-4 sm:col-span-3 truncate text-[#D1D5DB]">
                        <span className="font-mono text-[#E5A93C] mr-1.5">
                          #{String(item.lineNumber).padStart(2, "0")}
                        </span>
                        {item.speakerName}
                      </div>
                      <div className="col-span-5 sm:col-span-7 h-5 rounded bg-[#0C0D10] border border-white/[0.05] relative overflow-hidden">
                        <div
                          style={{
                            left: `${leftPct}%`,
                            width: `${Math.min(100 - leftPct, widthPct)}%`,
                          }}
                          className="absolute top-0.5 bottom-0.5 rounded bg-[#E5A93C]/70"
                        />
                      </div>
                      <div className="col-span-3 sm:col-span-2 text-right font-mono tabular-nums text-[11px] text-[#9CA3AF]">
                        {item.startSec.toFixed(1)}d–{item.endSec.toFixed(1)}d
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs text-[#9CA3AF]">
            <Info className="w-4 h-4" />
            <span>Tekan &ldquo;Gabung Ulang&rdquo; untuk merakit audio gabungan.</span>
          </div>
        )}
      </section>

      {/* Daftar Audio & Unduh WAV Per Baris (hanya yang siap & tidak usang) */}
      {readyEntries.length > 0 && (
        <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-4">
          <h3 className="font-display text-base font-semibold text-[#F3F4F6]">
            Audio Per Baris ({readyEntries.length})
          </h3>
          <div className="space-y-3">
            {readyEntries.map(({ line, lineNumber }) => {
              const safeSpeaker = line.speakerName
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-|-$/g, "");
              return (
                <div
                  key={line.id}
                  className="rounded-lg border border-white/[0.07] bg-[#13151A] p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#F3F4F6]">
                        Baris #{String(lineNumber).padStart(2, "0")} ·{" "}
                        {line.speakerName}
                      </p>
                      <p className="text-xs text-[#9CA3AF] truncate max-w-xl mt-0.5">
                        {line.rawText}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        triggerWavDownload(
                          line.audioWavBytes!,
                          `baris-${String(lineNumber).padStart(2, "0")}-${
                            safeSpeaker || "suara"
                          }.wav`
                        )
                      }
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-white/[0.1] text-xs font-medium text-[#E5E7EB] hover:border-[#E5A93C]/50 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 text-[#E5A93C]" />
                      <span>Unduh WAV</span>
                    </button>
                  </div>
                  <audio
                    controls
                    src={line.audioUrl}
                    className="w-full h-9"
                  />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Panel Kecil Tersembunyi: Mode Uji */}
      <div className="pt-2">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleToggleTestMode}
            className="inline-flex items-center gap-1.5 text-[11px] text-[#6B7280] hover:text-[#9CA3AF] transition-colors"
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span>{testModeOpen ? "Tutup Mode uji" : "Mode uji"}</span>
          </button>
        </div>

        {testModeOpen && (
          <section className="mt-3 rounded-xl border border-white/[0.08] bg-[#13151A] p-4 md:p-5 space-y-4">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#F3F4F6]">
                Mode Uji Model Suara (Kore)
              </h3>
              <p className="text-xs text-[#9CA3AF] mt-0.5">
                Gunakan tombol di bawah untuk menguji langsung apakah blok arahan atau tag dibacakan keras oleh model, sekaligus memeriksa format audio dari server.
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={testLoadingKey !== null}
                onClick={() =>
                  runDiagnosticTest(
                    "no-dir",
                    "1. Tanpa blok arahan",
                    "",
                    "Selamat pagi, hari ini cuacanya cerah sekali untuk berjalan santai."
                  )
                }
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#191C23] text-xs font-medium text-[#E5E7EB] hover:border-[#E5A93C]/50 disabled:opacity-45"
              >
                {testLoadingKey === "no-dir" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-[#E5A93C]" />
                )}
                <span>(1) Kalimat tanpa arahan</span>
              </button>

              <button
                type="button"
                disabled={testLoadingKey !== null}
                onClick={() =>
                  runDiagnosticTest(
                    "with-dir",
                    "2. Dengan AUDIO PROFILE + THE SCENE + DIRECTOR'S NOTES",
                    [
                      "AUDIO PROFILE:\nPembicara: Uji Suara. Karakter usia: dewasa. Gaya logat: Indonesia baku.",
                      "THE SCENE:\nStudio rekaman suara yang hangat dan tenang.",
                      "DIRECTOR'S NOTES:\nBacakan kalimat dengan santai, ramah, dan artikulasi jelas.",
                    ].join("\n\n"),
                    "Selamat pagi, hari ini cuacanya cerah sekali untuk berjalan santai."
                  )
                }
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#191C23] text-xs font-medium text-[#E5E7EB] hover:border-[#E5A93C]/50 disabled:opacity-45"
              >
                {testLoadingKey === "with-dir" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-[#E5A93C]" />
                )}
                <span>(2) Kalimat dengan blok arahan</span>
              </button>

              <button
                type="button"
                disabled={testLoadingKey !== null}
                onClick={() => {
                  const tagSentence = VOCALIZATION_TAGS.map(
                    (t) => `${t.modelToken} Tes ${t.labelId.toLowerCase()}.`
                  ).join(" ");
                  runDiagnosticTest(
                    "all-tags",
                    "3. Uji 9 tag vocalization Inggris",
                    "AUDIO PROFILE:\nPembicara uji tag ekspresi.\n\nTHE SCENE:\nStudio uji coba.\n\nDIRECTOR'S NOTES:\nIkuti setiap tag ekspresi dalam kurung siku tanpa membacakan teks tag-nya.",
                    tagSentence
                  );
                }}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#191C23] text-xs font-medium text-[#E5E7EB] hover:border-[#E5A93C]/50 disabled:opacity-45"
              >
                {testLoadingKey === "all-tags" ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5 text-[#E5A93C]" />
                )}
                <span>(3) Semua 9 tag vocalization</span>
              </button>
            </div>

            {testError && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
                {testError}
              </div>
            )}

            {testResults.length > 0 && (
              <div className="space-y-2.5">
                {testResults.map((res) => (
                  <div
                    key={res.id}
                    className="rounded-lg border border-white/[0.07] bg-[#0C0D10] p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[#F3F4F6]">
                        {res.label}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-[#E5A93C]">
                        mimeType: {res.mimeType} · rate: {res.sampleRate} Hz ·{" "}
                        {res.durationSec.toFixed(1)}d
                      </span>
                    </div>
                    <audio controls src={res.audioUrl} className="w-full h-9" />
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
