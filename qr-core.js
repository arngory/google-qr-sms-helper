/*
 * qr-core.js — the downgrade chain, shared by the content script and the service worker
 * (the content script loads it through the manifest's js array, the service worker through
 *  importScripts, and tests/ load it through node:vm or require).
 *
 * Only same-origin requests to accounts.google.com are made here. g.co/verify/* short links are
 * cross-origin: the content script expands them through the same-origin /shorturl endpoint, and
 * the service worker expands them cross-origin as a fallback, before handing the result back.
 */
(function (root) {
  const ACCOUNTS = "https://accounts.google.com/";

  // Google reports "this device is not Android, fall back to SMS/voice" as the literal [3,null,4],
  // but the batchexecute envelope sometimes carries whitespace, so match it tolerantly.
  const FALLBACK_STATE = /\[\s*3\s*,\s*null\s*,\s*4\s*\]/;
  const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

  // Server-side status codes, as reported by upstream issues #87 / #91 / #97 / #101
  const ERR_MEANING = {
    3: "well-formed but invalid value (PLT/dsh mismatched or expired)",
    9: "PLT is valid but does not pair with the current session context",
    13: "empty payload or null first argument (the required PLT is missing)"
  };

  // A verification link candidate. Group 3 is the relative form, which needs extra care: see findQrUrl.
  const CANDIDATE_RE = new RegExp(
    "(https://accounts\\.google\\.com/devicephoneverification/(?:begin|initiate)\\?[^\"'\\s<>\\\\]+)" +
    "|((?:https://)?g\\.co/verify/[A-Za-z0-9_-]+(?:\\?[^\"'\\s<>\\\\]+)?)" +
    "|(/?devicephoneverification/(?:begin|initiate)\\?[^\"'\\s<>\\\\]+)",
    "g"
  );

  // Characters that may precede a genuine relative link: quotes, whitespace, tag and list delimiters.
  const RELATIVE_LINK_BOUNDARY = /["'\s<>=(),;[\]{}]/;

  function decodeUrlText(text) {
    // When Google embeds a verification link inside a JS string, quotes and ampersands arrive escaped
    // as &amp; / &quot; / &. Quotes have to be decoded too, otherwise a tail such as
    // "...&quot;,true]" is treated as part of the URL.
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
    const decoded = decodeUrlText(text);
    for (const match of decoded.matchAll(CANDIDATE_RE)) {
      // A bare path is accepted only where a link can actually start. Without this check the path
      // inside https://evil.com/devicephoneverification/begin?... would be rewritten onto
      // accounts.google.com, letting page content choose the query of a credentialed Google request.
      if (match[3] !== undefined && match.index > 0) {
        if (!RELATIVE_LINK_BOUNDARY.test(decoded[match.index - 1])) continue;
      }
      const url = normalizeQrUrl(match[0]);
      if (url) return url;
    }
    return null;
  }

  // Bound the time spent reading a response body so the panel cannot sit on a stage forever.
  // Error messages deliberately omit the URL, which carries the verification parameters.
  // A transient network failure (proxy hiccup, service worker just woken) is retried once: that is
  // where most "Failed to fetch" reports come from.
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
        lastReason = aborted ? "request timed out after 20s" : ((e && e.message) || String(e));
        // Timeouts and HTTP status codes are deterministic failures; only network exceptions are retried.
        const retryable = !aborted && !/^HTTP \d+$/.test(lastReason) && attempt === 1;
        if (!retryable) throw new Error(label + ": " + lastReason);
        await new Promise((r) => setTimeout(r, 700));
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error(label + ": " + lastReason);
  }

  // g.co/verify/<code> is the short form of accounts.google.com/shorturl?ns=1&sc=<code>; the mapping
  // is Google's own 302. Rewritten to the same origin, the content script can expand it itself
  // instead of relying on a cross-origin fetch from the service worker, which some environments
  // block with a CORS error that surfaces as "Failed to fetch".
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

  // Same-origin expansion, available only to the content script running on accounts.google.com
  async function expandShortLink(url) {
    const sameOrigin = shortUrlToAccounts(url);
    if (!sameOrigin) throw new Error("not a g.co/verify short link, cannot expand same-origin");
    const { text, url: finalUrl } = await fetchText(sameOrigin, { credentials: "include" }, "expand g.co short link");
    const redirectTarget = normalizeQrUrl(finalUrl);
    if (redirectTarget) return redirectTarget;
    const pageLink = findQrUrl(text);
    if (pageLink) return pageLink;
    throw new Error("the short link page holds no Google verification address (" + text.length +
      " bytes) — the QR code has probably expired or has already been scanned; refresh the " +
      "verification page to get a new one");
  }

  // ---------------------------------------------------------------------------
  // Parameter extraction
  // ---------------------------------------------------------------------------

  // TL, with several fallbacks so a Google redesign does not break everything at once.
  // The TL parameter on the page URL is the most reliable source; v1.1.0 never read it, which is
  // the main cause of upstream issues #87 / #91 / #97 / #101.
  function extractTl(html, tlFromPage) {
    if (tlFromPage) return { tl: tlFromPage, from: "the TL parameter on the page URL" };

    // Current pages: AF_dataServiceRequests = {'ds:0': {id:'O6uebe', request:["AKgnsbvK..."]}}
    let m = html.match(/AF_dataServiceRequests\s*=\s*\{\s*['"]ds:0['"]\s*:\s*\{[^}]*request\s*:\s*\[\s*"([^"]+)"/);
    if (m) return { tl: m[1], from: "AF_dataServiceRequests.ds:0.request" };

    // Older pages: key:'ds:0' ... data:["..."]
    m = html.match(/key:\s*['"]ds:0['"][^}]*?data:\s*\[\s*"([^"]+)"/);
    if (m) return { tl: m[1], from: "ds:0.data (legacy)" };

    m = html.match(/ADG-[A-Za-z0-9_-]+/);
    if (m) return { tl: m[0], from: "an ADG- prefixed token" };

    m = html.match(/"TL"\s*:\s*"([^"]+)"/);
    if (m) return { tl: m[1], from: "WIZ_global_data.TL" };

    return { tl: "", from: "not found" };
  }

  // The ds:0 RPC id declared by the page. Google changes it, so it cannot be hard-coded to MypxBd.
  function extractRpcId(html) {
    const m = html.match(/AF_dataServiceRequests\s*=\s*\{\s*['"]ds:0['"]\s*:\s*\{[^}]*id\s*:\s*['"]([^'"]+)['"]/);
    return m ? m[1] : "";
  }

  // Two different tokens, easily confused:
  //   plt — the ~162 character token in the devicephoneverification/begin URL; the first argument
  //         of the current ds:0 RPC must be this one
  //   TL  — the ~64 character token on the page URL, used only as a batchexecute query parameter
  // Passing one where the other belongs is what returns status 3.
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
    // Rarely the begin URL carries no plt: take it from the page already fetched, without a new request.
    const embedded = decodeUrlText(html || "").match(/plt=([A-Za-z0-9_-]{120,})/);
    return embedded ? embedded[1] : "";
  }

  // f.sid and bl are required batchexecute parameters that v1.1.0 never sent.
  function extractSessionParams(html) {
    return {
      fsid: (html.match(/"FdrFJe":"([^"]+)"/) || [])[1] || "",
      bl: (html.match(/"cfb2h":"([^"]+)"/) || [])[1] || ""
    };
  }

  // Pull everything batchexecute needs out of the verification page, reporting what is missing.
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
      pltFrom: plt
        ? (extractPlt(opts.qrUrl, "") ? "the begin URL" : (isPltLike(tl) ? "TL (plt shaped)" : "the page body"))
        : "not found",
      rpcId: extractRpcId(page),
      ...extractSessionParams(page),
      missing
    };
  }

  // Parse the server status out of [["wrb.fr","RPC",null,null,null,[3],"generic"]]
  function parseRpcStatus(text) {
    const m = String(text || "").match(/\[(\d+)\],"generic"/);
    return m ? Number(m[1]) : null;
  }

  function describeRpcStatus(status) {
    return ERR_MEANING[status] || "unknown error";
  }

  // ---------------------------------------------------------------------------
  // The downgrade chain
  // ---------------------------------------------------------------------------
  async function downgrade(qrUrl, onStage, options) {
    const opts = options || {};
    const stage = (s) => {
      try {
        if (onStage) onStage(s);
      } catch (e) {}
    };

    stage("reading the verification page");
    const { text: html } = await fetchText(qrUrl, { credentials: "include" }, "read the verification page");

    stage("parsing SNlM0e / Qzxixc / TL");
    const t = extractTokens(html, { tlFromPage: opts.tlFromPage, qrUrl });
    if (t.missing.length) {
      throw new Error(
        "the verification page is missing " + t.missing.join(" / ") + " (" + html.length + " bytes); " +
        "usually the page had not finished loading, the session has expired, or Google renamed the field"
      );
    }

    const callRpc = async (rpcid, payload, sourcePath) => {
      const q = new URLSearchParams({ rpcids: rpcid, "source-path": sourcePath, hl: "en", rt: "c" });
      if (t.tl) q.set("tl", t.tl);
      // Only sent when the page actually provided them, rather than as empty values.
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
    // The id declared by the page wins (Google moved from MypxBd to O6uebe and others), with MypxBd
    // as the fallback. The payload shape differs: MypxBd takes a 9-tuple led by TL, while the
    // current ds:0 RPC must be led by plt.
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
        const extra = id !== "MypxBd" && !t.plt ? ", no plt available" : "";
        initErrors.push(id + "=" + best.status + " (" + describeRpcStatus(best.status) + extra + ")");
      } catch (e) {
        initErrors.push(id + "=threw (" + ((e && e.message) || String(e)) + ")");
      }
    }

    // ---- consent, for the UUID -------------------------------------------
    // Three parameter shapes, first hit wins: what Google expects for plt varies by version.
    const pltForConsent = t.plt || t.tl;
    const consentVariants = [
      "flow=browser&plt&dsh=" + encodeURIComponent(t.dsh) + "&hl=en&tl=" + encodeURIComponent(t.tl),
      "flow=browser&plt=" + encodeURIComponent(pltForConsent) + "&dsh=" + encodeURIComponent(t.dsh) + "&hl=en&tl=" + encodeURIComponent(t.tl),
      "flow=browser&dsh=" + encodeURIComponent(t.dsh) + "&hl=en&tl=" + encodeURIComponent(t.tl)
    ];

    let rid = "";
    let lastConsent = null;
    for (let i = 0; i < consentVariants.length && !rid; i++) {
      stage("reading consent for the UUID" + (i ? " (parameter set " + (i + 1) + ")" : ""));
      const { text: consentHtml, status } = await fetchText(
        ACCOUNTS + "devicephoneverification/consent?" + consentVariants[i],
        { credentials: "include" },
        "read the consent page"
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
        ? "the init RPC succeeded but consent still refused; Google may have changed what consent requires"
        : "every init RPC failed: " + (initErrors.join("; ") || "none") + ". RPC id declared by the page: " + (t.rpcId || "none");
      const err = new Error(
        "consent returned no UUID (parameter set " + lastConsent.variant + ": HTTP " + lastConsent.status +
        ", " + lastConsent.bytes + " bytes, errorHasStatus=" + lastConsent.hasErr + "). " + hint
      );
      err.detail = { initOk, initErrors, rpcId: t.rpcId, consent: lastConsent, tlFrom: t.tlFrom, pltFrom: t.pltFrom };
      throw err;
    }

    // ---- inject [3,null,4]: non-Android devices fall back to SMS/voice ----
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
