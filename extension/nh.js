// New Horizon autofill: fills Greenhouse, Lever and Ashby application forms from the app's
// approved answers. It never clicks Submit, never touches a CAPTCHA and never ticks a consent box.
// Loaded as a content script (with the DOM) and by the service worker (extractCode, idOf, findTab only).
(() => {
  const norm = (s) => (s || "").toLowerCase().replace(/[^a-z0-9+]+/g, " ").trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Form question -> answer key. First match wins; a null key means "leave for the user".
  // work_auth.* keys come region-filtered from /api/apply, so "authorized" means the role's country.
  const RULES = [
    [/without (visa )?sponsorship/, null], // yes/no flips meaning; the user answers it
    [/agree|acknowledge|consent|privacy|terms|arbitration|certify|attest/, null],
    [/security code|verification code|one time|otp/, null], // filled by fillCode after Submit
    [/captcha/, null],
    [/cover letter/, null],
    [/preferred (first )?name/, "first_name"],
    [/first name|given name/, "first_name"],
    [/last name|family name|surname/, "last_name"],
    [/^(full )?name$|^your name|legal name|full name/, "contact.name"],
    [/e ?mail/, "contact.email"],
    [/phone|mobile/, "contact.phone"],
    [/linkedin/, "contact.linkedin"],
    [/website|portfolio|github/, "contact.website"],
    [/^country$|country of residence/, "contact.country"],
    [/sponsor/, "work_auth.sponsorship"],
    [/authori[sz]ed|eligible to work|right to work|legally (permitted|able)/, "work_auth.authorized"],
    [/relocat/, "work_auth.relocate"],
    [/^location|city|where are you (based|located)|current location/, "work_auth.location"],
    [/current (company|employer)|^company$|^org/, "work.current_company"],
    [/current (job )?title/, "work.current_title"],
    [/how did you hear|where did you (hear|find)|^source$/, "background.how_heard"],
    [/relative|family member|close personal/, "background.gov_relative"],
    [/government official|public official/, "background.gov_official"],
    [/conflict of interest/, "background.conflict"],
    [/previously (been )?(employed|worked)|former employee|worked (for|at) .* before|ever worked/, "background.previously_employed"],
    [/referr?(ed|al)/, "background.referred"],
    [/18 years|at least 18/, "background.age_18"],
    [/pronoun/, "eeo.pronouns"],
    [/hispanic|latin/, "eeo.hispanic"],
    [/gender/, "eeo.gender"],
    [/race|ethnicit/, "eeo.race"],
    [/veteran/, "eeo.veteran"],
    [/disabilit/, "eeo.disability"],
    [/why .*(join|work|interest|excite|want)|what (interests|excites) you|^why [a-z0-9]+$/, "why_company"],
    [/resume|^cv$|curriculum/, "resume"],
  ];

  function keyFor(question) {
    const q = norm(question);
    for (const [re, key] of RULES) if (re.test(q)) return key;
    return undefined; // no rule: the user answers it
  }

  /** The answer for a key from one /api/apply application. "a|b" in an answer lists acceptable options in order. */
  function answerFor(app, key) {
    if (!key) return null;
    const get = (k) => app.answers.find((a) => a.key === k || (k.startsWith("work_auth.") && a.key.startsWith("work_auth.") && a.key.endsWith(k.slice(9))))?.answer ?? null;
    const name = get("contact.name");
    if (key === "first_name") return name ? name.split(" ")[0] : null;
    if (key === "last_name") return name ? name.split(" ").slice(1).join(" ") : null;
    if (key === "why_company") return app.resume?.whyCompany || null;
    return get(key);
  }

  /**
   * Pick the option for an answer: exact text, then the answer's first word ("Yes (H-1B)" -> "Yes"),
   * then a unique option starting with the answer. Never a fuzzy or partial guess ("US" is not "Australia").
   */
  function pickOption(texts, answer) {
    const opts = texts.map(norm);
    for (const alt of answer.split("|").map(norm)) {
      let i = opts.indexOf(alt);
      if (i >= 0) return i;
      const first = alt.split(" ")[0];
      if (first === "yes" || first === "no") {
        i = opts.indexOf(first);
        if (i >= 0) return i;
      }
      const starts = opts.flatMap((o, j) => (o.startsWith(alt + " ") ? [j] : []));
      if (starts.length === 1) return starts[0];
    }
    return -1;
  }

  // ---- reading the form ----

  const text = (el) => (el?.textContent || "").replace(/\s+/g, " ").replace(/\*/g, "").trim();
  // A label's own words, without the text of a select or input it wraps (Lever wraps the whole field).
  const labelText = (l) => {
    const c = l.cloneNode(true);
    c.querySelectorAll("select, input, textarea").forEach((x) => x.remove());
    return text(c);
  };

  function questionText(el) {
    const own = el.type !== "radio" && el.type !== "checkbox" && el.tagName !== "BUTTON";
    if (own && el.labels?.length) return labelText(el.labels[0]);
    const by = el.getAttribute("aria-labelledby");
    if (own && by) return by.split(" ").map((id) => text(document.getElementById(id))).join(" ");
    for (let a = el.parentElement, i = 0; a && i < 6; a = a.parentElement, i++) {
      const l = [...a.querySelectorAll("legend, label, .application-label, [class*='label']")].find(
        (x) => !x.contains(el) && !x.querySelector("input, select, textarea, button") && !isChoiceLabel(x),
      );
      if (l) return text(l);
    }
    return el.getAttribute("aria-label") || el.placeholder || el.name || "";
  }
  const isChoiceLabel = (l) => {
    const t = l.htmlFor && document.getElementById(l.htmlFor);
    return !!t && (t.type === "radio" || t.type === "checkbox");
  };
  const choiceLabel = (el) => (el.labels?.[0] ? labelText(el.labels[0]) : "") || el.value;

  const required = (el, q) => el.required || el.getAttribute("aria-required") === "true" || /\*/.test(q);
  const skipEl = (el) =>
    el.type === "hidden" || el.type === "submit" || el.disabled || el.readOnly || el.getAttribute("aria-hidden") === "true" ||
    !!el.closest("[class*='captcha' i], [id*='captcha' i], .g-recaptcha, [data-nh-skip]");

  // ---- writing the form ----

  function setValue(el, v) {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v); // React tracks the native setter
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function waitFor(fn, ms = 3000) {
    for (let t = 0; t < ms; t += 50) {
      const v = fn();
      if (v && (!Array.isArray(v) || v.length)) return v;
      await sleep(50);
    }
    return fn();
  }

  function visibleOptions(input) {
    const box = document.getElementById(input.getAttribute("aria-controls") || "") || document;
    return [...box.querySelectorAll("[role='option']")].filter((o) => o.offsetParent !== null || o.getClientRects().length);
  }

  // The shown value of a react-select style combobox (or the input itself, as on Ashby).
  function comboValue(input) {
    // Stop before an ancestor that holds another combobox, so we never read a neighbour's value.
    for (let a = input.parentElement; a && a.querySelectorAll("[role='combobox']").length === 1; a = a.parentElement) {
      const v = a.querySelector("[class*='single-value' i], [class*='singleValue'], [class*='multi-value__label' i]");
      if (v) return text(v);
    }
    return input.value;
  }

  async function fillCombo(input, answer) {
    input.focus();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    let opts = await waitFor(() => visibleOptions(input), 600);
    let i = pickOption(opts.map(text), answer);
    if (i < 0) {
      // Long or remote lists (location search): type the answer and pick from what comes back.
      setValue(input, answer.split("|")[0].replace(/\s*\(.*\)$/, ""));
      opts = await waitFor(() => (pickOption(visibleOptions(input).map(text), answer) >= 0 ? visibleOptions(input) : null), 4000) || [];
      i = pickOption(opts.map(text), answer);
    }
    if (i < 0) {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      return { ok: false, why: "no matching option" };
    }
    const want = text(opts[i]);
    opts[i].dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    opts[i].click();
    await sleep(100);
    const got = comboValue(input);
    return norm(got) === norm(want) ? { ok: true, value: got } : { ok: false, why: `read back "${got}", wanted "${want}"` };
  }

  function fillSelect(sel, answer) {
    const opts = [...sel.options];
    const i = pickOption(opts.map((o) => o.text), answer);
    if (i < 0) return { ok: false, why: "no matching option" };
    setValue(sel, opts[i].value);
    const got = sel.selectedOptions[0]?.text;
    return got === opts[i].text ? { ok: true, value: got } : { ok: false, why: `read back "${got}"` };
  }

  async function fillChoices(els, answer, isButton) {
    const labels = els.map((e) => (isButton ? text(e) : choiceLabel(e)));
    const i = pickOption(labels, answer);
    if (i < 0) return { ok: false, why: "no matching choice" };
    if (isButton ? !pressed(els[i]) : !els[i].checked) els[i].click();
    await sleep(50);
    const ok = isButton ? pressed(els[i]) : els[i].checked;
    return ok ? { ok: true, value: labels[i] } : { ok: false, why: "choice did not stick" };
  }
  const pressed = (b) => b.getAttribute("aria-pressed") === "true" || /active|selected/i.test(b.className);

  function fillFile(input, file) {
    if (!file) return { ok: false, why: "no resume file" };
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return input.files[0]?.name === file.name ? { ok: true, value: file.name } : { ok: false, why: "upload did not stick" };
  }

  /**
   * Fill every field the app has an answer for; read every choice back. Returns what was filled and
   * what is left for the user. `file` is the resume as a File.
   */
  async function fill(app, file, root = document) {
    const filled = [];
    const left = [];
    const note = (q, r, el) => (r.ok ? filled.push({ q, value: r.value }) : (r.why !== "skip" || required(el, q)) && left.push({ q, why: r.why === "skip" ? "yours to answer" : r.why }));

    // Resume first: Lever parses it and overwrites name and email, so the answers go in after.
    for (const el of root.querySelectorAll("input[type='file']")) {
      const q = questionText(el);
      const key = keyFor(q);
      if (key === "resume") {
        note(q, fillFile(el, file), el);
        await sleep(1500);
      } else note(q, { ok: false, why: "skip" }, el);
    }

    const typed = []; // text fields filled, guarded against a late resume parse below
    const groups = new Map(); // radio/checkbox/yes-no button groups, one question each
    for (const el of root.querySelectorAll("input, select, textarea, button[type='button']")) {
      if (el.type === "file" || skipEl(el)) continue;
      if (el.tagName === "BUTTON") {
        const g = el.parentElement;
        if (g && [...g.querySelectorAll(":scope > button")].every((b) => /^(yes|no)$/i.test(text(b)))) groups.set(g, [...g.querySelectorAll(":scope > button")]);
        continue;
      }
      if (el.type === "radio" || el.type === "checkbox") {
        const g = el.name ? `n:${el.name}` : el.closest("fieldset, [role='group'], [role='radiogroup']") || el;
        groups.set(g, [...(groups.get(g) || []), el]);
        continue;
      }
      const q = questionText(el);
      const answer = answerFor(app, keyFor(q));
      if (answer == null) {
        note(q, { ok: false, why: "skip" }, el);
        continue;
      }
      if (el.getAttribute("role") === "combobox") note(q, await fillCombo(el, answer), el);
      else if (el.tagName === "SELECT") note(q, fillSelect(el, answer), el);
      else {
        setValue(el, answer);
        typed.push([el, q, answer]);
        el.dispatchEvent(new Event("blur", { bubbles: true }));
        note(q, el.value === answer ? { ok: true, value: answer } : { ok: false, why: "value did not stick" }, el);
      }
    }

    for (const [g, els] of groups) {
      const isButton = els[0].tagName === "BUTTON";
      // A lone checkbox is a consent or agreement: its own label is the question.
      const q = els.length === 1 && els[0].type === "checkbox" ? choiceLabel(els[0]) : questionText(isButton ? g : els[0]);
      const answer = answerFor(app, keyFor(q));
      if (answer == null) note(q, { ok: false, why: "skip" }, els[0]);
      else note(q, await fillChoices(els, answer, isButton), els[0]);
    }
    // A slow resume parser (Lever) can rewrite fields after this returns: for 20 s put the approved
    // answer back in any field that changed, unless the user has clicked into it.
    const touched = new Set();
    for (const [el] of typed) el.addEventListener("focus", () => touched.add(el), { once: true });
    const watch = setInterval(() => {
      for (const [el, , answer] of typed) if (el.value !== answer && !touched.has(el)) setValue(el, answer);
    }, 250);
    setTimeout(() => clearInterval(watch), 20000);
    return { filled, left };
  }

  // ---- email code (Greenhouse asks for one after Submit) ----

  const CODE_FIELD = /security code|verification code|one time|otp|enter (the )?code/;

  /** The code field(s) on the page: one input, or a row of one-character boxes. */
  function codeInputs(root = document) {
    const ins = [...root.querySelectorAll("input")].filter((el) => !skipEl(el) && el.type !== "file" && CODE_FIELD.test(norm(questionText(el) + " " + (el.name || "") + " " + (el.id || ""))));
    return ins;
  }

  function fillCode(code, root = document) {
    const ins = codeInputs(root);
    if (!ins.length) return false;
    if (ins.length > 1 && ins.every((i) => i.maxLength === 1)) ins.forEach((el, i) => setValue(el, code[i] || ""));
    else setValue(ins[0], code);
    return true;
  }

  /** The code in a verification email: the first 4-10 character token with a digit after the word "code". */
  function extractCode(body) {
    const at = body.toLowerCase().indexOf("code");
    return at < 0 ? null : body.slice(at).match(/\b(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{4,10}\b/)?.[0] ?? null;
  }

  // ---- matching pages to applications ----

  /** The job id in an apply link: Lever/Ashby UUID, or the Greenhouse numeric id. */
  function idOf(url) {
    const m = url.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i) || url.match(/(?:jobs\/|gh_jid=|token=)(\d{5,})/);
    return m ? (m[1] || m[0]).toLowerCase() : null;
  }
  // The whole id, not a substring: job 8351170 must not match job 8351170123.
  const hasId = (href, applyUrl) => {
    const id = applyUrl && idOf(applyUrl);
    return !!id && new RegExp(`(^|[^0-9a-z])${id}([^0-9a-z]|$)`).test((href || "").toLowerCase());
  };
  const appForUrl = (apps, href) => apps.find((a) => hasId(href, a.applyUrl));
  /** An open tab already showing this job, so "Open" focuses it instead of opening a duplicate. */
  const findTab = (tabs, applyUrl) => tabs.find((t) => hasId(t.url, applyUrl));

  globalThis.NH = { questionText, fill, fillCode, codeInputs, extractCode, idOf, appForUrl, findTab, pickOption, keyFor, answerFor, CODE_FIELD };
})();
