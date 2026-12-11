// The manual jump, exercised against a real QR URL reported from the field: an Antigravity /
// Gemini Code Assist sign-in, where the outer TL is empty and the usable one sits inside the
// continue parameter.
//
// The property under test is ordering. Google serves /uplevelingstep/selection only to a mobile
// user agent and redirects a desktop one straight back to the QR page, so the jump is worthless
// unless the UA spoofing rules are installed *before* the navigation. Up to v1.2.5 the spoof was
// switched on inside the RPC path only, which made a manual jump look like it did nothing.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const i18n = require("./i18n-stub.cjs");

const repo = path.resolve(__dirname, "..");
const source = (name) => fs.readFileSync(path.join(repo, name), "utf8");

const INNER = "https://accounts.google.com/uplevelingstep/selection?TL=ADG-innertl&authuser=0" +
  "&continue=" + encodeURIComponent("https://developers.google.com/gemini-code-assist/auth/auth_success_gemini") +
  "&flowName=GlifWebSignIn&sarp=1&scc=1";
const QR_SEARCH = "?TL=&authuser=0&cid=1&continue=" + encodeURIComponent(INNER) + "&flowName=GlifWebSignIn";

function qrPage() {
  const created = [];
  const log = [];
  const context = vm.createContext({
    URL, URLSearchParams, AbortController, setTimeout, clearTimeout, console,
    fetch: async () => { throw new Error("the manual jump must not need the network"); }
  });
  vm.runInContext(source("qr-core.js"), context);

  context.document = {
    body: { innerText: "", appendChild() {} },
    documentElement: { innerHTML: "" },
    querySelectorAll: () => [],
    createElement(tag) {
      const el = {
        tagName: tag.toUpperCase(), style: {}, textContent: "", disabled: false,
        appendChild() {}, getContext: () => ({ fillRect() {}, drawImage() {} })
      };
      created.push(el);
      return el;
    }
  };
  context.window = context;
  context.sessionStorage = {
    store: {},
    getItem(k) { return this.store[k] === undefined ? null : this.store[k]; },
    setItem(k, v) { this.store[k] = String(v); }
  };
  context.location = {
    hostname: "accounts.google.com",
    pathname: "/v3/signin/challenge/iap/qrcode",
    search: QR_SEARCH,
    href: "https://accounts.google.com/v3/signin/challenge/iap/qrcode" + QR_SEARCH,
    replace(url) { log.push({ type: "navigate", url }); }
  };
  context.chrome = {
    i18n,
    runtime: {
      getManifest: () => ({ version: "test" }),
      sendMessage: async (message) => {
        log.push({ type: "message", action: message.action, enabled: message.enabled });
        if (message.action === "getState") return { ok: true, spoofEnabled: false, flow: { armed: false } };
        return { ok: true };
      }
    }
  };
  vm.runInContext(source("content.js"), context);

  const button = (key) => created.find((el) => el.tagName === "BUTTON" && el.textContent === i18n.getMessage(key));
  return { created, log, button, context };
}

test("the manual jump is offered on the QR page before anything has failed", () => {
  // Chrome for Linux usually has no BarcodeDetector, so the RPC route depends on the link being
  // in the page HTML. The jump needs only the continue parameter and must not be hidden away
  // behind a failure first.
  const page = qrPage();
  const manual = page.button("btnManualJump");
  assert.ok(manual, "the manual jump button must exist on a QR page");
  assert.equal(manual.style.display, "inline-block");
});

test("the manual jump turns the UA spoofing on before it navigates", async () => {
  const page = qrPage();
  await page.button("btnManualJump").onclick();

  const spoof = page.log.findIndex((e) => e.type === "message" && e.action === "setSpoof" && e.enabled === true);
  const nav = page.log.findIndex((e) => e.type === "navigate");
  assert.ok(spoof !== -1, "the jump must enable the UA spoofing");
  assert.ok(nav !== -1, "the jump must navigate");
  assert.ok(spoof < nav, "a desktop UA is redirected back to the QR page, so the spoof comes first");
});

test("the jump target is the continue parameter, keeping the TL the outer URL does not have", async () => {
  // The reported URL carries TL= empty at the top level and the usable TL inside continue.
  const page = qrPage();
  await page.button("btnManualJump").onclick();
  const nav = page.log.find((e) => e.type === "navigate");
  const url = new URL(nav.url);

  assert.equal(url.hostname, "accounts.google.com");
  assert.equal(url.pathname, "/uplevelingstep/selection");
  assert.equal(url.searchParams.get("TL"), "ADG-innertl");
  assert.equal(url.searchParams.get("idv_xdevice"), "1", "this is what asks for the method chooser");
  assert.equal(url.searchParams.get("authuser"), "0");
  assert.equal(
    url.searchParams.get("continue"),
    "https://developers.google.com/gemini-code-assist/auth/auth_success_gemini",
    "the sign-in must still finish where it started"
  );
});

test("one automatic jump per tab, so a bounce back to the QR page is not a loop", async () => {
  const page = qrPage();
  await page.button("btnManualJump").onclick();
  assert.equal(page.context.sessionStorage.getItem("gqshAutoJumped"), "1");
});
