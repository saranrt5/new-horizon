/**
 * Key checks for Settings > AI models. Keys live only in Vercel env; this reads whether one is set and asks the
 * provider's model list (free, no tokens billed) whether it works. Values are never returned or logged.
 */
export type Provider = "claude" | "gemini" | "openai";
export const PROVIDERS: Provider[] = ["claude", "gemini", "openai"];
export const PROVIDER_NAME: Record<Provider, string> = { claude: "Claude", gemini: "Gemini", openai: "OpenAI" };

const ENV: Record<Provider, string[]> = {
  claude: ["ANTHROPIC_API_KEY"],
  gemini: ["GEMINI_PAID_API_KEY", "GEMINI_API_KEY"],
  openai: ["OPENAI_API_KEY"],
};

export const keyName = (p: Provider) => ENV[p].find((n) => !!process.env[n]) ?? null;

export type KeyCheck = "works" | "invalid" | "quota" | "missing" | "unreachable";
export const KEY_WORDS: Record<KeyCheck, string> = {
  works: "Key works",
  invalid: "Key refused (invalid or revoked)",
  quota: "Key works but is out of quota or credits",
  missing: "No key set in Vercel",
  unreachable: "Provider did not answer; try again",
};

export function readStatus(status: number): KeyCheck {
  if (status >= 200 && status < 300) return "works";
  if (status === 401 || status === 403) return "invalid";
  if (status === 402 || status === 429) return "quota";
  return "unreachable";
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Last 4 characters of the key in use, for Settings; never the rest. */
export const keyHint = (p: Provider) => {
  const n = keyName(p);
  return n ? `…${process.env[n]!.slice(-4)}` : null;
};

/** Where Settings writes a new key: the variable already in use, else the first name. */
export const keyTarget = (p: Provider) => keyName(p) ?? ENV[p][0];

/** Checks the key in use, or `candidate` (a key typed in Settings, before it is saved). */
export async function testKey(p: Provider, fetchFn: FetchLike = fetch, candidate?: string): Promise<KeyCheck> {
  const name = keyName(p);
  if (!candidate && !name) return "missing";
  const key = candidate ?? process.env[name!]!;
  const req: [string, RequestInit] =
    p === "claude"
      ? ["https://api.anthropic.com/v1/models?limit=1", { headers: { "x-api-key": key, "anthropic-version": "2023-06-01" } }]
      : p === "openai"
        ? ["https://api.openai.com/v1/models", { headers: { authorization: `Bearer ${key}` } }]
        : ["https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": key } }];
  try {
    const res = await fetchFn(req[0], { ...req[1], cache: "no-store", signal: AbortSignal.timeout(10_000) });
    return readStatus(res.status);
  } catch {
    return "unreachable";
  }
}
