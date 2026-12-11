// Guided-run state machine: what the popup checklist is driven by.
// The important property is that the automation stops by itself at the method-selection page,
// because the phone number and the 6-digit code are the user's to enter.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const repo = path.resolve(__dirname, "..");
const source = (name) => fs.readFileSync(path.join(repo, name), "utf8");

function createBackground(extraChrome) {
  const local = {};
  const session = {};
  const createdTabs = [];
  let listener;

  const context = vm.createContext({
    URL, URLSearchParams, AbortController, setTimeout, clearTimeout, console,
    fetch: async () => ({ ok: true, status: 200, url: "https://accounts.google.com/", text: async () => "" })
  });
  vm.runInContext(source("qr-core.js"), context);
  context.importScripts = () => {};
  context.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: local[key] }),
        set: async (obj) => { Object.assign(local, obj); }
      },
      session: {
        get: async (key) => ({ [key]: session[key] }),
        set: async (obj) => { Object.assign(session, obj); }
      }
    },
    declarativeNetRequest: { updateDynamicRules: async () => {} },
    tabs: { create: async (opts) => { createdTabs.push(opts); return { id: createdTabs.length }; } },
    runtime: {
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener(fn) { listener = fn; } }
    }
  };
  Object.assign(context.chrome, extraChrome || {});
  vm.runInContext(source("background.js"), context);

  return {
    createdTabs,
    send: (msg) => new Promise((resolve) => listener(msg, {}, resolve)),
    flow: async () => (await new Promise((resolve) => listener({ action: "getState" }, {}, resolve))).flow
  };
}

test("a fresh install reports an idle, unarmed run", async () => {
  const bg = createBackground();
  const state = await bg.send({ action: "getState" });
  assert.equal(state.ok, true);
  assert.equal(state.flow.armed, false);
  assert.equal(state.flow.stage, "idle");
  assert.equal(bg.createdTabs.length, 0);
});

test("startFlow arms the run and opens nothing", async () => {
  // A Gemini Code Assist sign-in hands you the verification page itself; forcing a Cloud Console
  // tab on every run was noise. Cloud Shell is now an explicit choice.
  const bg = createBackground();
  const res = await bg.send({ action: "startFlow" });
  assert.equal(res.ok, true);
  assert.equal(res.flow.armed, true);
  assert.equal(res.flow.stage, "idle");
  assert.deepEqual(bg.createdTabs, []);
});

test("Cloud Console is opened only when asked for", async () => {
  const bg = createBackground();
  await bg.send({ action: "startFlow" });
  const res = await bg.send({ action: "openConsole" });
  assert.equal(res.ok, true);
  assert.equal(res.flow.stage, "console_open");
  assert.equal(res.flow.armed, true, "opening the console must not disturb the run");
  assert.deepEqual(bg.createdTabs.map((t) => t.url), ["https://console.cloud.google.com/"]);
});

test("intermediate stages advance the run without disarming it", async () => {
  const bg = createBackground();
  await bg.send({ action: "startFlow" });
  for (const stage of ["await_verify", "qr_page", "downgrading"]) {
    const res = await bg.send({ action: "reportStage", stage, detail: "RPC YDtwf" });
    assert.equal(res.flow.stage, stage);
    assert.equal(res.flow.armed, true, stage + " must not end the run");
  }
  assert.equal((await bg.flow()).detail, "RPC YDtwf");
});

test("reaching the selection page disarms the run: the phone number is the user's to enter", async () => {
  const bg = createBackground();
  await bg.send({ action: "startFlow" });
  const res = await bg.send({ action: "reportStage", stage: "selection" });
  assert.equal(res.flow.stage, "selection");
  assert.equal(res.flow.armed, false);
});

test("a failed or unnecessary verification also ends the run", async () => {
  for (const stage of ["error", "no_verify"]) {
    const bg = createBackground();
    await bg.send({ action: "startFlow" });
    const res = await bg.send({ action: "reportStage", stage, detail: "boom" });
    assert.equal(res.flow.armed, false, stage + " must end the run");
    assert.equal(res.flow.detail, "boom");
  }
});

test("stages reported outside a run are recorded but never arm one", async () => {
  const bg = createBackground();
  const res = await bg.send({ action: "reportStage", stage: "qr_page" });
  assert.equal(res.flow.stage, "qr_page");
  assert.equal(res.flow.armed, false);
});

test("stopFlow returns the run to idle", async () => {
  const bg = createBackground();
  await bg.send({ action: "startFlow" });
  const res = await bg.send({ action: "stopFlow" });
  assert.equal(res.flow.armed, false);
  assert.equal(res.flow.stage, "idle");
});

test("the run state survives a recycled service worker, because it lives in session storage", async () => {
  const bg = createBackground();
  await bg.send({ action: "startFlow" });
  await bg.send({ action: "reportStage", stage: "qr_page" });
  // getState re-reads storage rather than returning an in-memory copy
  const flow = await bg.flow();
  assert.equal(flow.stage, "qr_page");
  assert.equal(flow.armed, true);
  assert.ok(flow.updatedAt > 0);
});

test("every stage the background can report has popup text", () => {
  const en = JSON.parse(fs.readFileSync(path.join(repo, "_locales/en/messages.json"), "utf8"));
  const keys = ["stageIdle", "stageConsoleOpen", "stageAwaitVerify", "stageNoVerify", "stageNoChallenge",
    "stageQrPage", "stageDowngrading", "stageSelection", "stageError", "stageWaiting"];
  for (const key of keys) assert.ok(en[key] && en[key].message, "missing: " + key);
});

test("without the optional permission nothing is injected into the Cloud Shell frame", async () => {
  const bg = createBackground();
  const state = await bg.send({ action: "getState" });
  assert.equal(state.shellAccess, false);
});

test("granting access registers a frame script for shell.cloud.google.com, revoking removes it", async () => {
  // The Verify prompt is rendered inside that cross-origin frame, so step 1 cannot reach it
  // without access to the host. The access is opt-in, and opting out must undo the injection.
  let granted = false;
  const registered = [];
  const bg = createBackground({
    permissions: {
      contains: async () => granted,
      onAdded: { addListener() {} },
      onRemoved: { addListener() {} }
    },
    scripting: {
      getRegisteredContentScripts: async () => registered.slice(),
      registerContentScripts: async (scripts) => { registered.push(...scripts); },
      unregisterContentScripts: async () => { registered.length = 0; }
    }
  });

  assert.equal((await bg.send({ action: "getState" })).shellAccess, false);
  assert.equal(registered.length, 0, "no permission, no injection");

  granted = true;
  assert.equal((await bg.send({ action: "syncShellAccess" })).shellAccess, true);
  assert.equal(registered.length, 1);
  assert.deepEqual([...registered[0].matches], ["https://shell.cloud.google.com/*"]);
  assert.equal(registered[0].allFrames, true);
  assert.equal(registered[0].runAt, "document_idle");

  granted = false;
  assert.equal((await bg.send({ action: "syncShellAccess" })).shellAccess, false);
  assert.equal(registered.length, 0, "revoking must unregister the script");
});

test("every string the UI asks for exists in the locale file", () => {
  const en = JSON.parse(fs.readFileSync(path.join(repo, "_locales/en/messages.json"), "utf8"));
  const used = new Set();
  for (const file of ["content.js", "popup.js"]) {
    for (const m of source(file).matchAll(/(^|[^A-Za-z0-9_$.])t\("([A-Za-z0-9_]+)"/g)) used.add(m[2]);
  }
  assert.ok(used.size > 30, "the scan found suspiciously few keys: " + used.size);
  for (const key of used) {
    assert.ok(en[key] && en[key].message, "missing: " + key);
  }
});

test("a Cloud Shell that never asks for verification does not end the run", async () => {
  // Cloud Shell asks about once per account. When it does not ask there is nothing to downgrade
  // there, but the run must stay armed so a QR page reached any other way is still handled.
  const bg = createBackground();
  await bg.send({ action: "startFlow" });
  const res = await bg.send({ action: "reportStage", stage: "no_challenge", detail: "shell.cloud.google.com" });
  assert.equal(res.flow.stage, "no_challenge");
  assert.equal(res.flow.armed, true);
  const after = await bg.send({ action: "reportStage", stage: "qr_page" });
  assert.equal(after.flow.armed, true, "the QR page must still be picked up afterwards");
});
