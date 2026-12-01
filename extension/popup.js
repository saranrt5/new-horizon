const $ = (id) => document.getElementById(id);
const keys = ["appUrl", "password", "clientId"];

chrome.storage.local.get(keys).then((s) => keys.forEach((k) => ($(k).value = s[k] || "")));
$("save").onclick = async () => {
  await chrome.storage.local.set(Object.fromEntries(keys.map((k) => [k, $(k).value.trim()])));
  load();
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
