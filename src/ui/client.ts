import type { Command, PublicState, Reply } from '../core/types';
import { createState } from '../core/types';

export const isExtension = typeof chrome !== 'undefined' && !!chrome.runtime?.id;
export async function send<T = unknown>(command: Command): Promise<T> {
  if (!isExtension) {
    if (command.type === 'GET_STATE') return { ...createState(), keyHints: {} } as T;
    throw new Error('这是网页预览，请加载 dist 为浏览器扩展后操作');
  }
  const reply = await chrome.runtime.sendMessage<Command, Reply<T>>(command);
  if (!reply?.ok) throw new Error(reply && 'error' in reply ? reply.error : '后台连接失败，请重新加载扩展');
  return reply.data;
}
export function openPage(page: 'options' | 'statistics', id = ''): void {
  const path = `${page}.html${id ? `?account=${encodeURIComponent(id)}` : ''}`;
  if (isExtension) chrome.tabs.create({ url: chrome.runtime.getURL(path) });
  else window.location.href = path;
}
export async function allowSites(origins: string[]): Promise<void> {
  if (!isExtension) throw new Error('请先将 dist 加载为浏览器扩展');
  if (!await chrome.permissions.request({ origins })) throw new Error('站点权限未授权，未保存或发送密钥');
}
export async function getState(): Promise<PublicState> { return send<PublicState>({ type: 'GET_STATE' }); }
