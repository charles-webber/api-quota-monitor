import type { Account, CustomConfig, Metric, Quota, Usage } from '../core/types';
import { endpointUrl, getPath, numeric, redact } from '../core/security';
import { ApiError, requestJson } from '../core/http';

type Json = Record<string, unknown>;
function object(input: unknown): Json {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ApiError({ code: 'invalid-response', message: '响应必须是 JSON 对象' });
  return input as Json;
}
function safeText(value: unknown, fallback = ''): string { return typeof value === 'string' ? value.slice(0, 100) : fallback; }
function usage(input: unknown): Usage | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const source = input as Json;
  return { cost: numeric(source.actual_cost), requests: numeric(source.requests), tokens: numeric(source.total_tokens), inputTokens: numeric(source.input_tokens), outputTokens: numeric(source.output_tokens), cacheTokens: numeric(source.cache_read_tokens) };
}
export function parseSub2api(input: unknown): Quota {
  const source = object(input);
  if (source.isValid === false) throw new ApiError({ code: 'auth', message: '平台返回 isValid=false，API Key 已失效' });
  if (source.error || source.success === false) throw new ApiError({ code: 'invalid-response', message: '平台返回业务错误，请核实 Key 和接口版本' });
  const stats = source.usage && typeof source.usage === 'object' ? source.usage as Json : {};
  const balance = numeric(source.balance); const remaining = numeric(source.remaining);
  if (balance === undefined && remaining === undefined && !source.usage && !Array.isArray(source.model_stats)) throw new ApiError({ code: 'invalid-response', message: '未找到 Sub2API 余额或用量字段' });
  return { balance, remaining, unit: safeText(source.unit, 'quota'), valid: typeof source.isValid === 'boolean' ? source.isValid : undefined, plan: safeText(source.planName), mode: safeText(source.mode), today: usage(stats.today), total: usage(stats.total), models: Array.isArray(source.model_stats) ? source.model_stats.slice(0, 100).filter(item => item && typeof item === 'object').map(item => ({ model: safeText(item.model, '未知模型'), ...usage(item) })) : [], scope: '余额与今日 / 累计统计由服务端提供；模型统计周期以平台为准' };
}
export function parseNewapi(input: unknown): Quota {
  const source = object(input);
  if (source.code !== undefined && source.code !== true) throw new ApiError({ code: 'invalid-response', message: 'New API 返回业务错误，请确认支持 /api/usage/token/ 协议' });
  const data = object(source.data);
  const remaining = numeric(data.total_available); const used = numeric(data.total_used);
  if (remaining === undefined && used === undefined) throw new ApiError({ code: 'invalid-response', message: '缺少 New API 令牌额度字段' });
  const unlimited = data.unlimited_quota === true;
  return { remaining: unlimited ? undefined : remaining, balance: unlimited ? undefined : remaining, used, unit: 'quota', unlimited, plan: safeText(data.name), total: { cost: used }, models: [], scope: '原始令牌额度 quota；不是 USD。此接口不提供今日、请求或 Token 明细' };
}
export function parseOneapi(subscription: unknown, usageInput: unknown, unit: string): Quota {
  const sub = object(subscription); const use = object(usageInput);
  if (sub.error || use.error) throw new ApiError({ code: 'invalid-response', message: 'One API 计费接口返回业务错误' });
  const granted = numeric(sub.hard_limit_usd); const total = numeric(use.total_usage);
  if (granted === undefined || total === undefined) throw new ApiError({ code: 'invalid-response', message: '缺少 One API 计费字段' });
  const used = total / 100;
  const sentinel = granted === 100000000;
  return { balance: sentinel ? undefined : granted - used, remaining: sentinel ? undefined : granted - used, used, unit, total: { cost: used }, models: [], plan: sentinel ? '平台返回大额度哨兵，无法确定真实余额' : undefined, scope: '服务端累计计费；单位由站点配置决定。日期参数不代表今日用量；可能是账户余额而非独立 Key 余额' };
}
export function parseCustom(input: unknown, config: CustomConfig): Quota {
  object(input);
  if ((input as Json).error || (input as Json).success === false) throw new ApiError({ code: 'invalid-response', message: '接口返回业务错误；请检查认证与字段映射' });
  const field = (metric: Metric) => config.mappings[metric] ? getPath(input, config.mappings[metric]!) : undefined;
  const number = (metric: Metric) => numeric(field(metric));
  const today: Usage = { cost: number('dailyCost'), tokens: number('dailyTokens'), requests: number('dailyRequests'), inputTokens: number('inputTokens'), outputTokens: number('outputTokens'), cacheTokens: number('cacheTokens') };
  const total: Usage = { cost: number('used'), tokens: number('tokens'), requests: number('requests') };
  const quota: Quota = { balance: number('balance'), remaining: number('remaining'), used: number('used'), unit: safeText(field('unit'), config.fallbackUnit), today: Object.values(today).some(value => value !== undefined) ? today : undefined, total: Object.values(total).some(value => value !== undefined) ? total : undefined, models: [], scope: '自定义映射：今日字段仅在接口确实提供今日统计时配置；其余用量字段按累计解释' };
  if (quota.balance === undefined && quota.remaining === undefined && !quota.today && !quota.total) throw new ApiError({ code: 'invalid-response', message: '映射未命中任何数值字段，请检查脱敏响应' });
  return quota;
}
export async function queryProvider(account: Account, key: string, preview = false): Promise<{ data: Quota; response?: unknown; warning?: string }> {
  if (account.provider === 'openai') throw new ApiError({ code: 'unsupported', message: '当前平台不支持：OpenAI 兼容只定义推理协议，没有通用余额接口，请使用自定义 API' });
  if (!key) throw new ApiError({ code: 'auth', message: '缺少 API Key，请在设置中补充' });
  const get = (path: string) => requestJson(endpointUrl(account, path, key), key, { allowLocalHttp: account.allowLocalHttp, headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' } });
  let response: unknown; let data: Quota; let warning: string | undefined;
  if (account.provider === 'sub2api') { response = await get('/v1/usage'); data = parseSub2api(response); }
  else if (account.provider === 'newapi') { response = await get('/api/usage/token/'); data = parseNewapi(response); }
  else if (account.provider === 'oneapi') {
    const subscription = await get('/dashboard/billing/subscription');
    const total = await get('/dashboard/billing/usage');
    response = { subscription, usage: total }; data = parseOneapi(subscription, total, account.oneApiUnit);
  } else {
    const config = account.custom!;
    const headers: Record<string, string> = { ...config.headers, Accept: 'application/json' };
    const authName = config.auth === 'bearer' ? 'Authorization' : config.auth === 'x-api-key' ? 'X-API-Key' : config.authHeader;
    headers[authName] = config.auth === 'bearer' ? `Bearer ${key}` : key;
    if (config.method === 'POST' && !Object.keys(headers).some(name => name.toLowerCase() === 'content-type')) headers['Content-Type'] = 'application/json';
    response = await requestJson(endpointUrl(account, config.endpoint, key), key, { allowLocalHttp: account.allowLocalHttp, method: config.method, headers, body: config.body });
    try { data = parseCustom(response, config); }
    catch (error) {
      if (!preview || !(error instanceof ApiError)) throw error;
      warning = error.message;
      data = { unit: config.fallbackUnit, models: [], scope: '测试响应：尚未匹配字段，不作为有效余额保存' };
    }
  }
  return { data: redact(data, [key]) as Quota, response: preview ? redact(response, [key]) : undefined, warning };
}
