import { Info, Lock, Upload } from "lucide-react";
import { voiceCloneService } from "../services/voiceCloneModule";

export function VoiceCloneTab() {
  const status = voiceCloneService.getStatus();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-xl border border-white/[0.08] bg-[#191C23] p-6 md:p-8">
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-300">
            <Lock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg md:text-xl font-semibold text-[#F3F4F6]">
              Clone Suara
            </h2>
            <p className="mt-1 text-sm text-[#D1D5DB] leading-relaxed">
              {status.reasonId}
            </p>
          </div>
        </div>

        <div className="mt-6 rounded-xl border border-dashed border-white/[0.12] bg-[#13151A]/70 p-6 text-center opacity-60">
          <Upload className="w-7 h-7 mx-auto text-[#9CA3AF]" />
          <p className="mt-2.5 text-sm font-medium text-[#D1D5DB]">
            Unggah Sampel Rekaman Suara (.wav / .mp3)
          </p>
          <p className="mt-1 text-xs text-[#9CA3AF]">
            Tidak tersedia saat ini — model suara aktif hanya mendukung 30 suara bawaan dan arahan teks.
          </p>
          <button
            type="button"
            disabled
            aria-disabled="true"
            className="mt-4 inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-white/[0.06] border border-white/[0.1] text-xs font-medium text-[#9CA3AF] cursor-not-allowed"
          >
            <Upload className="w-4 h-4" />
            <span>Pilih File Rekaman (Nonaktif)</span>
          </button>
        </div>

        <div className="mt-6 flex items-start gap-2.5 rounded-lg border border-white/[0.08] bg-[#13151A] p-4 text-xs text-[#9CA3AF] leading-relaxed">
          <Info className="w-4 h-4 text-[#E5A93C] shrink-0 mt-0.5" />
          <div>
            <p className="font-medium text-[#E5E7EB]">
              Arsitektur Siap Sambung (Modular)
            </p>
            <p className="mt-1">
              Bagian ini sengaja dipisahkan ke modul layanan tersendiri (<span className="font-mono text-[#D1D5DB]">voiceCloneModule</span>) dengan kontrak penyedia terisolasi. Jika di masa depan ada layanan suara atau pembaruan model yang mendukung kloning rekaman, penyedia baru dapat langsung disambungkan tanpa mengubah editor naskah maupun mixer audio.
            </p>
            <p className="mt-2 text-[#D1D5DB]">
              Sementara itu, Anda dapat meracik karakter suara khusus di tab <strong>Bank Aktor</strong> lewat kombinasi suara dasar, usia, logat, dan penggeser karakter.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
