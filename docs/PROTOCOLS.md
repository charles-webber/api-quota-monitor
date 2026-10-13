# 接口核实记录

核实日期：2026-10-13。只使用项目官方源码作为协议依据。下面的链接固定到核实时的提交，避免 main 分支更新造成解释歧义。第三方站点仍需实际「测试连接」确认部署是否提供相同接口。

## Sub2API

以用户提供的已验证 `GET ` 与真实响应结构为依据，使用 `Authorization: Bearer API_KEY`。扩展不会在未获得用户 Key 时宣称真实账号验证成功。

字段原样解析，缺失值不补造。`usage.total` 不存在时不从今日外推累计。没有 `total_tokens` 时不将输入、输出和缓存强行相加。模型维度的时间范围不从模型名称推断。

## New API

仓库：QuantumNous/new-api。

固定提交：`63cecab824bad1a421d19950004c309bb2054c09`。

- 路由：https://github.com/QuantumNous/new-api/blob/63cecab824bad1a421d19950004c309bb2054c09/router/api-router.go
- 响应控制器：https://github.com/QuantumNous/new-api/blob/63cecab824bad1a421d19950004c309bb2054c09/controller/token.go

`usageRoute` 注册 `/api/usage/token/`，使用 Key 查询中间件，调用 `GetTokenUsage`。

响应为 `code: true`、`data` 对象，字段包括 `name`、`total_granted`、`total_used`、`total_available`、`unlimited_quota` 等。控制器直接使用 token 的 `RemainQuota` / `UsedQuota`，不是 USD；扩展统一显示为原始 `quota`。无限令牌不将 `total_available` 当真实余额。

此接口不提供当前日请求数、输入 / 输出 Token 或模型统计；页面明确显示「当前平台不支持」。没有用户访问令牌 / 登录会话时，不去假设 `/api/user/self` 能用普通推理 Key 访问。

## One API

仓库：songquanpeng/one-api。

固定提交：`8df4a2670b98266bd287c698243fff327d9748cf`。

- 路由：https://github.com/songquanpeng/one-api/blob/8df4a2670b98266bd287c698243fff327d9748cf/router/dashboard.go
- 计费控制器：https://github.com/songquanpeng/one-api/blob/8df4a2670b98266bd287c698243fff327d9748cf/controller/billing.go

`/dashboard/billing/subscription` 和 `/dashboard/billing/usage` 路由使用 `TokenAuth` 中间件。

`GetSubscription` 的 `hard_limit_usd` 使用剩余和累计额度的合计，受到服务端 `DisplayInCurrencyEnabled` / `QuotaPerUnit` 等显示配置影响。`GetUsage` 的 `total_usage` 额外乘以 100。因此扩展使用：

```text
累计已用 = total_usage / 100
剩余 = hard_limit_usd - 累计已用
```

单位不能仅按字段名字断定为 USD，默认 `quota`，由用户核实站点后选择。控制器根据 `TokenStatEnabled` 决定令牌级还是用户级数据，不能保证每个 Key 的返回值都是独立 Key 的限额。它没有提供可信的今日明细；日期参数不会被当成今日实际用量。

`100000000` 是控制器使用的大额度哨兵；此时扩展不展示猜测的可用余额，也不猜测是否真正无限。

## OpenAI 兼容与自定义

OpenAI 兼容描述的是推理协议，不自动代表存在余额 API。内置该类型用于明确提示不支持，并引导自定义配置，不访问臆测的计费地址。

自定义适配器由站点文档与用户字段映射决定语义。累计字段与今日字段分别映射。没有表达式求值、不动态执行用户代码。对不同单位不求和、不默认换算。
