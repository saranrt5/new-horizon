// Read-only check of the live app after a deploy: the secrets are set and each guard holds.
// Never runs a cron, calls a model or writes anything. `npm run smoke`
// Env: SMOKE_URL (default: production), APP_PASSWORD and MUSE_TOKEN (their checks skip when unset).
const base = (process.env.SMOKE_URL || "https://new-horizon-rose.vercel.app").replace(/\/$/, "");
const { APP_PASSWORD, MUSE_TOKEN } = process.env;
let failed = 0;

async function check(label, path, init, expectFn) {
  try {
    const res = await fetch(base + path, { redirect: "manual", ...init });
    const problem = await expectFn(res);
    console.log(`${problem ? "FAIL" : "ok  "} - ${label}${problem ? `: ${problem}` : ""}`);
    if (problem) failed++;
  } catch (e) {
    console.log(`FAIL - ${label}: ${e.message}`);
    failed++;
  }
}
const status = (want) => (res) => (res.status === want ? null : `got ${res.status}, want ${want}`);
const skip = (label, why) => console.log(`skip - ${label} (${why})`);

await check("pages need the app password", "/", {}, status(401));
await check("extension feed needs the app password", "/api/apply", {}, status(401));
await check("cron refuses a caller without CRON_SECRET (503 = CRON_SECRET is not set)", "/api/cron/discover", {}, status(401));
await check("Muse endpoint refuses a caller without MUSE_TOKEN", "/api/mcp", { method: "POST" }, status(401));

if (APP_PASSWORD) {
  const auth = { authorization: `Basic ${btoa(`saran:${APP_PASSWORD}`)}` };
  await check("app password opens the Today page", "/", { headers: auth }, status(200));
  await check("extension feed lists applications", "/api/apply", { headers: auth }, async (res) =>
    res.status !== 200 ? `got ${res.status}` : Array.isArray((await res.json()).applications) ? null : "no applications list");
} else skip("app password checks", "APP_PASSWORD not given");

if (MUSE_TOKEN) {
  await check("Muse token lists the tools", "/api/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${MUSE_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }, async (res) => {
    if (res.status !== 200) return `got ${res.status}`;
    const names = ((await res.json()).result?.tools ?? []).map((t) => t.name);
    return names.includes("list_roles") ? null : `tools: ${names.join(", ") || "none"}`;
  });
} else skip("Muse token check", "MUSE_TOKEN not given");

console.log(failed ? `${failed} check(s) failed on ${base}` : `all checks passed on ${base}`);
process.exit(failed ? 1 : 0);
