# API Quota Monitor

一个可直接加载的 Chrome / Edge Manifest V3 扩展，使用 TypeScript、React、Tailwind CSS 和 Vite。中文原创深色界面，亦支持浅色模式。所有请求由后台 Service Worker 直接发送到用户配置的 API 服务，不使用第三方代理、统计追踪或云同步。

## 1. 直接安装已经构建好的扩展

本项目已经包含 `dist/`，不需要安装 Node.js 即可使用：

1. 打开 Chrome 的 `chrome://extensions`，或 Edge 的 `edge://extensions`。
2. 打开「开发者模式」。
3. 点击「加载已解压的扩展程序」。
4. 选择本项目的 **`dist` 目录**，不是源码目录，也不是 ZIP 文件。
5. 将 API Quota Monitor 固定到工具栏，点击图标；选择「添加账号」进入设置。

若使用交付的扩展 ZIP，请先解压，再选择包含 `manifest.json` 的文件夹。要求 Chromium 120 或以上。首次连接一个站点时，浏览器会询问是否允许扩展访问该站点；未授权不会发送 Key。

## 2. 从源码安装依赖、开发和构建

推荐 Node.js 24 LTS；最低 Node.js 22.12。进入项目根目录后运行：

```sh
npm ci
npm run dev
```

`dev` 会监视源码并不断构建 `dist`，同时生成 Manifest 与原创 PNG 图标。用浏览器加载 `dist`；修改后台或页面后，在扩展管理页点击重新加载，并重新打开 Popup。扩展开发不使用远程热更新脚本，从而保持 MV3 内容安全策略。

```sh
npm run preview   # 普通网页布局预览，默认 http://127.0.0.1:5173/popup.html
npm run typecheck # 严格 TypeScript 检查
npm test          # 自动化测试
npm run build     # 生产构建，生成可加载的 dist
npm run verify    # 自动化测试 + 类型检查 + 生产构建
npm audit         # 检查整个依赖树
```

**网页预览不模拟余额，也不能调用扩展存储或 API。实际功能必须在已加载的扩展中使用。**

Windows PowerShell 若因执行策略禁止 `npm.ps1`，将命令写为 `npm.cmd ci`、`npm.cmd run build` 等，不需要修改系统执行策略。

## 3. 添加 Sub2API（优先完整支持）

1. 点击「添加账号」，选择 `Sub2API`。
2. 填写自定义账号名称，如「Sub2API · 主力」。
3. Base URL 填写 ``，或自己的 Sub2API 站点根地址。
4. 在默认遮罩的 API Key 输入框填写自己的 Key。
5. 点击「测试连接」，允许浏览器申请的对应站点访问权限。
6. 查看解析结果与脱敏 JSON，点击「保存账号」。

后台实际发送：

```http
GET /v1/usage
Authorization: Bearer <你的 API Key>
Accept: application/json
```

解析 `balance`、`remaining`、`unit`、`isValid`、`mode`、`planName`、`usage.today`、`usage.total` 和 `model_stats`。数字支持有限的数值字符串；缺失的可选字段保留为不支持，不填零、不按示例写死。

今日统计读取 `requests`、`input_tokens`、`output_tokens`、`cache_read_tokens`、`total_tokens`、`actual_cost`。累计统计和模型明细按服务端实际返回展示。模型统计的时间范围由平台定义，不擅自标记为今日。

未提供真实 Key，因此交付测试使用用户给定结构的合成 fixture 和真实本地 HTTP Mock，不声称已经完成对真实账号的鉴权实测。

## 4. 平台与协议支持边界

| 平台 | 实际请求 | 支持的数据 / 限制 |
| --- | --- | --- |
| Sub2API | `GET /v1/usage`，Bearer | 余额、剩余额度、单位、有效性、套餐、今日 / 累计用量、模型统计；缺失字段不补造 |
| New API | `GET /api/usage/token/`，Bearer | `data.total_available` / `total_used` / `unlimited_quota`；原始 `quota`，不是美元或 Token；不提供今日或模型明细 |
| One API | `GET /dashboard/billing/subscription` + `GET /dashboard/billing/usage`，Bearer | `hard_limit_usd - total_usage / 100`；累计使用。实际单位必须按站点配置核对，默认 `quota` |
| OpenAI 兼容 | 不猜测余额接口 | 显示「当前平台不支持」，请使用该站的自定义余额接口 |
| 自定义 API | 用户指定 GET / POST | 可视化映射真实响应字段；Bearer、X-API-Key 或自定义认证 Header |

内置路径从域名根目录解析，不将 `/v1` 重复拼接。处于子路径的特殊部署请用自定义适配器。New API 或 One API 的第三方分支可能删除、改动或禁止对应接口，404 明确显示部署协议不匹配。

One API 原始字段名含 `usd` 并不保证单位为 USD；源代码依据服务端额度显示配置换算。它还可能返回**账户额度而非当前 Key 独立额度**。不明确时保持 `quota`。源代码将无限额度或关闭令牌计费查询等情况表示为 `100000000` 大额度哨兵，扩展不会将该哨兵显示为真实可花余额。

接口核实的源码位置和固定版本见 `docs/PROTOCOLS.md`。

## 5. 自定义第三方中转站（无需改源码）

在「添加账号」中选择「自定义 API」：

- 设置平台名称、文字或 Emoji 图标、Base URL。
- 设置接口相对路径、根路径或完整 HTTPS URL。完整 URL 在另一个域名时，两个确切站点都会提示授权。
- 设置 GET / POST。POST Body 只接受 JSON；不能放入密钥或 JavaScript。
- 选择 Bearer、X-API-Key 或自定义认证 Header 名称。认证 Header 的值由扩展填写 Key。
- 额外 Headers 只用于非敏感配置；禁止 Cookie、Host、Authorization、API Key 等敏感 / 受限 Header 和 CRLF 注入。
- 设置字段映射；至少一个数值映射。点击测试后，即使映射尚未命中，也可查看已脱敏响应、使用字段下拉建议和点击响应路径填入选定字段。
- 「累计已用 / Token / 请求」解释为累计数据。「今日」映射只在接口本身确实提供当日统计时配置。

安全路径示例：

```text
remaining
data.total_available
usage.today.actual_cost
model_stats[0].total_tokens
```

只支持点路径和非负数组索引。禁止 `eval`、表达式、函数、原型链属性与动态 JavaScript。未命中的字段显示「当前平台不支持」。不自动计算重叠的 Token 分类之和。

点击「保存模板」可将配置保存为无密钥的平台模板。之后在「平台模板」点击「创建账号」即可复用，同一模板可添加多个独立 Key。

「导出配置」包含无密钥账号设置与全部平台模板；「导入配置」会合并账号 / 模板，为账号生成新 ID，默认暂停，且忽略文件中任何 API Key，需自行补充 Key 并授权后启用。也支持仅含 `templates` 的相同版本配置文件。导入验证为原子操作，存在无效项目时整批不写入。

## 6. 余额、统计与账号管理

- Popup 提供连接概况、所有账号状态、更新时间、全部 / 单独刷新、设置与统计入口。
- 拖动卡片左侧把手排序；设置页还有上移 / 下移按钮。
- 卡片支持折叠；设置页支持改名、文字 / Emoji 图标、编辑、启用、暂停和删除。
- 点击余额卡片箭头或「用量统计」进入统计页，按账号选择查看今日 Token / 消费 / 请求、累计用量、模型消费、输入 / 输出 / 缓存 Token 条形图。
- 本地趋势只连接查询成功时采集的快照，横轴是真实采集时间；不把累计值伪造成每日消费。不同货币不求和，同一账号趋势也按当前单位筛选。
- 每账号最多 240 个快照，全局最多 5,000 个，最长保留 30 天；一分钟内的成功查询合并为最新快照。保留上限不保证覆盖完整 30 天。
- 改变站点、平台、Key、自定义协议或 One API 单位时，旧结果与历史会清除，避免把新旧站点数据混合。
- 隐藏余额同时遮罩消费、金额图表、Badge 与通知金额；接口调试响应只有在主动测试时显示，可能仍包含业务余额，请勿在公开场合展示。
- 失败不覆盖上次有效数据，显示失败原因和旧数据时间。跨日更新时间会包含日期，避免误认为刚刚更新。

## 7. 自动刷新、异常处理和提醒

刷新间隔：1、5（默认）、15、30、60 分钟或仅手动。后台通过 `chrome.alarms` 工作，不依赖 Popup 保持打开。浏览器关闭、设备睡眠期间不能继续查询；恢复运行后重新建立缺失的 Alarm。

- 单次请求默认 12 秒超时，响应上限 2 MB。
- 最多三个账号并发；同一账号刷新合并为一项在途请求，并持久记录 10 秒冷却时间。
- 网络、超时、429 和 5xx 失败进行 1、2、4、8、15 分钟指数退避；429 尊重 `Retry-After`（安全上限 24 小时）。
- 每轮最多三次额外自动重试，之后由常规周期尝试；已保存的退避时间即使 Worker 重启也继续生效。
- 401 / 403 显示认证失败；404 显示协议或部署不支持；不为这些错误安排额外瞬时重试。
- 仅手动模式清除自动 Alarm，包括重试。手动按钮也遵守冷却和退避，避免重复点击触发高频查询。
- 测试连接独立限制为全局每 10 秒一次，该限制持久化；已保存账号刚刷新或在退避中时不再次测试。
- 账号被删除、暂停或修改后，旧请求结果不会写入新账号。

低余额、Key 失效、请求异常与今日消费超限会产生账号提醒，通知按实际单位判断。没有今日消费字段的平台无法启用有效的今日消费提醒。昨日缓存不会触发新一天的今日消费提醒。

系统通知默认关闭，需要用户点击授权。相同提醒去重，恢复后可再次提醒。设置可以指定 Badge 展示某账号余额，发生异常时显示 `!`；没有指定账号时只显示总体异常状态。

## 8. API Key 安全与隐私

**`chrome.storage.local` 不是加密保险库。** Key 仅保存在该浏览器配置中，具有本机 / 配置目录 / 扩展调试权限的人仍可能读取它。

- 元数据与密钥分别保存，普通页面状态只包含「已保存密钥」提示，不含 Key。
- 使用 `TRUSTED_CONTEXTS` 限制本地存储访问，没有内容脚本读取 Key。
- 输入框默认 password；主动点击显示才取回 Key。编辑时留空保留原 Key；删除账号一并删除 Key 与历史。
- 没有硬编码真实 Key，不使用 storage.sync，不打印 Key，也不保存原始调试响应。
- 配置 / 模板导出没有密钥、响应、提醒日志或历史；额外使用已保存 Key 与凭据字段的脱敏检查。
- HTTPS 默认强制；HTTP 只允许用户明确确认的 `localhost` / `127.0.0.1`，不允许任意局域网 HTTP。
- URL 禁止用户信息、片段、密钥查询参数和配置的 Key；密钥只能通过认证 Header 发送。
- 不携带浏览器 Cookie、不发送 Referer、不使用缓存，禁止重定向，避免密钥跨站转移。部署若返回 301 / 302，请配置最终规范地址。
- Manifest 只预声明可选站点范围，**不会在安装时授予所有网站访问权**；保存 / 测试时请求确切站点权限，并在实际请求前核实权限。
- 拒绝普通网站发送的操作消息；使用 MV3 自有脚本 CSP，无远程代码、无动态第三方脚本。
- 响应 JSON 对已知 Key、Bearer、常见凭据字段和 Key 形状做脱敏，并限制深度 / 项目数。任意第三方响应可能包含其他业务隐私，请勿公开分享。

建议使用低额度、只读查询或最小权限专用 Key，并定期撤销、轮换。不要提交个人导出文件、浏览器资料或真实 Key 到 Git。项目 `.gitignore` 排除了环境文件、日志和私有配置常见名称。

## 9. 自动化测试与本地 Mock API

```sh
npm run verify
npm run mock
```

Mock 仅绑定 `127.0.0.1:8787`，仅使用合成 fixture。不要向 Mock 填写真实 Key。在扩展中设置 Base URL 为 `http://127.0.0.1:8787`，勾选明确的本地 HTTP 确认，然后使用以下假密钥：

| 合成 Key | 场景 |
| --- | --- |
| `mock-valid-key` | 正常余额与用量，余额随查询微调 |
| `mock-cny-key` | CNY 计费单位 |
| `mock-partial-key` | 缺少可选统计字段 |
| `mock-invalid-key` | 401 认证失败 |
| `mock-rate-limit` | 429 与 60 秒 Retry-After |
| `mock-timeout-key` | 14 秒响应，超过默认 12 秒超时 |

自定义接口可设置 `/custom/quota`，认证支持 Bearer、X-API-Key、`X-Access-Token`。映射 `data.wallet.available`、`data.wallet.used`、`data.wallet.currency`、`data.today.cost`、`data.today.tokens`、`data.today.requests`、`items[0].total_tokens`。响应中的 `server_echo` 会在展示前脱敏。

测试覆盖平台解析、字段映射、401 / 403 / 404 / 429 / 5xx、网络超时、响应大小、缺失字段、不同币种、多账号隔离、原子导入、后台 Alarm、Worker / 浏览器重启恢复、并发 / 冷却 / 退避、通知去重、脱敏、Key / Badge 遮罩和中文 UTF-8 回归。

`integration.test.ts` 启动随机端口的真实本地 HTTP 服务，验证实际网络请求而非仅替换 fetch。测试中的 Chrome API 由 Mock 实现，不等于原生浏览器安装测试。实际权限对话框、系统通知样式和睡眠恢复时序仍需在你的浏览器验证，验收清单见 `docs/TESTING.md`。

## 10. 项目目录

```text
api-quota-monitor/
├── manifest.json
├── package.json / package-lock.json
├── vite.config.ts / tsconfig.json
├── popup.html / options.html / statistics.html
├── src/
│   ├── core/           # 类型、安全校验、HTTP、密钥与账号仓储
│   ├── providers/      # Sub2API / New API / One API / 自定义适配器
│   ├── background/     # Service Worker、刷新引擎、Alarm、提醒与 Badge
│   └── ui/             # React Popup、设置、自定义表单、统计与样式
├── scripts/            # 构建收尾、原创图标生成、本地 Mock API
├── tests/              # 自动测试及合成 fixtures
├── docs/               # 接口核实、测试验收、安全说明
└── dist/               # 已构建、可直接加载的 MV3 扩展
```

## 11. 已知限制

- 不猜测 OpenAI 官方或兼容平台余额协议；不支持的平台请配置自定义接口。
- New API 的 raw quota 不自动兑换货币；One API 的单位和数据范围受站点配置影响。
- 服务端时区决定 `usage.today` 的范围，扩展不会用本机时区重新计算服务端统计。
- 不能在浏览器关闭期间刷新；Alarm 不保证秒级准确。离线时保持旧数据，不伪造新数据。
- 本地历史仅是采样快照，不是完整账单或精确每日消费报表。
- 自定义图标目前支持文字 / Emoji，不加载远程图片，以免引入额外隐私请求。
- 默认不加密 Key；不涉及自动登录、浏览器 Cookie 抓取、绕过认证或他人账户信息。
- 没有提供用户真实凭据，未对实际余额完成鉴权端到端验证；已完成解析、模拟后台、真实 loopback HTTP 与网页界面检查。
