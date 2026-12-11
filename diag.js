/*
 * diag.js — DOM helpers plus an opt-in diagnostics recorder.
 *
 * Cloud Console is a single-page app: document_idle fires long before the top bar exists, and
 * parts of it live inside shadow roots. The helpers here wait for an element instead of querying
 * once, and look through shadow roots while doing it.
 *
 * The recorder exists because this flow cannot be reproduced without a real Google account: when
 * a step fails, the report says which strategies were tried, what the page actually offered, and
 * in what order things happened. Everything is redacted before it leaves the page.
 */
(function (root) {
  const MAX_EVENTS = 300;
  const MAX_TEXT = 80;

  // Cloud Console pages carry the signed-in account and project names. None of that helps debug a
  // selector, so it is removed before anything is recorded.
  const REDACTIONS = [
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>"],
    [/\b[A-Za-z0-9_-]{32,}\b/g, "<token>"],
    [/\b\d{8,}\b/g, "<digits>"]
  ];

  function redactString(text) {
    let out = String(text);
    for (const [re, replacement] of REDACTIONS) out = out.replace(re, replacement);
    return out;
  }

  function redact(value, depth) {
    const d = depth || 0;
    if (d > 6) return "<deep>";
    if (typeof value === "string") return redactString(value);
    if (Array.isArray(value)) return value.map((v) => redact(v, d + 1));
    if (value && typeof value === "object") {
      const out = {};
      for (const [k, v] of Object.entries(value)) out[k] = redact(v, d + 1);
      return out;
    }
    return value;
  }

  function trim(text, limit) {
    const value = String(text || "").replace(/\s+/g, " ").trim();
    const max = limit || MAX_TEXT;
    return value.length > max ? value.slice(0, max) + "…" : value;
  }

  function isVisible(el) {
    try {
      if (!el || !el.getBoundingClientRect) return false;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const view = el.ownerDocument && el.ownerDocument.defaultView;
      if (view && view.getComputedStyle) {
        const s = view.getComputedStyle(el);
        if (s.visibility === "hidden" || s.display === "none" || s.opacity === "0") return false;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  // A compact, non-identifying description of a control: enough to write a selector against.
  function describeElement(el) {
    if (!el) return null;
    const attrs = {};
    for (const name of ["aria-label", "title", "mattooltip", "role", "type", "name", "jsname", "jsaction"]) {
      const value = el.getAttribute && el.getAttribute(name);
      if (value) attrs[name] = trim(value);
    }
    const dataKeys = [];
    if (el.attributes) {
      for (const a of Array.from(el.attributes)) {
        if (a.name.startsWith("data-")) dataKeys.push(a.name + (a.value ? "=" + trim(a.value, 24) : ""));
      }
    }
    return {
      tag: (el.tagName || "").toLowerCase(),
      id: trim(el.id, 40),
      cls: trim(typeof el.className === "string" ? el.className : "", 90),
      text: trim(el.textContent, 40),
      attrs,
      data: dataKeys.slice(0, 8),
      visible: isVisible(el),
      inShadow: Boolean(el.getRootNode && el.getRootNode() !== (el.ownerDocument || document))
    };
  }

  // querySelectorAll that also descends into open shadow roots, which Angular/Lit components use.
  function deepQueryAll(selector, start) {
    const origin = start || (typeof document !== "undefined" ? document : null);
    if (!origin) return [];
    const found = [];
    const seen = new Set();
    const queue = [origin];
    while (queue.length) {
      const node = queue.shift();
      if (!node || seen.has(node)) continue;
      seen.add(node);
      try {
        if (node.querySelectorAll) {
          for (const el of Array.from(node.querySelectorAll(selector))) {
            if (!found.includes(el)) found.push(el);
          }
          for (const el of Array.from(node.querySelectorAll("*"))) {
            if (el.shadowRoot) queue.push(el.shadowRoot);
          }
        }
      } catch (e) {}
    }
    return found;
  }

  function deepQuery(selector, start) {
    return deepQueryAll(selector, start)[0] || null;
  }

  // Every clickable thing on the page, described. This is what turns "could not find the button"
  // into a selector someone can actually write.
  function inventory(limit) {
    const controls = deepQueryAll('button, a[role="button"], [role="button"], [aria-label], [mattooltip]');
    const out = [];
    for (const el of controls) {
      const described = describeElement(el);
      if (!described) continue;
      // Only things a person could click are useful here.
      if (!described.visible && !described.attrs["aria-label"]) continue;
      out.push(described);
      if (out.length >= (limit || 60)) break;
    }
    return out;
  }

  function frames() {
    const list = [];
    try {
      for (const f of Array.from(document.querySelectorAll("iframe"))) {
        let sameOrigin = false;
        try { sameOrigin = Boolean(f.contentDocument); } catch (e) { sameOrigin = false; }
        list.push({ src: trim((f.getAttribute("src") || "").split("?")[0], 90), sameOrigin });
      }
    } catch (e) {}
    return list.slice(0, 10);
  }

  // Wait for a predicate to produce an element. A MutationObserver catches SPA renders promptly;
  // the interval is the fallback for attribute-only changes and for environments without one.
  function waitFor(find, options) {
    const opts = options || {};
    const timeout = opts.timeout || 30000;
    const every = opts.every || 500;
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      let observer = null;
      const started = Date.now();

      const finish = (el) => {
        if (done) return;
        done = true;
        if (timer) clearInterval(timer);
        if (observer) observer.disconnect();
        resolve({ el: el || null, waitedMs: Date.now() - started });
      };

      const attempt = () => {
        let el = null;
        try { el = find(); } catch (e) { el = null; }
        if (el) finish(el);
        else if (Date.now() - started >= timeout) finish(null);
      };

      attempt();
      if (done) return;

      if (typeof MutationObserver === "function" && typeof document !== "undefined" && document.documentElement) {
        try {
          observer = new MutationObserver(attempt);
          observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
        } catch (e) { observer = null; }
      }
      if (typeof setInterval === "function") timer = setInterval(attempt, every);
    });
  }

  // ---- recorder ---------------------------------------------------------
  const events = [];
  let enabled = false;

  function setEnabled(value) { enabled = Boolean(value); }
  function isEnabled() { return enabled; }

  function log(event, data) {
    if (!enabled) return null;
    const entry = { t: Date.now(), event: String(event), data: redact(data === undefined ? null : data) };
    events.push(entry);
    if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);
    return entry;
  }

  function page() {
    if (typeof location === "undefined") return {};
    return {
      host: location.hostname,
      // The query string carries the verification tokens, so only the path is recorded.
      path: location.pathname,
      lang: (typeof document !== "undefined" && document.documentElement && document.documentElement.lang) || "",
      readyState: (typeof document !== "undefined" && document.readyState) || "",
      title: trim(typeof document !== "undefined" ? document.title : "", 60)
    };
  }

  // Returns the snapshot instead of recording it: the caller ships it through its own logger, so
  // the inventory reaches the service worker rather than staying in the page.
  function collect(reason) {
    return redact({ reason: String(reason || ""), page: page(), frames: frames(), controls: inventory() });
  }

  root.Diag = {
    redact, trim, isVisible, describeElement, deepQuery, deepQueryAll,
    inventory, frames, waitFor, page, collect,
    log, setEnabled, isEnabled,
    events: () => events.slice(),
    clear: () => { events.length = 0; }
  };
  if (typeof module === "object" && module.exports) module.exports = root.Diag;
})(typeof self !== "undefined" ? self : globalThis);
