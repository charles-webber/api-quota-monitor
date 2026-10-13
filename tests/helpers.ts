import type { AccountDraft, CustomConfig } from '../src/core/types';
import type { StorageAdapter } from '../src/core/storage';

export const custom: CustomConfig = { endpoint: '/custom/quota', method: 'GET', auth: 'bearer', authHeader: '', headers: {}, body: '', mappings: { balance: 'data.wallet.available', used: 'data.wallet.used', unit: 'data.wallet.currency', dailyTokens: 'data.today.tokens', dailyCost: 'data.today.cost', dailyRequests: 'data.today.requests', tokens: 'items[0].total_tokens' }, fallbackUnit: 'quota' };
export function draft(id = 'account-a'): AccountDraft { return { id, name: `Test ${id}`, provider: 'sub2api', baseUrl: 'https://example.test', apiKey: `synthetic-key-${id}`, enabled: true, collapsed: false, allowLocalHttp: false, icon: '◈', oneApiUnit: 'quota' }; }
export class MemoryStorage implements StorageAdapter {
  saved: Record<string, unknown> = {};
  async get(): Promise<Record<string, unknown>> { return structuredClone(this.saved); }
  async set(items: Record<string, unknown>): Promise<void> { this.saved = structuredClone({ ...this.saved, ...items }); }
}
