// 面板只在二维码页/Cloud Shell 页出现，但 DNR 的 UA 覆盖是全局生效的，
// 所以这里提供一个随时可用的开关，避免用户在其他页面上被动带着伪装 UA。
const dot = document.getElementById("dot");
const label = document.getElementById("label");
const toggle = document.getElementById("toggle");

function render(enabled) {
  dot.classList.toggle("on", enabled);
  label.textContent = enabled
    ? "UA 伪装已开启（accounts.google.com 当前以 iPad Mini 身份请求）"
    : "UA 伪装已关闭，Google 看到的是你真实的桌面浏览器";
  toggle.textContent = enabled ? "恢复桌面环境" : "手动开启 UA 伪装";
  toggle.disabled = false;
}

function fail(message) {
  label.textContent = "读取状态失败：" + message;
  toggle.disabled = true;
}

let current = false;

chrome.runtime.sendMessage({ action: "getState" })
  .then((res) => {
    if (!res || !res.ok) return fail((res && res.error) || "后台没有返回");
    current = Boolean(res.spoofEnabled);
    render(current);
  })
  .catch((e) => fail((e && e.message) || String(e)));

toggle.onclick = async () => {
  toggle.disabled = true;
  try {
    const res = await chrome.runtime.sendMessage({ action: "setSpoof", enabled: !current });
    if (!res || !res.ok) return fail((res && res.error) || "后台没有返回");
    current = Boolean(res.spoofEnabled);
    render(current);
  } catch (e) {
    fail((e && e.message) || String(e));
  }
};
