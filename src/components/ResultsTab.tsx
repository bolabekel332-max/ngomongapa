import {
  Download,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Volume2,
} from "lucide-react";
import type { DialogueLine, MixedResult } from "../types/studio";
import { triggerWavDownload } from "../utils/audioEngine";

interface ResultsTabProps {
  lines: DialogueLine[];
  mixedResult: MixedResult | null;
  isMixing: boolean;
  mixError: string | null;
  onRemix: () => void;
  onGoToEditor: () => void;
}

function formatSec(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem.toFixed(1).padStart(4, "0")}`;
}

export function ResultsTab({
  lines,
  mixedResult,
  isMixing,
  mixError,
  onRemix,
  onGoToEditor,
}: ResultsTabProps) {
  const readyLines = lines.filter(
    (l) => l.status === "done" && l.audioWavBytes && l.audioUrl
  );

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Info SynthID */}
      <div className="flex items-start gap-3 rounded-xl border border-white/[0.08] bg-[#191C23] px-4 py-3.5 text-xs text-[#D1D5DB] leading-relaxed">
        <ShieldCheck className="w-4 h-4 text-[#E5A93C] shrink-0 mt-0.5" />
        <span>
          <strong>Info SynthID:</strong> Audio dari model suara Gemini otomatis ber-watermark tak terdengar <strong>SynthID</strong> sebagai penanda konten AI, jadi Anda tidak perlu menambahkannya sendiri.
        </span>
      </div>

      {/* Pemutar Audio Gabungan */}
      <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#F3F4F6]">
              Audio Dialog Gabungan
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Digabung langsung di browser (24.000 Hz · 16-bit · Mono WAV) sesuai pengaturan tumpang tindih tiap baris.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={readyLines.length === 0 || isMixing}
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

        {readyLines.length === 0 ? (
          <div className="rounded-lg border border-white/[0.06] bg-[#13151A] p-8 text-center">
            <Volume2 className="w-8 h-8 mx-auto text-[#6B7280]" />
            <p className="mt-2.5 text-sm font-medium text-[#F3F4F6]">
              Belum Ada Audio yang Dihasilkan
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
                <span>
                  {readyLines.length} baris tergabung
                </span>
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

            {/* Peta Timeline Overlap */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-[#9CA3AF]">
                Susunan Waktu &amp; Tumpang Tindih Baris
              </span>
              <div className="space-y-1.5">
                {mixedResult.timeline.map((item, idx) => {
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
                          #{String(idx + 1).padStart(2, "0")}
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

      {/* Daftar Audio & Unduh WAV Per Baris */}
      {readyLines.length > 0 && (
        <section className="rounded-xl border border-white/[0.08] bg-[#191C23] p-5 md:p-6 space-y-4">
          <h3 className="font-display text-base font-semibold text-[#F3F4F6]">
            Audio Per Baris ({readyLines.length})
          </h3>
          <div className="space-y-3">
            {lines.map((line, idx) => {
              if (line.status !== "done" || !line.audioUrl || !line.audioWavBytes) {
                return null;
              }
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
                        Baris #{String(idx + 1).padStart(2, "0")} · {line.speakerName}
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
                          `baris-${String(idx + 1).padStart(2, "0")}-${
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
    </div>
  );
}
