import React, { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { PublicState } from '../core/types';
import { getState, isExtension } from './client';
import { applyTheme, Notice } from './shared';
import { Popup } from './popup';
import { Options } from './options';
import { Statistics } from './statistics';
import './styles.css';

function App() {
  const [state, setState] = useState<PublicState>();
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    try { const next = await getState(); setState(next); applyTheme(next.settings); setError(''); }
    catch (problem) { setError(problem instanceof Error ? problem.message : '读取失败'); }
  }, []);
  useEffect(() => {
    void reload();
    if (!isExtension) return;
    const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => { if (area === 'local' && changes['aqm-state']) void reload(); };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [reload]);
  const page = location.pathname.includes('statistics') ? 'statistics' : location.pathname.includes('options') ? 'options' : 'popup';
  document.body.className = page === 'popup' ? 'popup-body' : 'full-body';
  if (!state) return <div className="loading"><Notice message={error || '正在读取本地配置…'} error={!!error}/></div>;
  return <><Notice message={error} error/>{page === 'popup' ? <Popup state={state} reload={reload}/> : page === 'options' ? <Options state={state} reload={reload}/> : <Statistics state={state}/>}</>;
}
const container = document.getElementById('root')!;
const root = import.meta.hot?.data.root || createRoot(container);
if (import.meta.hot) import.meta.hot.data.root = root;
root.render(<React.StrictMode><App/></React.StrictMode>);
