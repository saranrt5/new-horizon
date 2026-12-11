import "server-only";

/**
 * Settings > AI models > Change a key: write the key to this project's Vercel environment as a sensitive
 * variable (encrypted, never readable again from Vercel's API or dashboard), then rebuild production so it
 * takes effect. Needs VERCEL_API_TOKEN (and VERCEL_TEAM_ID when the project is in a team); VERCEL_PROJECT_ID
 * and VERCEL_DEPLOYMENT_ID are set by Vercel itself. Key values are never logged or returned.
 */
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type SaveKeyResult = { redeployed: boolean };

export async function saveEnvToVercel(name: string, value: string, fetchFn: FetchLike = fetch): Promise<SaveKeyResult> {
  const token = process.env.VERCEL_API_TOKEN;
  const project = process.env.VERCEL_PROJECT_ID;
  if (!token || !project) throw new Error("Key editing is off: add VERCEL_API_TOKEN in Vercel first (see Settings > AI models)");
  const team = process.env.VERCEL_TEAM_ID;
  const q = (extra = "") => `?${team ? `teamId=${encodeURIComponent(team)}&` : ""}${extra}`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  const call = (url: string, body: unknown) =>
    fetchFn(url, { method: "POST", headers, body: JSON.stringify(body), cache: "no-store", signal: AbortSignal.timeout(15_000) });

  const env = await call(`https://api.vercel.com/v10/projects/${encodeURIComponent(project)}/env${q("upsert=true")}`, {
    key: name,
    value,
    type: "sensitive",
    target: ["production", "preview"],
  });
  // Status only: Vercel's error body could quote the request.
  if (!env.ok) throw new Error(`Vercel refused the key (HTTP ${env.status}). Check that VERCEL_API_TOKEN can edit this project.`);

  const deployment = process.env.VERCEL_DEPLOYMENT_ID;
  if (!deployment) return { redeployed: false };
  const re = await call(`https://api.vercel.com/v13/deployments${q("forceNew=1")}`, {
    name: process.env.VERCEL_PROJECT_NAME ?? project,
    project,
    deploymentId: deployment,
    target: "production",
  });
  return { redeployed: re.ok };
}

/** Shape check before anything leaves the server: right prefix for the provider, plausible length, no spaces. */
export function keyLooksValid(provider: "claude" | "gemini" | "openai", key: string): boolean {
  if (!/^[A-Za-z0-9_\-.]{20,300}$/.test(key)) return false;
  return provider === "claude" ? key.startsWith("sk-ant-") : provider === "openai" ? key.startsWith("sk-") : key.startsWith("AIza");
}
