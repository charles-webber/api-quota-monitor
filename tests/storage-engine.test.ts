import { describe, expect, it, vi } from 'vitest';
import { Repository } from '../src/core/storage';
import { ApiError } from '../src/core/http';
import { addSnapshot, badgeInfo, currentAlerts, Limiter, RefreshEngine } from '../src/background/engine';
import { createState, type Account, type Quota } from '../src/core/types';
import { custom, draft, MemoryStorage } from './helpers';

const quota: Quota = { balance: 100, remaining: 100, unit: 'USD', today: { cost: 1, tokens: 1000 }, models: [], scope: 'synthetic' };
const hooks = () => ({ changed: vi.fn(async () => undefined), retry: vi.fn(async () => undefined) });
describe('account isolation and key storage', () => {
  it('stores keys separately and never sends them with public state', async () => {
    const store = new MemoryStorage(); const repo = new Repository(store); await repo.saveAccount(draft());
    expect((await repo.read()).vault['account-a']).toBe(draft().apiKey);
    expect(JSON.stringify(await repo.publicState())).not.toContain(draft().apiKey);
    expect(JSON.stringify(store.saved['aqm-state'])).not.toContain(draft().apiKey);
  });
  it('keeps two keys and different sites completely isolated', async () => {
    const repo = new Repository(new MemoryStorage()); await Promise.all([repo.saveAccount(draft()), repo.saveAccount({ ...draft('account-b'), baseUrl: 'https://other.test' })]);
    const { state, vault } = await repo.read(); expect(state.accounts).toHaveLength(2); expect(vault['account-a']).not.toBe(vault['account-b']);
  });
  it('preserves keys when edit leaves field blank and restores after restart', async () => {
    const store = new MemoryStorage(); let repo = new Repository(store); await repo.saveAccount(draft());
    await repo.saveAccount({ ...draft(), name: 'Renamed', apiKey: undefined }); repo = new Repository(store);
    expect((await repo.read()).state.accounts[0].name).toBe('Renamed'); expect((await repo.read()).vault['account-a']).toBe(draft().apiKey);
  });
  it('invalidates cached data and history when key or site changes', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount(draft());
    await repo.mutate(state => { state.results['account-a'] = { accountId: 'account-a', failures: 0, data: quota }; addSnapshot(state, 'account-a', quota, Date.now()); });
    await repo.saveAccount({ ...draft(), baseUrl: 'https://newsite.test' });
    expect((await repo.read()).state.results['account-a']).toBeUndefined(); expect((await repo.read()).state.history['account-a']).toBeUndefined();
  });
  it('deletes the key, snapshots and results', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount(draft()); await repo.deleteAccount('account-a');
    const { state, vault } = await repo.read(); expect(state.accounts).toEqual([]); expect(vault).toEqual({});
  });
  it('exports no secrets and imports fresh paused accounts without keys', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount({ ...draft(), provider: 'custom', custom });
    const exported = await repo.exportConfig(); expect(JSON.stringify(exported)).not.toContain(draft().apiKey);
    const imported = new Repository(new MemoryStorage()); await imported.importConfig(exported);
    const { state, vault } = await imported.read(); expect(state.accounts[0].enabled).toBe(false); expect(state.accounts[0].id).not.toBe('account-a'); expect(vault).toEqual({});
  });
  it('import validation is atomic and ignores any supplied API key', async () => {
    const repo = new Repository(new MemoryStorage());
    await expect(repo.importConfig({ format: 'api-quota-monitor', version: 1, accounts: [draft(), { ...draft('bad'), baseUrl: 'javascript:alert(1)' }] })).rejects.toThrow();
    expect((await repo.read()).state.accounts).toEqual([]);
    await repo.importConfig({ format: 'api-quota-monitor', version: 1, accounts: [draft()] }); expect((await repo.read()).vault).toEqual({});
  });
});
describe('background refresh and retained data', () => {
  it('uses persisted cooldown and collapses simultaneous refreshes', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount(draft()); const query = vi.fn(async () => ({ data: quota }));
    const engine = new RefreshEngine(repo, hooks(), query, () => 100000);
    await Promise.all([engine.refresh(), engine.refresh('account-a')]); await engine.refresh('account-a'); expect(query).toHaveBeenCalledTimes(1);
    const restarted = new RefreshEngine(repo, hooks(), query, () => 100001); await restarted.refresh(); expect(query).toHaveBeenCalledTimes(1);
  });
  it('concurrency never exceeds three accounts', async () => {
    const repo = new Repository(new MemoryStorage()); for (let index = 0; index < 8; index++) await repo.saveAccount(draft(`account-${index}`));
    let active = 0; let maximum = 0;
    const query = async () => { active++; maximum = Math.max(maximum, active); await new Promise(resolve => setTimeout(resolve, 5)); active--; return { data: quota }; };
    await new RefreshEngine(repo, hooks(), query).refresh(); expect(maximum).toBe(3);
  });
  it('retains last success on timeout, does not append fake history, and honors retry', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount(draft()); let now = 100000;
    const query = vi.fn().mockResolvedValueOnce({ data: quota }).mockRejectedValue(new ApiError({ code: 'timeout', message: 'synthetic timeout' }));
    const callbacks = hooks(); const engine = new RefreshEngine(repo, callbacks, query, () => now);
    await engine.refresh(); now += 60000; await engine.refresh();
    const result = (await repo.read()).state.results['account-a']; expect(result.data).toEqual(quota); expect(result.updatedAt).toBe(100000); expect(result.error?.code).toBe('timeout'); expect(result.nextRetry).toBe(220000);
    expect((await repo.read()).state.history['account-a']).toHaveLength(1); now += 10001; await engine.refresh(); expect(query).toHaveBeenCalledTimes(2);
    now = 220000; await engine.refresh(); expect(query).toHaveBeenCalledTimes(3); expect((await repo.read()).state.results['account-a'].nextRetry).toBe(340000);
  });
  it('does not retry auth errors with a transient retry alarm', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount(draft()); const callbacks = hooks();
    await new RefreshEngine(repo, callbacks, async () => { throw new ApiError({ code: 'auth', message: 'invalid' }); }).refresh();
    expect((await repo.read()).state.results['account-a'].nextRetry).toBeUndefined(); expect(callbacks.retry).toHaveBeenCalledWith('account-a', undefined);
  });
  it('never commits a response after the account is deleted', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount(draft());
    const engine = new RefreshEngine(repo, hooks(), async () => { await repo.deleteAccount('account-a'); return { data: quota }; }); await engine.refresh();
    expect((await repo.read()).state.results['account-a']).toBeUndefined();
  });
  it('never commits an old-site response after editing the account', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount(draft());
    const engine = new RefreshEngine(repo, hooks(), async () => { await repo.saveAccount({ ...draft(), baseUrl: 'https://different.test' }); return { data: quota }; }); await engine.refresh();
    expect((await repo.read()).state.results['account-a']).toBeUndefined();
  });
  it('skips disabled accounts and evaluates actual unit thresholds', async () => {
    const repo = new Repository(new MemoryStorage()); await repo.saveAccount({ ...draft(), enabled: false }); const query = vi.fn(async () => ({ data: quota }));
    await new RefreshEngine(repo, hooks(), query).refresh(); expect(query).not.toHaveBeenCalled();
    const state = createState(); const account = { ...draft(), revision: 'test', lowBalance: 101, dailyLimit: .5 } as Account;
    state.results[account.id] = { accountId: account.id, failures: 0, data: quota }; expect(currentAlerts(state, account, 1).map(alert => alert.kind)).toEqual(['low', 'daily']);
  });
});
describe('history and badge privacy', () => {
  it('does not alert today spending based on yesterday cache', () => {
    const state = createState(); const account = { ...draft(), revision: 'test', dailyLimit: .5 } as Account;
    state.results[account.id] = { accountId: account.id, failures: 0, data: quota, updatedAt: Date.now() - 2 * 86400000 };
    expect(currentAlerts(state, account, Date.now()).some(alert => alert.kind === 'daily')).toBe(false);
  });
  it('retains at most 240 snapshots per account and never mixes units', () => {
    const state = createState(); const now = Date.now();
    for (let index = 0; index < 250; index++) addSnapshot(state, 'account-a', { ...quota, unit: index % 2 ? 'USD' : 'CNY' }, now + index * 60000);
    expect(state.history['account-a']).toHaveLength(240); expect(new Set(state.history['account-a'].map(item => item.unit))).toEqual(new Set(['USD', 'CNY']));
  });
  it('hides balance in badge and tooltip while retaining anomaly state', () => {
    const state = createState(); state.accounts = [{ ...draft(), revision: 'test' }]; state.settings.badgeAccountId = 'account-a'; state.settings.hideBalances = true;
    state.results['account-a'] = { accountId: 'account-a', failures: 0, data: quota };
    expect(badgeInfo(state).text).toBe('•'); expect(badgeInfo(state).title).not.toContain('100');
    state.results['account-a'].error = { code: 'auth', message: 'invalid' }; expect(badgeInfo(state).text).toBe('!');
  });
  it('limiter releases slots after rejected tasks', async () => { const limiter = new Limiter(1); await expect(limiter.run(async () => { throw new Error('test'); })).rejects.toThrow(); expect(await limiter.run(async () => 42)).toBe(42); });
});
