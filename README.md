# Google QR SMS Helper (`google-qr-sms-helper`)

**简体中文** | [English](./README.en.md)

<p align="center">
  <img src="https://img.shields.io/badge/Manifest-V3-1a73e8?style=flat-square&logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/Version-1.2.5-34a853?style=flat-square" alt="Version 1.2.5" />
  <img src="https://img.shields.io/badge/License-MIT-fbbc04?style=flat-square" alt="MIT License" />
  <img src="https://img.shields.io/badge/Platform-Chrome%20%7C%20Edge%20%7C%20Brave-ea4335?style=flat-square" alt="Platform" />
</p>

<p align="center">
  <b>把 Google 桌面端强制的跨设备扫码验证（MO-SMS / GMS Constellation）切回传统的「输入手机号接收 6 位短信验证码」流程。</b><br/>
  Switch Google's mandatory cross-device QR verification back to standard 6-digit SMS / Voice verification on desktop browsers.
</p>

> 本仓库是 [havenicec/google-qr-sms-helper](https://github.com/havenicec/google-qr-sms-helper) 的维护分支。
> v1.2.0 合并了上游一直没有合并的多个社区 PR，并补齐了测试。详见 [CHANGELOG](./CHANGELOG.md) 与[「相对上游的改动」](#-五相对上游的改动)。

---

## ⚠️ 零、先读这一段（成功率与风险）

这个扩展**不绕过验证本身**：它只是让 Google 把第二验证因子从「用手机扫码」换回「给手机号发短信」，你仍然要收到并填入 `G-xxxxxx` 才能通过。但请先了解现实情况：

| 事项 | 说明 |
| --- | --- |
| **可能根本不需要它** | 上游多个 issue（[#92](https://github.com/havenicec/google-qr-sms-helper/issues/92)、[#96](https://github.com/havenicec/google-qr-sms-helper/issues/96)、[#98](https://github.com/havenicec/google-qr-sms-helper/issues/98)、[#105](https://github.com/havenicec/google-qr-sms-helper/issues/105)）反馈：二维码页往下翻通常有「用人脸/视频验证」等其他选项，不装扩展也能过。**请先把原生页面的其他选项试一遍。** |
| **Google 在持续收紧** | 这条链路依赖 Google 未公开的内部接口，随时可能失效（参见 [#102](https://github.com/havenicec/google-qr-sms-helper/issues/102)）。v1.2.0 让失败时的报错变得可读，但修不好「对面把门关了」。 |
| **可能需要反复验证** | 有用户反馈第一次成功后，过一段时间又被要求重新验证（[#84](https://github.com/havenicec/google-qr-sms-helper/issues/84)、[#104](https://github.com/havenicec/google-qr-sms-helper/issues/104)）。 |
| **有账号风控风险** | 伪装设备环境走验证流程可能被判定为异常（[#88](https://github.com/havenicec/google-qr-sms-helper/issues/88)、[#93](https://github.com/havenicec/google-qr-sms-helper/issues/93)）。请只在**你自己的账号**上使用，并自行承担风险。 |

> [!IMPORTANT]
> v1.2.0 起，UA 伪装**默认关闭、按需开启**：只有你点「一键降级」时才会生效，且降级链路结束/失败后会自动撤销。
> 任何时候都可以点浏览器工具栏上的扩展图标，查看当前状态并一键「恢复桌面环境」。
> v1.1.0 的行为是**一装上就全局改写** `accounts.google.com` 的 UA，会影响该域下所有登录会话。

---

## 📦 一、安装教程 (Installation)

### 方式 1：直接下载 Release 压缩包（推荐新手）
1. 前往本仓库的 **[Releases 页面](https://github.com/arngory/google-qr-sms-helper/releases/latest)**，下载最新的 `google-qr-sms-helper-v1.2.5.zip` 并解压到本地文件夹。
2. 打开 Chrome / Edge / Brave 浏览器，在地址栏输入 `chrome://extensions/` 并回车。
3. 打开页面右上角的 **「开发者模式 (Developer mode)」** 开关。
4. 点击左上角的 **「加载已解压的扩展程序 (Load unpacked)」**，选中刚才解压出来的文件夹即可完成安装。

### 方式 2：通过 Git 克隆安装
```bash
git clone https://github.com/arngory/google-qr-sms-helper.git
```
然后在 `chrome://extensions/` 中开启「开发者模式」，点击「加载已解压的扩展程序」并选择 `google-qr-sms-helper` 目录。

> 界面语言跟随浏览器：默认英文，中文浏览器自动显示中文。
>
> 需要 Chrome / Edge **88+**。页内二维码识别用的是浏览器原生 `BarcodeDetector`，
> 该接口在 **Linux 版 Chrome 上通常不存在**；此时扩展会自动回退到「直接从页面 HTML 里找验证链接」，一般仍可工作。

---

## 🚀 二、保姆级图文使用教程 (Step-by-Step Usage Guide)

> [!IMPORTANT]
> **核心前提（必看）**：**不要**直接从第三方客户端（如 Antigravity / Gemini Code Assist 授权页）弹出的二维码页面降级（因为其 `continue` 参数包含多层嵌套重定向，会被 Google 重新拦截回二维码）。
> **必须先打开 Google Cloud Console 通过 Cloud Shell 唤出原生的 `Verify` 窗口**！在这里过完一次短信验证后，你的 Google 账号权限将全局解锁，再回 Antigravity 等工具登录即可直接通过。

### 最快路径：引导流程（v1.2.1 新增）

点击浏览器工具栏上的扩展图标 →「**开始引导流程**」，扩展会替你完成前面几步：

1. 打开 Google Cloud Console；
2. 点击 Cloud Shell 终端图标，等待并点击 `Verify`；
3. 在弹出的二维码页自动执行降级，跳转到验证方式选择页。

**到这里引导流程会自动停止并解除武装** —— 选择「Text message」、填写手机号和 6 位验证码这几步
不会被自动化，由你自己完成。弹窗里的 4 步清单会实时显示当前进度和下一步该做什么。

全部验证完成后，回到弹窗点「恢复桌面环境」关闭 UA 伪装。

> 如果引导流程中途卡住（比如 Google 这次没弹 Verify），弹窗会直接写明原因，
> 你也可以按下面的手动步骤自己走一遍。

---

### 手动步骤

#### 第 1 步：打开 Google Cloud Console 并唤起 Cloud Shell 验证
1. 在浏览器中登录你需要验证的 Google 账号，访问 **[https://console.cloud.google.com/](https://console.cloud.google.com/)**。
2. 如下图所示，点击页面右上角导航栏的 **「激活 Cloud Shell」终端图标 `[>_]`**（或者直接点击页面右下角插件悬浮窗里的 **`1. 自动点击 Cloud Shell 终端图标`** 按钮）。
3. 在底部弹出的 `Verify your account` 窗口中，点击蓝色的 **`Verify`** 按钮：

![Cloud Shell Verify 入口示意](./assets/cloud-shell-verify.png)

> 如果终端打开了但**没有** `Verify` 弹窗，说明这次 Google 没要求验证（或该账号已验证过），直接用 Cloud Shell 即可。

---

#### 第 2 步：在二维码页面点击「一键降级到短信选择框」
1. 点击 `Verify` 后，会弹出 Google 的二维码验证页面（`/v3/signin/challenge/iap/qrcode`）。
2. 等待二维码图片加载出来后，点击页面右下角插件悬浮面板上的 **「⚡ 一键降级到短信选择框」** 按钮：
   - 插件优先直接从页面里读出验证链接，读不到再用浏览器原生 `BarcodeDetector` 识别二维码；
   - 临时开启 **`iPad Mini`** 的请求头伪装（无需手动按 F12 切换设备）；
   - 在**页内**（同源、带 Cookie）向 Google 发送 ds:0 / `MypxBd` 与 `YDtwf` 数据包，拿到 `[3, null, 4]`（非 Android 设备回退短信验证状态）；
   - 自动重定向到 `uplevelingstep/selection?...&idv_xdevice=1`。
3. 如果 RPC 链路失败，面板会多出两个按钮：**「手动拼接并跳转（跳过 RPC）」** 和 **「复制错误详情」**。前者直接走 v1.1.0 的拼 URL 老路子碰碰运气，后者把诊断信息（TL/plt 来源、RPC ID、错误码）复制到剪贴板，方便提 issue。

---

#### 第 3 步：选择「短信 (Text message)」并输入手机号接码
1. 页面会自动跳转进带有单选框的 **验证方式选择页 (`/uplevelingstep/selection`)**：勾选 **Text message (SMS) / 短信**（或语音通话），点击下一步。
2. 填入你的手机号，点击发送验证码。
3. 收到 `G-xxxxxx` 的 6 位数字验证码后填入并点击 **Next**，即可完成账号验证。
4. 验证通过后，**点一下工具栏的扩展图标 →「恢复桌面环境」**，再回到 Cloud Shell 或 Antigravity / Gemini CLI 刷新即可。

---

## ❓ 三、常见问题与避坑指南 (FAQ & Troubleshooting)

### Q0: 第 1 步停在「Verify 提示在 Cloud Shell 框架里」
这是真实 Console 上的实际情况，不是报错：点开 `[>_]` 之后，Verify 提示由
`https://shell.cloud.google.com/embeddedcloudshell` 这个**跨域 iframe** 渲染，顶层页面里的脚本看不到它。
两种做法：

1. **自己点一下 Verify** —— 后面的步骤扩展照常接管（二维码页会自动降级）；
2. 在扩展弹窗的 **「Cloud Shell 框架（可选）」** 里点「授权访问 Cloud Shell 框架」，
   然后**重新开始引导流程**（让框架带着脚本加载）。授权后第 1 步全自动，随时可撤销。

这个权限默认不要，也不写在 `host_permissions` 里：不授权时扩展对 `shell.cloud.google.com` 毫无访问能力。

### Q0.1: 第 1 步说「等了 90 秒仍未找到 Cloud Shell 按钮」
先确认页面真的加载完了（慢的时候 Console 本身要一分钟）。仍然失败就在弹窗里开
**Diagnostics → Start recording**，复现一次，再点 **Copy report**，或者直接用面板上的
**「复制错误详情」**。报告里有失败瞬间**页面上每个可点控件**的 `aria-label` / `title` / `data-*` / 文本，
足以直接补出正确的选择器。报告在离开页面前已脱敏（邮箱、token、长数字被替换，URL 只留 path）。

### Q0.2: 为什么非要用 Cloud Shell？我能不能自己触发 Verify？
能。Cloud Shell 只是一个**触发器**，不是扩展的核心。扩展真正干活的地方是二维码页：
只要你用任何方式落到 `accounts.google.com/...qrcode?...continue=.../uplevelingstep/...`，
面板就会自动出现并接手降级，和你怎么走到那一步无关。

之所以默认用 Cloud Shell，是因为它给出的 `continue` 参数是干净的
`https://accounts.google.com/uplevelingstep/selection?TL=...`（见 Q4）——
从别的入口触发的验证，`continue` 往往指回原处，降级后又被弹回二维码。

最省事的手动触发：直接打开 **https://shell.cloud.google.com/?show=terminal**
（面板上的「在独立标签页中打开 Cloud Shell」就是这个），在那里点 Verify。
提示在独立页面里，不在内嵌框架里，扩展也能自己点。

### Q0.3: Cloud Shell 直接开出终端，根本不问 Verify
说明**这个账号此刻没有被要求验证**，不是扩展坏了。Cloud Shell 大约每个账号只问一次：
如果你（或更早的某次尝试）已经通过了它的验证，它就再也不会问。

这时第 1 步没有任何东西可做，扩展也造不出一次验证来。可用的做法是：
**按 Google 实际要求你的方式触发验证**（例如在新设备/新会话上登录该账号），
当二维码页出现时，扩展面板会自动出现并接手降级 —— 引导流程在这种情况下会保持待命，不会自行结束。

### Q1: 报错「验证页缺少 SNlM0e / Qzxixc / TL」
上游最高频的报错（[#87](https://github.com/havenicec/google-qr-sms-helper/issues/87)、[#91](https://github.com/havenicec/google-qr-sms-helper/issues/91)、[#97](https://github.com/havenicec/google-qr-sms-helper/issues/97)、[#101](https://github.com/havenicec/google-qr-sms-helper/issues/101)）。v1.1.0 只认一种页面写法，Google 改版后就抓瞎。v1.2.0 的取值顺序是：

1. **页面 URL 上的 `TL=` 参数**（最可靠，v1.1.0 完全没读）
2. `AF_dataServiceRequests = {'ds:0': {…, request:["…"]}}`（新版页面）
3. `key:'ds:0' … data:["…"]`（旧版页面）
4. `ADG-` 前缀
5. `WIZ_global_data` 里的 `"TL"`

仍然报这个错时，先确认二维码**完全显示**后再点，并确认登录会话没过期（报错里会带页面字节数，几百字节通常意味着被重定向到了登录页）。

### Q2: 报错「consent 没有返回 UUID」，或提示错误码 3 / 9 / 13
这是 Google 的 ds:0 接口换了签名。v1.2.0 会从页面读出真实的 RPC ID（如 `O6uebe`）而不是硬编码 `MypxBd`，并区分两种 token —— `plt`（begin 链接里的 ~162 字符）和 `TL`（页面 URL 上的 ~64 字符），两者混用正是错误码 3 的来源。错误码含义：

| 错误码 | 含义 |
| --- | --- |
| `3` | 参数格式正确但值无效（PLT/dsh 不匹配或已过期） |
| `9` | PLT 有效但与当前会话上下文不配对 |
| `13` | payload 为空或首参为 null（缺少必需的 PLT） |

遇到这类错误可以点「手动拼接并跳转」再试一次。

### Q3: 报错 `Failed to fetch`
多半是 MV3 的 service worker 被回收、或跨域展开短链被 CORS 拦下。v1.2.0 把整条链路改成**页内同源优先**（content script 里直接发请求），只有在页内失败时才回落到后台；网络层瞬时错误还会自动重试一次。

### Q4: 为什么从别的链接点进二维码页，降级后又跳回了二维码？
只有从 `https://console.cloud.google.com/` 点击右上角 **Cloud Shell `[>_]` → `Verify`** 唤出的二维码页，其 `continue` 参数才是纯净的 `https://accounts.google.com/uplevelingstep/selection?TL=...`。请务必按「第 1 步」从 Cloud Shell 入口进入。

### Q5: 为什么伪装成 `iPad Mini` 而不是 `iPad Pro` 或桌面浏览器？
Google 的 `uplevelingstep/selection` 接口会校验 `User-Agent`：桌面端以及 Chrome F12 里的 `iPad Pro 13` 发送的都是 `Macintosh; Intel Mac OS X` 桌面级 UA，Google 检测到桌面环境会无视 `idv_xdevice=1` 强行跳回二维码。而 `iPad Mini` 发送的是纯移动端 `iPad; CPU OS 16_6 like Mac OS X … Mobile/15E148` 请求头，且在提交 6 位验证码的 `/_/IdvUplevelingUi/data/batchexecute` 接口上必须前后完全一致（通过 `declarativeNetRequest` 全路径覆盖，无需手动开 F12）。

### Q6: 提示「未能在当前页面识别到二维码」
确认二维码图片已完全加载。另外 `BarcodeDetector` 在 **Linux 版 Chrome** 上通常不可用，此时扩展会回退到从页面 HTML 直接提取验证链接——如果两条路都失败，报错里会写明原生识别失败的原因。

---

## ✨ 四、技术原理与工作流 (Architecture & Workflow)

```mermaid
sequenceDiagram
    participant U as Desktop Browser (User)
    participant C as Content Script (qr-core)
    participant B as Background (DNR + 跨域兜底)
    participant G as Google Identity Backend

    U->>G: 1. Trigger Verify from Cloud Console (Cloud Shell)
    G-->>U: Render /v3/signin/challenge/iap/qrcode
    U->>C: 2. Click "⚡ 一键降级到短信选择框"
    C->>C: 先读页面里的验证链接，读不到再用 BarcodeDetector 解码
    C->>B: setSpoof(true) → 安装 iPad Mini / iPhone 的 DNR 请求头规则
    C->>G: GET devicephoneverification/begin（同源、带 Cookie）
    C->>C: 取 SNlM0e / Qzxixc / TL / plt / ds:0 RPC ID / f.sid / bl
    C->>G: POST ds:0 RPC（首参 plt）→ 失败回退 MypxBd（首参 TL）
    C->>G: GET /devicephoneverification/consent（3 种参数组合依次尝试）
    C->>G: POST YDtwf [null, uuid, dsh, 7, null, tl, false]
    G-->>C: ["wrb.fr", "YDtwf", "[3, null, 4]"] (Non-Android Fallback)
    C->>G: Redirect to uplevelingstep/selection?...&idv_xdevice=1
    G-->>U: Render SMS / Voice Radio Selection & 6-Digit Code Input
    U->>B: 3. 验证完成后点扩展图标 → setSpoof(false) 恢复桌面环境
```

### 目录结构 (Project Structure)

```text
google-qr-sms-helper/
├── assets/cloud-shell-verify.png  # Cloud Shell Verify 入口示意图
├── icons/                         # 扩展图标 (16/32/48/128)
├── scripts/
│   ├── build.sh                   # 打出 release zip
│   └── make-icons.py              # 重新生成图标
├── tests/                         # node --test，无第三方依赖
│   ├── compat.test.cjs            # 二维码提取 / 短链 / 超时
│   ├── local-fixes.test.cjs       # 同源短链展开 / HTML 实体
│   ├── protocol.test.cjs          # TL / plt / RPC ID / 错误码 / URL 校验
│   ├── flow.test.cjs              # 引导流程状态机
│   └── diag.test.cjs              # 诊断脱敏 / 控件清单 / 等待
├── manifest.json                  # Chrome Extension Manifest V3
├── qr-core.js                     # 共享核心：参数提取 + RPC 链路
├── diag.js                        # 诊断：控件清单 + 等待 + 就地脱敏
├── background.js                  # DNR 请求头规则开关 + 跨域短链兜底
├── content.js                     # 悬浮面板 + 二维码识别 + 跳转
├── ua_spoof.js                    # Main-world navigator 属性对齐（仅降级链路）
├── popup.html / popup.js          # 工具栏弹窗：引导清单 + UA 开关 + 诊断
├── CHANGELOG.md
└── LICENSE                        # MIT
```

### 本地开发

```bash
node --test tests/*.test.cjs
```

```bash
bash scripts/build.sh
```

测试不依赖任何第三方包，直接用 `node --test` 跑（Node 18+）。`build.sh` 会在 `dist/` 下产出可直接上传 Release 的 zip。

---

## 🔀 五、相对上游的改动

v1.2.0 合并了上游仓库中**已提交但一直没有被合并**的社区 PR，并在其上做了整合与去重：

| 来源 | 内容 |
| --- | --- |
| [#48](https://github.com/havenicec/google-qr-sms-helper/pull/48) | 把降级流程搬进 content script，不再依赖 MV3 消息通道；抽出共享的 `qr-core.js` |
| [#51](https://github.com/havenicec/google-qr-sms-helper/pull/51) | 修复 macOS 上的识别流程与短链解析，引入测试 |
| [#66](https://github.com/havenicec/google-qr-sms-helper/pull/66) | 同源展开 `g.co` 短链；解码 `&quot;` 等 HTML 实体尾巴 |
| [#68](https://github.com/havenicec/google-qr-sms-helper/pull/68) | UA 伪装按需开启、清理全部 11 个 `Sec-CH-UA-*` 客户端提示 |
| [#70](https://github.com/havenicec/google-qr-sms-helper/pull/70) | `[3,null,4]` 的容错匹配、`minimum_chrome_version` |
| [#71](https://github.com/havenicec/google-qr-sms-helper/pull/71) | 英文 README |
| [#94](https://github.com/havenicec/google-qr-sms-helper/pull/94) | 从页面 URL 读 TL、动态 RPC ID、区分 `plt`/`TL`、`f.sid`/`bl`、错误码语义、手动跳转与错误详情 |

本仓库另外新增：扩展图标与工具栏弹窗、引导流程、界面多语言（英文默认 + 中文）、
66 项测试、构建脚本与 Release 工作流，以及上面那份「先读这一段」的风险说明。

**v1.2.1 的安全收敛**：

- 权限从 4 个减到 2 个 —— `chrome.scripting` 在代码里从未被调用，请求头改写只需要 `declarativeNetRequestWithHostAccess`。
- 页面文本里形如 `https://evil.com/devicephoneverification/begin?…` 的地址，此前会被截出路径片段拼到
  `accounts.google.com` 上；现在只接受出现在链接起始位置的相对路径。
- CI 里的第三方 action 全部按 commit SHA 固定。

合并时做了几处调整，而非照搬：

- PR #94 在 begin URL 没有 `plt` 时会**多发一次请求**去找它；本仓库改为直接从已取回的页面 HTML 里提取，少一次往返。
- PR #94 无条件发送 `f.sid=&bl=`；本仓库只在页面确实给了这两个值时才带上。
- 网络层重试只针对**真正的网络异常**：HTTP 错误码和 20 秒超时是确定性失败，不再重试。
- PR #94 新增的 `www.google.com` / `support.google.com` / `myaccount.google.com` 主机权限与降级链路无关，没有采纳。

---

## 📄 License

MIT，版权归上游作者 Haven (@havenicec) 与本分支贡献者所有，详见 [LICENSE](./LICENSE)。

仅供在**你自己的 Google 账号**上恢复短信验证方式使用。使用本扩展造成的任何账号风险由使用者自行承担。
