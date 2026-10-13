import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Command, State } from '../src/core/types';
import { draft, MemoryStorage } from './helpers';
import fixture from './fixtures/sub2api.json';

type Listener = (...args: any[]) => any;
function event() { const listeners: Listener[] = []; return { listeners, addListener: (listener: Listener) => listeners.push(listener) }; }
let chromeMock: ReturnType<typeof makeChrome>;
let now = 100000;
function makeChrome() {
  const store = new MemoryStorage(); const alarms = new Map<string, { name: string; periodInMinutes?: number; scheduledTime?: number }>();
  return {
    store, alarmStore: alarms,
    storage: { local: { get: (keys: string[]) => store.get(), set: (items: Record<string, unknown>) => store.set(items), setAccessLevel: vi.fn(async () => undefined) } },
    runtime: { id: 'test-extension', getURL: (path: string) => `chrome-extension://test-extension/${path}`, onMessage: event(), onInstalled: event(), onStartup: event() },
    alarms: { onAlarm: event(), get: async (name: string) => alarms.get(name), getAll: async () => [...alarms.values()], clear: async (name: string) => alarms.delete(name), create: async (name: string, options: { periodInMinutes?: number; when?: number }) => { alarms.set(name, { name, periodInMinutes: options.periodInMinutes, scheduledTime: options.when }); } },
    action: { setBadgeText: vi.fn(async () => undefined), setBadgeBackgroundColor: vi.fn(async () => undefined), setTitle: vi.fn(async () => undefined) },
    permissions: { contains: vi.fn(async () => true), onRemoved: event() },
    notifications: { create: vi.fn(async () => 'notification-id'), onClicked: event() },
    tabs: { create: vi.fn(async () => undefined) },
  };
}
async function call(command: Command, sender = { id: 'test-extension', url: 'chrome-extension://test-extension/options.html' }): Promise<{ ok: boolean; data?: any; error?: string }> {
  return new Promise(resolve => chromeMock.runtime.onMessage.listeners[0](command, sender, resolve));
}
beforeEach(async () => {
  vi.resetModules(); now = 100000; vi.spyOn(Date, 'now').mockImplementation(() => now);
  chromeMock = makeChrome(); vi.stubGlobal('chrome', chromeMock);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(fixture))));
  await import('../src/background/index');
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('Manifest V3 service-worker lifecycle', () => {
  it('creates a 5-minute alarm and restricts storage to trusted contexts', async () => {
    expect((await call({ type: 'GET_STATE' })).ok).toBe(true);
    expect(chromeMock.alarmStore.get('aqm-refresh')?.periodInMinutes).toBe(5);
    expect(chromeMock.storage.local.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });
  it('rejects messages from ordinary sites', async () => { expect(await call({ type: 'GET_STATE' }, { id: 'other', url: 'https://example.test' })).toMatchObject({ ok: false }); });
  it('handles account save and refresh entirely in the background', async () => {
    expect((await call({ type: 'SAVE_ACCOUNT', draft: draft() })).ok).toBe(true);
    expect((await call({ type: 'REFRESH' })).ok).toBe(true);
    const reply = await call({ type: 'GET_STATE' }); expect(reply.data.results['account-a'].data.balance).toBe(fixture.balance); expect(reply.data.keyHints['account-a']).toBe('已保存密钥'); expect(JSON.stringify(reply)).not.toContain(draft().apiKey);
  });
  it('alarm refresh does not require an open popup', async () => {
    await call({ type: 'SAVE_ACCOUNT', draft: draft() }); await call({ type: 'GET_STATE' });
    chromeMock.alarms.onAlarm.listeners[0]({ name: 'aqm-refresh' });
    await vi.waitFor(() => { expect((chromeMock.store.saved['aqm-state'] as State).results['account-a']?.updatedAt).toBe(now); });
  });
  it('restores missing alarms at browser startup without losing keys', async () => {
    await call({ type: 'SAVE_ACCOUNT', draft: draft() }); chromeMock.alarmStore.clear();
    chromeMock.runtime.onStartup.listeners[0](); const state = await call({ type: 'GET_STATE' });
    expect(chromeMock.alarmStore.get('aqm-refresh')?.periodInMinutes).toBe(5); expect(state.data.accounts).toHaveLength(1);
    expect((await call({ type: 'REVEAL_KEY', id: 'account-a' })).data).toBe(draft().apiKey);
  });
  it('manual-only mode clears alarms and ignores stale alarm events', async () => {
    await call({ type: 'SAVE_ACCOUNT', draft: draft() }); const state = (await call({ type: 'GET_STATE' })).data;
    await call({ type: 'SET_SETTINGS', settings: { ...state.settings, interval: 0 } }); expect(chromeMock.alarmStore.size).toBe(0);
    chromeMock.alarms.onAlarm.listeners[0]({ name: 'aqm-refresh' });
    await call({ type: 'GET_STATE' }); expect(fetch).not.toHaveBeenCalled();
  });
  it('429 schedules a persistent retry alarm and duplicate refresh is skipped', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 429, headers: { 'Retry-After': '300' } })));
    await call({ type: 'SAVE_ACCOUNT', draft: draft() }); await call({ type: 'REFRESH' });
    const alarm = chromeMock.alarmStore.get('aqm-retry:account-a'); expect(alarm?.scheduledTime).toBe(400000);
    now += 15000; await call({ type: 'REFRESH' }); expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('optional notifications are deduplicated until recovery', async () => {
    await call({ type: 'SAVE_ACCOUNT', draft: { ...draft(), lowBalance: 9000, dailyLimit: .1 } });
    const settings = (await call({ type: 'GET_STATE' })).data.settings;
    await call({ type: 'SET_SETTINGS', settings: { ...settings, notifications: true, hideBalances: true, badgeAccountId: 'account-a' } });
    await call({ type: 'REFRESH' }); expect(chromeMock.notifications.create).toHaveBeenCalledTimes(2);
    now += 60000; await call({ type: 'REFRESH' }); expect(chromeMock.notifications.create).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(chromeMock.notifications.create.mock.calls)).not.toContain(String(fixture.balance));
    expect(chromeMock.action.setBadgeText).toHaveBeenLastCalledWith({ text: '•' });
  });
  it('test connection cooldown survives a service-worker reload', async () => {
    expect((await call({ type: 'TEST', draft: draft() })).ok).toBe(true);
    vi.resetModules(); chromeMock.runtime.onMessage.listeners.length = 0; await import('../src/background/index');
    const result = await call({ type: 'TEST', draft: draft() }); expect(result.ok).toBe(false); expect(result.error).toContain('10 秒');
  });
});
