const $ = (id) => document.getElementById(id);
const keys = ["appUrl", "password", "clientId", "mailbox"];

chrome.storage.local.get(keys).then((s) => keys.forEach((k) => ($(k).value = s[k] || "")));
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
      return li;
    }),
  );
}
load();
checkMail();

// Matches employer receipt emails to submitted applications each time the popup opens.
async function checkMail() {
  const r = await chrome.runtime.sendMessage({ type: "confirmations" });
  if (r.skipped) return ($("mail").textContent = "Receipt check is off: set the mailbox and Google client id.");
  if (r.error) return ($("mail").textContent = "Receipt check failed: " + r.error);
  const late = r.overdue.map((o) => o.company).join(", ");
  $("mail").textContent = `${r.confirmed.length} receipt${r.confirmed.length === 1 ? "" : "s"} matched.` + (late ? ` No receipt after 48 hours: ${late}.` : "");
}
