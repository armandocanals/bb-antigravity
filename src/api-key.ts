// Checking a Gemini API key directly against the Gemini API.
//
// agy accepts any string as a key when you select API-key sign-in; a bad key
// only fails on the first prompt. So `doctor` asks the Gemini API itself. The
// key travels in the `x-goog-api-key` header, never in the URL, so it cannot
// end up in a proxy or access log.

export const GEMINI_MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1";

export interface ApiKeyCheck {
  ok: boolean;
  /** HTTP status, when the request got an answer. */
  status?: number;
  error?: string;
  checkedAt: string;
}

type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
}>;

export async function checkGeminiApiKey(
  key: string,
  { fetchImpl = fetch as unknown as FetchLike, timeoutMs = 10_000 }: { fetchImpl?: FetchLike; timeoutMs?: number } = {},
): Promise<ApiKeyCheck> {
  const checkedAt = new Date().toISOString();
  try {
    const response = await fetchImpl(GEMINI_MODELS_URL, {
      headers: { "x-goog-api-key": key },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) return { ok: true, status: response.status, checkedAt };
    return { ok: false, status: response.status, error: await readGoogleError(response), checkedAt };
  } catch (error) {
    return { ok: false, error: `Could not reach the Gemini API: ${(error as Error).message}`, checkedAt };
  }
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
