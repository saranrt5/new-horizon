// Talks to the app and Gmail for the content script and popup (content scripts can't fetch cross-site).
importScripts("nh.js", "defaults.js");

const settings = () => chrome.storage.local.get(NH_DEFAULTS);

async function apps() {
  const { appUrl, password } = await settings();
  if (!appUrl || !password) return [];
  const res = await fetch(new URL("/api/apply", appUrl), { headers: { authorization: "Basic " + btoa("user:" + password) } });
  if (!res.ok) throw new Error(`app answered ${res.status}`);
  return (await res.json()).applications;
}

async function resume(url) {
  if (!url) return {};
  const res = await fetch(url);
  if (!res.ok) throw new Error(`resume download ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { b64: btoa(s) };
}

// Gmail, read-only, only the mailbox typed on the form. Off until a Google OAuth client id is saved.
async function gmailToken(email, interactive) {
  const { clientId } = await settings();
  if (!clientId) throw new Error("Mailbox reading is not set up (no Google client id in the extension).");
  const { tok } = await chrome.storage.session.get("tok");
  if (tok && tok.email === email && tok.exp > Date.now()) return tok.token;
  const state = crypto.randomUUID();
  const redirect = chrome.identity.getRedirectURL();
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.search = new URLSearchParams({
    client_id: clientId,
    response_type: "token",
    redirect_uri: redirect,
    state,
    scope: "https://www.googleapis.com/auth/gmail.readonly",
    login_hint: email,
    ...(interactive ? {} : { prompt: "none" }),
  });
  const response = new URL(await chrome.identity.launchWebAuthFlow({ url: auth.href, interactive }));
  const back = new URLSearchParams(response.hash.slice(1));
  response.hash = "";
  if (response.href !== redirect || back.get("state") !== state) throw new Error("Google sign-in could not be verified. Reconnect your mailbox.");
  if (back.get("error")) throw new Error("Google did not authorize read-only Gmail access.");

  const token = back.get("access_token");
  if (!token) throw new Error("Google sign-in did not return a token.");
  await chrome.storage.session.set({ tok: { email, token, exp: Date.now() + (Number(back.get("expires_in")) - 60) * 1000 } });
  return token;
}

const gmail = (token, path) =>
  fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, { headers: { authorization: "Bearer " + token } }).then((r) => {
    if (!r.ok) throw new Error(`Gmail answered ${r.status}`);
    return r.json();
  });

function bodyText(part) {
  if (part.parts) return part.parts.map(bodyText).join("\n");
  if (!part.body?.data) return "";
  const s = atob(part.body.data.replace(/-/g, "+").replace(/_/g, "/"));
  return part.mimeType === "text/html" ? s.replace(/<[^>]+>/g, " ") : s;
}

// Silent sign-in first, the Google window only if needed; refuses a different mailbox.
async function mailToken(email, interactive = true) {
  let token;
  try {
    token = await gmailToken(email, false);
  } catch (e) {
    if (!interactive) throw e;
    token = await gmailToken(email, true);
  }
  const me = await gmail(token, "profile");
  if (me.emailAddress.toLowerCase() !== email.toLowerCase()) {
    await chrome.storage.session.remove("tok");
    throw new Error(`Signed in as ${me.emailAddress}, but expected ${email}.`);
  }
  return token;
}

async function otp(email, since) {
  const token = await mailToken(email);
  for (let tries = 0; tries < 36; tries++) {
    const list = await gmail(token, "messages?maxResults=5&q=" + encodeURIComponent("code newer_than:1h"));
    for (const { id } of list.messages || []) {
      const m = await gmail(token, `messages/${id}?format=full`);
      if (Number(m.internalDate) < since) continue;
      const code = NH.extractCode(bodyText(m.payload));
      if (code) return { code };
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  return { error: "No code email arrived in 3 minutes." };
}

// Backup reader: asks the app for a code; Muse (which reads the same mail) posts it, and it shows up in the feed.
async function museCode(applicationId) {
  const { appUrl, password } = await settings();
  if (!appUrl || !applicationId) throw new Error("App not set up, so Muse can't be asked.");
  const res = await fetch(new URL("/api/apply/code", appUrl), {
    method: "POST",
    headers: { authorization: "Basic " + btoa("user:" + password), "content-type": "application/json" },
    body: JSON.stringify({ applicationId }),
  });
  if (!res.ok) throw new Error(`app answered ${res.status}`);
  for (let tries = 0; tries < 36; tries++) {
    await new Promise((r) => setTimeout(r, 5000));
    const code = (await apps()).find((a) => a.applicationId === applicationId)?.emailCode;
    if (code) return { code, from: "Muse" };
  }
  throw new Error("Muse posted no code in 3 minutes.");
}

// Two readers for the emailed code, the first one wins.
async function anyCode(email, since, applicationId) {
  const own = otp(email, since).then((r) => (r.code ? { code: r.code, from: email } : Promise.reject(new Error(r.error))));
  try {
    return await Promise.any([own, museCode(applicationId)]);
  } catch (e) {
    return { error: e.errors.map((x) => x.message).join(" ") };
  }
}

// Reads receipt-email headers (read-only) since the oldest unconfirmed submission; the app matches and records them.
async function confirmations(interactive = true) {
  const { appUrl, password, mailbox, clientId } = await settings();
  if (!appUrl || !password || !mailbox || !clientId) return { skipped: true };
  const api = (init = {}) =>
    fetch(new URL("/api/tracking", appUrl), { ...init, headers: { authorization: "Basic " + btoa("user:" + password), "content-type": "application/json" } }).then((r) => {
      if (!r.ok) throw new Error(`app answered ${r.status}`);
      return r.json();
    });
  const { pending } = await api();
  if (!pending.length) return { confirmed: [], overdue: [] };
  const since = Math.min(...pending.map((p) => Date.parse(p.submittedAt))) - 10 * 60 * 1000;
  const token = await mailToken(mailbox, interactive);
  const q = encodeURIComponent(`after:${Math.floor(since / 1000)} {apply applying application applied}`);
  const ids = [];
  let page = "";
  do {
    const list = await gmail(token, `messages?maxResults=100&q=${q}${page && "&pageToken=" + page}`);
    ids.push(...(list.messages || []).map((m) => m.id));
    page = list.nextPageToken || "";
  } while (page && ids.length < 500);
  const mails = [];
  for (let i = 0; i < ids.length; i += 10) {
    // 10 at a time stays under Gmail's per-user rate limit.
    const batch = await Promise.all(ids.slice(i, i + 10).map((id) => gmail(token, `messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)));
    for (const m of batch) {
      const h = (n) => m.payload.headers.find((x) => x.name.toLowerCase() === n)?.value || "";
      mails.push({ id: m.id, from: h("from"), subject: h("subject"), snippet: m.snippet || "", date: Number(m.internalDate) });
    }
  }
  const result = await api({ method: "POST", body: JSON.stringify({ mails }) });
  if (result.confirmed.length) {
    const confirmedIds = new Set(result.confirmed.map(m => m.applicationId));
    const employers = pending.filter(p => confirmedIds.has(p.applicationId)).map(p => p.company);
    await chrome.storage.local.set({ lastReceiptMatch: { mailbox, appUrl, employers, at: Date.now() } });
  }
  return result;
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === "checkReceipts") confirmations(false).catch(() => {});
});
chrome.runtime.onInstalled.addListener(() => chrome.alarms.create("checkReceipts", {periodInMinutes: 30}));
chrome.runtime.onStartup.addListener(() => chrome.alarms.create("checkReceipts", {periodInMinutes: 30}));

async function filing(msg) {
  const {appUrl, password} = await settings();
  const res = await fetch(new URL("/api/apply/filing", appUrl), {method:"POST",
    headers:{authorization:"Basic " + btoa("user:" + password), "content-type":"application/json"},
    body: JSON.stringify(msg)});
  if (!res.ok) throw Error("Filing unavailable. Check its status in New Horizon.");
  return res.json();
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  const run = { apps: () => apps().then((a) => ({ apps: a })), resume: () => resume(msg.url), otp: () => anyCode(msg.email, msg.since, msg.applicationId), confirmations, filing: () => filing(msg) }[msg.type];
  run?.().then(reply, (e) => reply({ error: String(e.message || e) }));
  return true;
});
