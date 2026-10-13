export type Provider = 'sub2api' | 'newapi' | 'oneapi' | 'openai' | 'custom';
export type Metric = 'balance' | 'remaining' | 'used' | 'tokens' | 'requests' | 'unit' | 'dailyCost' | 'dailyTokens' | 'dailyRequests' | 'inputTokens' | 'outputTokens' | 'cacheTokens';
export interface CustomConfig {
  endpoint: string; method: 'GET' | 'POST'; auth: 'bearer' | 'x-api-key' | 'header';
  authHeader: string; headers: Record<string, string>; body: string;
  mappings: Partial<Record<Metric, string>>; fallbackUnit: string;
}
export interface Account {
  id: string; name: string; provider: Provider; baseUrl: string;
  icon: string; enabled: boolean; collapsed: boolean; allowLocalHttp: boolean;
  lowBalance?: number; dailyLimit?: number; custom?: CustomConfig;
  oneApiUnit: string; revision: string;
}
export interface Usage { cost?: number; requests?: number; tokens?: number; inputTokens?: number; outputTokens?: number; cacheTokens?: number }
export interface ModelStat extends Usage { model: string }
export interface Quota {
  balance?: number; remaining?: number; used?: number; unit: string;
  valid?: boolean; unlimited?: boolean; plan?: string; mode?: string;
  today?: Usage; total?: Usage; models: ModelStat[]; scope: string;
}
export type ErrorCode = 'auth' | 'permission' | 'not-found' | 'unsupported' | 'rate-limit' | 'timeout' | 'network' | 'invalid-response' | 'config' | 'server';
export interface Failure { code: ErrorCode; message: string; status?: number; retryAfter?: number }
export interface Result { accountId: string; data?: Quota; updatedAt?: number; attemptedAt?: number; error?: Failure; failures: number; nextRetry?: number }
export interface Snapshot { timestamp: number; balance?: number; used?: number; unit: string; today?: Usage; total?: Usage }
export interface Alert { accountId: string; kind: 'low' | 'daily' | 'error'; message: string; timestamp: number }
export interface Settings { interval: 0 | 1 | 5 | 15 | 30 | 60; theme: 'dark' | 'light'; hideBalances: boolean; notifications: boolean; badgeAccountId: string }
export interface Template { id: string; name: string; icon: string; baseUrl: string; allowLocalHttp: boolean; custom: CustomConfig }
export interface State { version: 1; accounts: Account[]; templates: Template[]; settings: Settings; results: Record<string, Result>; history: Record<string, Snapshot[]>; alerts: Alert[]; notificationMarks: Record<string, string>; lastTestAt?: number }
export interface Vault { [accountId: string]: string }
export interface PublicState extends State { keyHints: Record<string, string> }
export interface AccountDraft extends Omit<Account, 'revision'> { apiKey?: string }
export type Command =
  | { type: 'GET_STATE' } | { type: 'SAVE_ACCOUNT'; draft: AccountDraft } | { type: 'DELETE_ACCOUNT'; id: string }
  | { type: 'REORDER'; ids: string[] } | { type: 'PATCH_ACCOUNT'; id: string; patch: { enabled?: boolean; collapsed?: boolean } }
  | { type: 'REFRESH'; id?: string } | { type: 'TEST'; draft: AccountDraft } | { type: 'REVEAL_KEY'; id: string }
  | { type: 'SET_SETTINGS'; settings: Settings } | { type: 'SAVE_TEMPLATE'; template: Template } | { type: 'DELETE_TEMPLATE'; id: string }
  | { type: 'IMPORT'; payload: unknown } | { type: 'EXPORT' } | { type: 'CLEAR_HISTORY'; id: string };
export type Reply<T> = { ok: true; data: T } | { ok: false; error: string };
export const providerNames: Record<Provider, string> = { sub2api: 'Sub2API', newapi: 'New API', oneapi: 'One API', openai: 'OpenAI 兼容', custom: '自定义 API' };
export const defaultSettings: Settings = { interval: 5, theme: 'dark', hideBalances: false, notifications: false, badgeAccountId: '' };
export const createState = (): State => ({ version: 1, accounts: [], templates: [], settings: { ...defaultSettings }, results: {}, history: {}, alerts: [], notificationMarks: {} });
