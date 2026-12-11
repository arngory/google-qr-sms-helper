importScripts("qr-core.js");

const IPAD_MINI_UA = "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const CLIENT_HINT_HEADERS = [
  "Sec-CH-UA",
  "Sec-CH-UA-Mobile",
  "Sec-CH-UA-Platform",
  "Sec-CH-UA-Platform-Version",
  "Sec-CH-UA-Model",
  "Sec-CH-UA-Full-Version",
  "Sec-CH-UA-Full-Version-List",
  "Sec-CH-UA-Arch",
  "Sec-CH-UA-Bitness",
  "Sec-CH-UA-WoW64",
  "Sec-CH-UA-Form-Factors"
];

const RULE_IDS = [1, 2];
const CONSOLE_URL = "https://console.cloud.google.com/";
let memSpoofEnabled = false;

function buildRules() {
  const removeClientHints = CLIENT_HINT_HEADERS.map((header) => ({ header, operation: "remove" }));
  return [
    {
      // Rule 1, while a run is active: cover all of accounts.google.com, including /shorturl,
      // /v3/signin/*, /uplevelingstep/* and the /_/IdvUplevelingUi/data/batchexecute call that
      // submits the 6-digit code.
      id: 1,
      priority: 1,
      action: {
        type: "modifyHeaders",
        requestHeaders: [
          { header: "User-Agent", operation: "set", value: IPAD_MINI_UA },
          ...removeClientHints
        ]
      },
      condition: {
        urlFilter: "||accounts.google.com/*",
        resourceTypes: ["main_frame", "sub_frame", "xmlhttprequest", "other"]
      }
    },
    {
      // Rule 2, higher priority: the /devicephoneverification/* calls stand in for a phone
      // scanning the code, so they use an iPhone UA.
      id: 2,
      priority: 10,
      action: {
        type: "modifyHeaders",
        requestHeaders: [
          { header: "User-Agent", operation: "set", value: IPHONE_UA },
          ...removeClientHints
        ]
      },
      condition: {
        urlFilter: "||accounts.google.com/devicephoneverification/*",
        resourceTypes: ["main_frame", "sub_frame", "xmlhttprequest", "other"]
      }
    }
  ];
}

// ---------------------------------------------------------------------------
// UA spoofing: off unless a run needs it
// ---------------------------------------------------------------------------
async function readSavedSpoofState() {
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    const res = await chrome.storage.local.get("spoofEnabled");
    return Boolean(res && res.spoofEnabled);
  }
  return memSpoofEnabled;
}

let spoofQueue = Promise.resolve();

function enqueueSpoofOp(task) {
  const next = spoofQueue.then(task, task);
  spoofQueue = next.catch(() => {});
  return next;
}

async function applySpoofImmediate(enabled) {
  const next = Boolean(enabled);
  memSpoofEnabled = next;
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({ spoofEnabled: next });
  }
  try {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: RULE_IDS,
      addRules: next ? buildRules() : []
    });
  } catch (e) {
    // The header rules are the premise of the whole flow; a failure here must not stay silent.
    console.error("[qr-helper] could not install the request header rules; UA spoofing may be inactive:", e);
    throw e;
  }
  return next;
}

function applySpoof(enabled) {
  return enqueueSpoofOp(() => applySpoofImmediate(enabled));
}

function restoreSpoofState() {
  return enqueueSpoofOp(async () => {
    try {
      await applySpoofImmediate(await readSavedSpoofState());
    } catch (e) {
      console.error("[qr-helper] could not restore the UA spoofing state:", e);
    }
  });
}

// ---------------------------------------------------------------------------
// Access to the Cloud Shell frame
//
// The Verify prompt is rendered inside a cross-origin https://shell.cloud.google.com frame, so
// reaching it needs access to that host. It is an optional permission: a default install asks for
// nothing beyond the two Google hosts, and the content script is registered only once the user
// grants it from the popup. Revoking it unregisters the script again.
// ---------------------------------------------------------------------------
const SHELL_ORIGIN = "https://shell.cloud.google.com/*";
const SHELL_SCRIPT_ID = "cloud-shell-frame";
const SHELL_SCRIPT_FILES = ["diag.js", "qr-core.js", "content.js"];

async function hasShellAccess() {
  try {
    if (typeof chrome === "undefined" || !chrome.permissions) return false;
    return Boolean(await chrome.permissions.contains({ origins: [SHELL_ORIGIN] }));
  } catch (e) {
    return false;
  }
}

async function syncShellScript() {
  const granted = await hasShellAccess();
  try {
    if (typeof chrome === "undefined" || !chrome.scripting || !chrome.scripting.getRegisteredContentScripts) {
      return granted;
    }
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [SHELL_SCRIPT_ID] });
    const registered = Boolean(existing && existing.length);
    if (granted && !registered) {
      await chrome.scripting.registerContentScripts([{
        id: SHELL_SCRIPT_ID,
        matches: [SHELL_ORIGIN],
        allFrames: true,
        js: SHELL_SCRIPT_FILES,
        runAt: "document_idle",
        persistAcrossSessions: true
      }]);
    } else if (!granted && registered) {
      await chrome.scripting.unregisterContentScripts({ ids: [SHELL_SCRIPT_ID] });
    }
  } catch (e) {
    console.error("[qr-helper] could not sync the Cloud Shell frame script:", e);
  }
  return granted;
}

if (typeof chrome !== "undefined" && chrome.permissions && chrome.permissions.onAdded) {
  chrome.permissions.onAdded.addListener(() => { syncShellScript(); });
  chrome.permissions.onRemoved.addListener(() => { syncShellScript(); });
}

chrome.runtime.onInstalled.addListener(() => { restoreSpoofState(); syncShellScript(); });
chrome.runtime.onStartup.addListener(() => { restoreSpoofState(); syncShellScript(); });
restoreSpoofState();
syncShellScript();

// ---------------------------------------------------------------------------
// Guided run state
//
// The service worker is recycled freely, so the state lives in session storage and is read back
// on demand rather than kept only in memory. Content scripts report where they are; the popup
// turns that into a checklist. Nothing here drives the page by itself: the content script decides
// what to do once it knows a run is armed.
// ---------------------------------------------------------------------------
const FLOW_DEFAULT = { armed: false, stage: "idle", detail: "", updatedAt: 0 };

async function readFlow() {
  if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.session) return { ...FLOW_DEFAULT };
  const res = await chrome.storage.session.get("flow");
  return { ...FLOW_DEFAULT, ...(res && res.flow) };
}

async function writeFlow(patch) {
  const flow = { ...(await readFlow()), ...patch, updatedAt: Date.now() };
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.session) {
    await chrome.storage.session.set({ flow });
  }
  return flow;
}

// The automated part ends at the method-selection page: the phone number and the code are the
// user's to enter, so the run disarms itself there rather than touching those pages.
const TERMINAL_STAGES = ["selection", "no_verify", "error"];

async function reportStage(stage, detail) {
  const flow = await readFlow();
  const patch = { stage, detail: detail || "" };
  if (flow.armed && TERMINAL_STAGES.includes(stage)) patch.armed = false;
  return writeFlow(patch);
}

// Arming is all this does. A Gemini Code Assist sign-in hands you the verification page itself,
// so opening Cloud Console unasked was noise; it is a separate button now for the accounts that
// still need Cloud Shell to trigger a check.
async function startFlow() {
  await writeFlow({ armed: true, stage: "idle", detail: "" });
  return readFlow();
}

async function openConsole() {
  await chrome.tabs.create({ url: CONSOLE_URL });
  return writeFlow({ stage: "console_open", detail: "" });
}

async function stopFlow() {
  return writeFlow({ armed: false, stage: "idle", detail: "" });
}

// ---------------------------------------------------------------------------
// Diagnostics
//
// This flow cannot be reproduced without a real Google account, so when a step fails on someone
// else's machine the only way to fix the logic is to see what their page actually offered.
// Recording is opt-in, bounded, and the content script redacts each entry before sending it.
// ---------------------------------------------------------------------------
const MAX_DIAG_EVENTS = 300;

async function readDiagEnabled() {
  if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return false;
  const res = await chrome.storage.local.get("diagEnabled");
  return Boolean(res && res.diagEnabled);
}

async function readDiagEvents() {
  if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.session) return [];
  const res = await chrome.storage.session.get("diagEvents");
  return (res && res.diagEvents) || [];
}

async function writeDiagEvents(events) {
  if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.session) return;
  await chrome.storage.session.set({ diagEvents: events.slice(-MAX_DIAG_EVENTS) });
}

async function setDiagEnabled(enabled) {
  const next = Boolean(enabled);
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
    await chrome.storage.local.set({ diagEnabled: next });
  }
  if (!next) await writeDiagEvents([]);
  return next;
}

// Entries arrive one at a time and are appended in order, oldest dropped first.
let diagQueue = Promise.resolve();
function appendDiagEvent(entry) {
  diagQueue = diagQueue.then(async () => {
    if (!(await readDiagEnabled())) return;
    const events = await readDiagEvents();
    events.push(entry);
    await writeDiagEvents(events);
  }).catch(() => {});
  return diagQueue;
}

async function buildDiagReport() {
  const [events, flow, spoofEnabled] = await Promise.all([readDiagEvents(), readFlow(), readSavedSpoofState()]);
  const manifest = (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest)
    ? chrome.runtime.getManifest()
    : { version: "unknown" };
  return {
    extensionVersion: manifest.version,
    generatedAt: new Date().toISOString(),
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
    flow,
    spoofEnabled,
    eventCount: events.length,
    events
  };
}

// ---------------------------------------------------------------------------
// Short links are cross-origin, so the service worker expands them when the page cannot
// ---------------------------------------------------------------------------
let STAGE = "init";
let busy = false;

async function resolveQrUrl(url) {
  await applySpoof(true);
  const shortUrl = QRCore.normalizeQrUrl(url);
  if (!shortUrl || new URL(shortUrl).hostname !== "g.co") throw new Error("not a valid g.co verification short link");
  const response = await QRCore.fetchText(shortUrl, { credentials: "include" }, "expand g.co short link");
  // fetch follows redirects, so the final page need not still contain a begin link.
  const finalUrl = QRCore.normalizeQrUrl(response.url);
  if (finalUrl && finalUrl.startsWith("https://accounts.google.com/")) return finalUrl;
  const pageUrl = QRCore.findQrUrl(response.text);
  if (pageUrl && pageUrl.startsWith("https://accounts.google.com/")) return pageUrl;
  throw new Error("the g.co short link did not lead to a Google verification address; refresh the QR code and retry");
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;

  if (msg.action === "setSpoof") {
    applySpoof(Boolean(msg.enabled))
      .then((spoofEnabled) => sendResponse({ ok: true, spoofEnabled }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "getState") {
    Promise.all([readSavedSpoofState(), readFlow(), readDiagEnabled(), readDiagEvents(), hasShellAccess()])
      .then(([spoofEnabled, flow, diagEnabled, events, shellAccess]) =>
        sendResponse({ ok: true, spoofEnabled, flow, diagEnabled, diagCount: events.length, shellAccess }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  // The popup asks for the permission itself (it needs a user gesture) and then has the worker
  // register or unregister the frame script to match.
  if (msg.action === "syncShellAccess") {
    syncShellScript()
      .then((shellAccess) => sendResponse({ ok: true, shellAccess }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "setDiag") {
    setDiagEnabled(msg.enabled)
      .then((diagEnabled) => sendResponse({ ok: true, diagEnabled }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "diagEvent") {
    appendDiagEvent(msg.entry)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.action === "getDiagReport") {
    buildDiagReport()
      .then((report) => sendResponse({ ok: true, report }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "clearDiag") {
    writeDiagEvents([])
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "openConsole") {
    openConsole()
      .then((flow) => sendResponse({ ok: true, flow }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "startFlow" || msg.action === "stopFlow") {
    (msg.action === "startFlow" ? startFlow() : stopFlow())
      .then((flow) => sendResponse({ ok: true, flow }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "reportStage") {
    reportStage(msg.stage, msg.detail)
      .then((flow) => sendResponse({ ok: true, flow }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "resolveQrUrl") {
    resolveQrUrl(msg.url)
      .then((url) => sendResponse({ ok: true, url }))
      .catch((e) => sendResponse({ ok: false, error: (e && e.message) || String(e) }));
    return true;
  }

  if (msg.action === "downgradeQr") {
    if (busy) {
      sendResponse({ ok: false, error: "a downgrade is already running; give it a few seconds", stage: STAGE });
      return;
    }
    busy = true;
    (async () => {
      try {
        await applySpoof(true);
        let url = msg.qrUrl;
        if (!url.startsWith("https://accounts.google.com/")) {
          url = await resolveQrUrl(url);
        }
        sendResponse(await QRCore.downgrade(url, (s) => { STAGE = s; }, { tlFromPage: msg.tlFromPage }));
      } catch (e) {
        await applySpoof(false).catch(() => {});
        sendResponse({ ok: false, error: (e && e.message) || String(e), stage: STAGE, detail: e && e.detail });
      } finally {
        busy = false;
      }
    })();
    return true;
  }
});
