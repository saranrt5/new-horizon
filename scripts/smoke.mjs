// Read-only check of the live app after a deploy: each guard refuses a stranger, and CRON_SECRET is set.
// Never runs a cron, calls a model or writes anything. `npm run smoke`
// Env: SMOKE_URL (default: production). Needs no secrets: it only checks that each guard refuses a stranger.
const base = (process.env.SMOKE_URL || "https://new-horizon-rose.vercel.app").replace(/\/$/, "");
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

await check("pages need the app password", "/", {}, status(401));
await check("extension feed needs the app password", "/api/apply", {}, status(401));
await check("cron refuses a caller without CRON_SECRET (503 = CRON_SECRET is not set)", "/api/cron/discover", {}, status(401));
await check("Muse endpoint refuses a caller without MUSE_TOKEN", "/api/mcp", { method: "POST" }, status(401));

console.log(failed ? `${failed} check(s) failed on ${base}` : `all checks passed on ${base}`);
process.exit(failed ? 1 : 0);
