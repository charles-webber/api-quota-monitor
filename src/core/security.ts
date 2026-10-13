import type { AccountDraft, CustomConfig, Metric, Settings, Template } from './types';

const blocked = new Set(['__proto__', 'prototype', 'constructor']);
const secretField = /api.?key|authorization|password|secret|access.?token|refresh.?token|^token$|cookie|credential/i;
const metrics: Metric[] = ['balance', 'remaining', 'used', 'tokens', 'requests', 'unit', 'dailyCost', 'dailyTokens', 'dailyRequests', 'inputTokens', 'outputTokens', 'cacheTokens'];

export function pathSegments(path: string): string[] {
  if (!path || path.length > 240 || !/^[A-Za-z_$][\w$]*(?:(?:\.[A-Za-z_$][\w$]*)|(?:\[\d{1,6}\]))*$/.test(path)) throw new Error('字段路径格式无效，请使用 data.balance 或 items[0].value');
  const segments = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  if (segments.some(segment => blocked.has(segment))) throw new Error('字段路径包含不安全属性');
  return segments;
}
export function getPath(value: unknown, path: string): unknown {
  let current = value;
  for (const segment of pathSegments(path)) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
export function numeric(value: unknown): number | undefined {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}
export function redact(value: unknown, secrets: string[] = [], depth = 0): unknown {
  if (depth > 12) return '[已截断]';
  if (typeof value === 'string') {
    let text = value;
    for (const secret of secrets.filter(Boolean)) for (const variant of [secret, encodeURIComponent(secret)]) text = text.split(variant).join('[已隐藏]');
    return text.replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{8,}\b/g, '[已隐藏]').replace(/Bearer\s+[^\s"<>]+/gi, 'Bearer [已隐藏]').slice(0, 10000);
  }
  if (Array.isArray(value)) return value.slice(0, 200).map(item => redact(item, secrets, depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).slice(0, 200).filter(([key]) => !blocked.has(key)).map(([key, item]) => [key, secretField.test(key) ? '[已隐藏]' : redact(item, secrets, depth + 1)]));
  return value;
}
export function validateUrl(value: string, allowLocalHttp: boolean, secret = ''): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('请输入有效的完整 URL'); }
  if (value.length > 2048 || url.username || url.password || url.hash) throw new Error('URL 不允许用户名、密码或片段');
  if (url.hostname.includes('*')) throw new Error('URL 必须是确切站点，不允许通配符');
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local && allowLocalHttp)) throw new Error('必须使用 HTTPS；仅已确认的 localhost / 127.0.0.1 可使用 HTTP');
  for (const [key] of url.searchParams) if (secretField.test(key) || /^key$/i.test(key)) throw new Error('禁止通过 URL 查询参数传递密钥');
  let decoded: string;
  try { decoded = decodeURIComponent(value); } catch { throw new Error('URL 编码无效'); }
  const variants = [value, decoded];
  for (let index = 0; index < 3; index++) {
    try { const next = decodeURIComponent(variants[variants.length - 1]); if (next === variants[variants.length - 1]) break; variants.push(next); } catch { break; }
  }
  if (variants.some(variant => variant.includes('{{') || (secret && variant.includes(secret)) || /\b(?:sk|rk)-[\w-]{8,}/.test(variant))) throw new Error('禁止将 API Key 放入 URL');
  return url;
}
export function endpointUrl(account: Pick<AccountDraft, 'baseUrl' | 'allowLocalHttp'>, endpoint: string, secret = ''): URL {
  const base = validateUrl(account.baseUrl, account.allowLocalHttp, secret);
  return validateUrl(new URL(endpoint, `${base.href.replace(/\/$/, '')}/`).href, account.allowLocalHttp, secret);
}
export function permissionOrigin(url: URL): string { return `${url.protocol}//${url.hostname}/*`; }
export function requiredOrigins(draft: AccountDraft): string[] {
  const base = validateUrl(draft.baseUrl, draft.allowLocalHttp, draft.apiKey);
  const endpoint = draft.provider === 'custom' && draft.custom ? endpointUrl(draft, draft.custom.endpoint, draft.apiKey) : base;
  return [...new Set([permissionOrigin(base), permissionOrigin(endpoint)])];
}
function text(value: unknown, label: string, limit = 100): string {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\r\n\x00-\x1f]/.test(value)) throw new Error(`${label}无效`);
  return value.trim();
}
function jsonBody(value: string): string {
  if (!value) return '';
  if (value.length > 16000) throw new Error('请求 Body 不能超过 16 KB');
  let body: unknown;
  try { body = JSON.parse(value); } catch { throw new Error('请求 Body 必须是有效 JSON'); }
  const scan = (item: unknown, depth: number): void => {
    if (depth > 12) throw new Error('请求 Body 嵌套过深');
    if (typeof item === 'string' && (/\{\{/.test(item) || /\b(?:sk|rk)-[\w-]{8,}/.test(item))) throw new Error('请求 Body 不允许密钥或变量模板');
    if (item && typeof item === 'object') for (const [key, child] of Object.entries(item)) {
      if (blocked.has(key) || secretField.test(key)) throw new Error('请求 Body 不允许敏感或不安全字段，请使用认证 Header');
      scan(child, depth + 1);
    }
  };
  scan(body, 0);
  return JSON.stringify(body);
}
export function validateCustom(input: unknown): CustomConfig {
  if (!input || typeof input !== 'object') throw new Error('缺少自定义 API 配置');
  const config = input as CustomConfig;
  if (!['GET', 'POST'].includes(config.method) || !['bearer', 'x-api-key', 'header'].includes(config.auth)) throw new Error('请求方法或认证方式无效');
  const authHeader = config.auth === 'header' ? text(config.authHeader, '认证 Header', 80) : '';
  const forbidden = /^(host|cookie|set-cookie|origin|referer|content-length|connection|proxy-.*|sec-.*)$/i;
  if (authHeader && (!/^[A-Za-z][A-Za-z0-9-]*$/.test(authHeader) || forbidden.test(authHeader))) throw new Error('认证 Header 名称无效');
  if (!config.headers || Array.isArray(config.headers) || typeof config.headers !== 'object') throw new Error('Headers 必须是 JSON 对象');
  if (Object.keys(config.headers).length > 20) throw new Error('自定义 Header 过多');
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(config.headers)) {
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name) || forbidden.test(name) || secretField.test(name) || name.toLowerCase() === authHeader.toLowerCase()) throw new Error('自定义 Headers 不允许敏感或受限名称，请用认证方式设置密钥');
    if (typeof value !== 'string' || value.length > 1000 || /[\r\n\x00-\x1f]|\{\{/.test(value) || /\b(?:sk|rk)-[\w-]{8,}/.test(value)) throw new Error('Header 值无效或包含密钥');
    headers[name] = value;
  }
  const mappings: CustomConfig['mappings'] = {};
  for (const metric of metrics) if (config.mappings?.[metric]) {
    pathSegments(config.mappings[metric]!);
    mappings[metric] = config.mappings[metric];
  }
  if (!Object.keys(mappings).length) throw new Error('请至少设置一个字段映射');
  return { endpoint: text(config.endpoint, '接口路径', 2048), method: config.method, auth: config.auth, authHeader, headers, body: config.method === 'POST' ? jsonBody(config.body || '') : '', mappings, fallbackUnit: text(config.fallbackUnit || 'quota', '计费单位', 24) };
}
export function validateDraft(input: unknown): AccountDraft {
  if (!input || typeof input !== 'object') throw new Error('账号配置无效');
  const draft = input as AccountDraft;
  if (!['sub2api', 'newapi', 'oneapi', 'openai', 'custom'].includes(draft.provider)) throw new Error('平台类型无效');
  const id = text(draft.id, '账号 ID', 80);
  if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error('账号 ID 无效');
  if (draft.apiKey !== undefined && (typeof draft.apiKey !== 'string' || !draft.apiKey.trim() || draft.apiKey.length > 4096 || /[\s\x00-\x1f]/.test(draft.apiKey))) throw new Error('API Key 无效，不能包含空白或换行');
  const allowLocalHttp = draft.allowLocalHttp === true;
  const baseUrl = validateUrl(text(draft.baseUrl, 'Base URL', 2048), allowLocalHttp, draft.apiKey).href.replace(/\/$/, '');
  const threshold = (value: unknown) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error('提醒阈值必须为非负数');
    return value;
  };
  const result: AccountDraft = { id, name: text(draft.name, '账号名称', 80), provider: draft.provider, baseUrl, icon: typeof draft.icon === 'string' ? draft.icon.slice(0, 8) : '◈', enabled: draft.enabled !== false, collapsed: draft.collapsed === true, allowLocalHttp, lowBalance: threshold(draft.lowBalance), dailyLimit: threshold(draft.dailyLimit), oneApiUnit: text(draft.oneApiUnit || 'quota', 'One API 单位', 24) };
  if (draft.apiKey !== undefined) result.apiKey = draft.apiKey.trim();
  if (draft.provider === 'custom') {
    result.custom = validateCustom(draft.custom);
    endpointUrl(result, result.custom.endpoint, draft.apiKey);
  }
  if (draft.apiKey && JSON.stringify({ ...result, apiKey: undefined }).includes(draft.apiKey)) throw new Error('密钥只能填写在 API Key 输入框');
  return result;
}
export function validateSettings(input: unknown): Settings {
  const settings = input as Settings;
  if (!settings || ![0, 1, 5, 15, 30, 60].includes(settings.interval) || !['dark', 'light'].includes(settings.theme) || typeof settings.badgeAccountId !== 'string' || typeof settings.notifications !== 'boolean' || typeof settings.hideBalances !== 'boolean') throw new Error('设置无效');
  return { interval: settings.interval, theme: settings.theme, badgeAccountId: settings.badgeAccountId.slice(0, 80), hideBalances: settings.hideBalances, notifications: settings.notifications };
}
export function validateTemplate(input: unknown): Template {
  const template = input as Template;
  const draft = validateDraft({ ...template, provider: 'custom', enabled: true, collapsed: false, oneApiUnit: 'quota', apiKey: undefined });
  return { id: draft.id, name: draft.name, icon: draft.icon, baseUrl: draft.baseUrl, allowLocalHttp: draft.allowLocalHttp, custom: draft.custom! };
}
export function fieldPaths(value: unknown, prefix = '', depth = 0): string[] {
  if (depth > 6 || value === null) return [];
  if (typeof value !== 'object') return prefix ? [prefix] : [];
  return Object.entries(value).slice(0, 40).flatMap(([key, child]) => {
    if (blocked.has(key) || secretField.test(key)) return [];
    const path = Array.isArray(value) ? `${prefix}[${key}]` : prefix ? `${prefix}.${key}` : key;
    return fieldPaths(child, path, depth + 1);
  }).slice(0, 300);
}
