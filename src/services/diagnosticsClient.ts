import type {
  DiagnosticEvalKind,
  StyleEvaluationResult,
  TagEvaluationResult,
  VoiceEvaluationResult,
} from "../types/studio";
import { apiFetch } from "./apiClient";
import { TtsApiError } from "./ttsClient";

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const chunkSize = 8192;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function runWithRateLimitRetry<T>(
  operation: () => Promise<T>,
  options?: {
    signal?: AbortSignal;
    onWaiting?: (waitSec: number) => void;
    maxRetries?: number;
  }
): Promise<T> {
  const { signal, onWaiting, maxRetries = 3 } = options ?? {};

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    try {
      return await operation();
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      if (
        err instanceof TtsApiError &&
        err.code === "RATE_LIMIT" &&
        attempt < maxRetries
      ) {
        const retryAfterSec =
          typeof err.retryAfterSec === "number" &&
          Number.isFinite(err.retryAfterSec) &&
          err.retryAfterSec > 0
            ? err.retryAfterSec
            : 20;
        const totalWaitSec = retryAfterSec + 2;
        onWaiting?.(totalWaitSec);
        await sleepWithAbort(totalWaitSec * 1000, signal);
        continue;
      }
      throw err;
    }
  }

  throw new Error("Permintaan melebihi batas laju. Coba lagi sebentar lagi.");
}

export async function evaluateDiagnosticAudio(params: {
  kind: "style";
  audioBase64A: string;
  audioBase64B: string;
  expectedText: string;
  context?: string;
  signal?: AbortSignal;
}): Promise<StyleEvaluationResult>;
export async function evaluateDiagnosticAudio(params: {
  kind: "tag";
  audioBase64: string;
  expectedText: string;
  context?: string;
  signal?: AbortSignal;
}): Promise<TagEvaluationResult>;
export async function evaluateDiagnosticAudio(params: {
  kind: "voice";
  audioBase64: string;
  expectedText: string;
  context?: string;
  signal?: AbortSignal;
}): Promise<VoiceEvaluationResult>;
export async function evaluateDiagnosticAudio(
  params:
    | {
        kind: "style";
        audioBase64A: string;
        audioBase64B: string;
        expectedText: string;
        context?: string;
        signal?: AbortSignal;
      }
    | {
        kind: Exclude<DiagnosticEvalKind, "style">;
        audioBase64: string;
        expectedText: string;
        context?: string;
        signal?: AbortSignal;
      }
): Promise<StyleEvaluationResult | TagEvaluationResult | VoiceEvaluationResult> {
  const payload =
    params.kind === "style"
      ? {
          kind: params.kind,
          audioBase64: params.audioBase64A,
          audioBase64B: params.audioBase64B,
          expectedText: params.expectedText,
          ...(params.context ? { context: params.context } : {}),
        }
      : {
          kind: params.kind,
          audioBase64: params.audioBase64,
          expectedText: params.expectedText,
          ...(params.context ? { context: params.context } : {}),
        };

  const response = await apiFetch("/api/diagnostics/evaluate-audio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: params.signal,
  });

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    if (response.status === 413) {
      throw new TtsApiError("Berkas audio uji terlalu besar.", 413);
    }
    throw new TtsApiError(
      `Server sedang memuat ulang atau belum siap merespons (status ${response.status}). Silakan coba lagi sebentar.`,
      response.status
    );
  }

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    retryAfterSec?: number;
  };

  if (!response.ok) {
    const retryAfterHeader = response.headers.get("Retry-After");
    const parsedHeaderRetry = retryAfterHeader ? Number(retryAfterHeader) : NaN;
    const retryAfterSec =
      typeof data.retryAfterSec === "number" &&
      Number.isFinite(data.retryAfterSec)
        ? data.retryAfterSec
        : Number.isFinite(parsedHeaderRetry)
        ? parsedHeaderRetry
        : undefined;

    throw new TtsApiError(
      data.error ||
        `Gagal menilai hasil audio (status ${response.status}). Silakan coba lagi.`,
      response.status,
      data.code,
      retryAfterSec
    );
  }

  return data as unknown as
    | StyleEvaluationResult
    | TagEvaluationResult
    | VoiceEvaluationResult;
}

export function isEvaluatorBusyError(err: unknown): boolean {
  return err instanceof TtsApiError && err.code === "EVALUATOR_BUSY";
}

export function isEvaluatorBadOutputError(err: unknown): boolean {
  return err instanceof TtsApiError && err.code === "EVALUATOR_BAD_OUTPUT";
}

