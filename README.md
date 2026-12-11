# Google QR SMS Helper (`google-qr-sms-helper`)

<p align="center">
  <img src="https://img.shields.io/badge/Manifest-V3-1a73e8?style=flat-square&logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Version-1.3.0-34a853?style=flat-square" alt="Version 1.3.0" />
  <img src="https://img.shields.io/badge/License-MIT-fbbc04?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/Platform-Chrome%20%7C%20Edge%20%7C%20Brave-ea4335?style=flat-square" alt="Platform" />
</p>

<p align="center">
  <b>Switch Google's mandatory cross-device QR verification (MO-SMS / GMS Constellation) back to the standard "enter a phone number, receive a 6-digit SMS code" flow on desktop browsers.</b>
</p>

> This repository is a maintained fork of [havenicec/google-qr-sms-helper](https://github.com/havenicec/google-qr-sms-helper).
> v1.2.0 merges several community pull requests that upstream never merged, and adds a test suite.
> See the [CHANGELOG](./CHANGELOG.md) and ["Changes relative to upstream"](#-5-changes-relative-to-upstream).

---

## ⚠️ 0. Read this first (success rate and risk)

This extension **does not bypass verification itself**. It only asks Google to switch the second factor from "scan a QR code with your phone" back to "send an SMS to a phone number" — you still have to receive and enter the `G-xxxxxx` code. Before installing, know the following:

| Topic | Details |
| --- | --- |
| **You may not need it at all** | Several upstream issues ([#92](https://github.com/havenicec/google-qr-sms-helper/issues/92), [#96](https://github.com/havenicec/google-qr-sms-helper/issues/96), [#98](https://github.com/havenicec/google-qr-sms-helper/issues/98), [#105](https://github.com/havenicec/google-qr-sms-helper/issues/105)) report that scrolling down on the QR page usually offers other options, such as face/video verification, which work without any extension. **Try the native alternatives first.** |
| **Google keeps tightening this** | The flow relies on undocumented internal endpoints and can break at any time (see [#102](https://github.com/havenicec/google-qr-sms-helper/issues/102)). v1.2.0 makes failures readable; it cannot fix a door that has been closed. |
| **You may be asked to verify again** | Users report being re-prompted some time after a successful run ([#84](https://github.com/havenicec/google-qr-sms-helper/issues/84), [#104](https://github.com/havenicec/google-qr-sms-helper/issues/104)). |
| **Account-risk flags are possible** | Spoofing a device environment during verification may be scored as anomalous ([#88](https://github.com/havenicec/google-qr-sms-helper/issues/88), [#93](https://github.com/havenicec/google-qr-sms-helper/issues/93)). Use it only on **your own account**, at your own risk. |

> [!IMPORTANT]
> **There is nothing to downgrade unless Google is asking you to verify.** The extension works on
> the pages Google shows you — it cannot start a verification, and it cannot add an option Google
> is not offering. Open the page the prompt sent you to, then let the extension work there.

### If you got here from Antigravity / Gemini Code Assist

This is the common case now. Signing in to Antigravity (or any Gemini Code Assist flow) can answer
with `403 VALIDATION_REQUIRED` and a **Verify your account to continue** prompt, which leads to:

```
https://accounts.google.com/uplevelingstep/selection?TL=…&authuser=0
    &continue=https://developers.google.com/gemini-code-assist/auth/auth_success_gemini
    &flowName=GlifWebSignIn&sarp=1&scc=1
```

That page is the **method chooser**, and it is where the extension now works:

1. Click the extension icon and press **Start guided run** (this only arms it — no tab is opened).
2. On the chooser, the panel reports how many options Google is offering you.
3. If none of them is *receive a code*, press **Ask Google for the mobile option list**. The
   extension turns the iPad user agent on, reloads the same page with `idv_xdevice=1`, and then
   says plainly whether the list changed. Many accounts are offered only two options — *send a
   text message from your phone* and *verify with a selfie video* — and if asking as a phone does
   not change that, nothing in this extension can.
4. If you pick the QR option instead, the QR page is handled as before: the panel offers
   **Jump manually (skip the RPC)**, which goes straight to the chooser with a mobile user agent,
   and the automatic downgrade runs when the run is armed.

When you are done, open the popup and press **Restore desktop environment**.

> An older version of this document said not to start from the Antigravity page because its nested
> `continue` would bounce you back. That is not what the real URLs show: the QR page's `continue`
> already contains a usable `uplevelingstep/selection` URL with its own `TL`, and the extension
> targets it directly.

### The Cloud Shell route (a trigger, not the point)

Cloud Shell is one way to make Google ask for verification in the first place, which is why
upstream built the flow around it. Press **Open Cloud Console** in the popup, click the `[>_]`
icon, and click **Verify** in the dialog. Two caveats learned the hard way:

- The Verify prompt is rendered inside a **cross-origin `shell.cloud.google.com` frame**. To let
  the extension click it, grant the optional permission in the popup under *Cloud Shell frame*.
- Cloud Shell asks roughly **once per account**. If yours has verified before, it will simply open
  a terminal and never ask — the extension recognises that and says so instead of waiting.

### Manual steps

#### Step 1: Open Cloud Console and trigger Cloud Shell verification
1. Sign in to the Google account you need to verify and open **[https://console.cloud.google.com/](https://console.cloud.google.com/)**.
2. Click the **Activate Cloud Shell** terminal icon `[>_]` in the top-right navigation bar (or use the **`1. Auto-click the Cloud Shell terminal icon`** button in the extension's floating panel).
3. In the `Verify your account` dialog at the bottom, click the blue **`Verify`** button:

![Cloud Shell Verify entry point](./assets/cloud-shell-verify.png)

> If the terminal opens but **no** `Verify` dialog appears, Google did not request verification this time (or the account is already verified) — just use Cloud Shell.

---

#### Step 2: Click "one-click downgrade to the SMS selection page"
1. After clicking `Verify`, Google shows the QR verification page (`/v3/signin/challenge/iap/qrcode`).
2. Once the QR image has loaded, click **"⚡ Downgrade to the SMS selection page"** in the floating panel at the bottom-right:
   - the extension first reads the verification link directly from the page, and only falls back to native `BarcodeDetector` decoding if that fails;
   - it temporarily enables **`iPad Mini`** request-header spoofing (no need to switch devices in DevTools);
   - **in the page itself** (same-origin, with cookies) it sends the ds:0 / `MypxBd` and `YDtwf` payloads to obtain `[3, null, 4]`, the non-Android SMS fallback state;
   - it redirects to `uplevelingstep/selection?...&idv_xdevice=1`.
3. If the RPC chain fails, two more buttons appear: **"Jump manually (skip the RPC)"** (the v1.1.0 behaviour: build the target URL from the `continue` parameter) and **"Copy error details"** (copy diagnostics: TL/plt source, RPC ID, error code) for filing an issue.

---

#### Step 3: Choose "Text message" and enter your phone number
1. You land on the verification method selection page (`/uplevelingstep/selection`). Select **Text message (SMS)** (or a voice call) and continue.
2. Enter your phone number and request the code.
3. Enter the 6-digit `G-xxxxxx` code and click **Next** to finish verification.
4. Afterwards, **click the toolbar icon → "Restore desktop environment"**, then return to Cloud Shell or Antigravity / Gemini CLI and refresh.

---

## ❓ 3. FAQ & troubleshooting

### Q0: Step 1 stops at "the Verify prompt is inside the Cloud Shell frame"
That is what a real console does, and it is not an error. After `[>_]` is clicked, the Verify prompt is
rendered by a **cross-origin iframe**, `https://shell.cloud.google.com/embeddedcloudshell`, which a script in
the top page cannot see. Two ways forward:

1. **Click Verify yourself** — the extension picks the flow back up on the QR page; or
2. in the popup, under **"Cloud Shell frame (optional)"**, click **Grant access to the Cloud Shell frame**, then
   **start the guided run again** so the frame loads with the script. Step 1 is then fully automatic, and the
   access can be revoked at any time.

This permission is not requested on install and is not in `host_permissions`: until you grant it, the extension
has no access to `shell.cloud.google.com` at all.

### Q0.1: "Could not find the Cloud Shell button after waiting 90s"
First make sure the page actually finished loading — a slow console takes about a minute on its own. If it
still fails, turn on **Diagnostics → Start recording** in the popup, reproduce it, then click **Copy report**;
the in-page panel's **"Copy error details"** gives the same thing. The report contains the `aria-label` /
`title` / `data-*` / text of **every clickable control on the page** at the moment of failure, which is enough
to write the correct selector. It is redacted in-page before it leaves the tab (emails, tokens and long digit
runs replaced, URLs reduced to their path).

### Q0.2: Why Cloud Shell at all — can I trigger Verify myself?
Yes. Cloud Shell is only a **trigger**, not the point of the extension. The real work happens on the QR page:
land on `accounts.google.com/...qrcode?...continue=.../uplevelingstep/...` by any route and the panel appears
and takes over, regardless of how you got there.

Cloud Shell is the default because the verification it triggers carries a clean `continue` of
`https://accounts.google.com/uplevelingstep/selection?TL=...` (see Q4). Verifications triggered elsewhere often
carry a `continue` that points back where you came from, so the downgrade bounces you to the QR code again.

The easiest manual trigger is to open **https://shell.cloud.google.com/?show=terminal** directly — that is what
the panel's "Open Cloud Shell in its own tab" button does — and click Verify there. On that page the prompt is
an ordinary document rather than a cross-origin frame, so the extension can also click it for you.

### Q5: Cloud Shell just opens a terminal and never asks to verify
That means **this account is not being challenged right now** — it is not a fault in the extension. Cloud Shell
asks about once per account: if you (or an earlier attempt) already passed its verification, it will never ask
again.

Step 1 then has nothing to do, and no extension can conjure a verification that Google is not asking for. What
does work: **trigger the check the way Google actually asks you** — for example by signing in to the account on
another device or session. When the QR page appears, the panel shows up and takes over the downgrade; the
guided run deliberately stays armed in this case instead of ending.

### Q1: "The verification page is missing SNlM0e / Qzxixc / TL"
The most frequent upstream error ([#87](https://github.com/havenicec/google-qr-sms-helper/issues/87), [#91](https://github.com/havenicec/google-qr-sms-helper/issues/91), [#97](https://github.com/havenicec/google-qr-sms-helper/issues/97), [#101](https://github.com/havenicec/google-qr-sms-helper/issues/101)). v1.1.0 recognised only one page layout and broke whenever Google changed it. v1.2.0 resolves TL in this order:

1. **the `TL=` parameter on the page URL** (most reliable; v1.1.0 never read it)
2. `AF_dataServiceRequests = {'ds:0': {…, request:["…"]}}` (current pages)
3. `key:'ds:0' … data:["…"]` (older pages)
4. an `ADG-` prefixed token
5. `"TL"` inside `WIZ_global_data`

If it still fails, make sure the QR code is **fully rendered** before clicking and that your session has not expired. The error message includes the page size in bytes — a few hundred bytes usually means you were redirected to a login page.

### Q2: "consent returned no UUID", or error codes 3 / 9 / 13
Google changed the ds:0 endpoint signature. v1.2.0 reads the real RPC ID (for example `O6uebe`) from the page instead of hard-coding `MypxBd`, and distinguishes the two tokens: `plt` (~162 chars, from the begin link) and `TL` (~64 chars, from the page URL). Mixing them up is exactly what produces error code 3.

| Code | Meaning |
| --- | --- |
| `3` | Well-formed but invalid value (PLT/dsh mismatched or expired) |
| `9` | PLT is valid but does not pair with the current session context |
| `13` | Empty payload or null first argument (missing the required PLT) |

When you hit these, try **Jump manually (skip the RPC)**.

### Q3: `Failed to fetch`
Usually the MV3 service worker was recycled, or the cross-origin short-link expansion was blocked by CORS. v1.2.0 runs the whole chain **same-origin inside the page** first and only falls back to the background worker; transient network errors are retried once.

### Q4: Why does the QR page come back after downgrading from some other link?
Only the QR page reached via `https://console.cloud.google.com/` → Cloud Shell `[>_]` → `Verify` has a clean `continue` parameter of the form `https://accounts.google.com/uplevelingstep/selection?TL=...`. Always enter through Step 1.

### Q5: Why spoof `iPad Mini` rather than `iPad Pro` or a desktop browser?
Google's `uplevelingstep/selection` endpoint validates the `User-Agent`. Desktop browsers — and DevTools' `iPad Pro 13` preset — send a desktop-class `Macintosh; Intel Mac OS X` UA; Google detects the desktop environment, ignores `idv_xdevice=1`, and forces you back to the QR code. `iPad Mini` sends a pure mobile `iPad; CPU OS 16_6 like Mac OS X … Mobile/15E148` header, and the header must stay identical through the `/_/IdvUplevelingUi/data/batchexecute` call that submits the 6-digit code (handled across all paths by `declarativeNetRequest`, no DevTools required).

### Q6: "No QR code could be read on this page"
Make sure the QR image has fully loaded. Note also that `BarcodeDetector` is typically unavailable on **Chrome for Linux**; the extension then falls back to extracting the verification link from the page HTML. If both paths fail, the error message states why native decoding failed.

---

## ✨ 4. Architecture & workflow

```mermaid
sequenceDiagram
    participant U as Desktop Browser (User)
    participant C as Content Script (qr-core)
    participant B as Background (DNR + cross-origin fallback)
    participant G as Google Identity Backend

    U->>G: 1. Trigger Verify from Cloud Console (Cloud Shell)
    G-->>U: Render /v3/signin/challenge/iap/qrcode
    U->>C: 2. Click "one-click downgrade"
    C->>C: Read the verification link from the page; decode with BarcodeDetector only if needed
    C->>B: setSpoof(true) -> install iPad Mini / iPhone DNR header rules
    C->>G: GET devicephoneverification/begin (same-origin, with cookies)
    C->>C: Extract SNlM0e / Qzxixc / TL / plt / ds:0 RPC ID / f.sid / bl
    C->>G: POST ds:0 RPC (plt as first arg) -> fall back to MypxBd (TL as first arg)
    C->>G: GET /devicephoneverification/consent (three parameter variants in turn)
    C->>G: POST YDtwf [null, uuid, dsh, 7, null, tl, false]
    G-->>C: ["wrb.fr", "YDtwf", "[3, null, 4]"] (Non-Android fallback)
    C->>G: Redirect to uplevelingstep/selection?...&idv_xdevice=1
    G-->>U: Render SMS / Voice selection & 6-digit code input
    U->>B: 3. After verifying, click the toolbar icon -> setSpoof(false)
```

### Project structure

```text
google-qr-sms-helper/
├── assets/cloud-shell-verify.png  # Cloud Shell Verify entry point screenshot
├── icons/                         # Extension icons (16/32/48/128)
├── scripts/
│   ├── build.sh                   # Produce the release zip
│   └── make-icons.py              # Regenerate the icons
├── tests/                         # node --test, no third-party dependencies
│   ├── compat.test.cjs            # QR extraction / short links / timeouts
│   ├── local-fixes.test.cjs       # Same-origin short links / HTML entities
│   ├── protocol.test.cjs          # TL / plt / RPC id / error codes / URL validation
│   ├── flow.test.cjs              # Guided-run state machine
│   └── diag.test.cjs              # Diagnostics redaction / inventory / waiting
├── _locales/                      # UI translations: en (default) / zh_CN
├── manifest.json                  # Chrome Extension Manifest V3
├── qr-core.js                     # Shared core: token extraction + RPC chain
├── diag.js                        # Diagnostics: control inventory + waiting + in-page redaction
├── background.js                  # DNR header rule switch + cross-origin short-link fallback
├── content.js                     # Floating panel + QR detection + redirect
├── ua_spoof.js                    # Main-world navigator alignment (downgrade flow only)
├── popup.html / popup.js          # Toolbar popup: checklist + UA switch + diagnostics
├── CHANGELOG.md
└── LICENSE                        # MIT
```

### Local development

```bash
node --test tests/*.test.cjs
```

```bash
bash scripts/build.sh
```

The tests have no third-party dependencies and run on Node 18+. `build.sh` produces a zip under `dist/` ready to upload to a Release.

---

### Glossary: the tokens in these URLs

| Name | Where it appears | What it is |
| --- | --- | --- |
| `TL` | `uplevelingstep/selection?TL=…`, the QR page | An opaque, short-lived token that identifies **this** verification session for **this** account and continuation. Undocumented by Google. Typically ~64 characters, often `ADG-` prefixed. Everything in the flow is scoped to it, and it expires — treat it as a live credential and do not paste it anywhere. |
| `plt` | `devicephoneverification/begin?plt=…` (the link inside the QR) | A longer token (~162 characters) identifying the device-verification attempt. Mixing it up with `TL` is what produces RPC error code 3. |
| `dsh` | the same begin link, `Qzxixc` in the page | A session hash the batchexecute RPCs must echo back. |
| `idv_xdevice` | added by this extension | A query flag that asks for the cross-device / mobile variant of the chooser. On its own it is not enough: Google also looks at the `User-Agent`, which is why the extension spoofs an iPad through `declarativeNetRequest`. |
| `SNlM0e` / `Qzxixc` | inside the page HTML | The `at` token and the session hash the RPC calls need. "The verification page is missing SNlM0e / Qzxixc / TL" means the page was not the one expected — usually a login redirect. |

## 🔀 5. Changes relative to upstream

v1.2.0 merges community pull requests that were **opened upstream but never merged**, integrated and de-duplicated:

| Source | Content |
| --- | --- |
| [#48](https://github.com/havenicec/google-qr-sms-helper/pull/48) | Move the downgrade flow into the content script instead of the MV3 message channel; extract the shared `qr-core.js` |
| [#51](https://github.com/havenicec/google-qr-sms-helper/pull/51) | Fix detection and short-link parsing on macOS; introduce tests |
| [#66](https://github.com/havenicec/google-qr-sms-helper/pull/66) | Expand `g.co` short links same-origin; decode `&quot;` and similar HTML entity tails |
| [#68](https://github.com/havenicec/google-qr-sms-helper/pull/68) | On-demand UA spoofing; strip all 11 `Sec-CH-UA-*` client hints |
| [#70](https://github.com/havenicec/google-qr-sms-helper/pull/70) | Whitespace-tolerant `[3,null,4]` matching; `minimum_chrome_version` |
| [#71](https://github.com/havenicec/google-qr-sms-helper/pull/71) | English README |
| [#94](https://github.com/havenicec/google-qr-sms-helper/pull/94) | Read TL from the page URL, dynamic RPC ID, separate `plt`/`TL`, `f.sid`/`bl`, error-code semantics, manual jump and copyable diagnostics |

This fork additionally adds extension icons and a toolbar popup, the guided run, UI translations
(English by default, Chinese available), 71 tests, a build script and a release workflow, plus the
risk notice above.

**Hardening in v1.2.1:**

- Permissions cut from four to two: `chrome.scripting` is never called, and rewriting request
  headers only needs `declarativeNetRequestWithHostAccess`.
- Text on the page shaped like `https://evil.com/devicephoneverification/begin?…` used to have its
  path fragment glued onto `accounts.google.com`; a bare path is now accepted only where a link can
  actually start.
- Every third-party GitHub Action in CI is pinned to a commit SHA.

A few things were adjusted rather than taken verbatim:

- PR #94 issues an **extra request** to find `plt` when the begin URL lacks it; this fork extracts it from the page HTML it already fetched, saving a round trip.
- PR #94 always sends `f.sid=&bl=`; this fork only sends them when the page actually provides values.
- Network retries apply to **genuine network exceptions** only: HTTP error codes and the 20-second timeout are deterministic failures and are no longer retried.
- The `www.google.com` / `support.google.com` / `myaccount.google.com` host permissions added by PR #94 are unrelated to the downgrade chain and were not adopted.

---

## 📄 License

MIT — copyright held by the upstream author Haven (@havenicec) and the contributors to this fork. See [LICENSE](./LICENSE).

Intended solely for restoring SMS verification on **your own Google account**. Any account risk arising from its use is yours to bear.
