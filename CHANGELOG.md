# Changelog

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.2.0] - 2026-12-11

本版本是 [havenicec/google-qr-sms-helper](https://github.com/havenicec/google-qr-sms-helper) 的维护分支，
合并了上游已提交但未合并的社区 PR（#48 / #51 / #66 / #68 / #70 / #71 / #94），并在其上做了整合与收敛。

### 新增
- **工具栏弹窗**（`popup.html`）：随时查看 UA 伪装是否开启，并一键恢复桌面环境。
- **扩展图标**（16/32/48/128），可用 `scripts/make-icons.py` 重新生成。
- **测试套件**：`node --test 'tests/*.test.cjs'`，38 项，无第三方依赖。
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
