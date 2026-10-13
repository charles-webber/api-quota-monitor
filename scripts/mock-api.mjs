import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const fixture = JSON.parse(readFileSync(new URL('../tests/fixtures/sub2api.json', import.meta.url), 'utf8'));
let queries = 0;
const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Headers', 'Authorization, X-API-Key, X-Access-Token, Content-Type');
  response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  const reply = (status, payload) => { response.writeHead(status); response.end(JSON.stringify(payload)); };
  if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }
  const key = String(request.headers.authorization || request.headers['x-api-key'] || request.headers['x-access-token'] || '').replace(/^Bearer /i, '');
  if (!key || key === 'mock-invalid-key') { reply(401, { error: 'synthetic authentication failure' }); return; }
  if (key === 'mock-rate-limit') { response.setHeader('Retry-After', '60'); reply(429, { error: 'synthetic rate limit' }); return; }
  if (key === 'mock-timeout-key') await new Promise(resolve => setTimeout(resolve, 14000));
  const path = new URL(request.url, 'http://127.0.0.1').pathname;
  queries++;
  if (path === '/v1/usage') {
    const payload = structuredClone(fixture); payload.balance -= queries * .015; payload.remaining = payload.balance;
    if (key === 'mock-cny-key') payload.unit = 'CNY';
    if (key === 'mock-partial-key') { delete payload.usage; delete payload.model_stats; }
    reply(200, payload);
  } else if (path === '/api/usage/token/') reply(200, { code: true, message: 'synthetic fixture', data: { object: 'token_usage', name: 'Mock token', total_granted: 10000000, total_used: 200000, total_available: 9800000, unlimited_quota: false } });
  else if (path === '/dashboard/billing/subscription') reply(200, { object: 'billing_subscription', hard_limit_usd: 80 });
  else if (path === '/dashboard/billing/usage') reply(200, { object: 'list', total_usage: 1200 });
  else if (path === '/custom/quota') reply(200, { data: { wallet: { available: '42.75', used: 7.25, currency: 'USD' }, today: { cost: .25, tokens: 910, requests: 2 } }, items: [{ total_tokens: 1500 }], server_echo: key });
  else if (path === '/invalid-json') { response.end('<html>Login</html>'); }
  else reply(404, { error: 'synthetic missing endpoint' });
});
server.listen(8787, '127.0.0.1', () => console.log('Mock API ready: http://127.0.0.1:8787 (synthetic fixtures only; no real keys needed)'));
