import { createMMKV } from 'react-native-mmkv';
import type { Checkpoint } from './taskRouter';
import { appendRoute, parseRouteHistory, summarizeRoute } from './routeDiagnostics';

const storage = createMMKV({ id: 'hayalai-routing-diagnostics' });
const KEY = 'local-summary-v1';
export function readRouteDiagnostics() {
  try { return parseRouteHistory(storage.getString(KEY) ?? '[]'); }
  catch { return []; }
}
export function recordRouteDiagnostic(checkpoint: Checkpoint) {
  const row = summarizeRoute(checkpoint);
  if (row) storage.set(KEY, JSON.stringify(appendRoute(readRouteDiagnostics(), row)));
}
export function clearRouteDiagnostics() {
  storage.remove(KEY);
}
