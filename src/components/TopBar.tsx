import { Cpu, Loader2, Mic2, Sparkles, Square, Users, Volume2 } from "lucide-react";
import type { MainTabId } from "../types/studio";

interface TopBarProps {
  activeTab: MainTabId;
  onSelectTab: (tab: MainTabId) => void;
  onGenerateAll: () => void;
  onStopGenerateAll: () => void;
  isGeneratingAll: boolean;
  progressText?: string;
  hasLines: boolean;
  readyCount: number;
  openRouterModel: string;
  onOpenOpenRouterModal: () => void;
}

const NAV_ITEMS: { id: MainTabId; label: string; mobileLabel: string }[] = [
  { id: "editor", label: "Editor Naskah", mobileLabel: "Naskah" },
  { id: "actors", label: "Bank Aktor", mobileLabel: "Aktor" },
  { id: "results", label: "Hasil", mobileLabel: "Hasil" },
  { id: "clone", label: "Clone Suara", mobileLabel: "Clone" },
];

export function TopBar({
  activeTab,
  onSelectTab,
  onGenerateAll,
  onStopGenerateAll,
  isGeneratingAll,
  progressText,
  hasLines,
  readyCount,
  openRouterModel,
  onOpenOpenRouterModal,
}: TopBarProps) {
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0C0D10]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 md:h-16 max-w-[1440px] items-center justify-between gap-2 sm:gap-4 md:gap-8 px-3 sm:px-4 md:px-6">
          {/* Zona 1: Wordmark satu baris */}
          <button
            type="button"
            onClick={() => onSelectTab("editor")}
            className="font-display text-xs sm:text-sm md:text-base font-bold tracking-tight text-[#F3F4F6] whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded"
          >
            <span className="hidden sm:inline">Ruang Sutradara Suara</span>
            <span className="sm:hidden">Sutradara Suara</span>
          </button>

          {/* Zona 2: Navigasi teks satu baris (Desktop) */}
          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-4 lg:gap-6"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  className={`relative py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded ${
                    isActive
                      ? "text-[#E5A93C]"
                      : "text-[#9CA3AF] hover:text-[#F3F4F6]"
                  }`}
                >
                  {item.label}
                  {item.id === "results" && readyCount > 0 ? ` (${readyCount})` : ""}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#E5A93C] rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zona 3: Tombol OpenRouter & Tombol Aksi Utama */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenOpenRouterModal}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] text-xs font-medium text-[#D1D5DB] hover:bg-white/[0.08] hover:text-white transition-colors"
              title="Pengaturan Model OpenRouter"
            >
              <Cpu className="w-3.5 h-3.5 text-[#E5A93C] shrink-0" />
              <span className="hidden md:inline max-w-[100px] truncate">{openRouterModel}</span>
            </button>

            {isGeneratingAll ? (
              <>
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2 py-1.5 text-xs font-mono tabular-nums text-[#FDE68A] whitespace-nowrap">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E5A93C] shrink-0" />
                  <span>{progressText || "Memproses..."}</span>
                </span>
                <button
                  type="button"
                  onClick={onStopGenerateAll}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-2 rounded-lg border border-red-400/50 bg-red-500/20 text-red-100 text-xs md:text-sm font-semibold whitespace-nowrap shrink-0 hover:bg-red-500/30 active:scale-[0.98] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                >
                  <Square className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span>Hentikan</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onGenerateAll}
                disabled={!hasLines}
                className="inline-flex items-center justify-center gap-1.5 sm:gap-2 min-h-[38px] px-2.5 sm:px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs md:text-sm font-semibold whitespace-nowrap shrink-0 hover:bg-[#F0B84E] active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDE68A]"
              >
                <span>Generate Semua</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Navigasi Bawah Khusus HP dengan jarak aman iPhone */}
      <nav
        aria-label="Navigasi seluler"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-white/[0.08] bg-[#13151A]/95 backdrop-blur-md"
      >
        <div className="grid grid-cols-4 h-14">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            const Icon =
              item.id === "editor"
                ? Mic2
                : item.id === "actors"
                ? Users
                : item.id === "results"
                ? Volume2
                : Sparkles;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                  isActive ? "text-[#E5A93C]" : "text-[#9CA3AF]"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.mobileLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
