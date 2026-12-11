# Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.2.6] - 2026-12-11

### 修复
- **「手动拼接并跳转」此前不会打开 UA 伪装**。`/uplevelingstep/selection` 只对移动端 UA 返回方式选择页，
  桌面端 UA 会被直接重定向回二维码页 —— 所以单独点这个按钮看上去「什么都没发生」。
  现在跳转前先打开伪装，再导航。顺序由 `tests/manual-jump.test.cjs` 固定。
- **二维码页一进去就显示手动跳转按钮**，不再要求先失败一次。Linux 版 Chrome 通常没有
  `BarcodeDetector`，整条 RPC 路线依赖链接出现在页面 HTML 里；而手动路线只需要 `continue` 参数。
- **引导流程中 RPC 失败后自动走手动路线**（每个标签页只自动跳一次，被弹回二维码页时不会打转）。

### 新增
- 二维码页进入时记录 `qr-page-info`：页面 URL 上的 TL 长度、`continue` 指向哪里、内层 TL 长度、
  最终要回到哪个站点、是否有 `idv_xdevice`、本浏览器有没有 `BarcodeDetector`、以及手动跳转的目标。
  **只记形状不记值** —— TL 本身是可用的凭据。
- `tests/manual-jump.test.cjs`：用实测到的 Antigravity / Gemini Code Assist 登录链接
  （外层 `TL=` 为空、可用的 TL 在 `continue` 里）验证跳转目标与顺序。总计 70 项测试。

## [1.2.5] - 2026-12-11

真实报告里 Cloud Shell 框架的控件清单是一个**正常工作的终端**：Open Editor、Web Preview、
Terminal settings、Terminal tab 0「Connecting…」—— 里面没有任何 Verify，也不会有。
也就是说：**这个账号打开 Cloud Shell 时 Google 根本没有要求验证**，第 1 步在这里无事可做。
Cloud Shell 大约每个账号只问一次，验证过的账号不会再被问。

### 修复
- **识别「终端起来了但没人要求验证」**，不再白等三分钟：看到终端控件后再给 20 秒宽限，
  仍无 Verify 就如实上报 `no_challenge`，并在面板上说明原因与下一步。
- **这种情况下引导流程保持待命**（不计入终止状态）：你用任何方式落到二维码页，扩展照样接管降级。
- 顶层面板会轮询运行状态，把框架里得出的结论显示出来 —— 跨域框架写不到顶层面板。
- Cloud Shell 的空白 OAuth 辅助框架（`/blank/gapi`）不再各自启动一轮等待。

### 说明
这不是扩展的故障，而是前提不成立：扩展真正的本事在二维码页，Cloud Shell 只是触发器之一。
触发器不触发时，没有任何扩展能凭空造出一次验证。

## [1.2.4] - 2026-12-11

### 修复
- **不再点到还没「活」的按钮**。Console 在 Angular 接管之前会先画一个占位按钮
  （class 里带 `pcc-deferred-button-placeholder`，`aria-label` 一模一样，但没有点击处理器）。
  真实报告里第 1 步在 2.4 秒时点的正是它，点了等于没点。现在**跳过一切 class 含 placeholder 的元素**，
  只等真正的控件；只有等满 90 秒还只剩占位按钮时才退而点它，并记为 `shell-placeholder-only`。
- **点击被吞掉时会重试**。处理器晚于渲染挂上，是同样会「点了没反应」的第二种原因。
  若点击后 8 秒仍既没有 Cloud Shell 面板也没有它的框架，就再点一次（最多两次）；
  一旦面板已打开就绝不再点（同一个按钮会把它关掉）。记为 `shell-click-retry`。

### 新增
- **「在独立标签页中打开 Cloud Shell」**：面板上的新按钮，直接打开
  `https://shell.cloud.google.com/?show=terminal`。那里 Verify 提示是一张普通页面而不是跨域内嵌框架，
  扩展可以直接读到——内嵌框架卡住时这是最省事的出路。
- **框架内不再沉默 3 分钟**：Cloud Shell 框架里的代理在第 10 秒和第 45 秒记录该框架**内部**的控件清单，
  第 90、150 秒记录数量与嵌套框架列表。静默等待和「代理坏了」在报告里本来长得一模一样。
- 控制台自己的工具框架（`/p/bscframe`、`/pangolin/iframe.html`）只记一行就退出，
  不再各自启动一个 3 分钟的等待把报告淹没。

## [1.2.3] - 2026-12-11

v1.2.2 的诊断报告在真实 Console 上给出了答案：**Verify 按钮根本不在顶层文档里**。
报告列出的 31 个可点控件（含 shadow root）里没有任何 Verify，而点开 Cloud Shell 之后
iframe 列表多了一个 `https://shell.cloud.google.com/embeddedcloudshell` —— **跨域框架**。
顶层页面里的任何选择器都够不到它，v1.1.0 到 v1.2.2 找的方向一直是错的。

### 修复
- **第 1 步不再谎报「找不到按钮」**。顶层等待时同时盯着 iframe 列表：一旦出现 Cloud Shell
  框架就如实说明提示在框架里，并且**不把引导流程标记为失败**（此前 `no_verify` 会直接终止整轮）。
- **等待时间对齐真实加载速度**：Cloud Shell 按钮 30 秒 → 90 秒，Verify 提示 20 秒 → 180 秒，
  面板显示已等待秒数。用户报告 Console 本身就要加载约一分钟，旧预算把「还在加载」判成了「没有按钮」。
- **「出现了对话框但认不出按钮」的提示不再误报**：此前候选列表回退到整页时也会显示这句话，
  现在只有确实存在对话框时才这么说。

### 新增
- **Cloud Shell 框架访问（可选权限）**：弹窗里新增一节，可授权 `https://shell.cloud.google.com/*`，
  授权后扩展在该框架内查找并点击 Verify，第 1 步即可全自动；随时可撤销，撤销即注销注入的脚本。
  **默认安装不请求这个权限**，不授权也能用（自己点 Verify 即可）。
- 内容脚本改为 `all_frames`，并带**防重复注入**保护；框架内只做查找与点击：不渲染面板，
  也不上报可能终止整轮流程的状态。
- 框架代理的异常会被记录为 `frame-agent-error` —— 静默失败看起来和「Google 没弹 Verify」一模一样。
- `tests/flow.test.cjs` 新增权限授权/撤销与「UI 用到的每个文案在两种语言里都存在」的测试，总计 65 项。

### 安全
- 新增 `scripting` 权限，仅用于在授权后注册/注销那一个框架脚本。
- `shell.cloud.google.com` 放在 `optional_host_permissions` 而不是 `host_permissions`：
  不授权时扩展对该域没有任何访问能力。

## [1.2.2] - 2026-12-11

### 修复
- **第 1 步在真实 Cloud Console 上找不到 `[>_]` 终端按钮**（v1.2.1 的实际故障）。
  Cloud Console 是 SPA：`document_idle` 时顶栏往往还没渲染出来，而 v1.2.1 只查询一次就放弃。
  现在改为用 `MutationObserver` **最多等 30 秒**，并且：
  - 遍历 **open shadow root**（Angular Material 的按钮藏在影子树里，旧选择器根本看不到）；
  - 10 个选择器 + 一轮属性扫描（`aria-label` / `title` / `mattooltip` / `id` / `data-testid` 含 cloud shell / 终端字样）；
  - 找到终端按钮后再等最多 20 秒等 Verify 弹窗，并识别**本地化的 Verify 文案**
    （验证 / 확인 / Подтвердить / vérifier / verificar / bestätigen …）；
  - 弹窗里认不出按钮时**不再盲点第一个按钮**，而是如实报错。

### 新增
- **诊断记录**（`diag.js`）：弹窗里「Diagnostics → Start recording」开始记录，复现问题后点
  「Copy report」把 JSON 复制到剪贴板。报告里包含失败时**页面上每一个可点控件的清单**
  （标签名、`aria-label`、`title`、`data-*`、可见性、裁剪到 80 字的文本）、iframe 列表、
  等待耗时和每一次匹配尝试 —— 这正是写对选择器所需要的信息。
- 第 1 步失败时，页面内面板也会出现「复制错误详情」，**不开记录也能拿到同一份控件清单**。
- `tests/diag.test.cjs`，总计 62 项测试。

### 安全
- 诊断数据在**离开页面之前**就地脱敏：邮箱 → `<email>`、32 位以上的 token 串 → `<token>`、
  8 位以上连续数字 → `<digits>`；只记录 URL 的 **path**，不记录 query string（TL/plt 都在 query 里）。
  递归深度上限 6，事件上限 300 条。浏览器端已实测确认报告里不含邮箱与长数字。
- 诊断默认**关闭**，状态存在 `chrome.storage.session`（关闭浏览器即失效），不新增任何权限、不发任何网络请求。

## [1.2.1] - 2026-12-11

### 新增
- **引导流程**：扩展弹窗里点「开始引导流程」，自动打开 Cloud Console、唤出 Verify 弹窗、
  在二维码页执行降级，并在**验证方式选择页自动停止** —— 手机号和 6 位验证码仍由你自己填写。
- **流程状态显示**：弹窗用 4 步清单显示当前进度和下一步该做什么，
  状态由各页面的 content script 上报，存放在 `chrome.storage.session`。
- **界面多语言**（`_locales`）：默认英文，中文（zh_CN）随浏览器语言自动切换。
- `tests/flow.test.cjs` 与新增的协议/安全测试，总计 50 项。

### 安全
- **移除两个用不到的权限**：代码里从未调用 `chrome.scripting`，请求头改写也只需要
  `declarativeNetRequestWithHostAccess`。权限集从 4 个减到 2 个。
- **相对路径不再被改写到 Google 主机**：此前页面文本里的
  `https://evil.com/devicephoneverification/begin?…` 会被截出路径片段拼到 `accounts.google.com` 上，
  使页面内容能够决定一个带 Cookie 的 Google 请求的查询参数。现在只有出现在链接起始位置
  （前面是引号、空白或标签分隔符）的相对路径才被接受。
- **CI 中的第三方 action 全部按 commit SHA 固定**：标签可以被移到别的代码上，SHA 不能。

### 变更
- 扩展名称与描述改为由 `_locales` 提供，界面文案不再硬编码。
- 二维码页判定放宽到路径包含 `qrcode`；`/uplevelingstep/` 页面只上报状态，不注入任何 UI。

## [1.2.0] - 2026-12-11

本版本是 [havenicec/google-qr-sms-helper](https://github.com/havenicec/google-qr-sms-helper) 的维护分支，
合并了上游已提交但未合并的社区 PR（#48 / #51 / #66 / #68 / #70 / #71 / #94），并在其上做了整合与收敛。

### 新增
- **工具栏弹窗**（`popup.html`）：随时查看 UA 伪装是否开启，并一键恢复桌面环境。
- **扩展图标**（16/32/48/128），可用 `scripts/make-icons.py` 重新生成。
- **测试套件**：`node --test tests/*.test.cjs`，无第三方依赖。
  其中 `protocol.test.cjs` 的 14 项覆盖 TL/plt/RPC ID/错误码/consent 回退。
- `scripts/build.sh` 产出可直接发布的 zip；GitHub Actions 在打 tag 时自动建 Release。
- README 新增「先读这一段」：成功率、风控风险、以及「可能根本不需要这个扩展」的说明。

### 修复
- **TL 提取**（上游 #87 / #91 / #97 / #101 的主因）：优先读页面 URL 上的 `TL=` 参数，
  再依次回退到 `AF_dataServiceRequests` 的 `ds:0.request`、旧版 `ds:0.data`、`ADG-` 前缀、`WIZ_global_data.TL`。
- **动态 RPC ID**：从页面读出真实的 ds:0 RPC ID（如 `O6uebe`），不再硬编码 `MypxBd`。
- **区分 `plt` 与 `TL`**：新版 ds:0 RPC 的首参必须是 begin 链接里的 ~162 字符 `plt`，
  用 ~64 字符的 `TL` 会得到错误码 3。
- **补齐 `f.sid` / `bl`**：batchexecute 的实际必需参数，v1.1.0 完全没有传。
- **`Failed to fetch`**：整条链路改为页内同源优先，后台只作兜底；网络层瞬时错误自动重试一次。
- **g.co 短链**：改走同源的 `/shorturl` 端点展开，并解码 `&quot;` 等 HTML 实体尾巴；
  短链已过期/已被扫过时给出明确结论。
- **二维码识别**：先读页面 HTML 里的验证链接，再用 `BarcodeDetector`；
  在没有该接口的环境（Linux 版 Chrome 常见）给出明确提示而不是笼统报错。
- **二维码页识别**：不再只认 `/challenge/iap/qrcode` 一条路径。
- 清理全部 11 个 `Sec-CH-UA-*` 客户端提示头（v1.1.0 漏了 `Full-Version`、`WoW64`、`Form-Factors`）。
- `[3,null,4]` 的匹配容忍空格。
- DNR 规则安装失败不再静默吞掉。

### 变更
- **UA 伪装默认关闭、按需开启**：只在点击「一键降级」时生效，流程结束或失败后自动撤销。
  v1.1.0 是一装上就全局改写 `accounts.google.com` 的 UA。
- `ua_spoof.js` 只在降级链路的页面（`idv_xdevice=1` / `uplevelingstep` / `devicephoneverification`）上注入。
- RPC 失败时面板提供「手动拼接并跳转（跳过 RPC）」与「复制错误详情」。
- `minimum_chrome_version: 88`。

### 未采纳
- 上游 PR #94 为找 `plt` 多发的一次请求（改为从已取回的 HTML 中提取）。
- 上游 PR #94 无条件发送空的 `f.sid=&bl=`（改为仅在页面给值时发送）。
- 上游 PR #94 新增的 `www.google.com` / `support.google.com` / `myaccount.google.com` 主机权限（与降级链路无关）。

## [1.1.0] - 2026-11

上游首个发布版本。见 [upstream releases](https://github.com/havenicec/google-qr-sms-helper/releases)。
