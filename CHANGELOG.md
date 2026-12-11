# Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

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
