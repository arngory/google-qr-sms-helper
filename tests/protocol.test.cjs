// v1.2.0 协议层测试：TL / plt / RPC ID / 错误码 / consent 回退
// 覆盖上游 PR #94 带来的修复，这些是 issue #87 / #91 / #97 / #101 的主因。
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

// 按顺序返回预置响应，并记录每次请求
function scriptedFetch(responses) {
  const requests = [];
  const fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    const next = responses[requests.length - 1];
    if (next === undefined) throw new Error("意料之外的第 " + requests.length + " 次请求: " + url);
    if (typeof next === "function") return next(String(url), options);
    return { ok: true, status: 200, url: String(url), text: async () => next };
  };
  return { fetch, requests };
}

const initPage = (extra = "") =>
  '"SNlM0e":"fixture-at","Qzxixc":"fixture-dsh"' + extra;

test("页面 URL 上的 TL 优先于页面内容里的任何来源", () => {
  const QRCore = coreContext();
  const html = 'AF_dataServiceRequests = {\'ds:0\': {id:\'O6uebe\', request:["from-page"]}} ADG-also-here';
  const picked = QRCore.extractTl(html, "from-url");
  assert.equal(picked.tl, "from-url");
  assert.equal(picked.from, "页面 URL 的 TL 参数");
});

test("TL 依次回退到 AF_dataServiceRequests / 旧版 ds:0 / ADG- / WIZ_global_data", () => {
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
  assert.equal(none.from, "未找到");
});

test("ds:0 的 RPC ID 从页面读取，而不是硬编码 MypxBd", () => {
  const QRCore = coreContext();
  assert.equal(
    QRCore.extractRpcId('AF_dataServiceRequests = {\'ds:0\': {id:\'O6uebe\', request:["x"]}}'),
    "O6uebe"
  );
  assert.equal(QRCore.extractRpcId("no declaration here"), "");
});

test("plt 优先取 begin URL，其次取页面内嵌的长 token", () => {
  const QRCore = coreContext();
  assert.equal(QRCore.extractPlt(beginUrl + "&plt=" + PLT, ""), PLT);
  assert.equal(QRCore.extractPlt(beginUrl, "junk plt=" + PLT + " junk"), PLT);
  // 64 字符的 TL 不是 plt，不能被误当成 plt
  assert.equal(QRCore.extractPlt(beginUrl, "plt=" + "B".repeat(64)), "");
  assert.equal(QRCore.isPltLike(PLT), true);
  assert.equal(QRCore.isPltLike("B".repeat(64)), false);
});

test("extractTokens 汇总 at/dsh/tl/plt/rpcId/f.sid/bl 并列出缺失项", () => {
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

test("RPC 错误码被解析出来并带上实测语义", () => {
  const QRCore = coreContext();
  assert.equal(QRCore.parseRpcStatus('[["wrb.fr","O6uebe",null,null,null,[3],"generic"]]'), 3);
  assert.equal(QRCore.parseRpcStatus('[["wrb.fr","O6uebe","[]",null,null,null,"generic"]]'), null);
  assert.match(QRCore.describeRpcStatus(13), /缺少必需的 PLT/);
  assert.equal(QRCore.describeRpcStatus(42), "未知错误");
});

test("[3,null,4] 的识别容忍空格", () => {
  const QRCore = coreContext();
  assert.equal(QRCore.isDowngraded("[3,null,4]"), true);
  assert.equal(QRCore.isDowngraded("[ 3 , null , 4 ]"), true);
  assert.equal(QRCore.isDowngraded("[3,null,5]"), false);
});

test("页面声明了 ds:0 RPC 时先打它，并把 plt 作为首参", async () => {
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
  // f.sid / bl 必须带上，v1.1.0 完全没传
  assert.equal(initUrl.searchParams.get("f.sid"), "-sid");
  assert.equal(initUrl.searchParams.get("bl"), "bl-1");
  const payload = JSON.parse(JSON.parse(new URLSearchParams(requests[1].options.body).get("f.req"))[0][0][1]);
  assert.equal(payload[0], PLT, "新版 ds:0 RPC 的首参必须是 plt，不是 TL");
});

test("页面没有声明 RPC 时仍然回退到 MypxBd，且不带空的 f.sid/bl", async () => {
  const { fetch, requests } = scriptedFetch([
    initPage(" ADG-fallback-tl"),
    '[["wrb.fr","MypxBd","[]",null,null,null,"generic"]]',
    UUID,
    "[3,null,4]"
  ]);
  const res = await coreContext(fetch).downgrade(beginUrl);

  assert.equal(res.downgraded, true);
  assert.equal(res.tlFrom, "ADG- 前缀");
  const initUrl = new URL(requests[1].url);
  assert.equal(initUrl.searchParams.get("rpcids"), "MypxBd");
  assert.equal(initUrl.searchParams.has("f.sid"), false);
  assert.equal(initUrl.searchParams.has("bl"), false);
  assert.equal(requests.length, 4, "不应该为了找 plt 而多发一次请求");
});

test("首个 consent 参数组合没给 UUID 时自动换下一种", async () => {
  const { fetch, requests } = scriptedFetch([
    initPage(" ADG-tl"),
    '[["wrb.fr","MypxBd","[]",null,null,null,"generic"]]',
    "errorHasStatus: true",            // consent 第 1 种：没有 UUID
    UUID,                               // consent 第 2 种：命中
    "[3,null,4]"
  ]);
  const res = await coreContext(fetch).downgrade(beginUrl);

  assert.equal(res.rid, UUID);
  assert.equal(requests.length, 5);
  assert.match(requests[2].url, /plt&dsh=/);
  assert.match(requests[3].url, /plt=ADG-tl/, "第 2 种组合要显式带 plt");
});

test("consent 始终拿不到 UUID 时，报错里带上 init RPC 的错误码语义", async () => {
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
      assert.match(e.message, /consent 没有返回 UUID/);
      assert.match(e.message, /O6uebe=3\(参数格式正确但值无效/);
      assert.match(e.message, /MypxBd=13\(payload 为空/);
      assert.equal(e.detail.initOk, false);
      return true;
    }
  );
});

test("网络层瞬时失败重试一次，HTTP 错误码和超时不重试", async () => {
  let calls = 0;
  const flaky = async (url) => {
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    return { ok: true, status: 200, url: String(url), text: async () => "recovered" };
  };
  const QRCore = coreContext(flaky);
  assert.equal((await QRCore.fetchText(beginUrl, {}, "读取验证页")).text, "recovered");
  assert.equal(calls, 2);

  let httpCalls = 0;
  const forbidden = coreContext(async (url) => {
    httpCalls += 1;
    return { ok: false, status: 403, url: String(url), text: async () => "" };
  });
  await assert.rejects(forbidden.fetchText(beginUrl, {}, "读取验证页"), /读取验证页：HTTP 403/);
  assert.equal(httpCalls, 1, "HTTP 403 是确定性失败，不应该重试");
});

test("注入后没拿到 [3,null,4] 时如实返回 downgraded=false", async () => {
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

test("短链被扫过/过期时给出明确结论而不是继续瞎猜", async () => {
  const QRCore = coreContext(async (url) => ({ ok: true, status: 200, url: String(url), text: async () => "<html>expired</html>" }));
  await assert.rejects(QRCore.expandShortLink("https://g.co/verify/abcd1234"), /已过期或已被扫过/);
});
