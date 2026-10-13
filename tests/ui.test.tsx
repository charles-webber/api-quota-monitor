import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createState, type PublicState } from '../src/core/types';
import { Popup } from '../src/ui/popup';
import { Statistics } from '../src/ui/statistics';
import { AccountForm } from '../src/ui/account-form';
import { draft } from './helpers';

const state = (): PublicState => ({ ...createState(), keyHints: {} });
afterEach(() => vi.unstubAllGlobals());
describe('Chinese UI and honest statistics', () => {
  it('preserves Chinese strings and original symbols in UTF-8', () => {
    const html = renderToStaticMarkup(<Popup state={state()} reload={async () => undefined}/>);
    expect(html).toContain('从你的第一个 API 开始'); expect(html).toContain('每一份额度，心中有数。'); expect(html).toContain('◈'); expect(html).not.toMatch(/\?{3}/);
  });
  it('keeps independent currencies and does not add balances', () => {
    const value = state(); value.accounts = [{ ...draft('usd'), revision: 'test' }, { ...draft('cny'), revision: 'test' }];
    value.results = { usd: { accountId: 'usd', failures: 0, data: { balance: 10, unit: 'USD', models: [], scope: 'synthetic' } }, cny: { accountId: 'cny', failures: 0, data: { balance: 20, unit: 'CNY', models: [], scope: 'synthetic' } } };
    const html = renderToStaticMarkup(<Popup state={value} reload={async () => undefined}/>); expect(html).toContain('$10.00'); expect(html).toContain('¥20.00'); expect(html).not.toContain('$30.00'); expect(html).toContain('当前平台不支持');
  });
  it('masks key entry by default and never includes a saved key in editing form', () => {
    const html = renderToStaticMarkup(<AccountForm initial={{ ...draft(), apiKey: undefined }} state={state()} close={() => undefined} saved={async () => undefined}/>);
    expect(html).toContain('type="password"'); expect(html).not.toContain(draft().apiKey); expect(html).toContain('不是加密保险库');
  });
  it('selects the requested account and hides unsupported statistics', () => {
    vi.stubGlobal('location', { search: '?account=cny' }); const value = state(); value.accounts = [{ ...draft('usd'), revision: 'test' }, { ...draft('cny'), revision: 'test' }];
    const html = renderToStaticMarkup(<Statistics state={value}/>); expect(html).toContain('value="cny" selected'); expect(html).toContain('当前平台不支持'); expect(html).toContain('不补造历史数据');
  });
});
