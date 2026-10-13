import { describe, expect, it } from 'vitest';
import { parseCustom, parseNewapi, parseOneapi, parseSub2api, queryProvider } from '../src/providers';
import { custom, draft } from './helpers';
import fixture from './fixtures/sub2api.json';

describe('Sub2API verified response', () => {
  it('parses balance, remaining, plan, validity, daily, total and models without hardcoding', () => {
    const result = parseSub2api(fixture);
    expect(result.balance).toBe(8787.58848766); expect(result.remaining).toBe(fixture.remaining);
    expect(result.unit).toBe('USD'); expect(result.valid).toBe(true); expect(result.plan).toBe('钱包余额');
    expect(result.today).toEqual({ cost: .1442528, requests: 4, tokens: 133098, inputTokens: 73450, outputTokens: 1664, cacheTokens: 57984 });
    expect(result.total?.cost).toBe(12.41151234); expect(result.models[0].tokens).toBe(115815);
    expect(parseSub2api({ ...fixture, balance: 19.32 }).balance).toBe(19.32);
  });
  it('handles missing optional data, zero and numeric strings', () => {
    const result = parseSub2api({ remaining: '0', unit: 'CNY' });
    expect(result.remaining).toBe(0); expect(result.balance).toBeUndefined(); expect(result.today).toBeUndefined(); expect(result.models).toEqual([]);
  });
  it('does not derive total tokens from potentially overlapping token classes', () => { expect(parseSub2api({ balance: 1, usage: { today: { input_tokens: 100, cache_read_tokens: 80 } } }).today?.tokens).toBeUndefined(); });
  it('rejects isValid=false', () => { expect(() => parseSub2api({ balance: 1, isValid: false })).toThrow('失效'); });
  it('rejects unrelated or business-error responses', () => { expect(() => parseSub2api({ models: [] })).toThrow(); expect(() => parseSub2api({ balance: 1, error: 'secret response' })).toThrow('业务错误'); });
});
describe('verified protocol differences', () => {
  it('New API is raw quota and never fakes daily detail', () => {
    const result = parseNewapi({ code: true, data: { total_available: 1234567, total_used: 50000, unlimited_quota: false, name: 'Test' } });
    expect(result.unit).toBe('quota'); expect(result.balance).toBe(1234567); expect(result.used).toBe(50000); expect(result.today).toBeUndefined();
  });
  it('New API unlimited quota is not treated as a real balance', () => { const result = parseNewapi({ code: true, data: { total_available: -1, total_used: 100, unlimited_quota: true } }); expect(result.unlimited).toBe(true); expect(result.remaining).toBeUndefined(); });
  it('New API business error is not parsed as success', () => { expect(() => parseNewapi({ code: false, data: {} })).toThrow('业务错误'); });
  it('One API scales usage cents but respects deployment currency', () => { const result = parseOneapi({ hard_limit_usd: 80 }, { total_usage: 1200 }, 'CNY'); expect(result.balance).toBe(68); expect(result.used).toBe(12); expect(result.unit).toBe('CNY'); expect(result.today).toBeUndefined(); });
  it('One API sentinel is not presented as spendable balance', () => { expect(parseOneapi({ hard_limit_usd: 100000000 }, { total_usage: 10 }, 'quota').balance).toBeUndefined(); });
  it('OpenAI compatibility alone does not imply a billing endpoint', async () => { await expect(queryProvider({ ...draft(), provider: 'openai', revision: 'test' }, 'synthetic')).rejects.toThrow('当前平台不支持'); });
});
describe('custom field mapping', () => {
  const response = { data: { wallet: { available: '42.75', used: 7.25, currency: 'USD' }, today: { cost: .25, tokens: 910, requests: 2 } }, items: [{ total_tokens: 1500 }] };
  it('maps nested fields and array indexes', () => { const result = parseCustom(response, custom); expect(result.balance).toBe(42.75); expect(result.total?.tokens).toBe(1500); expect(result.today?.requests).toBe(2); expect(result.unit).toBe('USD'); });
  it('leaves missing fields unsupported rather than inventing values', () => { const result = parseCustom({ data: { wallet: { available: 12 } } }, custom); expect(result.balance).toBe(12); expect(result.today).toBeUndefined(); expect(result.used).toBeUndefined(); expect(result.unit).toBe('quota'); });
  it('rejects no-match responses and server business failures', () => { expect(() => parseCustom({}, custom)).toThrow('映射'); expect(() => parseCustom({ success: false, ...response }, custom)).toThrow('业务错误'); });
});
