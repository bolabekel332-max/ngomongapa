import { ArrowRight, BookOpen, Check, FileText, X } from "lucide-react";

interface TutorialTooltipProps {
  isOpen: boolean;
  stepIndex: number;
  onStepChange: (nextStep: number) => void;
  onClose: () => void;
  onLoadSampleAndAdvance: () => void;
}

const TUTORIAL_STEPS = [
  {
    title: "1. Tulis atau Muat Naskah Dialog",
    body: "Tulis naskah dengan format 'Nama: kalimat' per baris. Anda bisa menambahkan karakter sebanyak yang dibutuhkan (3, 4, atau lebih) karena tiap baris diproses terpisah lalu digabung otomatis.",
    tip: "Ingin langsung melihat cara kerjanya? Muat contoh dialog warung 3 karakter lewat tombol di bawah.",
  },
  {
    title: "2. Petakan Karakter ke Bank Aktor",
    body: "Setiap nama pembicara di naskah dipasangkan ke satu aktor. Di tab Bank Aktor tersedia 7 peran siap pakai, 30 suara bawaan Gemini yang bisa didengar contohnya, serta Pembuat Aktor untuk mengatur usia, logat, dan karakter suara.",
    tip: "Catatan pribadi per suara dan aktor buatan Anda otomatis tersimpan di browser.",
  },
  {
    title: "3. Atur Panggung Adegan, Emosi & Vocalization",
    body: "Klik baris mana saja untuk membuka Panel Inspektor. Pilih suasana adegan (seperti Command the Room atau Overlap Speech), atur emosi beserta intensitasnya, dan sisipkan tag ekspresi seperti [Tertawa] atau [Berbisik].",
    tip: "Gunakan penggeser Jeda / Tumpang tindih (-1500 hingga +1500 ms) di antara baris untuk memberi jeda napas atau membuat obrolan saling menyela.",
  },
  {
    title: "4. Uji Baris Lalu Generate Semua",
    body: "Tekan 'Dengar baris ini' pada satu baris untuk memastikan intonasi dan tag vocalization terdengar pas. Setelah oke, tekan 'Generate Semua'—baris yang tidak berubah tidak akan di-generate ulang agar hemat kuota.",
    tip: "Hasil gabungan dan unduhan WAV per baris maupun gabungan siap diputar di tab Hasil.",
  },
];

export function TutorialTooltip({
  isOpen,
  stepIndex,
  onStepChange,
  onClose,
  onLoadSampleAndAdvance,
}: TutorialTooltipProps) {
  if (!isOpen) return null;

  const current = TUTORIAL_STEPS[stepIndex] ?? TUTORIAL_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === TUTORIAL_STEPS.length - 1;

  return (
    <div
      role="dialog"
      aria-label="Tutorial Ruang Sutradara Suara"
      className="relative z-20 mb-5 rounded-xl border border-[#E5A93C]/40 bg-[#191C23] p-4 md:p-5 shadow-xl shadow-black/40"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-2.5 text-[#E5A93C]">
          <BookOpen className="w-4 h-4 shrink-0" />
          <span className="text-xs font-medium tracking-wide">
            Panduan Singkat · Langkah {stepIndex + 1} dari {TUTORIAL_STEPS.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panduan"
          className="inline-flex items-center justify-center min-h-[32px] min-w-[32px] rounded-md text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-white/[0.06] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <h2 className="mt-2 font-display text-base md:text-lg font-semibold text-[#F3F4F6]">
        {current.title}
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-[#D1D5DB]">
        {current.body}
      </p>
      <p className="mt-2 text-xs text-[#9CA3AF]">{current.tip}</p>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.07]">
        <div className="flex items-center gap-2">
          {isFirst && (
            <button
              type="button"
              onClick={onLoadSampleAndAdvance}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-lg border border-[#E5A93C]/40 bg-[#E5A93C]/10 text-[#FDE68A] text-xs font-medium whitespace-nowrap hover:bg-[#E5A93C]/20 transition-colors"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Muat Contoh Dialog 3 Karakter</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-3 py-2 rounded-lg text-xs font-medium text-[#9CA3AF] hover:text-[#F3F4F6] whitespace-nowrap transition-colors"
          >
            Lewati Tutorial
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="hidden sm:flex items-center gap-1.5 mr-2">
            {TUTORIAL_STEPS.map((_, idx) => (
              <button
                key={idx}
                type="button"
                aria-label={`Ke langkah ${idx + 1}`}
                onClick={() => onStepChange(idx)}
                className={`h-1.5 rounded-full transition-all ${
                  idx === stepIndex
                    ? "w-5 bg-[#E5A93C]"
                    : "w-1.5 bg-white/20 hover:bg-white/40"
                }`}
              />
            ))}
          </div>

          {!isFirst && (
            <button
              type="button"
              onClick={() => onStepChange(stepIndex - 1)}
              className="min-h-[40px] px-3.5 py-2 rounded-lg border border-white/[0.1] text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.05] whitespace-nowrap transition-colors"
            >
              Sebelumnya
            </button>
          )}

          {!isLast ? (
            <button
              type="button"
              onClick={() => onStepChange(stepIndex + 1)}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] whitespace-nowrap transition-colors"
            >
              <span>Lanjut</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs font-semibold hover:bg-[#F0B84E] whitespace-nowrap transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Mulai Menyutradarai</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
