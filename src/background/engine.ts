import { failureFrom, retryDelay } from '../core/http';
import { redact } from '../core/security';
import { Repository } from '../core/storage';
import { providerNames, type Account, type Alert, type Failure, type Quota, type State } from '../core/types';
import { queryProvider } from '../providers';

export class Limiter {
  private active = 0; private waiting: Array<() => void> = [];
  constructor(private maximum = 3) {}
  async run<T>(action: () => Promise<T>): Promise<T> {
    if (this.active >= this.maximum) await new Promise<void>(resolve => this.waiting.push(resolve));
    else this.active++;
    try { return await action(); }
    finally { const next = this.waiting.shift(); if (next) next(); else this.active--; }
  }
}
export function currentAlerts(state: State, account: Account, now: number): Alert[] {
  const result = state.results[account.id];
  if (!account.enabled || !result) return [];
  if (result.error) return [{ accountId: account.id, kind: 'error', message: result.error.message, timestamp: now }];
  const data = result.data; const alerts: Alert[] = [];
  if (!data) return [];
  const balance = data.remaining ?? data.balance;
  if (!data.unlimited && balance !== undefined && account.lowBalance !== undefined && balance < account.lowBalance) alerts.push({ accountId: account.id, kind: 'low', message: `余额低于设定阈值（${data.unit}）`, timestamp: now });
  const sameDay = result.updatedAt === undefined || new Date(result.updatedAt).toDateString() === new Date(now).toDateString();
  if (sameDay && data.today?.cost !== undefined && account.dailyLimit !== undefined && data.today.cost > account.dailyLimit) alerts.push({ accountId: account.id, kind: 'daily', message: `今日消费超过设定阈值（${data.unit}）`, timestamp: now });
  return alerts;
}
export function addSnapshot(state: State, id: string, data: Quota, now: number): void {
  let history = state.history[id] || [];
  const snapshot = { timestamp: now, balance: data.remaining ?? data.balance, used: data.used, unit: data.unit, today: data.today, total: data.total };
  if (history.length && now - history[history.length - 1].timestamp < 60000) history[history.length - 1] = snapshot;
  else history.push(snapshot);
  history = history.filter(item => item.timestamp > now - 30 * 86400000).slice(-240);
  state.history[id] = history;
  const all = Object.entries(state.history).flatMap(([accountId, snapshots]) => snapshots.map(item => ({ accountId, timestamp: item.timestamp }))).sort((left, right) => left.timestamp - right.timestamp);
  for (const oldest of all.slice(0, Math.max(0, all.length - 5000))) state.history[oldest.accountId] = state.history[oldest.accountId].filter(item => item.timestamp !== oldest.timestamp);
}
export interface EngineHooks { changed(): Promise<void>; retry(id: string, when?: number): Promise<void> }
export class RefreshEngine {
  readonly limiter = new Limiter(3);
  private inFlight = new Map<string, Promise<void>>();
  constructor(private repo: Repository, private hooks: EngineHooks, private query = queryProvider, private now = () => Date.now()) {}
  async refresh(id?: string): Promise<void> {
    const { state } = await this.repo.read();
    const accounts = state.accounts.filter(account => account.enabled && (!id || account.id === id));
    if (id && !accounts.length) throw new Error('账号不存在或已暂停');
    await Promise.all(accounts.map(account => this.refreshOne(account.id)));
    await this.hooks.changed();
  }
  refreshOne(id: string): Promise<void> {
    const existing = this.inFlight.get(id); if (existing) return existing;
    const action = this.limiter.run(async () => {
      const claim = await this.repo.mutate((state, vault) => {
        const account = state.accounts.find(item => item.id === id); const now = this.now(); const result = state.results[id];
        if (!account?.enabled || (result?.attemptedAt !== undefined && now - result.attemptedAt < 10000) || (result?.nextRetry && now < result.nextRetry)) return undefined;
        state.results[id] = { ...result, accountId: id, failures: result?.failures || 0, attemptedAt: now };
        return { account, key: vault[id] || '' };
      });
      if (!claim) return;
      let data: Quota | undefined; let error: Failure | undefined;
      try { data = (await this.query(claim.account, claim.key)).data; } catch (problem) { error = failureFrom(problem); }
      let nextRetry: number | undefined; let committed = false;
      await this.repo.mutate((state, vault) => {
        const account = state.accounts.find(item => item.id === id);
        if (!account?.enabled || account.revision !== claim.account.revision) return;
        committed = true; const now = this.now(); const previous = state.results[id]; const failures = error ? (previous?.failures || 0) + 1 : 0;
        const delay = error ? retryDelay(error, failures) : undefined;
        nextRetry = delay ? now + delay : undefined;
        state.results[id] = { accountId: id, data: data ? redact(data, Object.values(vault)) as Quota : previous?.data, updatedAt: data ? now : previous?.updatedAt, attemptedAt: previous?.attemptedAt, error, failures, nextRetry };
        if (data) addSnapshot(state, id, data, now);
        state.alerts = [...state.alerts.filter(alert => alert.accountId !== id), ...currentAlerts(state, account, now)];
      });
      if (committed) await this.hooks.retry(id, nextRetry);
    }).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, action); return action;
  }
}
export function badgeInfo(state: State): { text: string; color: string; title: string } {
  const selected = state.accounts.find(account => account.id === state.settings.badgeAccountId && account.enabled);
  const result = selected ? state.results[selected.id] : undefined;
  const failure = result?.error || (!selected && state.accounts.some(account => account.enabled && state.results[account.id]?.error));
  if (failure) return { text: '!', color: '#f0816b', title: selected ? `${selected.name}：请求异常` : 'API Quota Monitor：有账号请求异常' };
  if (!selected || !result?.data) return { text: '', color: '#6ee7b7', title: 'API Quota Monitor' };
  const data = result.data; const value = data.remaining ?? data.balance;
  const text = state.settings.hideBalances ? '•' : data.unlimited ? '∞' : value === undefined ? '—' : new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value).slice(0, 4);
  return { text, color: '#178269', title: `${selected.name} · ${providerNames[selected.provider]}${state.settings.hideBalances ? '' : ` · ${value ?? '不支持'} ${data.unit}`}` };
}
