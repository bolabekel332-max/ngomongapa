import { Loader2, Mic2, Sparkles, Users, Volume2 } from "lucide-react";
import type { MainTabId } from "../types/studio";

interface TopBarProps {
  activeTab: MainTabId;
  onSelectTab: (tab: MainTabId) => void;
  onGenerateAll: () => void;
  isGeneratingAll: boolean;
  progressText?: string;
  hasLines: boolean;
  readyCount: number;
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
  isGeneratingAll,
  progressText,
  hasLines,
  readyCount,
}: TopBarProps) {
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#0C0D10]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 md:h-16 max-w-[1440px] items-center justify-between gap-4 md:gap-8 px-4 md:px-6">
          {/* Zona 1: Wordmark satu baris */}
          <button
            type="button"
            onClick={() => onSelectTab("editor")}
            className="font-display text-base md:text-lg font-bold tracking-tight text-[#F3F4F6] whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5A93C] rounded"
          >
            Ruang Sutradara Suara
          </button>

          {/* Zona 2: Navigasi teks satu baris (Desktop) */}
          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-6"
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

          {/* Zona 3: 1 Tombol Aksi Utama */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={onGenerateAll}
              disabled={isGeneratingAll || !hasLines}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-[#E5A93C] text-[#0C0D10] text-xs md:text-sm font-semibold whitespace-nowrap shrink-0 hover:bg-[#F0B84E] active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FDE68A]"
            >
              {isGeneratingAll ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{progressText || "Memproses..."}</span>
                </>
              ) : (
                <span>Generate Semua</span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Navigasi Bawah Khusus HP (<= 15% tinggi layar gabungan dengan header) */}
      <nav
        aria-label="Navigasi seluler"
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
