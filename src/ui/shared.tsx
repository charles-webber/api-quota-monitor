import { Activity, Check, LoaderCircle, ShieldCheck } from 'lucide-react';
import type { PropsWithChildren } from 'react';
import type { PublicState, Settings } from '../core/types';

export const numberText = (value: number | undefined) => value === undefined ? '当前平台不支持' : new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 }).format(value);
export function money(value: number | undefined, unit = 'quota', precise = false): string {
  if (value === undefined) return '当前平台不支持';
  const formatted = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: precise ? 4 : 2, maximumFractionDigits: precise ? 6 : 2 }).format(value);
  return unit === 'USD' ? `$${formatted}` : unit === 'CNY' ? `¥${formatted}` : `${formatted} ${unit}`;
}
export const timeText = (timestamp?: number) => {
  if (!timestamp) return '尚未刷新';
  const date = new Date(timestamp);
  return date.toDateString() === new Date().toDateString() ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};
export function Brand() { return <div className="brand"><div className="brand-icon"><Activity size={22}/></div><div><strong>API Quota Monitor</strong><span>每一份额度，心中有数。</span></div></div>; }
export function SafetyNote() { return <div className="safety-note"><ShieldCheck size={15}/><span>密钥仅保存在本机 · 直连你的 API 服务</span></div>; }
export function Button({ children, busy, className = '', ...props }: PropsWithChildren<React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }>) { return <button {...props} className={`button ${className}`} disabled={props.disabled || busy}>{busy ? <LoaderCircle size={16} className="spin"/> : null}{children}</button>; }
export function Notice({ message, error = false }: { message: string; error?: boolean }) { return message ? <div className={`notice ${error ? 'error' : ''}`} role="status">{!error && <Check size={15}/>} {message}</div> : null; }
export function applyTheme(settings: Settings) { document.documentElement.dataset.theme = settings.theme; }
export function lastUpdate(state: PublicState): number | undefined {
  const times = Object.values(state.results).map(result => result.updatedAt || 0);
  return Math.max(0, ...times) || undefined;
}
