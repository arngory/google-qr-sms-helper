(() => {
  const hasRuntime = typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage;
  const D = (typeof Diag === "object" && Diag) ? Diag : null;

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

  // Record a step for the diagnostics report, and ship it to the service worker so the popup can
  // hand the whole run over as one document. Diag already redacted the payload.
  function dlog(event, data) {
    if (!D) return;
    const entry = D.log(event, data);
    if (entry && hasRuntime) sendToBackground({ action: "diagEvent", entry }).catch(() => {});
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
      if (D) D.setEnabled(Boolean(state.diagEnabled));
      if (state.spoofEnabled) restoreBtn.style.display = "block";
      const armed = state.flow && state.flow.armed;
      dlog("page-ready", { page: D && D.page(), armed: Boolean(armed) });
      if (isCloudConsole) {
        report("console_open");
        if (armed) runCloudShellStep();
      } else if (isQrPage) {
        report("qr_page");
        if (armed) waitForQrThenDowngrade();
      }
    }).catch(() => {});
  }

  // ---- step 1: Cloud Shell -> Verify ------------------------------------
  //
  // Cloud Console is a single-page app: at document_idle the top bar usually does not exist yet,
  // and parts of it can sit inside shadow roots. v1.2.1 queried once and gave up, which is why it
  // reported "could not find the terminal button" on a page that plainly has one. Now every
  // strategy is retried until the element appears or the timeout runs out, and each attempt is
  // recorded so a failure says which selectors the real page did not match.
  const SHELL_SELECTORS = [
    'button[aria-label*="Cloud Shell" i]',
    '[mattooltip*="Cloud Shell" i]',
    '[title*="Cloud Shell" i]',
    '[aria-label*="cloudshell" i]',
    '[id*="cloudshell" i]',
    '[data-testid*="cloud-shell" i]',
    '[data-testid*="cloudshell" i]',
    'button[aria-label*="Shell" i]',
    'button[aria-label*="terminal" i]',
    '[aria-label*="terminal" i]'
  ];

  // Last resort, language independent: anything whose attributes mention cloud shell at all.
  function shellByAttribute() {
    if (!D) return null;
    for (const el of D.deepQueryAll("button, [role=\"button\"], a")) {
      if (!el.attributes) continue;
      for (const a of Array.from(el.attributes)) {
        const v = (a.value || "").toLowerCase().replace(/[\s_-]/g, "");
        if (v.includes("cloudshell") && D.isVisible(el)) return el;
      }
    }
    return null;
  }

  function findShellButton() {
    for (const selector of SHELL_SELECTORS) {
      const el = D ? D.deepQuery(selector) : document.querySelector(selector);
      if (el && (!D || D.isVisible(el))) {
        findShellButton.matchedBy = selector;
        return el;
      }
    }
    const byAttr = shellByAttribute();
    if (byAttr) {
      findShellButton.matchedBy = "attribute scan: cloudshell";
      return byAttr;
    }
    return null;
  }

  // "Verify" is the English label; the console follows the account language. Only an explicit,
  // known word is ever clicked — an unknown dialog button is reported, never pressed.
  const VERIFY_WORDS = [
    "verify", "verification", "подтвердить", "проверить", "验证", "確認", "확인",
    "verificar", "vérifier", "verifizieren", "bestätigen", "verifica", "doğrula", "zweryfikuj"
  ];

  function verifyCandidates() {
    const scope = D
      ? D.deepQueryAll('[role="dialog"], mat-dialog-container, .cdk-overlay-container, .mat-mdc-dialog-container')
      : Array.from(document.querySelectorAll('[role="dialog"]'));
    const buttons = [];
    const collect = (root) => {
      const found = D ? D.deepQueryAll('button, a[role="button"], [role="button"]', root)
                      : Array.from(root.querySelectorAll("button, a"));
      for (const b of found) if (!buttons.includes(b)) buttons.push(b);
    };
    for (const s of scope) collect(s);
    // Older consoles render the prompt inline rather than in a dialog.
    if (!buttons.length) collect(document);
    return buttons;
  }

  function findVerifyButton() {
    for (const b of verifyCandidates()) {
      const text = (b.textContent || "").trim().toLowerCase();
      if (!text || text.length > 30) continue;
      if (VERIFY_WORDS.some((w) => text === w || text.startsWith(w))) {
        if (!D || D.isVisible(b)) return b;
      }
    }
    return null;
  }

  async function runCloudShellStep() {
    if (started) return;
    started = true;
    btn.disabled = true;
    statusEl.textContent = t("statusWaitingShell");
    report("await_shell");
    dlog("shell-search-start", { selectors: SHELL_SELECTORS });

    const shell = await (D
      ? D.waitFor(findShellButton, { timeout: 30000, every: 500 })
      : Promise.resolve({ el: findShellButton(), waitedMs: 0 }));

    if (!shell.el) {
      // This is the failure we cannot reproduce without an account, so capture the page here.
      const snap = D ? D.collect("cloud-shell-not-found") : null;
      dlog("shell-not-found", { waitedMs: shell.waitedMs, snapshot: snap });
      statusEl.textContent = t("statusNoTerminalButton");
      lastError = buildLocalReport("cloud-shell-not-found", snap);
      copyBtn.style.display = "inline-block";
      report("error", t("statusNoTerminalButton"));
      btn.disabled = false;
      started = false;
      return;
    }

    dlog("shell-found", {
      matchedBy: findShellButton.matchedBy,
      waitedMs: shell.waitedMs,
      element: D && D.describeElement(shell.el)
    });
    shell.el.click();
    statusEl.textContent = t("statusTerminalClicked");
    report("await_verify");

    const verify = await (D
      ? D.waitFor(findVerifyButton, { timeout: 20000, every: 500 })
      : Promise.resolve({ el: findVerifyButton(), waitedMs: 0 }));

    if (!verify.el) {
      const candidates = verifyCandidates()
        .map((b) => (D ? D.describeElement(b) : { text: (b.textContent || "").trim() }))
        .slice(0, 20);
      const snap = D ? D.collect("verify-not-found") : null;
      dlog("verify-not-found", { waitedMs: verify.waitedMs, candidates, snapshot: snap });
      // Either Google is not asking for verification, or the button is worded in a language the
      // list above does not cover. Both are reported rather than guessed at with a blind click.
      const message = candidates.length ? t("statusVerifyUnrecognised") : t("statusNoVerifyDialog");
      statusEl.textContent = message;
      lastError = buildLocalReport("verify-not-found", snap, { candidates });
      copyBtn.style.display = "inline-block";
      report("no_verify", message);
      btn.disabled = false;
      started = false;
      return;
    }

    dlog("verify-found", { waitedMs: verify.waitedMs, element: D && D.describeElement(verify.el) });
    verify.el.click();
    statusEl.textContent = t("statusVerifyClicked");
  }

  // A report the user can paste even when the popup is not open.
  function buildLocalReport(reason, snapshot, extra) {
    try {
      return JSON.stringify({
        reason,
        version: version.trim(),
        page: D && D.page(),
        snapshot,
        ...(extra || {}),
        events: D ? D.events() : []
      }, null, 2);
    } catch (e) {
      return reason;
    }
  }

  // ---- step 2: the QR page ----------------------------------------------
  // The QR image and its link appear after the page settles, so wait for one before acting.
  function waitForQrThenDowngrade() {
    const find = () => QRCore.findQrUrl(document.body.innerText) ||
      QRCore.findQrUrl(document.documentElement.innerHTML);
    if (!D) { runDowngrade(); return; }
    D.waitFor(() => (find() ? document.documentElement : null), { timeout: 20000, every: 700 })
      .then((res) => {
        dlog("qr-wait", { waitedMs: res.waitedMs, found: Boolean(res.el) });
        runDowngrade();
      });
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
    dlog("qr-not-found", { hasBarcodeDetector: typeof window.BarcodeDetector === "function", decodeError });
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
            dlog("downgrade-stage", { stage: s });
          }, { tlFromPage });
        } catch (inlineErr) {
          dlog("downgrade-inline-failed", { error: inlineErr.message });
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
      dlog("downgrade-result", {
        downgraded, modStatus: res.modStatus, initOk: res.initOk,
        initErrors: res.initErrors, tlFrom: res.tlFrom, pltFrom: res.pltFrom, rpcId: res.rpcId
      });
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
      dlog("downgrade-failed", { error: message });
      statusEl.textContent = "❌ " + message;
      showDiagnostics(message + "\n" +
        (e && e.detail ? JSON.stringify(e.detail) + "\n" : "") + ((e && e.stack) || ""));
      report("error", message);
    }
  }
})();
