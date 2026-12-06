// Filing supports ordinary, single-step forms whose fields can all be verified.
(() => {
  function jobKey(raw) {
    let u;
    try { u = new URL(raw); } catch { return null; }
    if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
    const gh = ["boards.greenhouse.io", "job-boards.greenhouse.io"].includes(u.hostname);
    const pattern = gh ? /^\/([^/]+)\/jobs\/(\d+)\/?$/ :
      ["jobs.lever.co", "jobs.ashbyhq.com"].includes(u.hostname) ? /^\/([^/]+)\/([a-f0-9-]{36})(?:\/apply|\/application)?\/?$/i : null;
    const match = pattern && u.pathname.match(pattern);
    return match ? [gh ? "greenhouse" : u.hostname, match[1], match[2]].join("/").toLowerCase() : null;
  }

  async function inspect(app) {
    const key = jobKey(app.applyUrl);
    if (!key || key !== jobKey(location.href) || window.top !== window.self) throw Error("Open the approved employer form in its own tab.");
    if (app.handedToMuse || app.filingAttempted || app.resume?.status !== "approved") throw Error("Check the current application status.");
    if (document.querySelector('iframe, [data-sitekey], [class*="captcha" i], [id*="captcha" i], [name*="captcha" i], [class*="turnstile" i]'))
      throw Error("This form needs a human check.");
    const candidates = [...document.querySelectorAll('button,input[type="submit"]')].filter(b =>
      b.form && b.getClientRects().length && !b.disabled && /^(submit application|submit my application|submit)$/i.test((b.innerText || b.value || "").trim()));
    if (candidates.length !== 1) throw Error("A single final Submit control could not be verified.");
    const button = candidates[0], form = button.form;
    const dest = button.getAttribute("formaction") || form.getAttribute("action");
    if (dest && new URL(dest, location.href).origin !== location.origin) throw Error("Form destination needs review.");
    if (/\b(agree|consent|certif(?:y|ication)|attest|acknowledge|terms of|by (?:clicking|submitting)|verification code|captcha)\b/i.test(form.innerText))
      throw Error("Review the consent or verification on this form.");
    if (!form.checkValidity() || form.querySelector('[aria-invalid="true"],[role="combobox"],[role="radio"],[role="checkbox"],[contenteditable="true"],[aria-pressed], button[type="button"]'))
      throw Error("Review unanswered questions or custom controls.");
    const files = [...form.elements].filter(e => e.type === "file");
    if (files.length !== 1 || files[0].files.length !== 1 || NH.keyFor(NH.questionText(files[0])) !== "resume") throw Error("Verify the attached résumé.");
    const file = files[0].files[0];
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))].map(v => v.toString(16).padStart(2,"0")).join("");
    if (hash !== app.resume.pdfSha256) throw Error("The attached PDF differs from the approved PDF.");
    for (const e of form.elements) {
      if (["submit","hidden","file","fieldset"].includes(e.type) || e.disabled) continue;
      const answer = NH.answerFor(app, NH.keyFor(NH.questionText(e)));
      if (!answer || ["checkbox","radio","button"].includes(e.type)) throw Error("An answer needs your review.");
      if (e.tagName === "SELECT") {
        if (NH.pickOption([...e.options].map(o => o.text), answer) !== e.selectedIndex) throw Error("Review a selected answer.");
      } else if (e.value !== answer) throw Error("An answer differs from the approved answer.");
    }
    return {button, file, hash};
  }
  Object.assign(NH, {jobKey, inspectFiling: inspect});
})();
