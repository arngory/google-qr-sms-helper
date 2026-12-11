// The floating panel only exists on the Cloud Console and QR pages, while the header rules apply
// to all of accounts.google.com. This popup is therefore both the always-available off switch and
// the place that says where a guided run has got to and what it needs from you.
const t = (key, subs) => chrome.i18n.getMessage(key, subs) || key;

const el = (id) => document.getElementById(id);
const stageText = el("stageText");
const flowToggle = el("flowToggle");
const spoofToggle = el("spoofToggle");
const label = el("label");
const dot = el("dot");

// Which checklist entry each reported stage belongs to, and how many entries are already behind us.
const STAGE_STEP = {
  idle: 1,
  console_open: 1,
  await_verify: 1,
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
let flow = { armed: false, stage: "idle", detail: "" };

function describeStage(f) {
  switch (f.stage) {
    case "console_open": return t("stageConsoleOpen");
    case "await_verify": return t("stageAwaitVerify");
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

  dot.classList.toggle("on", spoofEnabled);
  label.textContent = spoofEnabled ? t("popupSpoofOn") : t("popupSpoofOff");
  spoofToggle.textContent = spoofEnabled ? t("popupBtnSpoofOff") : t("popupBtnSpoofOn");
  spoofToggle.disabled = false;
}

function fail(reason) {
  stageText.textContent = t("popupStateFailed", [reason]);
  flowToggle.disabled = true;
  spoofToggle.disabled = true;
}

async function refresh() {
  try {
    const res = await chrome.runtime.sendMessage({ action: "getState" });
    if (!res || !res.ok) return fail((res && res.error) || t("errNoResponse"));
    spoofEnabled = Boolean(res.spoofEnabled);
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

refresh();
// A guided run advances while the popup is open, so keep the checklist current.
setInterval(refresh, 1500);
