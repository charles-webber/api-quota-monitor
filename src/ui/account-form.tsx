import { useState } from 'react';
import { Eye, EyeOff, Save, FlaskConical, BookmarkPlus, X, Shield } from 'lucide-react';
import { providerNames, type AccountDraft, type CustomConfig, type Metric, type Provider, type PublicState, type Quota } from '../core/types';
import { fieldPaths, getPath, requiredOrigins, validateDraft } from '../core/security';
import { allowSites, send } from './client';
import { Button, money, Notice } from './shared';

export const defaultCustom = (): CustomConfig => ({ endpoint: '/v1/usage', method: 'GET', auth: 'bearer', authHeader: '', headers: {}, body: '', mappings: { balance: 'balance', unit: 'unit' }, fallbackUnit: 'quota' });
export function newDraft(): AccountDraft { return { id: crypto.randomUUID(), name: '', provider: 'sub2api', baseUrl: '', icon: '◈', enabled: true, collapsed: false, allowLocalHttp: false, oneApiUnit: 'quota' }; }
const labels: Record<Metric, string> = { balance: '余额', remaining: '剩余额度', used: '累计已用', tokens: '累计 Token', requests: '累计请求', unit: '计费单位', dailyCost: '今日消费', dailyTokens: '今日 Token', dailyRequests: '今日请求', inputTokens: '今日输入 Token', outputTokens: '今日输出 Token', cacheTokens: '今日缓存 Token' };

export function AccountForm({ initial, state, close, saved }: { initial: AccountDraft; state: PublicState; close: () => void; saved: () => Promise<void> }) {
  const [draft, setDraft] = useState<AccountDraft>({ ...initial });
  const [headers, setHeaders] = useState(JSON.stringify(initial.custom?.headers || {}, null, 2));
  const [showKey, setShowKey] = useState(false); const [busy, setBusy] = useState(''); const [notice, setNotice] = useState(''); const [error, setError] = useState('');
  const [test, setTest] = useState<{ data: Quota; response?: unknown; warning?: string }>();
  const [activeMetric, setActiveMetric] = useState<Metric>('balance');
  const existing = state.accounts.some(account => account.id === draft.id);
  const patch = (change: Partial<AccountDraft>) => { setDraft(previous => ({ ...previous, ...change })); setTest(undefined); };
  const patchCustom = (change: Partial<CustomConfig>) => setDraft(previous => ({ ...previous, custom: { ...(previous.custom || defaultCustom()), ...change } }));
  const prepare = () => {
    let custom = draft.custom;
    if (draft.provider === 'custom') {
      let parsed: Record<string, string>;
      try { parsed = JSON.parse(headers); } catch { throw new Error('自定义 Headers 必须为 JSON 对象'); }
      custom = { ...(custom || defaultCustom()), headers: parsed };
    }
    return validateDraft({ ...draft, custom, apiKey: draft.apiKey || undefined });
  };
  const run = async (operation: 'save' | 'test' | 'template') => {
    setError(''); setNotice(''); setBusy(operation);
    try {
      const ready = prepare();
      if (operation === 'template') {
        if (ready.provider !== 'custom' || !ready.custom) throw new Error('只有自定义 API 可保存为模板');
        await send({ type: 'SAVE_TEMPLATE', template: { id: crypto.randomUUID(), name: ready.name, icon: ready.icon, baseUrl: ready.baseUrl, allowLocalHttp: ready.allowLocalHttp, custom: ready.custom } });
        setNotice('平台模板已保存，不包含 API Key'); await saved();
      } else {
        await allowSites(requiredOrigins(ready));
        if (operation === 'test') {
          const result = await send<{ data: Quota; response?: unknown; warning?: string }>({ type: 'TEST', draft: ready });
          setTest(result); setNotice(result.warning ? '连接成功，请根据响应调整字段映射' : '连接与字段解析成功');
        } else {
          await send({ type: 'SAVE_ACCOUNT', draft: ready });
          setDraft(previous => ({ ...previous, apiKey: undefined })); setShowKey(false); await saved(); close();
          void send({ type: 'REFRESH', id: ready.id }).catch(() => undefined);
        }
      }
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(''); }
  };
  const reveal = async () => {
    if (showKey) { setShowKey(false); return; }
    if (!draft.apiKey && existing) {
      try { const key = await send<string>({ type: 'REVEAL_KEY', id: draft.id }); setDraft(previous => ({ ...previous, apiKey: key })); }
      catch (problem) { setError((problem as Error).message); return; }
    }
    setShowKey(true);
  };
  const custom = draft.custom || defaultCustom(); const paths = test?.response ? fieldPaths(test.response) : [];
  return <section className="panel account-form"><div className="panel-heading"><div><span className="eyebrow">ACCOUNT CONNECTION</span><h2>{existing ? '编辑账号' : '连接新账号'}</h2></div><button className="icon-button" title="关闭表单" onClick={close}><X size={20}/></button></div><div className="form-grid"><label>账号名称<input value={draft.name} onChange={event => patch({ name: event.target.value })} placeholder="Sub2API · 主力" maxLength={80}/></label><label>平台协议<select value={draft.provider} onChange={event => patch({ provider: event.target.value as Provider, custom: event.target.value === 'custom' ? custom : undefined })}>{Object.entries(providerNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></label><label className="wide">Base URL<input value={draft.baseUrl} onChange={event => patch({ baseUrl: event.target.value })} placeholder="https://api.example.com" autoComplete="off"/><small>内置接口从站点根目录查询；自定义相对路径按 Base URL 解析。</small></label><label>自定义图标（文字 / Emoji）<input value={draft.icon} maxLength={8} onChange={event => patch({ icon: event.target.value })}/></label><label>API Key<div className="key-input"><input type={showKey ? 'text' : 'password'} value={draft.apiKey || ''} onChange={event => patch({ apiKey: event.target.value })} placeholder={existing ? '留空保留原密钥' : '输入 API Key'} autoComplete="off" spellCheck={false}/><button className="icon-button" onClick={() => void reveal()} title={showKey ? '隐藏密钥' : '显示密钥'}>{showKey ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div></label><label>低余额提醒阈值<input type="number" min="0" step="any" value={draft.lowBalance ?? ''} onChange={event => patch({ lowBalance: event.target.value === '' ? undefined : Number(event.target.value) })} placeholder="留空不提醒"/></label><label>今日消费上限<input type="number" min="0" step="any" value={draft.dailyLimit ?? ''} onChange={event => patch({ dailyLimit: event.target.value === '' ? undefined : Number(event.target.value) })} placeholder="按平台实际单位计算"/></label></div><label className="check-line"><input type="checkbox" checked={draft.allowLocalHttp} onChange={event => patch({ allowLocalHttp: event.target.checked })}/>我确认仅在 localhost / 127.0.0.1 开发环境使用不加密的 HTTP</label>{draft.provider === 'newapi' && <div className="callout">New API 查询 /api/usage/token/，展示原始 quota，不擅自换算为美元；今日与模型明细不支持。</div>}{draft.provider === 'oneapi' && <div className="callout"><p>One API 计费字段名虽含 USD，实际单位由部署的显示设置决定。默认显示 quota，请核对站点后修改。此接口可能展示账户余额而非独立 Key 额度。</p><label>站点实际计费单位<input value={draft.oneApiUnit} maxLength={24} onChange={event => patch({ oneApiUnit: event.target.value })}/></label></div>}{draft.provider === 'openai' && <div className="callout warning-text">当前平台不支持：OpenAI 兼容并不意味着存在余额接口。请切换「自定义 API」并按该站文档配置。</div>}{draft.provider === 'custom' && <><div className="divider"/><h3>自定义请求</h3><div className="form-grid"><label className="wide">接口路径或完整 URL<input value={custom.endpoint} onChange={event => patchCustom({ endpoint: event.target.value })} placeholder="/api/balance"/></label><label>请求方式<select value={custom.method} onChange={event => patchCustom({ method: event.target.value as 'GET' | 'POST' })}><option>GET</option><option>POST</option></select></label><label>认证方式<select value={custom.auth} onChange={event => patchCustom({ auth: event.target.value as CustomConfig['auth'] })}><option value="bearer">Bearer Token</option><option value="x-api-key">X-API-Key</option><option value="header">自定义认证 Header</option></select></label>{custom.auth === 'header' && <label>认证 Header 名称<input value={custom.authHeader} onChange={event => patchCustom({ authHeader: event.target.value })} placeholder="X-Access-Token"/></label>}<label>无单位字段时使用<input value={custom.fallbackUnit} onChange={event => patchCustom({ fallbackUnit: event.target.value })} placeholder="USD / CNY / quota"/></label><label className="wide">其他 Headers（JSON，仅非敏感值）<textarea value={headers} onChange={event => setHeaders(event.target.value)} rows={3} spellCheck={false}/></label>{custom.method === 'POST' && <label className="wide">请求 Body（JSON，不允许密钥）<textarea value={custom.body} onChange={event => patchCustom({ body: event.target.value })} rows={3}/></label>}</div><h3>字段映射</h3><p className="muted">仅配置接口真实提供的字段。今日字段必须为服务端今日统计，缺失字段显示「当前平台不支持」。</p><datalist id="response-paths">{paths.map(path => <option value={path} key={path}/>)}</datalist><div className="form-grid mappings">{Object.entries(labels).map(([metric, label]) => {
      const path = custom.mappings[metric as Metric] || ''; let preview: unknown;
      try { if (path && test?.response) preview = getPath(test.response, path); } catch { preview = undefined; }
      return <label key={metric}>{label}<input value={path} list="response-paths" onFocus={() => setActiveMetric(metric as Metric)} onChange={event => patchCustom({ mappings: { ...custom.mappings, [metric]: event.target.value } })} placeholder={metric === 'balance' ? 'data.total_available' : '留空：不支持'}/>{test && <small>{preview === undefined ? '未匹配 / 未配置' : `当前值：${String(preview).slice(0, 80)}`}</small>}</label>;
    })}</div>{paths.length > 0 && <div className="path-picker"><label>点击响应字段填入「{labels[activeMetric]}」</label><div>{paths.map(path => <button key={path} onClick={() => patchCustom({ mappings: { ...custom.mappings, [activeMetric]: path } })}>{path}</button>)}</div></div>}</>}<div className="key-warning"><Shield size={16}/><span>密钥保存在 chrome.storage.local。这不是加密保险库；请使用最小权限、可撤销的专用 Key。</span></div><Notice message={notice}/><Notice message={error} error/>{test && <div className="test-result"><h3>连接结果 <span className="tag">已脱敏</span></h3><p>{test.warning || `已解析余额：${money(test.data.remaining ?? test.data.balance, test.data.unit)}`}</p><details open><summary>查看响应 JSON（最多显示 200 项 / 12 层）</summary><pre>{JSON.stringify(test.response, null, 2)}</pre></details></div>}<div className="form-actions"><Button onClick={() => void run('test')} busy={busy === 'test'} disabled={!!busy}><FlaskConical size={16}/>测试连接</Button>{draft.provider === 'custom' && <Button onClick={() => void run('template')} busy={busy === 'template'} disabled={!!busy}><BookmarkPlus size={16}/>保存模板</Button>}<Button className="primary" onClick={() => void run('save')} busy={busy === 'save'} disabled={!!busy}><Save size={16}/>保存账号</Button></div></section>;
}
