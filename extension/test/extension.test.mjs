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

test("popup reads receipt headers from the saved mailbox (read-only) and posts them to the app", async () => {
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${here("..")}`, `--load-extension=${here("..")}`],
  });
  try {
    const submittedAt = "2026-12-01T17:00:00.000Z";
    let posted = null;
    const gmailCalls = [];
    await ctx.route("http://localhost:3000/api/apply", (r) => r.fulfill({ json: { applications: [] } }));
    await ctx.route("http://localhost:3000/api/tracking", (r) => {
      if (r.request().method() === "GET") return r.fulfill({ json: { pending: [{ applicationId: "a1", company: "Coinbase", title: "Senior PM", submittedAt }] } });
      posted = r.request().postDataJSON();
      r.fulfill({ json: { confirmed: [{ applicationId: "a1" }], overdue: [{ company: "Stripe" }] } });
    });
    await ctx.route("https://gmail.googleapis.com/**", (r) => {
      const url = new URL(r.request().url());
      gmailCalls.push(r.request().method() + " " + url.pathname);
      if (url.pathname.endsWith("/profile")) return r.fulfill({ json: { emailAddress: "saranrt.pm@gmail.com" } });
      if (url.pathname.endsWith("/messages")) {
        assert.match(url.searchParams.get("q"), new RegExp(`^after:${Math.floor((Date.parse(submittedAt) - 600000) / 1000)} `));
        return r.fulfill({ json: { messages: [{ id: "m1" }] } });
      }
      r.fulfill({
        json: { id: "m1", snippet: "We received your application", internalDate: "1764608700000", payload: { headers: [{ name: "From", value: "Coinbase <no-reply@greenhouse.io>" }, { name: "Subject", value: "Thank you for applying to Coinbase" }] } },
      });
    });

    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    await sw.evaluate(async () => {
      await chrome.storage.local.set({ appUrl: "http://localhost:3000", password: "pw", clientId: "cid", mailbox: "saranrt.pm@gmail.com" });
      await chrome.storage.session.set({ tok: { email: "saranrt.pm@gmail.com", token: "t", exp: Date.now() + 3600000 } });
    });
    const page = await ctx.newPage();
    assert.equal(new URL(sw.url()).hostname, "pbdbdohmplkleiogmkidkdmoednnnnbb");
    assert.equal(await sw.evaluate(() => chrome.identity.getRedirectURL()), "https://pbdbdohmplkleiogmkidkdmoednnnnbb.chromiumapp.org/");
    await page.goto(new URL("popup.html", sw.url()).href);
    await page.waitForFunction(() => document.getElementById("mail").textContent, null, { timeout: 15000 });

    assert.equal(await page.textContent("#mail"), "1 receipt matched. No receipt after 48 hours: Stripe.");
    assert.deepEqual(posted, { mails: [{ id: "m1", from: "Coinbase <no-reply@greenhouse.io>", subject: "Thank you for applying to Coinbase", snippet: "We received your application", date: 1764608700000 }] });
    assert.ok(gmailCalls.every((c) => c.startsWith("GET ")), "only reads mail");
  } finally {
    await ctx.close();
  }
});

test("emailed code: Muse is the backup when the extension can't read the mailbox", async () => {
  const ctx = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: [`--disable-extensions-except=${here("..")}`, `--load-extension=${here("..")}`],
  });
  try {
    let asked = null;
    await ctx.route("http://localhost:3000/api/apply/code", (r) => {
      asked = JSON.parse(r.request().postData());
      r.fulfill({ json: { ok: true } });
    });
    await ctx.route("http://localhost:3000/api/apply", (r) =>
      r.fulfill({ json: { applications: [{ applicationId: "app-1", emailCode: asked ? "482913" : null }, { applicationId: "app-2", emailCode: "999999" }] } }),
    );
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker"));
    // No Google client id: the extension's own Gmail read fails at once, Muse's code still arrives.
    const res = await sw.evaluate(async () => {
      await chrome.storage.local.set({ appUrl: "http://localhost:3000", password: "pw" });
      return anyCode("saranrt.pm@gmail.com", Date.now(), "app-1");
    });
    assert.deepEqual(asked, { applicationId: "app-1" });
    assert.deepEqual(res, { code: "482913", from: "Muse" });
  } finally {
    await ctx.close();
  }
});

test("explicit popup authorization files one native form and stops for consent, unanswered fields, CAPTCHA or a different PDF", async () => {
  const ctx = await chromium.launchPersistentContext("", {channel:"chromium",args:[`--disable-extensions-except=${here("..")}`,`--load-extension=${here("..")}`]});
  try {
    const {createHash} = await import("node:crypto");
    const pdf = Buffer.from("%PDF-1.4 fixture");
    const hash = createHash("sha256").update(pdf).digest("hex");
    const app = {applicationId:"app1",company:"Example",title:"PM",applyUrl:"https://jobs.lever.co/example/55173848-5c20-4cea-a320-7248d51796bc",answers:[{key:"contact.name",answer:"Jane Example"}],
      resume:{id:"r1",status:"approved",fileName:"Resume.pdf",pdfUrl:"https://test.supabase.co/resume.pdf",pdfSha256:hash}};
    const actions = [];
    await ctx.route("http://localhost:3000/api/apply",r=>r.fulfill({json:{applications:[app]}}));
    await ctx.route("http://localhost:3000/api/apply/filing",r=>{
      const {action} = r.request().postDataJSON();
      actions.push(action);
      return r.fulfill({json:action === "claim" ? {claim:"once"}:{submitted:true}});
    });
    await ctx.route(app.resume.pdfUrl,r=>r.fulfill({body:pdf,contentType:"application/pdf"}));
    await ctx.route(app.applyUrl,r=>r.fulfill({contentType:"text/html",body:'<form onsubmit="event.preventDefault();this.replaceWith(Object.assign(document.createElement(\'h1\'),{textContent:\'Application submitted\'}))"><label>Full name<input name="name"></label><label>Resume<input type="file"></label><button type="submit">Submit application</button></form>'}));
    const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
    await sw.evaluate(()=>chrome.storage.local.set({appUrl:"http://localhost:3000",password:"fixture"}));
    const page = await ctx.newPage();
    await page.goto(app.applyUrl);
    await page.waitForSelector("#nh-panel");
    const popup = await ctx.newPage();
    await popup.goto(new URL("popup.html",sw.url()).href);
    const send = () => popup.evaluate(async ({url,hash})=>{
      const [tab] = await chrome.tabs.query({url});
      return chrome.tabs.sendMessage(tab.id,{type:"authorizeFiling",applicationId:"app1",hash},{frameId:0});
    },{url:app.applyUrl,hash});
    for (const html of ['<p>By submitting, I agree to the terms</p>','<label>Unknown question<input></label>','<div class="g-recaptcha"></div>']) {
      await page.locator("form").evaluate((el,h)=>el.insertAdjacentHTML("beforeend",h),html);
      assert.ok((await send()).error);
      await page.locator("form > :last-child").evaluate(el=>el.remove());
    }
    await page.locator("input[type=file]").setInputFiles({name:"Resume.pdf",mimeType:"application/pdf",buffer:Buffer.from("changed")});
    assert.ok((await send()).error);
    assert.deepEqual(actions,[]);
    await page.locator("input[type=file]").setInputFiles({name:"Resume.pdf",mimeType:"application/pdf",buffer:pdf});
    assert.match((await send()).message,/acknowledged/);
    assert.ok((await send()).error);
    assert.deepEqual(actions,["claim","finish"]);
  } finally { await ctx.close(); }
});
