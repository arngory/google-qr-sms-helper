// The floating panel only exists on the Cloud Console and QR pages, while the header rules apply
// to all of accounts.google.com. This popup is therefore both the always-available off switch and
// the place that says where a guided run has got to and what it needs from you.
const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

const el = (id) => document.getElementById(id);
const SHELL_ORIGIN = "https://shell.cloud.google.com/*";
const stageText = el("stageText");
const flowToggle = el("flowToggle");
const spoofToggle = el("spoofToggle");
const label = el("label");
const dot = el("dot");

// Which checklist entry each reported stage belongs to, and how many entries are already behind us.
const STAGE_STEP = {
  idle: 1,
  console_open: 1,
  await_shell: 1,
  await_verify: 1,
  verify_clicked: 1,
  no_challenge: 1,
  no_verify: 1,
  qr_page: 2,
  downgrading: 2,
  selection: 3,
  error: 0
};

el("extName").textContent = "⚡ " + t("extName");
el("flowHeading").textContent = t("flowHeading");
el("spoofHeading").textContent = t("popupSpoofHeading");
el("flowHint").textContent = t("flowHint");
el("spoofHint").textContent = t("popupSpoofHint");
el("step1").textContent = t("flowStep1");
el("step2").textContent = t("flowStep2");
el("step3").textContent = t("flowStep3");
el("step4").textContent = t("flowStep4");
stageText.textContent = t("popupReadingState");

let spoofEnabled = false;
let diagEnabled = false;
let diagCount = 0;
let shellAccess = false;
let flow = { armed: false, stage: "idle", detail: "" };

function describeStage(f) {
  switch (f.stage) {
    case "console_open": return t("stageConsoleOpen");
    case "await_shell": return t("stageAwaitShell");
    // The detail is already localised text from the page (for example "the prompt is inside the
    // Cloud Shell frame"), and it says more than the generic stage name.
    case "await_verify": return f.detail || t("stageAwaitVerify");
    case "verify_clicked": return t("stageVerifyClicked");
    case "no_challenge": return t("stageNoChallenge");
    case "no_verify": return t("stageNoVerify");
    case "qr_page": return t("stageQrPage");
    case "downgrading": return t("stageDowngrading", [f.detail || t("stageWaiting")]);
    case "selection": return t("stageSelection");
    case "error": return t("stageError", [f.detail || ""]);
    default: return t("stageIdle");
  }
}

function render() {
  const step = STAGE_STEP[flow.stage] === undefined ? 1 : STAGE_STEP[flow.stage];
  for (let i = 1; i <= 4; i++) {
    const li = el("step" + i);
    li.className = i < step ? "done" : (i === step ? "current" : "");
  }
  // Once the UA is back to normal the run really is over, so show the last step as done too.
  if (flow.stage === "selection" && !spoofEnabled) el("step4").className = "done";

  stageText.textContent = describeStage(flow);
  flowToggle.textContent = flow.armed ? t("flowBtnStop") : t("flowBtnStart");
  flowToggle.disabled = false;
  el("consoleOpen").textContent = t("flowBtnOpenConsole");
  el("consoleOpen").disabled = false;

  el("diagDot").classList.toggle("on", diagEnabled);
  el("diagLabel").textContent = diagEnabled ? t("diagOn", [String(diagCount)]) : t("diagOff");
  el("diagToggle").textContent = diagEnabled ? t("diagBtnDisable") : t("diagBtnEnable");
  el("diagToggle").disabled = false;
  el("diagCopy").disabled = diagCount === 0;
  el("diagClear").disabled = diagCount === 0;

  el("shellDot").classList.toggle("on", shellAccess);
  el("shellLabel").textContent = shellAccess ? t("shellOn") : t("shellOff");
  el("shellToggle").textContent = shellAccess ? t("shellBtnRevoke") : t("shellBtnGrant");
  el("shellToggle").disabled = false;

  dot.classList.toggle("on", spoofEnabled);
  label.textContent = spoofEnabled ? t("popupSpoofOn") : t("popupSpoofOff");
  spoofToggle.textContent = spoofEnabled ? t("popupBtnSpoofOff") : t("popupBtnSpoofOn");
  spoofToggle.disabled = false;
}

function fail(reason) {
  stageText.textContent = t("popupStateFailed", [reason]);
  flowToggle.disabled = true;
  spoofToggle.disabled = true;
  el("shellToggle").disabled = true;
}

async function refresh() {
  try {
    const res = await chrome.runtime.sendMessage({ action: "getState" });
    if (!res || !res.ok) return fail((res && res.error) || t("errNoResponse"));
    spoofEnabled = Boolean(res.spoofEnabled);
    diagEnabled = Boolean(res.diagEnabled);
    diagCount = res.diagCount || 0;
    shellAccess = Boolean(res.shellAccess);
    flow = { ...flow, ...(res.flow || {}) };
    render();
  } catch (e) {
    fail((e && e.message) || String(e));
  }
}

flowToggle.onclick = async () => {
  flowToggle.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ action: flow.armed ? "stopFlow" : "startFlow" });
    if (!res || !res.ok) return fail((res && res.error) || t("errNoResponse"));
    flow = { ...flow, ...(res.flow || {}) };
    render();
  } catch (e) {
    fail((e && e.message) || String(e));
  }
};

el("consoleOpen").onclick = async () => {
  el("consoleOpen").disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ action: "openConsole" });
    if (!res || !res.ok) return fail((res && res.error) || t("errNoResponse"));
    flow = { ...flow, ...(res.flow || {}) };
    render();
  } catch (e) {
    fail((e && e.message) || String(e));
  }
};

spoofToggle.onclick = async () => {
  spoofToggle.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ action: "setSpoof", enabled: !spoofEnabled });
    if (!res || !res.ok) return fail((res && res.error) || t("errNoResponse"));
    spoofEnabled = Boolean(res.spoofEnabled);
    render();
  } catch (e) {
    fail((e && e.message) || String(e));
  }
};

el("shellHeading").textContent = t("shellHeading");
el("shellHint").textContent = t("shellHint");

// chrome.permissions.request needs a user gesture, so the popup asks and the worker then
// registers or unregisters the frame script to match.
el("shellToggle").onclick = async () => {
  el("shellToggle").disabled = true;
  try {
    if (shellAccess) await chrome.permissions.remove({ origins: [SHELL_ORIGIN] });
    else await chrome.permissions.request({ origins: [SHELL_ORIGIN] });
  } catch (e) {}
  try {
    const res = await chrome.runtime.sendMessage({ action: "syncShellAccess" });
    if (res && res.ok) shellAccess = Boolean(res.shellAccess);
  } catch (e) {}
  render();
};

el("diagHeading").textContent = t("diagHeading");
el("diagHint").textContent = t("diagHint");

el("diagToggle").onclick = async () => {
  el("diagToggle").disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ action: "setDiag", enabled: !diagEnabled });
    if (!res || !res.ok) return fail((res && res.error) || t("errNoResponse"));
    diagEnabled = Boolean(res.diagEnabled);
    if (!diagEnabled) diagCount = 0;
    render();
  } catch (e) {
    fail((e && e.message) || String(e));
  }
};

// The report is one JSON document: easier to paste into an issue than a screenshot of a panel.
el("diagCopy").onclick = async () => {
  try {
    const res = await chrome.runtime.sendMessage({ action: "getDiagReport" });
    if (!res || !res.ok) return fail((res && res.error) || t("errNoResponse"));
    if (!res.report.eventCount) {
      el("diagLabel").textContent = t("diagEmpty");
      return;
    }
    await navigator.clipboard.writeText(JSON.stringify(res.report, null, 2));
    el("diagLabel").textContent = t("diagCopied");
  } catch (e) {
    fail((e && e.message) || String(e));
  }
};

el("diagClear").onclick = async () => {
  try {
    await chrome.runtime.sendMessage({ action: "clearDiag" });
    diagCount = 0;
    render();
  } catch (e) {
    fail((e && e.message) || String(e));
  }
};

refresh();
// A guided run advances while the popup is open, so keep the checklist current.
setInterval(refresh, 1500);
