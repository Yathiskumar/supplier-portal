// The one place that talks to the API. It adds the sign-in token to every
// request and turns the API's error body into a normal JavaScript error.

const SESSION_KEY = "portal.session";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export function readSession<T>(): T | null {
  try {
    return JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null");
  } catch {
    return null;
  }
}
export function writeSession(session: unknown | null): void {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
}

// Set by the auth provider: what to do when the API says the token is no longer valid.
let onSignedOut: () => void = () => {};
export function setSignedOutHandler(handler: () => void): void {
  onSignedOut = handler;
}

// `body` is sent as JSON. `form` is sent as a multipart form, which is how a file is uploaded.
export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; form?: FormData } = {},
): Promise<T> {
  const token = readSession<{ token: string }>()?.token;
  const res = await fetch(`/api${path}`, {
    method: options.method ?? (options.form ? "POST" : "GET"),
    headers: {
      ...(options.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // An expired or invalid token on any call other than sign-in: back to the sign-in page.
    if (res.status === 401 && path !== "/auth/login") onSignedOut();
    throw new ApiError(
      res.status,
      data?.error?.code ?? "UNKNOWN",
      data?.error?.message ?? "The server could not be reached. Try again.",
    );
  }
  return data as T;
}

// Downloads a file through the API. A plain link cannot be used, because the
// browser would not send the sign-in token with it.
export async function downloadFile(fileId: string, fallbackName: string): Promise<void> {
  const token = readSession<{ token: string }>()?.token;
  const res = await fetch(`/api/files/${fileId}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new ApiError(res.status, "DOWNLOAD_FAILED", "The file could not be downloaded.");
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = fallbackName;
  link.click();
  URL.revokeObjectURL(url);
}
