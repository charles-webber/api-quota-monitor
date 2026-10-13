import { afterEach, describe, expect, it, vi } from 'vitest';
import { requestJson, retryDelay } from '../src/core/http';
import { queryProvider } from '../src/providers';
import { custom, draft } from './helpers';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('safe HTTP transport', () => {
  it.each([[401, 'auth'], [403, 'auth'], [404, 'not-found'], [429, 'rate-limit'], [503, 'server']])('classifies status %i without echoing server errors', async (status, code) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('synthetic-secret', { status: Number(status) })));
    await expect(requestJson(new URL('https://example.test/usage'), 'synthetic-secret', { allowLocalHttp: false })).rejects.toMatchObject({ failure: { code } });
  });
  it('sends keys in headers, omits cookies, forbids redirects and uses no-store', async () => {
    const fetcher = vi.fn(async () => new Response('{"balance":12}')); vi.stubGlobal('fetch', fetcher);
    await queryProvider({ ...draft(), revision: 'test' }, draft().apiKey!);
    const [url, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://example.test/v1/usage'); expect(url).not.toContain(draft().apiKey);
    expect(options.headers).toMatchObject({ Authorization: `Bearer ${draft().apiKey}` }); expect(options.credentials).toBe('omit'); expect(options.redirect).toBe('error'); expect(options.cache).toBe('no-store');
  });
  it('times out and classifies network errors without raw messages', async () => {
    vi.stubGlobal('fetch', vi.fn((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('private key'))))));
    await expect(requestJson(new URL('https://example.test/'), 'synthetic', { allowLocalHttp: false, timeout: 5 })).rejects.toMatchObject({ failure: { code: 'timeout' } });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('private key'); }));
    await expect(requestJson(new URL('https://example.test/'), 'synthetic', { allowLocalHttp: false })).rejects.toMatchObject({ failure: { code: 'network' } });
  });
  it('rejects invalid JSON and oversized responses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Login</html>')));
    await expect(requestJson(new URL('https://example.test/'), 'synthetic', { allowLocalHttp: false })).rejects.toMatchObject({ failure: { code: 'invalid-response' } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(2 * 1024 * 1024 + 1))));
    await expect(requestJson(new URL('https://example.test/'), 'synthetic', { allowLocalHttp: false })).rejects.toThrow('2 MB');
  });
  it('requires runtime host permission before fetching', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher); vi.stubGlobal('chrome', { permissions: { contains: async () => false } });
    await expect(requestJson(new URL('https://example.test/'), 'synthetic', { allowLocalHttp: false })).rejects.toMatchObject({ failure: { code: 'permission' } }); expect(fetcher).not.toHaveBeenCalled();
  });
  it('honors Retry-After and computes bounded exponential backoff', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 429, headers: { 'Retry-After': '300' } })));
    await expect(requestJson(new URL('https://example.test/'), 'synthetic', { allowLocalHttp: false })).rejects.toMatchObject({ failure: { retryAfter: 300000 } });
    expect(retryDelay({ code: 'rate-limit', message: '', retryAfter: 300000 }, 1)).toBe(300000); expect(retryDelay({ code: 'timeout', message: '' }, 10)).toBe(900000); expect(retryDelay({ code: 'auth', message: '' }, 1)).toBeUndefined();
  });
  it('custom POST supports X-API-Key and returns only redacted previews', async () => {
    const key = 'synthetic-private-key'; const fetcher = vi.fn(async () => new Response(JSON.stringify({ data: { wallet: { available: 42, currency: 'USD' } }, echo: key, authorization: `Bearer ${key}` })));
    vi.stubGlobal('fetch', fetcher);
    const result = await queryProvider({ ...draft(), provider: 'custom', custom: { ...custom, auth: 'x-api-key', method: 'POST', body: '{"scope":"wallet"}' }, revision: 'test' }, key, true);
    expect(JSON.stringify(result)).not.toContain(key); expect(result.data.balance).toBe(42);
    const [, options] = fetcher.mock.calls[0] as unknown as [string, RequestInit]; expect(options.method).toBe('POST'); expect(options.headers).toMatchObject({ 'X-API-Key': key, 'Content-Type': 'application/json' });
  });
  it('custom preview exposes safe field paths even before a mapping matches', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"data":{"other":42}}')));
    const result = await queryProvider({ ...draft(), provider: 'custom', custom, revision: 'test' }, 'synthetic-key', true);
    expect(result.response).toEqual({ data: { other: 42 } }); expect(result.warning).toContain('映射');
  });
});
