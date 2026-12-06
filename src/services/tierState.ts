import { useEffect, useState } from "react";

export const TIER_BLOCKED_STORAGE_KEY = "rss_tier_blocked_v1";
export const TIER_BLOCKED_EVENT = "rss-tier-blocked-change";

export const TIER_BLOCKED_MESSAGE =
  "Akun API ini belum Tier 1: Voice Design dan Replikasi tidak tersedia. Suara bawaan, Perpustakaan Suara Indonesia, gaya, dan tag tetap bisa dipakai.";

export function isTier1ErrorMessage(message: string): boolean {
  return /butuh akun gemini api berbayar \(tier 1/i.test(message);
}

export function getTierBlocked(): boolean {
  try {
    return sessionStorage.getItem(TIER_BLOCKED_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setTierBlocked(blocked: boolean): void {
  try {
    if (blocked) {
      sessionStorage.setItem(TIER_BLOCKED_STORAGE_KEY, "1");
    } else {
      sessionStorage.removeItem(TIER_BLOCKED_STORAGE_KEY);
    }
  } catch {
    // Abaikan jika sessionStorage tidak tersedia
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<boolean>(TIER_BLOCKED_EVENT, { detail: blocked })
    );
  }
}

export function useTierBlocked(): [boolean, (blocked: boolean) => void] {
  const [blocked, setBlockedState] = useState<boolean>(() => getTierBlocked());

  useEffect(() => {
    const sync = () => {
      setBlockedState(getTierBlocked());
    };
    window.addEventListener(TIER_BLOCKED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(TIER_BLOCKED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return [blocked, setTierBlocked];
}
