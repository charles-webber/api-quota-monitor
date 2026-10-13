import { describe, expect, it } from 'vitest';
import { fieldPaths, getPath, numeric, redact, requiredOrigins, validateCustom, validateDraft, validateUrl } from '../src/core/security';
import { custom, draft } from './helpers';

describe('safe JSON mapping', () => {
  it.each(['remaining', 'data.total_available', 'usage.today.actual_cost', 'model_stats[0].total_tokens'])('accepts %s', path => { expect(() => getPath({}, path)).not.toThrow(); });
  it.each(['__proto__.polluted', 'constructor.name', 'data.prototype', 'data["x"]', 'data..x', 'data[-1]', 'data();', 'data[0] + 1'])('rejects %s', path => { expect(() => getPath({}, path)).toThrow(); });
  it('does not traverse inherited properties', () => { expect(getPath(Object.create({ balance: 100 }), 'balance')).toBeUndefined(); });
  it('accepts finite numeric values and preserves zero', () => { expect(numeric('0')).toBe(0); expect(numeric('')).toBeUndefined(); expect(numeric(null)).toBeUndefined(); expect(numeric(Infinity)).toBeUndefined(); });
  it('enumerates usable scalar fields without secrets', () => { expect(fieldPaths({ data: { balance: 1 }, api_key: 'secret', items: [{ cost: 2 }] })).toEqual(['data.balance', 'items[0].cost']); });
});
describe('URL and header validation', () => {
  it('rejects wildcard sites to prevent broad runtime permission grants', () => { expect(() => validateUrl('https://*.example.test', false)).toThrow('通配符'); });
  it('rejects multiply URL-encoded secrets', () => { expect(() => validateUrl('https://example.test/?value=a%252Db%252Dc', false, 'a-b-c')).toThrow('API Key'); });
  it('requires HTTPS with explicit localhost opt-in', () => {
    expect(() => validateUrl('http://example.com', true)).toThrow(); expect(() => validateUrl('http://localhost:8787', false)).toThrow();
    expect(validateUrl('http://127.0.0.1:8787', true).hostname).toBe('127.0.0.1');
  });
  it.each(['https://user:password@example.test/', 'https://example.test/#key', 'file:///private/file', 'javascript:alert(1)', 'https://example.test/?api_key=secret', 'https://example.test/?key=secret'])('rejects unsafe %s', value => { expect(() => validateUrl(value, false)).toThrow(); });
  it('rejects the configured secret anywhere in a URL including encoding', () => { expect(() => validateUrl('https://example.test/?name=a%2Db%2Dc', false, 'a-b-c')).toThrow(); });
  it('requests only exact site patterns, including a custom separate endpoint', () => { expect(requiredOrigins({ ...draft(), provider: 'custom', custom: { ...custom, endpoint: 'https://billing.test/check' } })).toEqual(['https://example.test/*', 'https://billing.test/*']); });
  it.each(['Cookie', 'Host', 'Authorization', 'X-API-Key', 'Sec-Fetch-Site'])('blocks sensitive or browser-managed header %s', name => { expect(() => validateCustom({ ...custom, headers: { [name]: 'literal' } })).toThrow(); });
  it('blocks CRLF injection', () => { expect(() => validateCustom({ ...custom, headers: { 'X-Feature': 'a\r\nb' } })).toThrow(); });
  it('validates custom auth headers', () => { expect(validateCustom({ ...custom, auth: 'header', authHeader: 'X-Access-Token' }).authHeader).toBe('X-Access-Token'); expect(() => validateCustom({ ...custom, auth: 'header', authHeader: 'Cookie' })).toThrow(); });
  it('blocks secrets, eval-like templates and prototype fields in request body', () => {
    for (const body of ['{"api_key":"secret"}', '{"name":"{{apiKey}}"}', '{"__proto__":{}}']) expect(() => validateCustom({ ...custom, method: 'POST', body })).toThrow();
  });
  it('disallows API keys in metadata and invalid thresholds', () => {
    const account = draft(); expect(() => validateDraft({ ...account, name: account.apiKey! })).toThrow(); expect(() => validateDraft({ ...account, lowBalance: -1 })).toThrow();
  });
});
describe('redaction', () => {
  it('removes exact secret echoes, bearer tokens, URL encoding and nested credentials', () => {
    const key = 'synthetic-private-123'; const clean = JSON.stringify(redact({ api_key: key, nested: { access_token: 'other', value: `echo ${key}`, url: encodeURIComponent(key), bearer: `Bearer ${key}` } }, [key]));
    expect(clean).not.toContain(key); expect(clean).not.toContain('other'); expect(clean).toContain('已隐藏');
  });
  it('removes key-shaped strings even when not configured', () => { expect(redact('sk-syntheticprivatekey123')).toBe('[已隐藏]'); });
  it('retains real metric fields and zero', () => { expect(redact({ tokens: 100, total_tokens: 0, unit: 'CNY' })).toEqual({ tokens: 100, total_tokens: 0, unit: 'CNY' }); });
});
