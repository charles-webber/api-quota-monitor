import { createState, type Account, type AccountDraft, type PublicState, type State, type Vault } from './types';
import { redact, validateDraft, validateSettings, validateTemplate } from './security';

export interface StorageAdapter { get(keys: string[]): Promise<Record<string, unknown>>; set(items: Record<string, unknown>): Promise<void> }
export class Repository {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private storage: StorageAdapter) {}
  async read(): Promise<{ state: State; vault: Vault }> {
    const saved = await this.storage.get(['aqm-state', 'aqm-vault']);
    const source = saved['aqm-state'] as State | undefined;
    if (source && source.version !== 1) throw new Error('不支持此配置版本，请使用对应版本的扩展');
    return { state: source ? { ...createState(), ...source, settings: { ...createState().settings, ...source.settings } } : createState(), vault: saved['aqm-vault'] as Vault || {} };
  }
  async publicState(): Promise<PublicState> {
    const { state, vault } = await this.read();
    return { ...state, keyHints: Object.fromEntries(state.accounts.map(account => [account.id, vault[account.id] ? '已保存密钥' : '未设置密钥'])) };
  }
  mutate<T>(change: (state: State, vault: Vault) => T | Promise<T>): Promise<T> {
    const action = this.tail.then(async () => {
      const { state, vault } = await this.read();
      const result = await change(state, vault);
      await this.storage.set({ 'aqm-state': state, 'aqm-vault': vault });
      return result;
    });
    this.tail = action.catch(() => undefined);
    return action;
  }
  async saveAccount(input: AccountDraft): Promise<string> {
    const draft = validateDraft(input);
    return this.mutate((state, vault) => {
      const previous = state.accounts.find(account => account.id === draft.id);
      const key = draft.apiKey || vault[draft.id];
      if (!key) throw new Error('请填写 API Key');
      validateDraft({ ...draft, apiKey: key });
      for (const secret of Object.values(vault)) if (JSON.stringify({ ...draft, apiKey: undefined }).includes(secret)) throw new Error('账号配置中不能包含已保存的密钥');
      if (!previous && state.accounts.length >= 50) throw new Error('最多保存 50 个账号');
      const { apiKey: _key, ...metadata } = draft;
      const account: Account = { ...metadata, revision: crypto.randomUUID() };
      const changedSite = previous && (previous.baseUrl !== account.baseUrl || previous.provider !== account.provider || JSON.stringify(previous.custom) !== JSON.stringify(account.custom) || previous.oneApiUnit !== account.oneApiUnit || vault[draft.id] !== key);
      if (previous) state.accounts = state.accounts.map(item => item.id === account.id ? account : item);
      else state.accounts.push(account);
      vault[draft.id] = key;
      if (changedSite) { delete state.history[draft.id]; delete state.results[draft.id]; state.alerts = state.alerts.filter(alert => alert.accountId !== draft.id); }
      return draft.id;
    });
  }
  async deleteAccount(id: string): Promise<void> {
    await this.mutate((state, vault) => {
      state.accounts = state.accounts.filter(account => account.id !== id);
      delete vault[id]; delete state.results[id]; delete state.history[id];
      state.alerts = state.alerts.filter(alert => alert.accountId !== id);
      for (const key of Object.keys(state.notificationMarks)) if (key.startsWith(`${id}:`)) delete state.notificationMarks[key];
      if (state.settings.badgeAccountId === id) state.settings.badgeAccountId = '';
    });
  }
  async exportConfig(): Promise<unknown> {
    const { state, vault } = await this.read();
    const accounts = state.accounts.map(({ revision: _revision, ...account }) => account);
    return redact({ format: 'api-quota-monitor', version: 1, accounts, templates: state.templates, settings: state.settings }, Object.values(vault));
  }
  async importConfig(input: unknown): Promise<void> {
    if (!input || typeof input !== 'object' || JSON.stringify(input).length > 500000) throw new Error('导入文件无效或超过 500 KB');
    const payload = input as { format: string; version: number; accounts?: unknown[]; templates?: unknown[]; settings?: unknown };
    if (payload.format !== 'api-quota-monitor' || payload.version !== 1) throw new Error('导入格式或版本不支持');
    if ((payload.accounts?.length || 0) > 50 || (payload.templates?.length || 0) > 50) throw new Error('导入项过多');
    const accounts = (payload.accounts || []).map(item => validateDraft({ ...(item as AccountDraft), id: crypto.randomUUID(), apiKey: undefined, enabled: false }));
    const templates = (payload.templates || []).map(item => validateTemplate({ ...item as object, id: crypto.randomUUID() }));
    const settings = payload.settings ? validateSettings(payload.settings) : undefined;
    await this.mutate((state, vault) => {
      if (state.accounts.length + accounts.length > 50 || state.templates.length + templates.length > 50) throw new Error('合并后最多保存 50 个账号和 50 个模板');
      const serialized = JSON.stringify({ accounts, templates });
      if (Object.values(vault).some(secret => serialized.includes(secret))) throw new Error('导入配置包含已保存的密钥，已拒绝');
      state.accounts.push(...accounts.map(account => ({ ...account, revision: crypto.randomUUID() })));
      state.templates.push(...templates);
      if (settings) state.settings = { ...settings, notifications: false, badgeAccountId: state.settings.badgeAccountId };
    });
  }
}
