import { permissionOrigin, validateUrl } from './security';
import type { Failure } from './types';

export class ApiError extends Error {
  constructor(public failure: Failure) { super(failure.message); }
}
export function failureFrom(error: unknown): Failure {
  return error instanceof ApiError ? error.failure : { code: 'config', message: '配置无效，请检查接口、字段映射和站点权限' };
}
export function retryDelay(failure: Failure, failures: number): number | undefined {
  if (!['network', 'timeout', 'rate-limit', 'server'].includes(failure.code)) return undefined;
  return Math.max(Math.min(60000 * 2 ** Math.min(failures - 1, 4), 900000), failure.retryAfter || 0);
}
export async function requestJson(urlInput: URL, apiKey: string, options: { method?: string; headers?: Record<string, string>; body?: string; allowLocalHttp: boolean; timeout?: number }): Promise<unknown> {
  const url = validateUrl(urlInput.href, options.allowLocalHttp, apiKey);
  if (typeof chrome !== 'undefined' && chrome.permissions && !await chrome.permissions.contains({ origins: [permissionOrigin(url)] })) throw new ApiError({ code: 'permission', message: '尚未授权此站点，请在设置页保存账号并允许访问' });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeout || 12000);
  try {
    const response = await fetch(url.href, { method: options.method || 'GET', headers: options.headers, body: options.body || undefined, signal: controller.signal, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!response.ok) {
      const status = response.status;
      const code = status === 401 || status === 403 ? 'auth' : status === 404 ? 'not-found' : status === 429 ? 'rate-limit' : status >= 500 ? 'server' : 'invalid-response';
      const rawRetry = response.headers.get('Retry-After');
      const retryAfter = rawRetry ? Math.max(0, /^\d+$/.test(rawRetry) ? Number(rawRetry) * 1000 : Date.parse(rawRetry) - Date.now()) : undefined;
      const messages = { auth: 'API Key 无效、过期或无查询权限', 'not-found': '接口不存在（404），此部署可能未提供该协议', 'rate-limit': '服务端限流（429），已安排退避重试', server: '服务端暂时不可用', 'invalid-response': '服务端拒绝请求，请核实接口协议' };
      await response.body?.cancel();
      throw new ApiError({ code, status, message: messages[code], retryAfter: Number.isFinite(retryAfter) ? Math.min(retryAfter!, 86400000) : undefined });
    }
    const reader = response.body?.getReader();
    if (!reader) throw new ApiError({ code: 'invalid-response', message: '接口返回空响应' });
    const decoder = new TextDecoder();
    let text = ''; let size = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new ApiError({ code: 'invalid-response', message: '响应超过 2 MB 安全限制' }); }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
    try { return JSON.parse(text); } catch { throw new ApiError({ code: 'invalid-response', message: '响应不是有效 JSON，可能返回了登录页' }); }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError({ code: controller.signal.aborted ? 'timeout' : 'network', message: controller.signal.aborted ? '请求超时，保留上次有效数据' : '网络请求失败，请检查网络、证书或禁止的重定向' });
  } finally { clearTimeout(timer); }
}
