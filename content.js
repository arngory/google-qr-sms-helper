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

  // No reachable top means this *is* the top document.
  const isTop = typeof window === "undefined" || !window.top || window.top === window;
  const isCloudConsole = location.hostname === "console.cloud.google.com";
  const isShellHost = location.hostname === "shell.cloud.google.com";
  const onAccounts = location.hostname === "accounts.google.com";
  // The QR page lives under several paths depending on the entry point, so match on "qrcode"
  // rather than one hard-coded route.
  const isQrPage = onAccounts && location.pathname.includes("qrcode");

  // A real console loads in about a minute, and the Cloud Shell panel takes about as long again.
  // v1.2.2 gave up after 20s and reported a missing button on a page that was simply still
  // loading, so the budgets here are deliberately generous.
  const SHELL_TIMEOUT_MS = 90000;
  const VERIFY_TIMEOUT_MS = 180000;
  // Returned by the top frame's wait instead of an element: the prompt is in a frame we cannot
  // reach from here, so waiting longer in this document would be pointless.
  const SHELL_FRAME = { shellFrame: true };

  // Injected scripts can arrive twice (a static match plus an explicit injection); run once.
  if (window.__gqshLoaded) return;
  window.__gqshLoaded = true;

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
    // Older consoles render the prompt inline rather than in a dialog. Remember which of the two
    // happened: v1.2.2 said "a dialog appeared" even when the list came from this fallback, which
    // is how a report could claim a dialog on a page that had none.
    verifyCandidates.inDialog = buttons.length > 0;
    if (!buttons.length) collect(document);
    return buttons;
  }

  // Cloud Shell asks for identity verification roughly once per account. When it does not ask,
  // the frame simply boots a terminal — these are the controls a real report showed in that case,
  // and recognising them is what separates "no challenge" from "still loading".
  const TERMINAL_MARKERS = [
    '[aria-label*="Terminal settings" i]',
    '[aria-label*="Open a new tab" i]',
    '[aria-label*="Close Terminal" i]',
    '[aria-label*="Web Preview" i]',
    '[aria-label*="Session information" i]'
  ];
  const TERMINAL_UP = { terminal: true };

  function terminalUp() {
    if (!D) return false;
    for (const selector of TERMINAL_MARKERS) {
      const el = D.deepQuery(selector);
      if (el && D.isVisible(el)) return true;
    }
    return false;
  }

  // The Cloud Shell panel renders its contents in a cross-origin frame. Returns that frame's src
  // when one is on the page, so a failure to find Verify names the real reason.
  function shellFrameSrc() {
    try {
      for (const f of Array.from(document.querySelectorAll("iframe"))) {
        const src = f.getAttribute("src") || "";
        if (/^https:\/\/shell\.cloud\.google\.com\//.test(src)) return src.split("?")[0];
      }
    } catch (e) {}
    return "";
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

  // A diagnostics report from a real console settled where the Verify prompt lives: not in the
  // top document at all. Clicking [>_] opens a panel whose contents come from a cross-origin
  // https://shell.cloud.google.com/embeddedcloudshell frame, so no selector in the top page can
  // reach that button — the inventory of all 31 controls, shadow roots included, had no Verify
  // in it. Inside a frame the only job is to find Verify and click it: no panel, and no stage
  // report that could end the run for the whole tab.
  if (!isTop || isShellHost) {
    runFrameAgent();
    return;
  }

  // The method chooser. Antigravity (and any other Gemini Code Assist sign-in) drops you here
  // directly, which is the page the extension used to walk away from. It still never touches the
  // phone number or the 6-digit code — those are yours — but it will ask Google for the list a
  // mobile device would be offered, and say whether that changed anything.
  const isSelectionPage = onAccounts && location.pathname.startsWith("/uplevelingstep/");

  if (!isCloudConsole && !isQrPage && !isSelectionPage) {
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
  panel.id = "gqsh-panel";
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

  // The embedded shell is a cross-origin frame inside the console; the same terminal opened as a
  // page of its own is an ordinary document, which the extension can read without any of that.
  const shellTabBtn = document.createElement("button");
  shellTabBtn.style.cssText = "background:transparent;color:#e8f0fe;border:1px solid rgba(255,255,255,0.5);padding:6px 10px;border-radius:6px;cursor:pointer;font-size:12px;display:none;";
  shellTabBtn.textContent = t("btnOpenShellTab");
  shellTabBtn.onclick = () => { location.href = "https://shell.cloud.google.com/?show=terminal"; };
  panel.appendChild(shellTabBtn);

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
  let runArmed = false;

  // Shapes, not values: lengths and hosts say what step 2 has to work with, and a TL or a
  // continue target pasted into an issue would be a live credential.
  function describeQrPage() {
    const params = new URLSearchParams(location.search);
    const info = {
      path: location.pathname,
      tlOnPageUrl: tlFromPageUrl().length,
      flowName: params.get("flowName") || "",
      idvXdevice: params.has("idv_xdevice"),
      barcodeDetector: typeof BarcodeDetector === "function",
      continueTo: null,
      manualTarget: ""
    };
    try {
      const u = new URL(params.get("continue") || "");
      const inner = new URLSearchParams(u.search);
      let innerHost = "";
      try { innerHost = new URL(inner.get("continue") || "").hostname; } catch (e) {}
      info.continueTo = {
        host: u.hostname,
        path: u.pathname,
        tl: (inner.get("TL") || "").length,
        thenTo: innerHost
      };
    } catch (e) {}
    try { const m = new URL(buildTargetUrl()); info.manualTarget = m.hostname + m.pathname; } catch (e) {}
    return info;
  }

  if (isCloudConsole) {
    statusEl.textContent = t("panelConsoleIntro");
    btn.textContent = t("btnOpenCloudShell");
    btn.onclick = runCloudShellStep;
    shellTabBtn.style.display = "inline-block";
  } else if (isSelectionPage) {
    const methods = listMethods();
    statusEl.textContent = methods.length
      ? t("statusSelectionMethods", [String(methods.length)])
      : t("statusSelectionNoMethods");
    btn.textContent = t("btnAskForMoreMethods");
    btn.onclick = askForMoreMethods;
    copyBtn.style.display = "inline-block";
  } else if (isQrPage) {
    const tl = tlFromPageUrl();
    statusEl.textContent = tl ? t("statusQrWithTl", [tl.slice(0, 12)]) : t("statusQrNoTl");
    btn.textContent = t("btnDowngrade");
    btn.onclick = runDowngrade;
    manualBtn.onclick = () => manualJump("button");
    // On Linux Chrome BarcodeDetector is usually missing, so the whole RPC route depends on the
    // link being in the page HTML. The manual jump needs only the continue parameter, so it is
    // offered from the start rather than only after a failure.
    manualBtn.style.display = "inline-block";
    copyBtn.style.display = "inline-block";
  }

  // Ask the service worker whether a guided run is armed, and pick up from there.
  if (hasRuntime) {
    chrome.runtime.sendMessage({ action: "getState" }).then((state) => {
      if (!state || !state.ok) return;
      if (D) D.setEnabled(Boolean(state.diagEnabled));
      if (state.spoofEnabled) restoreBtn.style.display = "block";
      const armed = state.flow && state.flow.armed;
      runArmed = Boolean(armed);
      dlog("page-ready", { page: D && D.page(), armed: runArmed });
      if (isCloudConsole) {
        report("console_open");
        if (armed) runCloudShellStep();
      } else if (isSelectionPage) {
        report("selection");
        describeSelection(Boolean(state.spoofEnabled));
      } else if (isQrPage) {
        report("qr_page");
        // Everything step 2 depends on, in one event: where the TL is, where the continue points,
        // and whether this browser can decode a QR at all. No values, only shapes.
        dlog("qr-page-info", describeQrPage());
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

  // Cloud Console paints a placeholder into the top bar before Angular hydrates the real control:
  // class "pcc-deferred-button-placeholder", same aria-label, no click handler. A report from a
  // real console caught exactly that — a click 2.4s in that went nowhere — so a placeholder is
  // only ever clicked as a last resort, after waiting for the real button.
  function classOf(el) {
    const c = el && el.className;
    if (!c) return "";
    return String(c.baseVal !== undefined ? c.baseVal : c);
  }

  function isPlaceholder(el) {
    return /placeholder/i.test(classOf(el));
  }

  // Last resort, language independent: anything whose attributes mention cloud shell at all.
  function shellByAttribute(allowPlaceholder) {
    if (!D) return null;
    for (const el of D.deepQueryAll("button, [role=\"button\"], a")) {
      if (!el.attributes) continue;
      if (!allowPlaceholder && isPlaceholder(el)) continue;
      for (const a of Array.from(el.attributes)) {
        const v = (a.value || "").toLowerCase().replace(/[\s_-]/g, "");
        if (v.includes("cloudshell") && D.isVisible(el)) return el;
      }
    }
    return null;
  }

  function findShellButton(allowPlaceholder) {
    for (const selector of SHELL_SELECTORS) {
      const all = D ? D.deepQueryAll(selector) : Array.from(document.querySelectorAll(selector));
      for (const el of all) {
        if (D && !D.isVisible(el)) continue;
        if (!allowPlaceholder && isPlaceholder(el)) continue;
        findShellButton.matchedBy = selector + (isPlaceholder(el) ? " (placeholder)" : "");
        return el;
      }
    }
    const byAttr = shellByAttribute(allowPlaceholder);
    if (byAttr) {
      findShellButton.matchedBy = "attribute scan: cloudshell" + (isPlaceholder(byAttr) ? " (placeholder)" : "");
      return byAttr;
    }
    return null;
  }

  // Did the click actually do anything? Either the panel is in the page or its frame is.
  function shellOpened() {
    if (shellFrameSrc()) return true;
    if (!D) return false;
    return Boolean(D.deepQuery('[aria-label*="Cloud Shell" i][role="complementary"], cfc-panel[aria-label*="Cloud Shell" i]'));
  }

  // A click that lands before the handler is attached is swallowed silently. Rather than wait out
  // three minutes on it, click again while nothing has opened — but never once it has, because
  // the same button closes the panel again.
  function retryShellClick(first) {
    let tries = 0;
    const timer = setInterval(() => {
      if (shellOpened() || tries >= 2) { clearInterval(timer); return; }
      tries += 1;
      const again = findShellButton(false) || first;
      dlog("shell-click-retry", {
        attempt: tries,
        matchedBy: findShellButton.matchedBy,
        element: D && D.describeElement(again)
      });
      try { again.click(); } catch (e) {}
    }, 8000);
  }

  async function runCloudShellStep() {
    if (started) return;
    started = true;
    btn.disabled = true;
    statusEl.textContent = t("statusWaitingShell");
    report("await_shell");
    dlog("shell-search-start", { selectors: SHELL_SELECTORS });

    const shell = await (D
      ? D.waitFor(() => findShellButton(false), { timeout: SHELL_TIMEOUT_MS, every: 500 })
      : Promise.resolve({ el: findShellButton(false), waitedMs: 0 }));

    // Only after the full budget is a placeholder better than nothing.
    if (!shell.el) {
      const stub = findShellButton(true);
      if (stub) {
        dlog("shell-placeholder-only", { waitedMs: shell.waitedMs, element: D && D.describeElement(stub) });
        shell.el = stub;
      }
    }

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
    retryShellClick(shell.el);
    statusEl.textContent = t("statusTerminalClicked");
    report("await_verify");

    // Show the wait, and record what the page gained while it ran: whether the shell frame turned
    // up is exactly what separates "still loading" from "nothing happened".
    let waitedSec = 0;
    const ticker = setInterval(() => {
      waitedSec += 5;
      statusEl.textContent = t("statusWaitingVerifyFor", [String(waitedSec)]);
      if (waitedSec === 20 || waitedSec === 60 || waitedSec === 120) {
        dlog("verify-wait", {
          waitedMs: waitedSec * 1000,
          frames: D && D.frames(),
          controls: D ? D.inventory().length : 0
        });
      }
    }, 5000);

    const verify = await (D
      ? D.waitFor(() => findVerifyButton() || (shellFrameSrc() ? SHELL_FRAME : null),
                  { timeout: VERIFY_TIMEOUT_MS, every: 1000 })
      : Promise.resolve({ el: findVerifyButton(), waitedMs: 0 }));
    clearInterval(ticker);

    // The prompt is inside the Cloud Shell frame. Clicking it needs access to that host, which is
    // opt-in from the popup; without it the honest move is to say so and let the user click.
    if (verify.el === SHELL_FRAME) {
      const src = shellFrameSrc();
      let access = false;
      if (hasRuntime) {
        const st = await sendToBackground({ action: "getState" }).catch(() => null);
        access = Boolean(st && st.shellAccess);
      }
      dlog("verify-in-shell-frame", { waitedMs: verify.waitedMs, src, shellAccess: access });
      statusEl.textContent = access ? t("statusShellFrameWatching") : t("statusShellFrameBlocked");
      if (!access) {
        lastError = buildLocalReport("verify-in-shell-frame",
          D ? D.collect("verify-in-shell-frame") : null, { src, shellAccess: access });
        copyBtn.style.display = "inline-block";
      }
      // Deliberately not a terminal stage: the frame agent or the user still finishes step 1,
      // and the run must stay armed so the QR page is picked up when it loads.
      report("await_verify", statusEl.textContent);
      // The frame cannot write to this panel across origins, so mirror what it concludes.
      watchFrameOutcome();
      return;
    }

    if (!verify.el) {
      const candidates = verifyCandidates()
        .map((b) => (D ? D.describeElement(b) : { text: (b.textContent || "").trim() }))
        .slice(0, 20);
      const snap = D ? D.collect("verify-not-found") : null;
      dlog("verify-not-found", { waitedMs: verify.waitedMs, candidates, snapshot: snap });
      // Either Google is not asking for verification, or the button is worded in a language the
      // list above does not cover. Both are reported rather than guessed at with a blind click.
      const message = verifyCandidates.inDialog ? t("statusVerifyUnrecognised") : t("statusNoVerifyDialog");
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

  // ---- step 1, inside a frame -------------------------------------------
  //
  // Runs in the Cloud Shell frame (and in any other subframe of a matched page). It owns no UI and
  // reports no terminal stage: it finds Verify, clicks it, and records what it saw. Access to
  // shell.cloud.google.com is an optional permission, so on most installs this never runs there
  // until the user grants it from the popup.
  async function runFrameAgent() {
    try {
      await frameAgent();
    } catch (e) {
      // A frame has no panel to show an error in, so record it: a silent frame agent is the one
      // failure mode that would look exactly like "Google never showed a Verify button".
      dlog("frame-agent-error", { host: location.hostname, error: (e && e.message) || String(e) });
    }
  }

  async function frameAgent() {
    if (!hasRuntime) return;
    let state = null;
    try { state = await chrome.runtime.sendMessage({ action: "getState" }); } catch (e) { return; }
    if (!state || !state.ok) return;
    if (D) D.setEnabled(Boolean(state.diagEnabled));

    if (onAccounts) {
      // Nothing to click in an accounts frame. Record it if the QR page ever lands inside one,
      // because that would need handling of its own rather than a guess now.
      if (isQrPage) dlog("qr-page-in-frame", { page: D && D.page() });
      return;
    }
    const armed = state.flow && state.flow.armed;
    dlog("frame-ready", { host: location.hostname, page: D && D.page(), armed: Boolean(armed) });
    // The console's own utility frames (bscframe, pangolin) never hold the prompt, and four
    // agents each waiting three minutes in them would bury the report. Only the Cloud Shell
    // frame is worth watching — and not its blank OAuth helper frames either.
    if (!isShellHost || !armed) return;
    if (location.pathname.startsWith("/blank/")) return;

    // Three minutes of silence is indistinguishable from a broken agent, so say what the frame
    // holds while waiting: this is the inventory that will name the real Verify control.
    let sec = 0;
    const ticker = setInterval(() => {
      sec += 10;
      if (sec === 10 || sec === 45) {
        dlog("frame-wait", {
          host: location.hostname,
          waitedMs: sec * 1000,
          path: D && D.page() && D.page().path,
          controls: D ? D.inventory().slice(0, 20) : [],
          frames: D && D.frames()
        });
      } else if (sec === 90 || sec === 150) {
        dlog("frame-wait", {
          host: location.hostname,
          waitedMs: sec * 1000,
          controls: D ? D.inventory().length : 0,
          frames: D && D.frames()
        });
      }
    }, 10000);

    const verify = await (D
      ? D.waitFor(() => findVerifyButton() || (terminalUp() ? TERMINAL_UP : null),
                  { timeout: VERIFY_TIMEOUT_MS, every: 1000 })
      : Promise.resolve({ el: findVerifyButton(), waitedMs: 0 }));

    // The terminal is up. Give a prompt that renders just after it a short grace period, then
    // stop waiting: three more minutes would not produce a dialog this account is not being
    // shown. Cloud Shell asks once per account, and an account already verified is never asked.
    if (verify.el === TERMINAL_UP) {
      const late = await D.waitFor(findVerifyButton, { timeout: 20000, every: 1000 });
      if (!late.el) {
        clearInterval(ticker);
        dlog("shell-no-challenge", {
          host: location.hostname,
          waitedMs: verify.waitedMs + late.waitedMs,
          controls: D ? D.inventory().slice(0, 15) : []
        });
        report("no_challenge", location.hostname);
        return;
      }
      verify.el = late.el;
      verify.waitedMs += late.waitedMs;
    }
    clearInterval(ticker);

    if (!verify.el) {
      dlog("verify-not-found", {
        where: "frame",
        host: location.hostname,
        waitedMs: verify.waitedMs,
        inDialog: Boolean(verifyCandidates.inDialog),
        candidates: verifyCandidates().slice(0, 20).map((b) => D && D.describeElement(b)),
        snapshot: D ? D.collect("verify-not-found-in-frame") : null
      });
      return;
    }

    dlog("verify-found", {
      where: "frame",
      host: location.hostname,
      waitedMs: verify.waitedMs,
      element: D && D.describeElement(verify.el)
    });
    verify.el.click();
    report("verify_clicked", location.hostname);
  }

  // Poll the run state so the panel can report what the Cloud Shell frame found, including the
  // case where Cloud Shell never asks for verification at all.
  function watchFrameOutcome() {
    if (!hasRuntime) return;
    let polls = 0;
    const timer = setInterval(async () => {
      polls += 1;
      if (polls > 80) { clearInterval(timer); return; }
      const st = await sendToBackground({ action: "getState" }).catch(() => null);
      const stage = st && st.flow && st.flow.stage;
      if (stage === "no_challenge") {
        clearInterval(timer);
        statusEl.textContent = t("statusShellNoChallenge");
        copyBtn.style.display = "inline-block";
        lastError = buildLocalReport("shell-no-challenge", null, { stage });
      } else if (stage === "qr_page" || stage === "selection" || stage === "verify_clicked") {
        clearInterval(timer);
      }
    }, 3000);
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

  // ---- the method chooser ------------------------------------------------

  // What is on offer, as the page presents it. Diag redacts the values; a masked phone number
  // ("•• •• 89") is what distinguishes the two options from each other, so the shapes are kept.
  function listMethods() {
    const out = [];
    const seen = new Set();
    const nodes = D
      ? D.deepQueryAll('li, [role="link"], [role="button"], button, a')
      : Array.from(document.querySelectorAll("li, button, a"));
    for (const el of nodes) {
      if (D && !D.isVisible(el)) continue;
      if (el.closest && el.closest("#gqsh-panel")) continue;
      const text = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (!text || text.length > 120 || seen.has(text)) continue;
      seen.add(text);
      out.push(D ? D.describeElement(el) : { text });
    }
    return out.slice(0, 15);
  }

  function withXdevice(href) {
    const out = href
      .replace(/&idv_xdevice=[^&]*/g, "")
      .replace(/\?idv_xdevice=[^&]*&/, "?")
      .replace(/\?idv_xdevice=[^&]*$/, "");
    return out + (out.includes("?") ? "&" : "?") + "idv_xdevice=1";
  }

  // Record the offered methods, and when this load is the answer to a retry, say plainly whether
  // asking as a mobile device changed anything. Nobody online has verified that it still does.
  function describeSelection(spoofEnabled) {
    const methods = listMethods();
    const params = new URLSearchParams(location.search);
    dlog("selection-methods", {
      idvXdevice: params.has("idv_xdevice"),
      spoofEnabled: Boolean(spoofEnabled),
      tlOnPageUrl: tlFromPageUrl().length,
      methods
    });

    let before = null;
    try {
      if (sessionStorage.getItem("gqshSelectionRetried") === "1") {
        before = JSON.parse(sessionStorage.getItem("gqshMethodsBefore") || "null");
      }
    } catch (e) {}

    if (before) {
      const now = methods.map((m) => m.text);
      const changed = before.length !== now.length || before.some((x, i) => x !== now[i]);
      dlog("selection-compare", { before, after: now, changed });
      statusEl.textContent = changed ? t("statusSelectionChanged") : t("statusSelectionUnchanged");
      btn.disabled = changed ? false : true;
      copyBtn.style.display = "inline-block";
      lastError = buildLocalReport("selection-compare", null, { before, after: now, changed });
      try { sessionStorage.removeItem("gqshSelectionRetried"); } catch (e) {}
      return;
    }

    lastError = buildLocalReport("selection-methods", null, { methods });
    try { sessionStorage.setItem("gqshMethodsBefore", JSON.stringify(methods.map((m) => m.text))); } catch (e) {}
  }

  // Ask the same page again as a mobile device, which is the only lever the extension has here:
  // the chooser is rendered server-side from the user agent and idv_xdevice.
  async function askForMoreMethods() {
    btn.disabled = true;
    statusEl.textContent = t("statusAskingForMethods");
    if (hasRuntime) {
      await sendToBackground({ action: "setSpoof", enabled: true }).catch(() => {});
      restoreBtn.style.display = "block";
    }
    try { sessionStorage.setItem("gqshSelectionRetried", "1"); } catch (e) {}
    dlog("selection-retry", {});
    location.replace(withXdevice(location.href));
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

  // Google serves /uplevelingstep/selection only to a mobile user agent; from a desktop UA it
  // redirects straight back to the QR page. v1.2.5 enabled the spoof inside the RPC path only, so
  // a manual jump made on its own looked like it did nothing at all.
  async function manualJump(source) {
    statusEl.textContent = t("statusManualJumping");
    if (hasRuntime) {
      await sendToBackground({ action: "setSpoof", enabled: true }).catch(() => {});
      restoreBtn.style.display = "block";
    }
    let target = "";
    try { const u = new URL(buildTargetUrl()); target = u.hostname + u.pathname; } catch (e) {}
    dlog("manual-jump", { source, target });
    // One automatic jump per tab: if Google bounces back to the QR page, a second one would just
    // bounce again, and the user should see that rather than watch a loop.
    try { sessionStorage.setItem("gqshAutoJumped", "1"); } catch (e) {}
    location.replace(buildTargetUrl());
  }

  function autoJumpIfArmed() {
    let already = false;
    try { already = sessionStorage.getItem("gqshAutoJumped") === "1"; } catch (e) {}
    if (already || !runArmed) return false;
    manualJump("auto");
    return true;
  }

  function showDiagnostics(detail) {
    lastError = detail;
    copyBtn.style.display = "inline-block";
    manualBtn.style.display = "inline-block";
    btn.disabled = false;
    btn.textContent = t("btnRetryDowngrade");
    // In a guided run, fall back to the route that needs only the continue parameter — on a
    // browser without BarcodeDetector that is often the only route there is.
    if (runArmed) setTimeout(() => { autoJumpIfArmed(); }, 2500);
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
