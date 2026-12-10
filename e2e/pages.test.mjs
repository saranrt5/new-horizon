// Page smoke test (testing strategy item 9): the built app with sample data, every screen at phone
// and laptop widths loads, shows its title and logs no console errors. Run after `npm run build`.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright";

const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;
const PAGES = [
  ["/", "Today"],
  ["/inbox", "Inbox"],
  ["/review", "Review"],
  ["/apply", "Apply"],
  ["/report", "Outcomes"],
  ["/track", "Track"],
  ["/insights", "Insights"],
  ["/resumes", "Library"],
  ["/settings", "Settings"],
];
let server;
let browser;

before(async () => {
  server = spawn("npx", ["next", "start", "-p", String(PORT)], {
    env: { ...process.env, APP_PASSWORD: "smoke", APP_RUNNING: "1", REVIEW_SAMPLE_DATA: "1", SUPABASE_URL: "", SUPABASE_SERVICE_ROLE_KEY: "" },
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(BASE)).status === 401) break; // up, and the password check holds
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.kill();
});

for (const [width, height] of [[390, 844], [1440, 900]]) {
  for (const [path, title] of PAGES) {
    test(`${path} at ${width}px`, async () => {
      const ctx = await browser.newContext({ viewport: { width, height }, httpCredentials: { username: "u", password: "smoke" } });
      const page = await ctx.newPage();
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      const res = await page.goto(BASE + path, { waitUntil: "networkidle" });
      assert.equal(res.status(), 200);
      assert.match(await page.locator("h1").first().innerText(), new RegExp(title));
      assert.deepEqual(errors, []);
      await ctx.close();
    });
  }
}
