// Checking a Gemini API key directly against the Gemini API.
//
// agy accepts any string as a key when you select API-key sign-in; a bad key
// only fails on the first prompt. So `doctor` asks the Gemini API itself. The
// key travels in the `x-goog-api-key` header, never in the URL, so it cannot
// end up in a proxy or access log.

export const GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1";

export interface ApiKeyCheck {
  ok: boolean;
  /**
   * True when the check could not tell whether the key is good: the request
   * never got an answer (network error, timeout) or Google answered with a
   * rate limit or server error. Only an explicit 400/401/403 means rejected.
   */
  unchecked?: boolean;
  /** HTTP status, when the request got an answer. */
  status?: number;
  error?: string;
  checkedAt: string;
}

/** Statuses where Google is saying the key itself is not accepted. */
const REJECTED_STATUSES = new Set([400, 401, 403]);

type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export async function checkGeminiApiKey(
  key: string,
  {
    fetchImpl = fetch as unknown as FetchLike,
    timeoutMs = 10_000,
    retries = 1,
    retryDelayMs = 1_000,
  }: { fetchImpl?: FetchLike; timeoutMs?: number; retries?: number; retryDelayMs?: number } = {},
): Promise<ApiKeyCheck> {
  let result = await checkOnce(key, fetchImpl, timeoutMs);
  // A dropped connection or a 5xx says nothing about the key: try again once
  // before reporting that the check could not be done.
  for (let attempt = 0; attempt < retries && result.unchecked; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    result = await checkOnce(key, fetchImpl, timeoutMs);
  }
  return result;
}

async function checkOnce(key: string, fetchImpl: FetchLike, timeoutMs: number): Promise<ApiKeyCheck> {
  const checkedAt = new Date().toISOString();
  try {
    const response = await fetchImpl(GEMINI_MODELS_URL, {
      headers: { "x-goog-api-key": key },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) return { ok: true, status: response.status, checkedAt };
    const error = await readGoogleError(response);
    if (REJECTED_STATUSES.has(response.status)) return { ok: false, status: response.status, error, checkedAt };
    return { ok: false, unchecked: true, status: response.status, error, checkedAt };
  } catch (error) {
    return { ok: false, unchecked: true, error: `Could not reach the Gemini API: ${describeFetchError(error)}`, checkedAt };
  }
}

/** Node's fetch says only "fetch failed"; the useful part (ENOTFOUND, ECONNRESET, ...) is in `cause`. */
function describeFetchError(error: unknown): string {
  const e = error as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  if (e?.name === "TimeoutError") return "timed out";
  const cause = e?.cause?.code ?? e?.cause?.message;
  const message = e?.message ?? String(error);
  return cause && !message.includes(cause) ? `${message} (${cause})` : message;
}

async function readGoogleError(response: { status: number; text(): Promise<string> }): Promise<string> {
  try {
    const body = JSON.parse(await response.text()) as { error?: { message?: string; status?: string } };
    const message = body.error?.message ?? body.error?.status;
    if (message) return message.slice(0, 300);
  } catch {
    // not JSON
  }
  return `HTTP ${response.status}`;
}
