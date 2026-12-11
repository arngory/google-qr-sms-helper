// chrome.i18n backed by the real _locales/en/messages.json, so the tests assert the strings users
// actually see and fail if a key is missing or a placeholder is wired up wrongly.
const fs = require("node:fs");
const path = require("node:path");

const messages = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "_locales", "en", "messages.json"), "utf8")
);

function getMessage(key, subs) {
  const entry = messages[key];
  if (!entry) return "";                       // Chrome returns "" for an unknown key
  const list = subs === undefined ? [] : (Array.isArray(subs) ? subs : [subs]);
  let out = entry.message;
  for (const [name, def] of Object.entries(entry.placeholders || {})) {
    const index = Number(String(def.content).replace("$", "")) - 1;
    const value = list[index] === undefined ? "" : String(list[index]);
    out = out.replace(new RegExp("\\$" + name + "\\$", "gi"), () => value);
  }
  return out;
}

module.exports = { getMessage, messages };
