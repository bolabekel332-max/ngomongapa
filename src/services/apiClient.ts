export const ACCESS_CODE_STORAGE_KEY = "rss_access_code_v1";

type AccessCodePromptHandler = (options: {
  rejected: boolean;
}) => Promise<string | null>;

let promptHandler: AccessCodePromptHandler | null = null;
let pendingPromptPromise: Promise<string | null> | null = null;

export function getStoredAccessCode(): string {
  try {
    return sessionStorage.getItem(ACCESS_CODE_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

export function setStoredAccessCode(code: string): void {
  try {
    const clean = code.trim();
    if (clean) {
      sessionStorage.setItem(ACCESS_CODE_STORAGE_KEY, clean);
    } else {
      sessionStorage.removeItem(ACCESS_CODE_STORAGE_KEY);
    }
  } catch {
    // Abaikan bila sessionStorage tidak tersedia
  }
}

export function clearStoredAccessCode(): void {
  try {
    sessionStorage.removeItem(ACCESS_CODE_STORAGE_KEY);
  } catch {
    // Abaikan
  }
}

export function registerAccessCodePromptHandler(
  handler: AccessCodePromptHandler | null
): void {
  promptHandler = handler;
}

async function requestAccessCodeOnce(options: {
  rejected: boolean;
}): Promise<string | null> {
  if (!promptHandler) return null;
  if (!pendingPromptPromise) {
    pendingPromptPromise = promptHandler(options).finally(() => {
      pendingPromptPromise = null;
    });
  }
  return pendingPromptPromise;
}

export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const maxAttempts = 10;
  let enteredInThisCall = false;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (init?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const sentCode = getStoredAccessCode();
    const headers = new Headers(init?.headers);
    if (sentCode) {
      headers.set("x-access-code", sentCode);
    } else {
      headers.delete("x-access-code");
    }

    const response = await fetch(input, { ...init, headers });

    if (response.status !== 401 || attempt === maxAttempts - 1) {
      return response;
    }

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      return response;
    }

    const payload = (await response
      .clone()
      .json()
      .catch(() => null)) as { code?: string } | null;

    if (payload?.code !== "ACCESS_DENIED") {
      return response;
    }

    const currentStored = getStoredAccessCode();
    if (currentStored && currentStored !== sentCode) {
      continue;
    }

    clearStoredAccessCode();
    const entered = await requestAccessCodeOnce({
      rejected: enteredInThisCall,
    });
    if (init?.signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const cleanEntered = entered?.trim() ?? "";
    if (!cleanEntered) {
      return response;
    }
    setStoredAccessCode(cleanEntered);
    enteredInThisCall = true;
  }

  return fetch(input, init);
}
