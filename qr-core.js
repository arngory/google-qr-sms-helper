/*
 * qr-core.js — 降级流程的核心实现，供 content script 与 service worker 共用
 * （content script 通过 manifest 的 js 数组加载，service worker 通过 importScripts 加载，
 *   tests/ 下的 node:test 通过 vm 或 require 加载）
 *
 * 注意：这里只处理 accounts.google.com 上的同源请求。
 *   g.co/verify/* 短链是跨域的，可以先在页内走 /shorturl 同源展开，
 *   失败时再由后台跨域 fetch 展开成 devicephoneverification/begin 地址，再交回这里。
 */
(function (root) {
  const ACCOUNTS = "https://accounts.google.com/";

  // Google 把「非 Android 设备回退短信/语音」的状态回成字面量 [3,null,4]，
  // 但 batchexecute 的响应里偶尔带空格，所以用容错的正则而不是 includes()
  const FALLBACK_STATE = /\[\s*3\s*,\s*null\s*,\s*4\s*\]/;
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  // 服务端错误码语义（社区实测，见 upstream issues #87/#91/#97/#101）
  const ERR_MEANING = {
    3: "参数格式正确但值无效（PLT/dsh 不匹配或已过期）",
    9: "PLT 有效但与当前会话上下文不配对（需用同一次二维码流程的 PLT）",
    13: "payload 为空或首参为 null（缺少必需的 PLT）"
  };

  function decodeUrlText(text) {
    // Google 把验证链接塞在 JS 字符串里时，引号/& 常被转义成 &amp; / &quot; / & 等；
    // 必须把引号也解出来，否则 "...&quot;,true]" 这种尾巴会被当成 URL 的一部分。
    let out = String(text || "");
    for (let i = 0; i < 2; i++) {
      out = out
        .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\\//g, "/")
        .replace(/&amp;|&#0*38;|&#x0*26;/gi, "&")
        .replace(/&quot;|&#0*34;|&#x0*22;/gi, '"')
        .replace(/&apos;|&#0*39;|&#x0*27;/gi, "'")
        .replace(/&lt;|&#0*60;|&#x0*3c;/gi, "<")
        .replace(/&gt;|&#0*62;|&#x0*3e;/gi, ">");
    }
    return out;
  }

  function normalizeQrUrl(value) {
    let text = decodeUrlText(value).trim();
    if (/^g\.co\//.test(text)) text = "https://" + text;
    if (/^\/?devicephoneverification\//.test(text)) {
      text = ACCOUNTS + text.replace(/^\//, "");
    }
    try {
      const url = new URL(text);
      if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
      const isShort = url.hostname === "g.co" && /^\/verify\/[A-Za-z0-9_-]+\/?$/.test(url.pathname);
      const isVerification = url.hostname === "accounts.google.com" &&
        /^\/devicephoneverification\/(begin|initiate)$/.test(url.pathname) && url.search;
      return isShort || isVerification ? url.href : null;
    } catch (e) {
      return null;
    }
  }

  function findQrUrl(text) {
    const candidates = decodeUrlText(text).match(
      /https:\/\/accounts\.google\.com\/devicephoneverification\/(?:begin|initiate)\?[^"'\s<>\\]+|(?:https:\/\/)?g\.co\/verify\/[A-Za-z0-9_-]+(?:\?[^"'\s<>\\]+)?|\/?devicephoneverification\/(?:begin|initiate)\?[^"'\s<>\\]+/g
    ) || [];
    for (const candidate of candidates) {
      const url = normalizeQrUrl(candidate);
      if (url) return url;
    }
    return null;
  }

  // 超时覆盖读取响应正文，避免面板永久停在某个阶段；错误里不暴露验证链接的参数。
  // 网络层瞬时失败（代理抖动 / service worker 刚被唤醒）重试一次，这是 "Failed to fetch" 的主要来源。
  async function fetchText(url, options, label) {
    let lastReason = "";
    for (let attempt = 1; attempt <= 2; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch(url, { credentials: "include", cache: "no-store", ...options, signal: controller.signal });
        if (!response.ok) throw new Error("HTTP " + response.status);
        return { text: await response.text(), url: response.url, status: response.status };
      } catch (e) {
        const aborted = controller.signal.aborted;
        lastReason = aborted ? "请求超时（20 秒）" : ((e && e.message) || String(e));
        // 超时和 HTTP 错误码是确定性失败，重试没有意义；只重试网络层异常
        const retryable = !aborted && !/^HTTP \d+$/.test(lastReason) && attempt === 1;
        if (!retryable) throw new Error(label + "：" + lastReason);
        await new Promise((r) => setTimeout(r, 700));
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error(label + "：" + lastReason);
  }

  // g.co/verify/<code> 就是 accounts.google.com/shorturl?ns=1&sc=<code> 的短链；
  // 这个映射是 Google 自己 302 出来的。换成同源地址后，页面里的 content script 也能直接展开，
  // 不再依赖 service worker 的跨域 fetch（某些环境下会被 CORS 拦成 "Failed to fetch"）。
  function shortUrlToAccounts(url) {
    const normalized = normalizeQrUrl(url);
    if (!normalized) return null;
    const parsed = new URL(normalized);
    if (parsed.hostname !== "g.co") return null;
    const code = parsed.pathname.match(/^\/verify\/([A-Za-z0-9_-]+)\/?$/);
    if (!code) return null;
    return ACCOUNTS + "shorturl?ns=1&sc=" + encodeURIComponent(code[1]) +
      (parsed.search ? "&" + parsed.search.slice(1) : "");
  }

  // 同源展开短链：只在 accounts.google.com 页面里的 content script 中可用
  async function expandShortLink(url) {
    const sameOrigin = shortUrlToAccounts(url);
    if (!sameOrigin) throw new Error("不是 g.co/verify 短链，无法同源展开");
    const { text, url: finalUrl } = await fetchText(sameOrigin, { credentials: "include" }, "展开 g.co 短链");
    const redirectTarget = normalizeQrUrl(finalUrl);
    if (redirectTarget) return redirectTarget;
    const pageLink = findQrUrl(text);
    if (pageLink) return pageLink;
    throw new Error("短链页面里没有 Google 验证地址（页面长度 " + text.length +
      "）—— 二维码可能已过期或已被扫过，请刷新验证页重新生成");
  }

  // ---------------------------------------------------------------------------
  // 参数提取
  // ---------------------------------------------------------------------------

  // TL：多级回退，兼容 Google 页面改版。
  // 页面 URL 上的 TL 参数是最可靠的来源（v1.1.0 完全没读它，这是 issue #87/#91/#97/#101 的主因）。
  function extractTl(html, tlFromPage) {
    if (tlFromPage) return { tl: tlFromPage, from: "页面 URL 的 TL 参数" };

    // 新版：AF_dataServiceRequests = {'ds:0': {id:'O6uebe', request:["AKgnsbvK..."]}}
    let m = html.match(/AF_dataServiceRequests\s*=\s*\{\s*['"]ds:0['"]\s*:\s*\{[^}]*request\s*:\s*\[\s*"([^"]+)"/);
    if (m) return { tl: m[1], from: "AF_dataServiceRequests.ds:0.request" };

    // 旧版：key:'ds:0' ... data:["..."]
    m = html.match(/key:\s*['"]ds:0['"][^}]*?data:\s*\[\s*"([^"]+)"/);
    if (m) return { tl: m[1], from: "ds:0.data（旧版）" };

    m = html.match(/ADG-[A-Za-z0-9_-]+/);
    if (m) return { tl: m[0], from: "ADG- 前缀" };

    m = html.match(/"TL"\s*:\s*"([^"]+)"/);
    if (m) return { tl: m[1], from: "WIZ_global_data.TL" };

    return { tl: "", from: "未找到" };
  }

  // 页面声明的 ds:0 RPC ID（Google 会更换，不能像 v1.1.0 那样硬编码 MypxBd）
  function extractRpcId(html) {
    const m = html.match(/AF_dataServiceRequests\s*=\s*\{\s*['"]ds:0['"]\s*:\s*\{[^}]*id\s*:\s*['"]([^'"]+)['"]/);
    return m ? m[1] : "";
  }

  // 关键：区分两种 token
  //   plt = devicephoneverification/begin URL 里的 ~162 字符长 token，新版 ds:0 RPC 首参必须是它
  //   TL  = 页面 URL 上的 ~64 字符 token，只用于 batchexecute 的 query 参数
  // 混用会让 RPC 回错误码 3（参数格式正确但值无效）。
  function isPltLike(s) {
    return typeof s === "string" && s.length >= 120;
  }

  function extractPlt(url, html) {
    const fromUrl = String(url || "").match(/[?&]plt=([^&]+)/);
    if (fromUrl) {
      try {
        return decodeURIComponent(fromUrl[1]);
      } catch (e) {
        return fromUrl[1];
      }
    }
    // begin URL 里没有 plt（少见）：从已经取回的页面 HTML 里找，不额外发请求
    const embedded = decodeUrlText(html || "").match(/plt=([A-Za-z0-9_-]{120,})/);
    return embedded ? embedded[1] : "";
  }

  // f.sid / bl 是 batchexecute 的实际必需参数，v1.1.0 完全没有传
  function extractSessionParams(html) {
    return {
      fsid: (html.match(/"FdrFJe":"([^"]+)"/) || [])[1] || "",
      bl: (html.match(/"cfb2h":"([^"]+)"/) || [])[1] || ""
    };
  }

  // 从验证页 HTML 里抠出 batchexecute 需要的参数；缺失时把缺了哪些一并报出来
  function extractTokens(html, options) {
    const opts = options || {};
    const page = String(html || "");
    const at = page.match(/"SNlM0e":"([^"]+)"/);
    const dsh = page.match(/"Qzxixc":"([^"]+)"/);
    const { tl, from } = extractTl(page, opts.tlFromPage);

    const missing = [];
    if (!at) missing.push("SNlM0e");
    if (!dsh) missing.push("Qzxixc");
    if (!tl) missing.push("TL");

    const plt = extractPlt(opts.qrUrl, page) || (isPltLike(tl) ? tl : "");

    return {
      at: at && at[1],
      dsh: dsh && dsh[1],
      tl,
      tlFrom: from,
      plt,
      pltFrom: plt ? (extractPlt(opts.qrUrl, "") ? "begin URL" : (isPltLike(tl) ? "TL（plt 形态）" : "页面内嵌")) : "未找到",
      rpcId: extractRpcId(page),
      ...extractSessionParams(page),
      missing
    };
  }

  // 解析服务端错误码：[["wrb.fr","RPC",null,null,null,[3],"generic"]]
  function parseRpcStatus(text) {
    const m = String(text || "").match(/\[(\d+)\],"generic"/);
    return m ? Number(m[1]) : null;
  }

  function describeRpcStatus(status) {
    return ERR_MEANING[status] || "未知错误";
  }

  // ---------------------------------------------------------------------------
  // 降级主流程
  // ---------------------------------------------------------------------------
  async function downgrade(qrUrl, onStage, options) {
    const opts = options || {};
    const stage = (s) => {
      try {
        if (onStage) onStage(s);
      } catch (e) {}
    };

    stage("读取验证页");
    const { text: html } = await fetchText(qrUrl, { credentials: "include" }, "读取验证页");

    stage("解析 SNlM0e / Qzxixc / TL");
    const t = extractTokens(html, { tlFromPage: opts.tlFromPage, qrUrl });
    if (t.missing.length) {
      throw new Error(
        "验证页缺少 " + t.missing.join(" / ") + "（页面长度 " + html.length + "）" +
        "；常见原因：页面还没加载完就点了、会话已失效，或 Google 换了字段名"
      );
    }

    const callRpc = async (rpcid, payload, sourcePath) => {
      const q = new URLSearchParams({ rpcids: rpcid, "source-path": sourcePath, hl: "en", rt: "c" });
      if (t.tl) q.set("tl", t.tl);
      // 只在页面真的给了这两个参数时才带上，避免发空值
      if (t.fsid) q.set("f.sid", t.fsid);
      if (t.bl) q.set("bl", t.bl);
      const url = ACCOUNTS + "devicephoneverification/_/DevicePhoneVerificationUi/data/batchexecute?" + q.toString();
      const body = new URLSearchParams({
        "f.req": JSON.stringify([[[rpcid, JSON.stringify(payload), null, "generic"]]]),
        "at": t.at
      });
      const { text } = await fetchText(url, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: body.toString()
      }, "RPC " + rpcid);
      return { text, status: parseRpcStatus(text) };
    };

    // ---- SelectNextVerificationMethod -> consent -------------------------
    // 页面声明的 ds:0 ID 优先（Google 已从 MypxBd 换到 O6uebe 等），MypxBd 兜底。
    // 不同 RPC 的 payload 形状不同：MypxBd 是 9 元组、首参 tl；新版 ds:0 首参必须是 plt。
    const initIds = t.rpcId && t.rpcId !== "MypxBd" ? [t.rpcId, "MypxBd"] : ["MypxBd"];
    const initErrors = [];
    let initOk = false;

    for (const id of initIds) {
      stage("RPC " + id);
      try {
        const payloads = id === "MypxBd"
          ? [[t.tl, t.dsh, false, null, null, false, null, null, "browser"]]
          : dedupePayloads([
              [t.plt || t.tl],
              [t.plt || t.tl, t.dsh],
              [t.plt || t.tl, t.dsh, false, null, null, false, null, null, "browser"]
            ]);

        let best = null;
        for (const payload of payloads) {
          const res = await callRpc(id, payload, "%2Fdevicephoneverification%2Finitiate");
          if (res.status === null) { best = res; break; }
          if (!best || res.status < best.status) best = res;
        }
        if (best && best.status === null) { initOk = true; break; }
        const extra = id !== "MypxBd" && !t.plt ? "；未取得 plt" : "";
        initErrors.push(id + "=" + best.status + "(" + describeRpcStatus(best.status) + extra + ")");
      } catch (e) {
        initErrors.push(id + "=异常(" + ((e && e.message) || String(e)) + ")");
      }
    }

    // ---- consent 取 UUID -------------------------------------------------
    // 三种参数组合，任一命中即可（Google 对 plt 的要求随版本变化）
    const pltForConsent = t.plt || t.tl;
    const consentVariants = [
      "flow=browser&plt&dsh=" + encodeURIComponent(t.dsh) + "&hl=en&tl=" + encodeURIComponent(t.tl),
      "flow=browser&plt=" + encodeURIComponent(pltForConsent) + "&dsh=" + encodeURIComponent(t.dsh) + "&hl=en&tl=" + encodeURIComponent(t.tl),
      "flow=browser&dsh=" + encodeURIComponent(t.dsh) + "&hl=en&tl=" + encodeURIComponent(t.tl)
    ];

    let rid = "";
    let lastConsent = null;
    for (let i = 0; i < consentVariants.length && !rid; i++) {
      stage("取 consent 里的 UUID" + (i ? "（第 " + (i + 1) + " 种参数）" : ""));
      const { text: consentHtml, status } = await fetchText(
        ACCOUNTS + "devicephoneverification/consent?" + consentVariants[i],
        { credentials: "include" },
        "读取 consent 页面"
      );
      const uuid = consentHtml.match(UUID_RE);
      lastConsent = {
        variant: i + 1,
        status: status || 200,
        bytes: consentHtml.length,
        hasErr: /errorHasStatus:\s*true/.test(consentHtml)
      };
      if (uuid) rid = uuid[0];
    }

    if (!rid) {
      const hint = initOk
        ? "init RPC 已成功但 consent 仍拒绝，Google 可能调整了 consent 的准入条件"
        : "init RPC 全部失败：" + (initErrors.join("；") || "无") + "。页面声明的 RPC ID: " + (t.rpcId || "无");
      const err = new Error(
        "consent 没有返回 UUID（第 " + lastConsent.variant + " 种参数：HTTP " + lastConsent.status +
        "，" + lastConsent.bytes + " 字节，errorHasStatus=" + lastConsent.hasErr + "）。" + hint
      );
      err.detail = { initOk, initErrors, rpcId: t.rpcId, consent: lastConsent, tlFrom: t.tlFrom, pltFrom: t.pltFrom };
      throw err;
    }

    // ---- 注入 [3,null,4]（非 Android 设备回退短信/语音）--------------------
    const modIds = t.rpcId && t.rpcId !== "YDtwf" ? ["YDtwf", t.rpcId] : ["YDtwf"];
    let ydResp = "";
    let modStatus = null;
    for (const id of modIds) {
      stage("RPC " + id);
      const res = await callRpc(id, [null, rid, t.dsh, 7, null, t.tl, false], "%2Fdevicephoneverification%2Fmodacintro");
      ydResp = res.text;
      modStatus = res.status;
      if (FALLBACK_STATE.test(ydResp)) break;
    }

    return {
      ok: true,
      rid,
      ydResp,
      downgraded: FALLBACK_STATE.test(ydResp),
      initOk,
      initErrors,
      modStatus,
      tlFrom: t.tlFrom,
      pltFrom: t.pltFrom,
      rpcId: t.rpcId
    };
  }

  function dedupePayloads(list) {
    const seen = new Set();
    return list.filter((p) => {
      const key = JSON.stringify(p);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  const api = {
    extractTokens,
    extractTl,
    extractRpcId,
    extractPlt,
    extractSessionParams,
    parseRpcStatus,
    describeRpcStatus,
    isPltLike,
    isDowngraded: (text) => FALLBACK_STATE.test(String(text || "")),
    downgrade,
    normalizeQrUrl,
    findQrUrl,
    decodeUrlText,
    fetchText,
    shortUrlToAccounts,
    expandShortLink
  };

  root.QRCore = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof self !== "undefined" ? self : globalThis);
