(() => {
  const hasRuntime = typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage;

  // Localised string. Falls back to the key so a missing entry is obvious rather than blank.
  function t(key, subs) {
    if (typeof chrome !== "undefined" && chrome.i18n && chrome.i18n.getMessage) {
      const msg = chrome.i18n.getMessage(key, subs);
      if (msg) return msg;
    }
    return key;
  }

  // The service worker is recycled freely; retry once when the channel is closed.
  async function sendToBackground(payload) {
    try {
      return await chrome.runtime.sendMessage(payload);
    } catch (e) {
      await new Promise((r) => setTimeout(r, 400));
      return await chrome.runtime.sendMessage(payload);
    }
  }

  function report(stage, detail) {
    if (!hasRuntime) return Promise.resolve(null);
    return sendToBackground({ action: "reportStage", stage, detail }).catch(() => null);
  }

  const isCloudConsole = location.hostname === "console.cloud.google.com";
  const onAccounts = location.hostname === "accounts.google.com";
  // The QR page lives under several paths depending on the entry point, so match on "qrcode"
  // rather than one hard-coded route.
  const isQrPage = onAccounts && location.pathname.includes("qrcode");

  // On the method-selection and code-entry pages the extension reports where you are and then
  // keeps its hands off: the phone number and the 6-digit code are yours to enter.
  if (onAccounts && location.pathname.startsWith("/uplevelingstep/")) {
    report("selection");
    return;
  }

  if (!isCloudConsole && !isQrPage) {
    return;
  }

  // The TL on the page URL is the most reliable source; v1.1.0 never read it, which is the most
  // common cause of "the verification page is missing SNlM0e / Qzxixc / TL".
  function tlFromPageUrl() {
    const m = location.search.match(/[?&]TL=([^&]+)/i);
    if (!m) return "";
    try {
      return decodeURIComponent(m[1]);
    } catch (e) {
      return m[1];
    }
  }

  const panel = document.createElement("div");
  panel.style.cssText = "position:fixed;bottom:20px;right:20px;z-index:999999;background:#1a73e8;color:#fff;padding:12px 16px;border-radius:10px;box-shadow:0 4px 16px rgba(0,0,0,0.25);font-family:system-ui,sans-serif;font-size:13px;display:flex;flex-direction:column;gap:8px;min-width:260px;max-width:340px;";

  const title = document.createElement("div");
  title.style.cssText = "font-weight:600;font-size:14px;display:flex;justify-content:space-between;align-items:center;";
  const version = (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getManifest)
    ? " v" + chrome.runtime.getManifest().version
    : "";
  title.textContent = "⚡ " + t("panelTitle") + version;
  panel.appendChild(title);

  const statusEl = document.createElement("div");
  statusEl.style.cssText = "font-size:12px;color:#e8f0fe;word-break:break-word;line-height:1.4;";
  panel.appendChild(statusEl);

  // The main action button must be the first <button> created: the tests rely on that order.
  const btn = document.createElement("button");
  btn.style.cssText = "background:#fff;color:#1a73e8;border:none;padding:8px 12px;border-radius:6px;font-weight:600;cursor:pointer;font-size:13px;";
  panel.appendChild(btn);

  const restoreBtn = document.createElement("button");
  restoreBtn.style.cssText = "background:transparent;color:#e8f0fe;border:1px solid rgba(255,255,255,0.5);padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;display:none;";
  restoreBtn.textContent = t("btnRestoreDesktop");
  restoreBtn.onclick = async () => {
    await sendToBackground({ action: "setSpoof", enabled: false });
    restoreBtn.style.display = "none";
    statusEl.textContent = t("statusRestored");
  };
  panel.appendChild(restoreBtn);

  // When the RPC chain fails, usually because Google changed the endpoint again, the old
  // URL-building path is still worth a try.
  const manualBtn = document.createElement("button");
  manualBtn.style.cssText = "background:rgba(255,255,255,0.18);color:#fff;border:none;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;display:none;";
  manualBtn.textContent = t("btnManualJump");
  panel.appendChild(manualBtn);

  const copyBtn = document.createElement("button");
  copyBtn.style.cssText = "background:rgba(255,255,255,0.18);color:#fff;border:none;padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;display:none;";
  copyBtn.textContent = t("btnCopyDiagnostics");
  copyBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(lastError || statusEl.textContent);
      copyBtn.textContent = t("btnCopied");
      setTimeout(() => { copyBtn.textContent = t("btnCopyDiagnostics"); }, 1500);
    } catch (e) {}
  };
  panel.appendChild(copyBtn);

  document.body.appendChild(panel);

  let lastError = "";
  let started = false;

  if (isCloudConsole) {
    statusEl.textContent = t("panelConsoleIntro");
    btn.textContent = t("btnOpenCloudShell");
    btn.onclick = runCloudShellStep;
  } else if (isQrPage) {
    const tl = tlFromPageUrl();
    statusEl.textContent = tl ? t("statusQrWithTl", [tl.slice(0, 12)]) : t("statusQrNoTl");
    btn.textContent = t("btnDowngrade");
    btn.onclick = runDowngrade;
    manualBtn.onclick = () => {
      statusEl.textContent = t("statusManualJumping");
      location.replace(buildTargetUrl());
    };
    copyBtn.style.display = "inline-block";
  }

  // Ask the service worker whether a guided run is armed, and pick up from there.
  if (hasRuntime) {
    chrome.runtime.sendMessage({ action: "getState" }).then((state) => {
      if (!state || !state.ok) return;
      if (state.spoofEnabled) restoreBtn.style.display = "block";
      const armed = state.flow && state.flow.armed;
      if (isCloudConsole) {
        report(armed ? "console_open" : "console_open");
        if (armed) setTimeout(runCloudShellStep, 1200);
      } else if (isQrPage) {
        report("qr_page");
        if (armed) waitForQrThenDowngrade();
      }
    }).catch(() => {});
  }

  // ---- step 1: Cloud Shell -> Verify ------------------------------------
  function runCloudShellStep() {
    if (started) return;
    started = true;
    const shellBtn = document.querySelector('button[aria-label*="Cloud Shell"], button[mattooltip*="Cloud Shell"], [id*="cloudshell"]');
    if (!shellBtn) {
      statusEl.textContent = t("statusNoTerminalButton");
      report("error", t("statusNoTerminalButton"));
      started = false;
      return;
    }
    shellBtn.click();
    statusEl.textContent = t("statusTerminalClicked");
    report("await_verify");

    // The Verify dialog is rendered asynchronously; poll instead of guessing one delay.
    let waited = 0;
    const tick = setInterval(() => {
      waited += 500;
      const verifyBtn = Array.from(document.querySelectorAll("button, a"))
        .find((b) => b.textContent.trim() === "Verify");
      if (verifyBtn) {
        clearInterval(tick);
        verifyBtn.click();
        statusEl.textContent = t("statusVerifyClicked");
        return;
      }
      if (waited >= 12000) {
        clearInterval(tick);
        statusEl.textContent = t("statusNoVerifyDialog");
        report("no_verify", t("statusNoVerifyDialog"));
        started = false;
      }
    }, 500);
  }

  // ---- step 2: the QR page ----------------------------------------------
  // The QR image and its link appear after the page settles, so wait for one before acting.
  function waitForQrThenDowngrade() {
    let waited = 0;
    const tick = setInterval(() => {
      waited += 700;
      const found = QRCore.findQrUrl(document.body.innerText) ||
        QRCore.findQrUrl(document.documentElement.innerHTML);
      if (found || waited >= 20000) {
        clearInterval(tick);
        runDowngrade();
      }
    }, 700);
  }

  // Building the target URL is kept separate so it can also be triggered by hand after an RPC failure.
  function buildTargetUrl() {
    const params = new URLSearchParams(location.search);
    let cont = params.get("continue") || "";
    if (cont && cont.startsWith("https://accounts.google.com/uplevelingstep/")) {
      cont = cont.replace(/&idv_xdevice=[^&]*/g, "");
      cont = cont.replace(/([?&])authuser(&|$)/, "$1authuser=0$2");
      return cont + "&idv_xdevice=1";
    }
    // Plain sign-in entry point: drop the trailing /qrcode, clean the parameters, add idv_xdevice=1.
    let target = location.href.replace(/\/qrcode(?=[?#]|$)/, "");
    target = target.replace(/&idv_xdevice=[^&]*/g, "");
    return target + (target.includes("?") ? "&" : "?") + "idv_xdevice=1";
  }

  async function extractQrUrlFromPage() {
    // Read the verification link from the page first, on every platform, so that a native decoding
    // branch cannot mask a usable fallback.
    const pageUrl = QRCore.findQrUrl(document.body.innerText) ||
      QRCore.findQrUrl(document.documentElement.innerHTML);
    if (pageUrl) return pageUrl;

    let decodeError = "";
    if (typeof window.BarcodeDetector === "function") {
      try {
        const detector = new BarcodeDetector({ formats: ["qr_code"] });
        const mediaEls = Array.from(document.querySelectorAll("img, canvas"));
        for (const el of mediaEls) {
          try {
            if (!el.clientWidth || !el.clientHeight) continue;
            const width = el.naturalWidth || el.width || el.clientWidth;
            const height = el.naturalHeight || el.height || el.clientHeight;
            const c = document.createElement("canvas");
            c.width = width;
            c.height = height;
            const ctx = c.getContext("2d");
            if (!ctx) continue;
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, c.width, c.height);
            ctx.drawImage(el, 0, 0, c.width, c.height);
            const codes = await detector.detect(c);
            for (const code of codes || []) {
              const url = QRCore.normalizeQrUrl(code.rawValue);
              if (url) return url;
            }
          } catch (e) {
            decodeError = (e && e.message) || String(e);
          }
        }
      } catch (e) {
        decodeError = (e && e.message) || String(e);
      }
    } else {
      decodeError = t("errNoBarcodeDetector");
    }
    // The page may have finished rendering while decoding ran; look once more.
    const lateUrl = QRCore.findQrUrl(document.body.innerText) ||
      QRCore.findQrUrl(document.documentElement.innerHTML);
    if (lateUrl) return lateUrl;
    throw new Error(t("errNoQrFound", [decodeError ? t("errNativeDecodeFailed", [decodeError]) : ""]));
  }

  // Expand g.co/verify/<code>: same-origin in the page first, which avoids both CORS and the MV3
  // lifecycle, then the service worker, which can follow the real g.co redirect.
  async function resolveShortLink(shortUrl) {
    let inlineError = "";
    if (QRCore.shortUrlToAccounts(shortUrl)) {
      try {
        statusEl.textContent = t("statusExpandInline");
        return await QRCore.expandShortLink(shortUrl);
      } catch (e) {
        inlineError = (e && e.message) || String(e);
      }
    }

    statusEl.textContent = t("statusExpandBackground");
    const resolved = await sendToBackground({ action: "resolveQrUrl", url: shortUrl });
    if (!resolved || !resolved.ok) {
      const detail = (inlineError ? "in page " + inlineError + "; " : "") +
        "service worker " + ((resolved && resolved.error) || t("errNoResponse"));
      throw new Error(t("errShortLinkFailed", [detail]));
    }
    const url = QRCore.normalizeQrUrl(resolved.url);
    if (!url || !url.startsWith("https://accounts.google.com/")) {
      throw new Error(t("errShortLinkNotGoogle", [String(resolved.url || "").slice(0, 80)]));
    }
    return url;
  }

  function showDiagnostics(detail) {
    lastError = detail;
    copyBtn.style.display = "inline-block";
    manualBtn.style.display = "inline-block";
    btn.disabled = false;
    btn.textContent = t("btnRetryDowngrade");
  }

  async function runDowngrade() {
    const tlFromPage = tlFromPageUrl();
    try {
      btn.disabled = true;
      copyBtn.style.display = "none";
      manualBtn.style.display = "none";
      btn.textContent = t("statusDetecting");
      let qrUrl = await extractQrUrlFromPage();

      if (hasRuntime) {
        await sendToBackground({ action: "setSpoof", enabled: true });
        restoreBtn.style.display = "block";
      }

      if (!qrUrl.startsWith("https://accounts.google.com/")) {
        qrUrl = await resolveShortLink(qrUrl);
      }

      statusEl.textContent = t("statusInjecting");

      let res;
      if (qrUrl.startsWith("https://accounts.google.com/")) {
        // Preferred: run it in the page, same-origin and with cookies, independent of the
        // service worker message channel.
        try {
          res = await QRCore.downgrade(qrUrl, (s) => {
            statusEl.textContent = t("statusStage", [s]);
            report("downgrading", s);
          }, { tlFromPage });
        } catch (inlineErr) {
          try {
            res = await sendToBackground({ action: "downgradeQr", qrUrl, tlFromPage });
            if (!res || !res.ok) throw new Error((res && res.error) || t("errNoResponse"));
          } catch (bgErr) {
            throw new Error(t("errBackgroundFallback", [inlineErr.message, (bgErr && bgErr.message) || String(bgErr)]));
          }
        }
      } else {
        res = await sendToBackground({ action: "downgradeQr", qrUrl, tlFromPage });
      }

      if (!res || !res.ok) {
        throw new Error((res && res.error) || t("errNoResponse"));
      }

      const downgraded = res.downgraded || QRCore.isDowngraded(res.ydResp);
      if (!downgraded) {
        if (hasRuntime) {
          await sendToBackground({ action: "setSpoof", enabled: false }).catch(() => {});
          restoreBtn.style.display = "none";
        }
        const code = (res.modStatus === undefined || res.modStatus === null)
          ? ""
          : t("statusNoFallbackCode", [String(res.modStatus), QRCore.describeRpcStatus(res.modStatus)]);
        statusEl.textContent = t("statusNoFallbackState", [code]);
        showDiagnostics(
          "modStatus=" + res.modStatus + "\ninitOk=" + res.initOk +
          "\ninitErrors=" + JSON.stringify(res.initErrors || []) +
          "\nTL source=" + res.tlFrom + "\nplt source=" + res.pltFrom +
          "\npage RPC id=" + res.rpcId + "\n\n" + String(res.ydResp).slice(0, 600)
        );
        report("error", t("statusNoFallbackState", [code]));
        return;
      }

      statusEl.textContent = t("statusInjected", [res.tlFrom]);
      await new Promise((r) => setTimeout(r, 600));
      location.replace(buildTargetUrl());
    } catch (e) {
      if (hasRuntime) {
        await sendToBackground({ action: "setSpoof", enabled: false }).catch(() => {});
        restoreBtn.style.display = "none";
      }
      const message = (e && e.message) || String(e);
      statusEl.textContent = "❌ " + message;
      showDiagnostics(message + "\n" +
        (e && e.detail ? JSON.stringify(e.detail) + "\n" : "") + ((e && e.stack) || ""));
      report("error", message);
    }
  }
})();
