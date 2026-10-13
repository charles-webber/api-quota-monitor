import { Repository } from '../core/storage';
import { redact, validateDraft, validateSettings, validateTemplate } from '../core/security';
import { ApiError } from '../core/http';
import type { Command, Reply } from '../core/types';
import { queryProvider } from '../providers';
import { badgeInfo, currentAlerts, RefreshEngine } from './engine';

const repo = new Repository(chrome.storage.local);
const retryName = (id: string) => `aqm-retry:${id}`;
const engine = new RefreshEngine(repo, {
  changed: async () => { await updateIndicators(); },
  retry: async (id, when) => {
    await chrome.alarms.clear(retryName(id));
    const { state } = await repo.read();
    if (when && state.settings.interval && (state.results[id]?.failures || 0) <= 3) await chrome.alarms.create(retryName(id), { when });
  },
});
let initialized: Promise<void> | undefined;
async function initialize(): Promise<void> {
  if (!initialized) initialized = (async () => {
    await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    await synchronizeAlarms(); await updateIndicators();
  })().catch(error => { initialized = undefined; throw error; });
  return initialized;
}
async function synchronizeAlarms(): Promise<void> {
  const { state } = await repo.read(); const interval = state.settings.interval;
  const periodic = await chrome.alarms.get('aqm-refresh');
  if (!interval) await chrome.alarms.clear('aqm-refresh');
  else if (!periodic || periodic.periodInMinutes !== interval) await chrome.alarms.create('aqm-refresh', { periodInMinutes: interval, delayInMinutes: interval });
  for (const alarm of await chrome.alarms.getAll()) if (alarm.name.startsWith('aqm-retry:')) {
    const account = state.accounts.find(item => item.id === alarm.name.slice(10));
    if (!interval || !account?.enabled || !state.results[account.id]?.nextRetry) await chrome.alarms.clear(alarm.name);
  }
  if (interval) for (const account of state.accounts.filter(item => item.enabled)) {
    const result = state.results[account.id];
    if (result?.nextRetry && result.failures <= 3 && !await chrome.alarms.get(retryName(account.id))) await chrome.alarms.create(retryName(account.id), { when: Math.max(Date.now() + 1000, result.nextRetry) });
  }
}
async function updateIndicators(): Promise<void> {
  const { state } = await repo.read(); const badge = badgeInfo(state);
  await chrome.action.setBadgeText({ text: badge.text }); await chrome.action.setBadgeBackgroundColor({ color: badge.color }); await chrome.action.setTitle({ title: badge.title });
  const canNotify = state.settings.notifications && await chrome.permissions.contains({ permissions: ['notifications'] });
  const pending: Array<{ id: string; title: string; message: string }> = [];
  await repo.mutate(current => {
    current.alerts = current.accounts.flatMap(account => currentAlerts(current, account, Date.now()));
    const active = new Set<string>();
    for (const alert of current.alerts) {
      const id = `${alert.accountId}:${alert.kind}`; active.add(id);
      const fingerprint = alert.kind === 'error' ? current.results[alert.accountId]?.error?.code || 'error' : alert.kind === 'daily' ? new Date().toLocaleDateString('en-CA') : 'low';
      if (canNotify && current.notificationMarks[id] !== fingerprint) {
        const account = current.accounts.find(item => item.id === alert.accountId)!;
        pending.push({ id, title: account.name, message: current.settings.hideBalances ? alert.kind === 'error' ? alert.message : '额度或消费达到设定提醒条件' : alert.message });
        current.notificationMarks[id] = fingerprint;
      }
    }
    for (const id of Object.keys(current.notificationMarks)) if (!active.has(id)) delete current.notificationMarks[id];
  });
  for (const notification of pending) {
    try { await chrome.notifications.create(notification.id, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title: notification.title, message: notification.message }); }
    catch { await repo.mutate(current => { delete current.notificationMarks[notification.id]; }); }
  }
}
async function handle(command: Command): Promise<unknown> {
  await initialize();
  switch (command.type) {
    case 'GET_STATE': return repo.publicState();
    case 'SAVE_ACCOUNT': { const id = await repo.saveAccount(command.draft); await synchronizeAlarms(); await updateIndicators(); return id; }
    case 'DELETE_ACCOUNT': await repo.deleteAccount(command.id); await chrome.alarms.clear(retryName(command.id)); await updateIndicators(); return null;
    case 'REORDER': await repo.mutate(state => {
      if (!Array.isArray(command.ids) || command.ids.length !== state.accounts.length || new Set(command.ids).size !== command.ids.length || command.ids.some(id => !state.accounts.some(account => account.id === id))) throw new Error('排序列表无效');
      state.accounts.sort((left, right) => command.ids.indexOf(left.id) - command.ids.indexOf(right.id));
    }); return null;
    case 'PATCH_ACCOUNT': await repo.mutate(state => {
      const account = state.accounts.find(item => item.id === command.id); if (!account) throw new Error('账号不存在');
      if (typeof command.patch.enabled === 'boolean') { account.enabled = command.patch.enabled; account.revision = crypto.randomUUID(); }
      if (typeof command.patch.collapsed === 'boolean') account.collapsed = command.patch.collapsed;
    }); await synchronizeAlarms(); await updateIndicators(); return null;
    case 'REFRESH': await engine.refresh(command.id); return null;
    case 'TEST': {
      const draft = validateDraft(command.draft);
      await repo.mutate(state => {
        if (state.lastTestAt !== undefined && Date.now() - state.lastTestAt < 10000) throw new Error('请等待 10 秒后再次测试连接');
        const attempted = state.results[draft.id]?.attemptedAt;
        if (attempted !== undefined && Date.now() - attempted < 10000) throw new Error('该账号刚刚刷新，请稍后测试');
        state.lastTestAt = Date.now();
      });
      const { state, vault } = await repo.read();
      const key = draft.apiKey || vault[draft.id] || ''; validateDraft({ ...draft, apiKey: key });
      const result = state.results[draft.id];
      if (result?.nextRetry && Date.now() < result.nextRetry) throw new Error('该账号处于退避等待期，请稍后再试');
      return engine.limiter.run(() => queryProvider({ ...draft, revision: state.accounts.find(account => account.id === draft.id)?.revision || 'test' }, key, true));
    }
    case 'REVEAL_KEY': { const { vault } = await repo.read(); return vault[command.id] || ''; }
    case 'SET_SETTINGS': {
      const settings = validateSettings(command.settings);
      if (settings.notifications && !await chrome.permissions.contains({ permissions: ['notifications'] })) throw new Error('请先授权通知权限');
      await repo.mutate(state => { state.settings = settings; }); await synchronizeAlarms(); await updateIndicators(); return null;
    }
    case 'SAVE_TEMPLATE': { const template = validateTemplate(command.template); await repo.mutate((state, vault) => {
      if (Object.values(vault).some(key => JSON.stringify(template).includes(key))) throw new Error('模板不能包含密钥');
      const existing = state.templates.some(item => item.id === template.id); if (!existing && state.templates.length >= 50) throw new Error('最多保存 50 个模板');
      state.templates = existing ? state.templates.map(item => item.id === template.id ? template : item) : [...state.templates, template];
    }); return null; }
    case 'DELETE_TEMPLATE': await repo.mutate(state => { state.templates = state.templates.filter(item => item.id !== command.id); }); return null;
    case 'IMPORT': await repo.importConfig(command.payload); await synchronizeAlarms(); await updateIndicators(); return null;
    case 'EXPORT': return repo.exportConfig();
    case 'CLEAR_HISTORY': await repo.mutate(state => { delete state.history[command.id]; }); return null;
    default: throw new Error('不支持的操作');
  }
}
chrome.runtime.onMessage.addListener((command: Command, sender, respond: (reply: Reply<unknown>) => void) => {
  const allowed = sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL('')) && !sender.tab?.url?.startsWith('http');
  if (!allowed || !command || typeof command.type !== 'string') { respond({ ok: false, error: '拒绝非扩展页面的请求' }); return false; }
  void handle(command).then(data => respond({ ok: true, data })).catch(async error => {
    const { vault } = await repo.read().catch(() => ({ vault: {} }));
    const message = error instanceof ApiError ? error.message : error instanceof Error && !error.message.includes('://') ? error.message : '操作失败，请检查配置和站点权限';
    respond({ ok: false, error: String(redact(message, Object.values(vault))) });
  }); return true;
});
chrome.alarms.onAlarm.addListener(alarm => { void initialize().then(async () => { const { state } = await repo.read(); if (!state.settings.interval) return; if (alarm.name === 'aqm-refresh') await engine.refresh(); else if (alarm.name.startsWith('aqm-retry:')) await engine.refresh(alarm.name.slice(10)); }).catch(() => undefined); });
chrome.runtime.onInstalled.addListener(() => { void initialize().catch(() => undefined); });
chrome.runtime.onStartup.addListener(() => { initialized = undefined; void initialize().catch(() => undefined); });
chrome.permissions.onRemoved.addListener(() => { void updateIndicators().catch(() => undefined); });
if (chrome.notifications) chrome.notifications.onClicked.addListener(id => { chrome.tabs.create({ url: chrome.runtime.getURL(`options.html?account=${encodeURIComponent(id.split(':')[0])}`) }); });
