const $ = (id) => document.getElementById(id);
$("redirect").textContent = chrome.identity.getRedirectURL();
const keys = ["appUrl", "password", "clientId", "mailbox"];

chrome.storage.local.get(NH_DEFAULTS).then((s) => {
  keys.forEach((k) => ($(k).value = s[k] || ""));
  if (!s.password || !s.mailbox) $("settings").open = true;
});
$("save").onclick = async () => {
  await chrome.storage.local.set(Object.fromEntries(keys.map((k) => [k, $(k).value.trim()])));
  load();
  checkMail();
};

async function load() {
  const { apps, error } = await chrome.runtime.sendMessage({ type: "apps" });
  $("err").textContent = error || (apps?.length ? "" : "Nothing approved yet, or settings are empty.");
  $("list").replaceChildren(
    ...(apps || []).map((a) => {
      const li = document.createElement("li");
      const b = Object.assign(document.createElement("button"), { textContent: "Open", disabled: !a.applyUrl });
      // Focus the tab already showing this job instead of opening a duplicate.
      b.onclick = async () => {
        const tab = NH.findTab(await chrome.tabs.query({}), a.applyUrl);
        if (tab) {
          await chrome.tabs.update(tab.id, { active: true });
          await chrome.windows.update(tab.windowId, { focused: true });
        } else await chrome.tabs.create({ url: a.applyUrl });
      };
      li.append(`${a.company}: ${a.title} `, b);
      if (a.resume?.pdfSha256 && !a.handedToMuse && !a.filingAttempted) {
        const authorize = Object.assign(document.createElement("button"), {textContent: "Authorize filing"});
        const status = document.createElement("div");
        authorize.onclick = async () => {
          const tab = NH.findTab(await chrome.tabs.query({active:true, currentWindow:true}), a.applyUrl);
          if (!tab) { status.textContent = "Open this employer form first."; return; }
          if (!confirm(`File ${a.title} at ${a.company} with ${a.resume.fileName}?\nApproved SHA-256: ${a.resume.pdfSha256}`)) return;
          authorize.disabled = true;
          try {
            const result = await chrome.tabs.sendMessage(tab.id, {type:"authorizeFiling", applicationId:a.applicationId, hash:a.resume.pdfSha256}, {frameId:0});
            status.textContent = result?.message || result?.error || "Check the employer receipt before continuing.";
          } catch { status.textContent = "Check the form and employer receipt. A completed filing will not be retried."; }
        };
        li.append(authorize, status);
      }
      return li;
    }),
  );
}
load();
checkMail();

// Matches employer receipt emails to submitted applications each time the popup opens.
async function checkMail() {
  const r = await chrome.runtime.sendMessage({ type: "confirmations" });
  const {lastReceiptMatch, mailbox, appUrl} = await chrome.storage.local.get(["lastReceiptMatch", "mailbox", "appUrl"]);
  $("lastMatch").textContent = lastReceiptMatch && lastReceiptMatch.mailbox === mailbox && lastReceiptMatch.appUrl === appUrl
    ? `Last matched: ${lastReceiptMatch.employers.join(", ")} · ${new Date(lastReceiptMatch.at).toLocaleString()}` : "";
  if (r.skipped) return ($("mail").textContent = "Enter your New Horizon password and job-search Gmail address in Settings, then save to connect.");
  if (r.error) return ($("mail").textContent = "Receipt check failed: " + r.error);
  const late = r.overdue.map((o) => o.company).join(", ");
  $("mail").textContent = `${r.confirmed.length} receipt${r.confirmed.length === 1 ? "" : "s"} matched.` + (late ? ` No receipt after 48 hours: ${late}.` : "");
}
