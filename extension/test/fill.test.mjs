// Fills the sample Greenhouse, Lever and Ashby forms end to end in Chromium and reads every field back.
// Run: npm run test:extension
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
let browser;
before(async () => (browser = await chromium.launch()));
after(() => browser?.close());

const common = [
  { key: "contact.name", answer: "Saran Ravindranath" },
  { key: "contact.email", answer: "saranrt.pm@gmail.com" },
  { key: "contact.phone", answer: "+1-479-412-8287" },
  { key: "contact.linkedin", answer: "linkedin.com/in/saranravindranath" },
  { key: "contact.country", answer: "United States" },
  { key: "work.current_company", answer: "UST Global" },
  { key: "background.how_heard", answer: "Company careers page" },
  { key: "background.previously_employed", answer: "No" },
  { key: "background.gov_official", answer: "No" },
  { key: "eeo.gender", answer: "Male" },
  { key: "eeo.hispanic", answer: "No" },
  { key: "eeo.race", answer: "South Asian|Asian" },
  { key: "eeo.veteran", answer: "I am not a protected veteran" },
  { key: "eeo.pronouns", answer: "He/him/his" },
];
const app = (region, extra, why) => ({
  company: "Sample",
  answers: [...common, ...extra.map(([k, answer]) => ({ key: `work_auth.${region}.${k}`, answer }))],
  resume: { fileName: "Saran_Ravindranath_Resume.pdf", whyCompany: why },
});

async function fillPage(fixture, data) {
  const page = await browser.newPage();
  await page.goto("file://" + here(`fixtures/${fixture}`));
  await page.addScriptTag({ path: here("../nh.js") });
  const report = await page.evaluate(async (data) => {
    const file = new File([new Uint8Array([37, 80, 68, 70, 45])], data.resume.fileName, { type: "application/pdf" });
    return NH.fill(data, file);
  }, data);
  return { page, report };
}
const val = (page, sel) => page.$eval(sel, (el) => el.value);
const shown = (page, id) => page.$eval(`#${id}`, (el) => el.closest(".select__container").querySelector(".select__single-value")?.textContent ?? null);
const leftFor = (report) => report.left.map((l) => l.q);

test("Greenhouse: text, react-select comboboxes, remote location, file, checkboxes; consent, CAPTCHA and Submit untouched", async () => {
  const { page, report } = await fillPage(
    "greenhouse.html",
    app("us", [["authorized", "Yes (H-1B)"], ["sponsorship", "Yes, H-1B transfer"], ["location", "San Jose, California, United States"]], "I want to build Coinbase's payments."),
  );
  assert.equal(await val(page, "#first_name"), "Saran");
  assert.equal(await val(page, "#last_name"), "Ravindranath");
  assert.equal(await val(page, "#preferred_name"), "Saran");
  assert.equal(await val(page, "#email"), "saranrt.pm@gmail.com");
  assert.equal(await val(page, "#phone"), "+1-479-412-8287");
  assert.equal(await val(page, "#question_10"), "linkedin.com/in/saranravindranath");
  assert.equal(await val(page, "#question_3"), "I want to build Coinbase's payments.");
  assert.equal(await shown(page, "country"), "United States", "never Australia for US");
  assert.equal(await shown(page, "candidate-location"), "San Jose, California, United States");
  assert.equal(await shown(page, "question_1"), "Yes");
  assert.equal(await shown(page, "question_2"), "Yes");
  assert.equal(await shown(page, "question_4"), "Company careers page");
  assert.equal(await shown(page, "question_5"), "No");
  assert.equal(await shown(page, "question_6"), "No");
  assert.equal(await shown(page, "gender"), "Male", "Female is listed first");
  assert.equal(await shown(page, "hispanic_ethnicity"), "No");
  assert.equal(await shown(page, "veteran_status"), "I am not a protected veteran");
  assert.equal(await shown(page, "disability_status"), null, "no answer, left alone");
  assert.deepEqual(await page.$$eval("[name='race[]']:checked", (els) => els.map((e) => e.value)), ["2"], "South Asian only");
  assert.equal(await page.$eval("#resume", (el) => el.files[0]?.name), "Saran_Ravindranath_Resume.pdf");
  assert.equal(await page.$eval("#cover_letter", (el) => el.files.length), 0);
  assert.equal(await page.$eval("#consent", (el) => el.checked), false);
  assert.equal(await val(page, "#g-recaptcha-response"), "");
  assert.equal(await page.evaluate(() => window.submitted), false);
  assert.deepEqual(leftFor(report).sort(), ["I agree to the Applicant Privacy Notice", "What is your notice period?"]);
  await page.close();
});

test("Lever: resume first (its parser overwrites the name), radios, native selects; no guessed option", async () => {
  const { page, report } = await fillPage("lever.html", app("india", [["authorized", "Yes"], ["sponsorship", "No"], ["location", "Chennai"]], "Why Tala text."));
  assert.equal(await page.$eval("[name=resume]", (el) => el.files[0]?.name), "Saran_Ravindranath_Resume.pdf");
  await page.waitForTimeout(3000); // the sample parser rewrites the name 2.5 s after upload
  assert.equal(await val(page, "[name=name]"), "Saran Ravindranath");
  assert.equal(await val(page, "[name=email]"), "saranrt.pm@gmail.com");
  assert.equal(await val(page, "[name=location]"), "Chennai");
  assert.equal(await val(page, "[name=org]"), "UST Global");
  assert.equal(await val(page, "[name='urls[LinkedIn]']"), "linkedin.com/in/saranravindranath");
  assert.equal(await page.$eval("[name='cards[a][field0]']:checked", (el) => el.value), "Yes");
  assert.equal(await val(page, "[name='cards[a][field1]']"), "No");
  assert.equal(await val(page, "[name='cards[a][field2]']"), "Why Tala text.");
  assert.equal(await val(page, "[name='eeo[gender]']"), "Male");
  assert.equal(await val(page, "[name='eeo[race]']"), "Asian (Not Hispanic or Latino)");
  assert.equal(await val(page, "[name=pronouns]"), "", "He/him/his is not an option; left for the user");
  assert.deepEqual(report.left, [{ q: "Pronouns", why: "no matching option" }]);
  assert.equal(await val(page, "[name=h-captcha-response]"), "");
  // A user edit is never overwritten.
  await page.fill("[name=email]", "other@example.com");
  await page.focus("[name=phone]");
  await page.waitForTimeout(500);
  assert.equal(await val(page, "[name=email]"), "other@example.com");
  assert.equal(await page.evaluate(() => window.submitted), false);
  await page.close();
});

test("Ashby: yes/no buttons, inline location search, file; acknowledgement left", async () => {
  const { page, report } = await fillPage(
    "ashby.html",
    app("canada", [["authorized", "No"], ["sponsorship", "Yes"], ["relocate", "Yes"], ["location", "Toronto, Ontario, Canada"]], "Why Stripe text."),
  );
  assert.equal(await val(page, "#_systemfield_name"), "Saran Ravindranath");
  assert.equal(await val(page, "#_systemfield_email"), "saranrt.pm@gmail.com");
  assert.equal(await page.$eval("#_systemfield_resume", (el) => el.files[0]?.name), "Saran_Ravindranath_Resume.pdf");
  assert.equal(await val(page, "#phone-1"), "+1-479-412-8287");
  assert.equal(await val(page, "#_systemfield_location"), "Toronto, Ontario, Canada");
  assert.equal(await val(page, "#why-1"), "Why Stripe text.");
  assert.deepEqual(await page.$$eval("._yesno ._active_", (els) => els.map((e) => e.textContent)), ["No", "Yes", "Yes"]);
  assert.equal(await page.$eval("#ack-1", (el) => el.checked), false);
  assert.deepEqual(leftFor(report), ["I acknowledge the candidate privacy policy"]);
  assert.equal(await page.evaluate(() => window.submitted), false);
  await page.close();
});

test("emailed code: read from the message, filled into one box or a row of boxes", async () => {
  const page = await browser.newPage();
  await page.setContent(`<label for="c">Security code</label><input id="c">
    <div><label>Enter the verification code</label>${'<input maxlength="1" name="otp">'.repeat(6)}</div>`);
  await page.addScriptTag({ path: here("../nh.js") });
  const r = await page.evaluate(() => {
    const gh = "Hi Saran, Copy and paste this code into the security code field on your application: 7Hq2xK9p Thanks, Greenhouse";
    return {
      gh: NH.extractCode(gh),
      none: NH.extractCode("Thanks for applying to Coinbase."),
      filled: NH.fillCode("7Hq2xK9p", document.querySelector("#c").parentElement),
    };
  });
  assert.equal(r.gh, "7Hq2xK9p");
  assert.equal(r.none, null);
  assert.equal(await val(page, "#c"), "7Hq2xK9p");
  await page.evaluate(() => {
    document.querySelector("#c").remove();
    NH.fillCode("482913");
  });
  assert.equal((await page.$$eval("[name=otp]", (els) => els.map((e) => e.value))).join(""), "482913");
  await page.close();
});

test("page and tab matching: one tab per job", async () => {
  const page = await browser.newPage();
  await page.addScriptTag({ path: here("../nh.js") });
  const r = await page.evaluate(() => {
    const apps = [
      { company: "Coinbase", applyUrl: "https://job-boards.greenhouse.io/coinbase/jobs/8351170" },
      { company: "Databricks", applyUrl: "https://databricks.com/company/careers/open-positions/job?gh_jid=8560772002" },
      { company: "Tala", applyUrl: "https://jobs.lever.co/tala/55173848-5c20-4cea-a320-7248d51796bc" },
    ];
    return {
      embed: NH.appForUrl(apps, "https://job-boards.greenhouse.io/embed/job_app?for=databricks&token=8560772002")?.company,
      leverApply: NH.appForUrl(apps, "https://jobs.lever.co/tala/55173848-5C20-4cea-a320-7248d51796bc/apply")?.company,
      other: NH.appForUrl(apps, "https://job-boards.greenhouse.io/coinbase/jobs/1234567") ?? null,
      longer: NH.appForUrl(apps, "https://job-boards.greenhouse.io/coinbase/jobs/8351170123") ?? null,
      tab: NH.findTab([{ id: 1, url: "https://example.com" }, { id: 3, url: apps[0].applyUrl + "123" }, { id: 7, url: apps[0].applyUrl + "?gh_src=x" }], apps[0].applyUrl)?.id,
    };
  });
  assert.deepEqual(r, { embed: "Databricks", leverApply: "Tala", other: null, longer: null, tab: 7 });
  await page.close();
});
