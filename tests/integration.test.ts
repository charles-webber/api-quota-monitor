import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { queryProvider } from '../src/providers';
import { requestJson } from '../src/core/http';
import { custom, draft } from './helpers';
import fixture from './fixtures/sub2api.json';

let server: Server; let baseUrl: string; let lastHeader: string | undefined;
beforeAll(async () => {
  server = createServer((request, response) => {
    lastHeader = request.headers.authorization || String(request.headers['x-api-key'] || '');
    response.setHeader('Content-Type', 'application/json');
    const path = request.url;
    if (path === '/v1/usage') response.end(JSON.stringify(fixture));
    else if (path === '/api/usage/token/') response.end(JSON.stringify({ code: true, data: { total_available: 9800000, total_used: 200000, unlimited_quota: false } }));
    else if (path === '/dashboard/billing/subscription') response.end('{"hard_limit_usd":80}');
    else if (path === '/dashboard/billing/usage') response.end('{"total_usage":1200}');
    else if (path === '/custom/quota') response.end(JSON.stringify({ data: { wallet: { available: 42.75, currency: 'USD' } }, echo: lastHeader }));
    else if (path === '/slow') setTimeout(() => response.end('{}'), 100);
    else { response.statusCode = 404; response.end('{"error":"synthetic missing interface"}'); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Mock server failed');
  baseUrl = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); });
describe('loopback Mock API real HTTP integration', () => {
  const account = () => ({ ...draft(), baseUrl, allowLocalHttp: true, revision: 'test' });
  it('Sub2API adapter directly fetches and parses the verified response', async () => { const result = await queryProvider(account(), 'mock-valid-key'); expect(result.data.today?.tokens).toBe(133098); expect(lastHeader).toBe('Bearer mock-valid-key'); });
  it('New API uses its own endpoint with unconverted quota', async () => { const result = await queryProvider({ ...account(), provider: 'newapi' }, 'mock-valid-key'); expect(result.data.remaining).toBe(9800000); expect(result.data.unit).toBe('quota'); });
  it('One API makes both billing requests and scales total_usage', async () => { const result = await queryProvider({ ...account(), provider: 'oneapi', oneApiUnit: 'CNY' }, 'mock-valid-key'); expect(result.data.balance).toBe(68); expect(result.data.unit).toBe('CNY'); });
  it('custom POST authenticates and redacts real response echoes', async () => { const result = await queryProvider({ ...account(), provider: 'custom', custom: { ...custom, method: 'POST', auth: 'x-api-key', body: '{"scope":"wallet"}' } }, 'mock-valid-key', true); expect(result.data.balance).toBe(42.75); expect(JSON.stringify(result.response)).not.toContain('mock-valid-key'); });
  it('missing endpoint is classified without leaking response content', async () => { await expect(requestJson(new URL('/missing', baseUrl), 'mock-valid-key', { allowLocalHttp: true })).rejects.toMatchObject({ failure: { code: 'not-found', status: 404 } }); });
  it('real timeout aborts the local connection', async () => { await expect(requestJson(new URL('/slow', baseUrl), 'mock-valid-key', { allowLocalHttp: true, timeout: 10 })).rejects.toMatchObject({ failure: { code: 'timeout' } }); });
});
