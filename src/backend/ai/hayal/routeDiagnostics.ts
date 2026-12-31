/** Coarse local diagnostic records only. Never retain transcript, account/model IDs or task references. */
export type RouteDiagnostic = {
  minute: number;
  state: 'complete' | 'partial' | 'blocked' | 'uncertain' | 'accepted' | 'pending' | 'running';
  attempts: number;
  quotaRejected: number;
  lane: 'openrouter' | 'zai' | 'groq' | 'other';
};
const states = new Set(['complete', 'partial', 'blocked', 'uncertain', 'accepted', 'pending', 'running']);
const lanes = new Set(['openrouter', 'zai', 'groq', 'other']);
const keys = ['minute', 'state', 'attempts', 'quotaRejected', 'lane'];
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 5;
function isRow(value: unknown): value is RouteDiagnostic {
  if (!value || typeof value !== 'object') return false;
  const r = value as RouteDiagnostic;
  return Object.keys(value).length === keys.length && Object.keys(value).every(k => keys.includes(k)) &&
    Number.isSafeInteger(r.minute) && r.minute >= 0 && r.minute <= 144000000000 &&
    states.has(r.state) && count(r.attempts) && count(r.quotaRejected) &&
    r.quotaRejected <= r.attempts && lanes.has(r.lane);
}
export function summarizeRoute(checkpoint: {
  state: string; attempts: number; exhaustedPools: string[]; candidate?: { quotaPool: string };
}, now = Date.now()): RouteDiagnostic | null {
  const pool = checkpoint.candidate?.quotaPool;
  const row = {
    minute: Math.floor(now / 60000), state: checkpoint.state, attempts: checkpoint.attempts,
    quotaRejected: checkpoint.exhaustedPools.length,
    lane: pool === 'openrouter' || pool === 'zai' || pool === 'groq' ? pool : 'other',
  };
  return isRow(row) ? row : null;
}
export function parseRouteHistory(raw: string): RouteDiagnostic[] {
  if (raw.length > 8192) return [];
  try {
    const rows: unknown = JSON.parse(raw);
    return Array.isArray(rows) && rows.length <= 20 && rows.every(isRow) ? rows : [];
  } catch { return []; }
}
export function appendRoute(history: RouteDiagnostic[], row: RouteDiagnostic | null): RouteDiagnostic[] {
  return row && isRow(row) ? [row, ...history.filter(isRow)].slice(0, 20) : history;
}
