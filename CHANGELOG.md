# Changelog

This project follows [Semantic Versioning](https://semver.org/).

## [1.3.0] - 2026-12-11

Rebuilt around the flow people actually arrive from. A Gemini Code Assist sign-in (Antigravity and
friends) answers with `403 VALIDATION_REQUIRED` and drops you straight on
`accounts.google.com/uplevelingstep/selection` — the method chooser. That is the page every earlier
version walked away from.

### Added
- **The method chooser is now a supported page.** The panel reports how many options Google is
  offering, and **Ask Google for the mobile option list** turns the iPad user agent on and reloads
  the same URL with `idv_xdevice=1`. The extension then compares the two lists and says plainly
  whether anything changed — this is the one lever it has, and when it does not work it says so
  rather than implying otherwise. It still never touches your phone number or the 6-digit code.
- `selection-methods`, `selection-retry` and `selection-compare` diagnostics, so a report shows what
  was offered before and after.
- **Open Cloud Console** as its own button in the popup.

### Changed
- **Start guided run only arms the run**; it no longer forces a Cloud Console tab open. Cloud Shell
  is one way to make Google ask for verification, not the point of the extension.
- The extension's own panel is excluded from the option list it reads.
- **English only.** The `zh_CN` locale, the Chinese README and the Chinese comments in the build
  scripts are gone. The one exception is the list of words matched against Google's own Verify
  button, which has to contain 验证 / 確認 / 확인 and the rest to work for those account languages.
- README: an Antigravity-first walkthrough, a glossary of `TL` / `plt` / `dsh` / `idv_xdevice`, and
  the removal of an upstream warning that said not to start from the Antigravity page — the real
  URLs show its `continue` already holds a usable `uplevelingstep/selection` target.

### Verified
In Chromium: the panel reads exactly the options the page offers, the click installs the UA rules
(iPad, `||accounts.google.com/*`) **before** navigating, the reload carries `idv_xdevice=1`, and an
unchanged list is reported as unchanged. Whether Google's real chooser answers differently to a
mobile user agent cannot be tested here and is not claimed.

## [1.2.6] - 2026-12-11

### Fixed
- **The manual jump never turned the UA spoofing on.** Google serves `/uplevelingstep/selection`
  only to a mobile user agent and redirects a desktop one straight back to the QR page, and the
  spoof was switched on inside the RPC path only — so pressing the button on its own looked like it
  did nothing. The jump now enables it and waits before navigating; `tests/manual-jump.test.cjs`
  pins the ordering, the target and the one-jump-per-tab guard.
- The manual jump is offered as soon as a QR page loads instead of only after a failure. Chrome for
  Linux usually has no `BarcodeDetector`, so the RPC route depends on the link being in the page
  HTML, while the manual route needs only the `continue` parameter.
- In a guided run, an RPC failure falls back to the manual route automatically, once per tab.

### Added
- `qr-page-info` diagnostics: the length of the TL on the page URL, where `continue` points and the
  length of the TL inside it, the site the sign-in returns to, whether `idv_xdevice` is set, whether
  the browser can decode a QR at all, and the manual target. Shapes only, never values.

## [1.2.5] - 2026-12-11

### Fixed
- **Recognises a Cloud Shell that is never asked to verify.** A report from a real console showed
  the frame's inventory to be a working terminal — Open Editor, Web Preview, Terminal settings — with
  no Verify prompt in it. Cloud Shell asks about once per account, and an account that verified
  before is not asked again. The agent now waits 20s more for a late prompt, then reports
  `no_challenge` instead of waiting out three minutes.
- `no_challenge` is not a terminal stage, so the run stays armed and a QR page reached another way
  is still downgraded.
- The panel polls the run state and mirrors what the cross-origin frame concluded.
- The shell's blank OAuth helper frames no longer each start a wait of their own.

## [1.2.4] - 2026-12-11

### Fixed
- **Stopped clicking a button that is not alive yet.** Cloud Console paints a placeholder into the
  top bar (`pcc-deferred-button-placeholder`, same `aria-label`, no handler) before Angular
  hydrates the real control. A report showed step 1 clicking it 2.4s in, which does nothing.
  Placeholders are skipped; one is clicked only after the full budget, as `shell-placeholder-only`.
- A swallowed click is retried: if 8s later there is neither a Cloud Shell panel nor its frame, the
  button is clicked again, at most twice, and never once the panel is open.

### Added
- **Open Cloud Shell in its own tab** on the panel, where the Verify prompt is an ordinary document
  rather than a cross-origin frame.
- The frame agent records the Cloud Shell frame's own controls at 10s and 45s, counts and nested
  frames at 90s and 150s, instead of three minutes of silence.

## [1.2.3] - 2026-12-11

The diagnostics added in 1.2.2 answered the question: the Verify button is not in the top document
at all. The inventory listed 31 controls, shadow roots included, and none was Verify; what appeared
after `[>_]` was a cross-origin `shell.cloud.google.com/embeddedcloudshell` frame.

### Fixed
- Step 1 watches the frame list and, when the Cloud Shell frame appears, says so instead of
  reporting a missing button — and no longer ends the run doing it.
- Budgets raised to 90s for the shell button and 180s for Verify, with the elapsed time shown.
- "A dialog appeared but its confirm button is not recognised" is only said when a dialog really did.

### Added
- **Optional access to the Cloud Shell frame** (`optional_host_permissions`), granted from the popup.
  With it, a frame agent finds and clicks Verify inside the frame. Content scripts run in all frames
  with a re-injection guard; in a frame they render no panel and report no stage that ends the run.
- `frame-agent-error` diagnostics: a silent agent looks exactly like "Google never asked".

### Security
- `scripting` is used only to register and unregister that one frame script.

## [1.2.2] - 2026-12-11

### Fixed
- **Step 1 on a real Cloud Console.** The console is a single-page app: at `document_idle` the top
  bar is often not rendered yet, and v1.2.1 queried once. It now waits up to 30s via
  `MutationObserver`, descends open shadow roots, tries ten selectors plus an attribute scan,
  recognises localized Verify labels, and never blind-clicks an unknown dialog button.

### Added
- **Diagnostics** (`diag.js`), off by default: start recording in the popup, reproduce, copy a JSON
  report. It carries the inventory of every clickable control at the moment of failure, the frames,
  the time waited and every match attempt. The in-page panel exposes the same inventory without
  turning recording on.

### Security
- Redaction happens in-page before anything leaves the tab: emails, 32+ character tokens and 8+
  digit runs are replaced, URLs are reduced to their path. No new permissions, no network requests.

## [1.2.1] - 2026-12-11

### Added
- **Guided run**: the popup arms a run that the content scripts pick up, with a four-step checklist
  backed by `chrome.storage.session`.
- **Localized UI** through `_locales`.

### Security
- **Two unused permissions removed**: `chrome.scripting` was never called and header rewriting needs
  only `declarativeNetRequestWithHostAccess`.
- **Relative paths are no longer rewritten onto the Google host.** Page text such as
  `https://evil.com/devicephoneverification/begin?…` used to have its path fragment pasted onto
  `accounts.google.com`, letting page content choose the query parameters of a cookie-bearing Google
  request. Only paths at the start of a link are accepted now.
- All third-party GitHub Actions pinned to commit SHAs.

## [1.2.0] - 2026-12-11

A maintained fork of [havenicec/google-qr-sms-helper](https://github.com/havenicec/google-qr-sms-helper),
merging community pull requests upstream never merged (#48 / #51 / #66 / #68 / #70 / #71 / #94).

### Added
- Toolbar popup, extension icons, and a test suite with no third-party dependencies.
- `scripts/build.sh` and a tag-triggered release workflow.
- A "read this first" section covering success rate, account risk, and the fact that many people do
  not need the extension at all.

### Fixed
- TL resolution order, dynamic RPC id, `plt` and `TL` kept apart, error-code semantics, a manual
  jump and copyable diagnostics — the upstream failures behind "the verification page is missing
  SNlM0e / Qzxixc / TL".
