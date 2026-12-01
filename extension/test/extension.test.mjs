// The packaged extension end to end: content script -> service worker -> app feed + resume download -> filled form.
// The app, the resume link and the Greenhouse page are served by Playwright routes; nothing leaves the machine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

test("loaded extension fills a Greenhouse page from the app feed, uploads the resume, never submits", async () => {
  // Extensions need full Chromium, not the headless shell.
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${here("..")}`, `--load-extension=${here("..")}`],
  });
  try {
    const feed = {
      applications: [
        {
          company: "Coinbase",
          title: "Senior PM, Payments",
          applyUrl: "https://job-boards.greenhouse.io/coinbase/jobs/8351170",
          answers: [
            { key: "contact.name", answer: "Saran Ravindranath" },
            { key: "contact.email", answer: "saranrt.pm@gmail.com" },
            { key: "contact.country", answer: "United States" },
            { key: "work_auth.us.authorized", answer: "Yes (H-1B)" },
          ],
          resume: { fileName: "Saran_Ravindranath_Resume.pdf", pdfUrl: "https://proj.supabase.co/storage/v1/sign/r.pdf?token=t", whyCompany: "Why text." },
        },
      ],
    };
    let auth = null;
    await ctx.route("http://localhost:3000/api/apply", (r) => {
      auth = r.request().headers().authorization;
      r.fulfill({ json: feed });
    });
    await ctx.route("https://proj.supabase.co/**", (r) => r.fulfill({ body: Buffer.from("%PDF-1.4 sample"), contentType: "application/pdf" }));
    await ctx.route("https://job-boards.greenhouse.io/**", (r) =>
      r.fulfill({ contentType: r.request().url().endsWith(".js") ? "text/javascript" : "text/html", body: readFileSync(here(r.request().url().endsWith(".js") ? "fixtures/widgets.js" : "fixtures/greenhouse.html")) }),
    );

    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    await sw.evaluate(() => chrome.storage.local.set({ appUrl: "http://localhost:3000", password: "pw" }));

    const page = await ctx.newPage();
    await page.goto("https://job-boards.greenhouse.io/coinbase/jobs/8351170");
    await page.waitForSelector("#nh-panel", { timeout: 15000 });

    assert.equal(auth, "Basic " + Buffer.from("user:pw").toString("base64"));
    assert.equal(await page.inputValue("#first_name"), "Saran");
    assert.equal(await page.inputValue("#email"), "saranrt.pm@gmail.com");
    assert.equal(await page.$eval("#country", (el) => el.closest(".select__container").querySelector(".select__single-value")?.textContent), "United States");
    assert.deepEqual(await page.$eval("#resume", (el) => [el.files[0]?.name, el.files[0]?.size]), ["Saran_Ravindranath_Resume.pdf", 15]);
    assert.match(await page.textContent("#nh-panel"), /Filled \d+ fields for Coinbase\..*Submit is yours\./);
    assert.equal(await page.evaluate(() => window.submitted), false);
  } finally {
    await ctx.close();
  }
});
