# src/models/pricing.js

## 职责
v0.3.0 价目与费用估算（纯函数、无 I/O）：内置 DeepSeek 官方 `deepseek-flash` 价目（2027-01-01 核验，来自 `research/notes/06-节省Token的文献与实践建议.md` §1.1），按北京时间判断高峰/空闲，估算命中×命中价 + 未命中×未命中价 + completion（含 reasoning）×输出价的费用；仅官方 DeepSeek `deepseek-flash` 可估算，其它通道返回 `eligible:false` / `null`。

## 导出与签名
- `CURRENCY='CNY'`、`PRICE_UNIT='CNY_PER_1M_TOKENS'`、`PRICING_NOTE`（估算口径/高峰时段/未内置法定节假日日历/以官方为准）。
- `DEEPSEEK_FLASH_PRICING = { model:'deepseek-flash', cacheHit:{peak:0.04,offpeak:0.02}, cacheMiss:{peak:2,offpeak:1}, output:{peak:8,offpeak:4} }`（元/百万 tokens，冻结）。
- `beijingParts(date = new Date()) -> {weekday(1=Mon..7=Sun), hour, minute, dateKey:'YYYY-MM-DD'}`（UTC+8 换算，无夏令时）。
- `pricePeriod(date = new Date(), {holidays = []} = {}) -> 'peak'|'offpeak'`：工作日（周一至周五）北京时间 09:00–12:00、14:00–18:00 为 `peak`，其余（含周末；可选 `holidays` 传入 YYYY-MM-DD 视为空闲）为 `offpeak`。中国法定节假日/调休日历未内置，可由调用方传 `holidays`。
- `periodLabel(period) -> '高峰价'|'空闲价'`。
- `isOfficialDeepSeekFlash(provider, baseUrl, model) -> boolean`：仅 `provider==='deepseek'`、baseUrl 主机为 `api.deepseek.com` 且 `model==='deepseek-flash'`。
- `pricingInfo({provider,baseUrl,model}) -> {provider, model, eligible, pricingModel}`。
- `pricingCatalog(at = new Date(), analysis = null) -> {model, currency, unit, prices:{peak:{cacheHit,cacheMiss,output}, offpeak:{…}}, period, periodLabel, current:{at, timezone:'Asia/Shanghai', date, hour, minute, period, label}, analysis, note}`（`GET /api/v1/pricing` 的数据源）。
- `estimateUsageCost(usage, info, {at = new Date(), holidays = []} = {}) -> null | {currency, amount, amountText, period, periodLabel, prices, model}`：`info.eligible` 为假/无 token → `null`；`cacheMissTokens` 缺省用 `promptTokens - cacheHitTokens` 推导；金额 `(hit×cacheHit + miss×cacheMiss + completion×output)/1e6`（completion 已包含 reasoning；单位元）。`amount` 四舍五入到 1e-6。
- `estimateTokensCost({inputTokens,outputTokens}, info, opts) -> 同上|null`：分析前估算用（假设输入全部未命中）。
- `formatYuan(amount) -> '¥x.xx'|'¥x.xxx'|'¥x.xxxx'|'¥x.xxxxxx'`。

## 调用方式 / 示例
```js
import { pricingInfo, estimateUsageCost, pricePeriod } from '../src/models/pricing.js';
const info = pricingInfo({ provider:'deepseek', baseUrl:'https://api.deepseek.com/v1', model:'deepseek-flash' });
const cost = estimateUsageCost({ promptTokens: 1000000, cacheHitTokens: 600000, cacheMissTokens: 400000, completionTokens: 100000 }, info, { at: new Date('2027-01-01T02:00:00Z') });
// 高峰：0.6*0.04 + 0.4*2 + 0.1*8 = 1.624 元，cost.period='peak'，cost.amountText='¥1.62'
```

## 依赖 / 数据流
无内部依赖；被 `src/taste/analyzer.js`（`_pricingFor` / `usageSnapshot` 附加 `costEstimate`）与 `src/api/routes.js`（`GET /api/v1/pricing`）使用；`tests/token-saving.test.mjs` 覆盖高峰/空闲/边界/周末/节假日/价格计算/资格判定。

## 限制 / 备注
价目为 2027-01-01 核验的常量，官方可能调整；只估算官方 DeepSeek `deepseek-flash`（deepseek-v4-pro/自定义通道不估算）；不含中国法定节假日日历与汇率；估算不是账单，以服务商为准。
