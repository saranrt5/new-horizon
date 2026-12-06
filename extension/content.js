// Runs on Greenhouse, Lever and Ashby pages. Fills once when the page is an approved application,
// shows what is left for the user, and fills the emailed code when the code field appears.
(async () => {
  const { apps } = await chrome.runtime.sendMessage({ type: "apps" });
  const app = apps && NH.appForUrl(apps, location.href);
  if (!app) return;

  // Forms render late (React); wait for the first field.
  for (let t = 0; t < 15000 && !document.querySelector("form input:not([type='hidden']), input[type='file']"); t += 250) await new Promise((r) => setTimeout(r, 250));

  if (!document.querySelector("input:not([type='hidden'])")) return; // job description page, no form

  const r = await chrome.runtime.sendMessage({ type: "resume", url: app.resume?.pdfUrl });
  const file = r?.b64 ? new File([Uint8Array.from(atob(r.b64), (c) => c.charCodeAt(0))], app.resume.fileName, { type: "application/pdf" }) : null;
  const { filled, left } = await NH.fill(app, file);
  panel(`Filled ${filled.length} fields for ${app.company}.`, left.map((l) => `${l.q || "(unlabelled)"}: ${l.why}`));

  let attempted = false;
  const acknowledgement = () => [...document.querySelectorAll("h1,h2,[role=status],[role=alert]")].some(el =>
    el.id !== "nh-panel" && el.getClientRects().length && /^(application (submitted|received)( successfully)?|thank you for applying|thanks for applying)[.!]?$/i.test(el.innerText.trim()));

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.type !== "authorizeFiling" || sender.url !== chrome.runtime.getURL("popup.html")) return;
    const submit = async () => {
      if (attempted || msg.applicationId !== app.applicationId || msg.hash !== app.resume?.pdfSha256 || left.length || acknowledgement())
        throw Error("Filing is unavailable. Review the form and its status.");
      const before = await NH.inspectFiling(app);
      attempted = true;
      const claimed = await chrome.runtime.sendMessage({type:"filing", action:"claim", applicationId: app.applicationId, resumeId: app.resume.id, hash:before.hash, url: app.applyUrl});
      if (!claimed?.claim) throw Error(claimed?.error || "Filing could not be authorized.");
      const after = await NH.inspectFiling(app);
      if (after.button !== before.button || after.file !== before.file || acknowledgement()) throw Error("Form changed. Verify the application before continuing.");
      after.button.click();
      for (let i=0; i<40; i++) {
        await new Promise(r => setTimeout(r,250));
        if (acknowledgement() && !after.button.getClientRects().length) {
          const result = await chrome.runtime.sendMessage({type:"filing", action:"finish", applicationId:app.applicationId, claim:claimed.claim});
          if (result?.submitted) return "Employer acknowledged submission. Awaiting receipt.";
          break;
        }
      }
      return "Outcome uncertain. Check the employer receipt. Automatic retries are locked.";
    };
    submit().then(message => reply({message}), e => reply({error:e.message}));
    return true;
  });

  // Greenhouse shows a code field after Submit; fill it from the mailbox or from Muse, never press Submit again.
  let asked = false;
  new MutationObserver(async () => {
    if (asked || !NH.codeInputs().length) return;
    asked = true;
    panel("Looking for the emailed code…", []);
    const email = NH.answerFor(app, "contact.email");
    const res = await chrome.runtime.sendMessage({ type: "otp", email, since: Date.now() - 2 * 60_000, applicationId: app.applicationId });
    if (res?.code && NH.fillCode(res.code)) panel(`Code ${res.code} filled (read by ${res.from}). Press Submit when ready.`, []);
    else panel("Code not filled.", [res?.error || "No code email found; type it from your inbox."]);
  }).observe(document.body, { childList: true, subtree: true });

  function panel(title, lines) {
    let p = document.getElementById("nh-panel");
    if (!p) {
      p = document.createElement("div");
      p.id = "nh-panel";
      p.setAttribute("data-nh-skip", "");
      p.setAttribute("role", "status");
      p.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:360px;max-height:50vh;overflow:auto;background:#fff;color:#111;border:1px solid #888;border-radius:8px;padding:12px;font:13px/1.4 system-ui;box-shadow:0 4px 16px #0003";
      document.body.append(p);
    }
    p.replaceChildren();
    const h = document.createElement("strong");
    h.textContent = title;
    p.append(h);
    if (lines.length) {
      const s = document.createElement("div");
      s.textContent = "Yours to check:";
      const ul = document.createElement("ul");
      ul.style.cssText = "margin:4px 0 0;padding-left:18px";
      for (const l of lines) ul.append(Object.assign(document.createElement("li"), { textContent: l }));
      p.append(s, ul);
    }
    p.append(Object.assign(document.createElement("div"), { textContent: "Submit is yours.", style: "margin-top:6px;color:#555" }));
  }
})();
