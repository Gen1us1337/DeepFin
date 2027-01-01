/**
 * DeepSeek 官方 deepseek-flash 价目与费用估算（v0.3.0）。
 * 单位：人民币元 / 百万 tokens；价目核验日期 2027-01-01（见 research/notes/06）。
 * 官方价目可能调整：本文件集中维护，以 DeepSeek 官方页面/账单为准。
 */

export const CURRENCY = 'CNY';
export const PRICE_UNIT = 'CNY_PER_1M_TOKENS';
export const PRICING_NOTE = '估算仅适用于官方 DeepSeek deepseek-flash；其他通道/模型不估算。价目以 DeepSeek 官方为准（高峰=北京时间工作日 9:00–12:00、14:00–18:00；其余为空闲时段，约为高峰价一半；未内置中国法定节假日/调休日历）。';

export const DEEPSEEK_FLASH_PRICING = Object.freeze({
  model: 'deepseek-flash',
  cacheHit: Object.freeze({ peak: 0.04, offpeak: 0.02 }),
  cacheMiss: Object.freeze({ peak: 2, offpeak: 1 }),
  output: Object.freeze({ peak: 8, offpeak: 4 }),
});

const WEEKDAY = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** 把时刻换算为北京时间（UTC+8，无夏令时）的日期/星期/分钟。 */
export function beijingParts(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const shifted = new Date(d.getTime() + 8 * 3600 * 1000);
  const weekday = shifted.getUTCDay() === 0 ? 7 : shifted.getUTCDay();
  const y = shifted.getUTCFullYear(); const m = String(shifted.getUTCMonth() + 1).padStart(2, '0'); const day = String(shifted.getUTCDate()).padStart(2, '0');
  return { weekday, hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes(), dateKey: `${y}-${m}-${day}` };
}

/** 北京时间当前是高峰（工作日 9–12、14–18）还是空闲（其余，价格约为高峰一半）。 */
export function pricePeriod(date = new Date(), { holidays = [] } = {}) {
  const p = beijingParts(date);
  if (Array.isArray(holidays) && holidays.includes(p.dateKey)) return 'offpeak';
  const minutes = p.hour * 60 + p.minute;
  const workday = p.weekday >= 1 && p.weekday <= 5;
  const peak = workday && ((minutes >= 9 * 60 && minutes < 12 * 60) || (minutes >= 14 * 60 && minutes < 18 * 60));
  return peak ? 'peak' : 'offpeak';
}

export function periodLabel(period) { return period === 'peak' ? '高峰价' : '空闲价'; }

/** 是否官方 DeepSeek 的 deepseek-flash（只有它参与费用估算）。 */
export function isOfficialDeepSeekFlash(provider, baseUrl, model) {
  const m = String(model || '').trim();
  const p = String(provider || '').trim().toLowerCase();
  const u = String(baseUrl || '').trim().toLowerCase();
  return p === 'deepseek' && /(^|\/\/|\.)api\.deepseek\.com(\/|$)/.test(u) && m === 'deepseek-flash';
}

/** 构造本次任务的定价上下文；eligible=false 时 UI 只显示 tokens。 */
export function pricingInfo({ provider = '', baseUrl = '', model = '' } = {}) {
  const eligible = isOfficialDeepSeekFlash(provider, baseUrl, model);
  return { provider: provider || null, model: model || null, eligible, pricingModel: eligible ? 'deepseek-flash' : null };
}

/** 当前价目表快照（给前端/文档/测试）。 */
export function pricingCatalog(at = new Date(), analysis = null) {
  const period = pricePeriod(at);
  const p = beijingParts(at);
  const prices = {
    peak: { cacheHit: DEEPSEEK_FLASH_PRICING.cacheHit.peak, cacheMiss: DEEPSEEK_FLASH_PRICING.cacheMiss.peak, output: DEEPSEEK_FLASH_PRICING.output.peak },
    offpeak: { cacheHit: DEEPSEEK_FLASH_PRICING.cacheHit.offpeak, cacheMiss: DEEPSEEK_FLASH_PRICING.cacheMiss.offpeak, output: DEEPSEEK_FLASH_PRICING.output.offpeak },
  };
  return {
    model: DEEPSEEK_FLASH_PRICING.model, currency: CURRENCY, unit: PRICE_UNIT, prices, period, periodLabel: periodLabel(period),
    current: { at: (at instanceof Date ? at : new Date(at)).toISOString(), timezone: 'Asia/Shanghai', date: p.dateKey, hour: p.hour, minute: p.minute, period, label: period === 'peak' ? '高峰时段' : '空闲时段' },
    analysis: analysis || null, note: PRICING_NOTE,
  };
}

/**
 * 估算费用（元）：命中×命中价 + 未命中×未命中价 + completion×输出价（completion 含 reasoning）。
 * @returns {null|{currency:string, amount:number, amountText:string, period:string, periodLabel:string, prices:object, model:string}}
 */
export function estimateUsageCost(usage, info, { at = new Date(), holidays = [] } = {}) {
  if (!info || !info.eligible) return null;
  const u = usage || {};
  const period = pricePeriod(at, { holidays });
  const hit = Math.max(0, Number(u.cacheHitTokens) || 0);
  const prompt = Math.max(0, Number(u.promptTokens) || 0);
  let miss = Math.max(0, Number(u.cacheMissTokens) || 0);
  if (miss === 0 && prompt > hit) miss = prompt - hit;
  const output = Math.max(0, Number(u.completionTokens) || 0);
  if (!(hit + miss + output > 0)) return null;
  const prices = { cacheHit: DEEPSEEK_FLASH_PRICING.cacheHit[period], cacheMiss: DEEPSEEK_FLASH_PRICING.cacheMiss[period], output: DEEPSEEK_FLASH_PRICING.output[period] };
  const amount = (hit * prices.cacheHit + miss * prices.cacheMiss + output * prices.output) / 1e6;
  return {
    currency: CURRENCY, amount: Math.round(amount * 1e6) / 1e6, amountText: formatYuan(amount), period, periodLabel: periodLabel(period), prices, model: DEEPSEEK_FLASH_PRICING.model,
  };
}

/** 估算“若全部按未命中输入 + 输出”的费用（分析前预估用）。 */
export function estimateTokensCost({ inputTokens = 0, outputTokens = 0 } = {}, info, { at = new Date(), holidays = [] } = {}) {
  const prompt = Math.max(0, Number(inputTokens) || 0);
  const completion = Math.max(0, Number(outputTokens) || 0);
  return estimateUsageCost({ promptTokens: prompt, cacheMissTokens: prompt, cacheHitTokens: 0, completionTokens: completion }, info, { at, holidays });
}

export function formatYuan(amount) {
  const a = Math.max(0, Number(amount) || 0);
  if (a >= 1) return `¥${a.toFixed(2)}`;
  if (a >= 0.01) return `¥${a.toFixed(3)}`;
  if (a >= 0.0001) return `¥${a.toFixed(4)}`;
  return `¥${a.toFixed(6)}`;
}
