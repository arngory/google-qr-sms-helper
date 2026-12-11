// Protocol-level tests: TL / plt / RPC id / status codes / consent fallback.
// These cover the fixes from upstream PR #94, the main cause of issues #87 / #91 / #97 / #101.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");

const repo = path.resolve(__dirname, "..");
const source = (name) => fs.readFileSync(path.join(repo, name), "utf8");
const beginUrl = "https://accounts.google.com/devicephoneverification/begin?flow=browser&dsh=S1:2&hl=en";
const PLT = "A".repeat(162);
const UUID = "00000000-0000-4000-8000-000000000000";

function coreContext(fetch, overrides) {
  const context = vm.createContext({
    URL, URLSearchParams, fetch, AbortController, setTimeout, clearTimeout, ...overrides
  });
  vm.runInContext(source("qr-core.js"), context);
  return context.QRCore;
}

// Return canned responses in order and record every request
function scriptedFetch(responses) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    const next = responses[requests.length - 1];
    if (next === undefined) throw new Error("unexpected request #" + requests.length + ": " + url);
    if (typeof next === "function") return next(String(url), options);
    return { ok: true, status: 200, url: String(url), text: async () => next };
  };
  return { fetch, requests };
}

const initPage = (extra = "") =>
  '"SNlM0e":"fixture-at","Qzxixc":"fixture-dsh"' + extra;

test("the TL on the page URL wins over every source inside the page body", () => {
  const QRCore = coreContext();
  const html = 'AF_dataServiceRequests = {\'ds:0\': {id:\'O6uebe\', request:["from-page"]}} ADG-also-here';
  const picked = QRCore.extractTl(html, "from-url");
  assert.equal(picked.tl, "from-url");
  assert.equal(picked.from, "the TL parameter on the page URL");
});

test("TL falls back through AF_dataServiceRequests / legacy ds:0 / ADG- / WIZ_global_data", () => {
  const QRCore = coreContext();
  assert.equal(
    QRCore.extractTl('AF_dataServiceRequests = {\'ds:0\': {id:\'O6uebe\', request:["AKgnsbvK-new"]}}').tl,
    "AKgnsbvK-new"
  );
  assert.equal(QRCore.extractTl('key:\'ds:0\', data:["old-style"]').tl, "old-style");
  assert.equal(QRCore.extractTl("noise ADG-abc_123 noise").tl, "ADG-abc_123");
  assert.equal(QRCore.extractTl('{"TL":"wiz-global"}').tl, "wiz-global");
  const none = QRCore.extractTl("nothing useful");
  assert.equal(none.tl, "");
  assert.equal(none.from, "not found");
});

test("the ds:0 RPC id is read from the page instead of hard-coding MypxBd", () => {
  const QRCore = coreContext();
  assert.equal(
    QRCore.extractRpcId('AF_dataServiceRequests = {\'ds:0\': {id:\'O6uebe\', request:["x"]}}'),
    "O6uebe"
  );
  assert.equal(QRCore.extractRpcId("no declaration here"), "");
});

test("plt comes from the begin URL first, then from a long token embedded in the page", () => {
  const QRCore = coreContext();
  assert.equal(QRCore.extractPlt(beginUrl + "&plt=" + PLT, ""), PLT);
  assert.equal(QRCore.extractPlt(beginUrl, "junk plt=" + PLT + " junk"), PLT);
  // A 64-character TL is not a plt and must not be mistaken for one
  assert.equal(QRCore.extractPlt(beginUrl, "plt=" + "B".repeat(64)), "");
  assert.equal(QRCore.isPltLike(PLT), true);
  assert.equal(QRCore.isPltLike("B".repeat(64)), false);
});

test("extractTokens gathers at/dsh/tl/plt/rpcId/f.sid/bl and lists what is missing", () => {
  const QRCore = coreContext();
  const html = initPage(
    ' "FdrFJe":"-sid-123" "cfb2h":"boq-build" ' +
    'AF_dataServiceRequests = {\'ds:0\': {id:\'O6uebe\', request:["tl-from-page"]}}'
  );
  const t = QRCore.extractTokens(html, { qrUrl: beginUrl + "&plt=" + PLT });
  assert.deepEqual([...t.missing], []);
  assert.equal(t.at, "fixture-at");
  assert.equal(t.dsh, "fixture-dsh");
  assert.equal(t.tl, "tl-from-page");
  assert.equal(t.plt, PLT);
  assert.equal(t.rpcId, "O6uebe");
  assert.equal(t.fsid, "-sid-123");
  assert.equal(t.bl, "boq-build");

  assert.deepEqual([...QRCore.extractTokens("", {}).missing], ["SNlM0e", "Qzxixc", "TL"]);
});

test("RPC status codes are parsed and carry their observed meaning", () => {
  const QRCore = coreContext();
  assert.equal(QRCore.parseRpcStatus('[["wrb.fr","O6uebe",null,null,null,[3],"generic"]]'), 3);
  assert.equal(QRCore.parseRpcStatus('[["wrb.fr","O6uebe","[]",null,null,null,"generic"]]'), null);
  assert.match(QRCore.describeRpcStatus(13), /required PLT is missing/);
  assert.equal(QRCore.describeRpcStatus(42), "unknown error");
});

test("[3,null,4] is recognised even with whitespace", () => {
  const QRCore = coreContext();
  assert.equal(QRCore.isDowngraded("[3,null,4]"), true);
  assert.equal(QRCore.isDowngraded("[ 3 , null , 4 ]"), true);
  assert.equal(QRCore.isDowngraded("[3,null,5]"), false);
});

test("when the page declares a ds:0 RPC it is tried first, with plt as the first argument", async () => {
  const { fetch, requests } = scriptedFetch([
    initPage(' "FdrFJe":"-sid" "cfb2h":"bl-1" AF_dataServiceRequests = {\'ds:0\': {id:\'O6uebe\', request:["tl-x"]}}'),
    '[["wrb.fr","O6uebe","[]",null,null,null,"generic"]]',
    UUID,
    "[3,null,4]"
  ]);
  const QRCore = coreContext(fetch);
  const res = await QRCore.downgrade(beginUrl + "&plt=" + PLT);

  assert.equal(res.ok, true);
  assert.equal(res.downgraded, true);
  assert.equal(res.initOk, true);
  assert.equal(res.rpcId, "O6uebe");

  const initUrl = new URL(requests[1].url);
  assert.equal(initUrl.searchParams.get("rpcids"), "O6uebe");
  // f.sid / bl must be sent; v1.1.0 never sent them
  assert.equal(initUrl.searchParams.get("f.sid"), "-sid");
  assert.equal(initUrl.searchParams.get("bl"), "bl-1");
  const payload = JSON.parse(JSON.parse(new URLSearchParams(requests[1].options.body).get("f.req"))[0][0][1]);
  assert.equal(payload[0], PLT, "the current ds:0 RPC must be led by plt, not TL");
});

test("with no RPC declared the chain still falls back to MypxBd and omits empty f.sid/bl", async () => {
  const { fetch, requests } = scriptedFetch([
    initPage(" ADG-fallback-tl"),
    '[["wrb.fr","MypxBd","[]",null,null,null,"generic"]]',
    UUID,
    "[3,null,4]"
  ]);
  const res = await coreContext(fetch).downgrade(beginUrl);

  assert.equal(res.downgraded, true);
  assert.equal(res.tlFrom, "an ADG- prefixed token");
  const initUrl = new URL(requests[1].url);
  assert.equal(initUrl.searchParams.get("rpcids"), "MypxBd");
  assert.equal(initUrl.searchParams.has("f.sid"), false);
  assert.equal(initUrl.searchParams.has("bl"), false);
  assert.equal(requests.length, 4, "no extra request should be made just to find plt");
});

test("the next consent parameter set is tried when the first returns no UUID", async () => {
  const { fetch, requests } = scriptedFetch([
    initPage(" ADG-tl"),
    '[["wrb.fr","MypxBd","[]",null,null,null,"generic"]]',
    "errorHasStatus: true",            // consent set 1: no UUID
    UUID,                               // consent set 2: hit
    "[3,null,4]"
  ]);
  const res = await coreContext(fetch).downgrade(beginUrl);

  assert.equal(res.rid, UUID);
  assert.equal(requests.length, 5);
  assert.match(requests[2].url, /plt&dsh=/);
  assert.match(requests[3].url, /plt=ADG-tl/, "the second set must carry plt explicitly");
});

test("when consent never yields a UUID the error carries the init RPC status meanings", async () => {
  const { fetch } = scriptedFetch([
    initPage(" ADG-tl AF_dataServiceRequests = {'ds:0': {id:'O6uebe', request:[\"t\"]}}"),
    '[["wrb.fr","O6uebe",null,null,null,[3],"generic"]]',
    '[["wrb.fr","O6uebe",null,null,null,[3],"generic"]]',
    '[["wrb.fr","O6uebe",null,null,null,[3],"generic"]]',
    '[["wrb.fr","MypxBd",null,null,null,[13],"generic"]]',
    "no uuid", "no uuid", "no uuid"
  ]);
  await assert.rejects(
    coreContext(fetch).downgrade(beginUrl),
    (e) => {
      assert.match(e.message, /consent returned no UUID/);
      assert.match(e.message, /O6uebe=3 \(well-formed but invalid value/);
      assert.match(e.message, /MypxBd=13 \(empty payload/);
      assert.equal(e.detail.initOk, false);
      return true;
    }
  );
});

test("a transient network failure is retried once; HTTP statuses and timeouts are not", async () => {
  let calls = 0;
  const flaky = async (url) => {
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    return { ok: true, status: 200, url: String(url), text: async () => "recovered" };
  };
  const QRCore = coreContext(flaky);
  assert.equal((await QRCore.fetchText(beginUrl, {}, "read the verification page")).text, "recovered");
  assert.equal(calls, 2);

  let httpCalls = 0;
  const forbidden = coreContext(async (url) => {
    httpCalls += 1;
    return { ok: false, status: 403, url: String(url), text: async () => "" };
  });
  await assert.rejects(forbidden.fetchText(beginUrl, {}, "read the verification page"), /read the verification page: HTTP 403/);
  assert.equal(httpCalls, 1, "HTTP 403 is a deterministic failure and must not be retried");
});

test("downgraded=false is reported honestly when [3,null,4] never arrives", async () => {
  const { fetch } = scriptedFetch([
    initPage(" ADG-tl"),
    '[["wrb.fr","MypxBd","[]",null,null,null,"generic"]]',
    UUID,
    '[["wrb.fr","YDtwf",null,null,null,[9],"generic"]]'
  ]);
  const res = await coreContext(fetch).downgrade(beginUrl);
  assert.equal(res.ok, true);
  assert.equal(res.downgraded, false);
  assert.equal(res.modStatus, 9);
});

test("an expired or already-scanned short link produces a definite conclusion", async () => {
  const QRCore = coreContext(async (url) => ({ ok: true, status: 200, url: String(url), text: async () => "<html>expired</html>" }));
  await assert.rejects(QRCore.expandShortLink("https://g.co/verify/abcd1234"), /expired or has already been scanned/);
});

test("a bare path inside a foreign URL is not rewritten onto accounts.google.com", () => {
  const QRCore = coreContext();
  // Without this guard the path fragment of an attacker-supplied absolute URL would be glued onto
  // accounts.google.com, letting page content choose the query of a credentialed Google request.
  assert.equal(QRCore.findQrUrl("<p>https://evil.com/devicephoneverification/begin?x=1</p>"), null);
  assert.equal(QRCore.findQrUrl("https://accounts.google.com.evil.com/devicephoneverification/begin?x=1"), null);
  assert.equal(QRCore.findQrUrl("https://g.co.evil.com/verify/abcd1234"), null);
});

test("genuine relative verification links are still accepted", () => {
  const QRCore = coreContext();
  const expected = "https://accounts.google.com/devicephoneverification/begin?flow=browser&dsh=S1:2";
  assert.equal(QRCore.findQrUrl('<a href="devicephoneverification/begin?flow=browser&dsh=S1:2">v</a>'), expected);
  assert.equal(QRCore.findQrUrl('<a href="/devicephoneverification/begin?flow=browser&dsh=S1:2">v</a>'), expected);
  assert.equal(QRCore.findQrUrl("link: /devicephoneverification/begin?flow=browser&dsh=S1:2"), expected);
});

test("normalizeQrUrl refuses every host, scheme and credential trick", () => {
  const QRCore = coreContext();
  const refused = [
    "https://accounts.google.com.evil.com/devicephoneverification/begin?a=1",
    "https://evil.com/devicephoneverification/begin?a=1",
    "https://accounts.google.com@evil.com/devicephoneverification/begin?a=1",
    "https://user:pass@accounts.google.com/devicephoneverification/begin?a=1",
    "http://accounts.google.com/devicephoneverification/begin?a=1",
    "https://accounts.google.com:8443/devicephoneverification/begin?a=1",
    "javascript:alert(1)//accounts.google.com/devicephoneverification/begin?a=1",
    "data:text/html,<script>fetch(1)</script>",
    "https://accounts.google.com/evil/path?a=1",
    "https://accounts.google.com/devicephoneverification/begin"
  ];
  for (const url of refused) assert.equal(QRCore.normalizeQrUrl(url), null, "should refuse " + url);
  assert.equal(
    QRCore.normalizeQrUrl("https://accounts.google.com/devicephoneverification/begin?a=1"),
    "https://accounts.google.com/devicephoneverification/begin?a=1"
  );
});
