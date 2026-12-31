/** Local-only image board search. SQL's lower() is ASCII-only, so use the same
 * explicit Turkish character fold on both persisted text and the search term.
 * Never put user text into a SQL expression. */
export const PAINTING_BOARD_SEARCH_MAX = 120;
const folds: ReadonlyArray<readonly [string, string]> = [
  ['İ', 'i'], ['I', 'i'], ['ı', 'i'],
  ['Ç', 'c'], ['ç', 'c'], ['Ğ', 'g'], ['ğ', 'g'],
  ['Ö', 'o'], ['ö', 'o'], ['Ş', 's'], ['ş', 's'], ['Ü', 'u'], ['ü', 'u'],
];
export function normalizePaintingBoardSearch(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length > PAINTING_BOARD_SEARCH_MAX || /[\x00-\x1f\x7f]/.test(value)) {
    throw Error('Invalid painting board search');
  }
  let text = value.trim();
  for (const [from, to] of folds) text = text.replaceAll(from, to);
  return text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}
function foldSql(expression: string): string {
  for (const [from, to] of folds) expression = `replace(${expression}, '${from}', '${to}')`;
  return `lower(${expression})`;
}
/** Static SQL and separately bound parameters. Search all local receipts, not just
 * the four newest cover receipts. Where a user-facing brief exists, never search
 * the hidden model instructions. instr() treats % and _ literally. */
export function paintingBoardSearchPredicate(search: string) {
  const term = normalizePaintingBoardSearch(search);
  if (!term) return null;
  const title = foldSql('creation_board.title');
  const brief = foldSql('coalesce(creation.brief, creation.prompt)');
  return {
    sql: `(instr(${title}, ?) > 0 OR EXISTS (SELECT 1 FROM creation WHERE creation.board_id = creation_board.id AND instr(${brief}, ?) > 0))`,
    params: [term, term] as const,
  };
}
export type PaintingBoardCursor = { id: string; updatedAt: number };
function validCursor(id: unknown, updatedAt: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 256 &&
    !/[\x00-\x1f\x7f]/.test(id) && typeof updatedAt === 'number' &&
    Number.isSafeInteger(updatedAt) && updatedAt >= 0;
}
export function encodePaintingBoardCursor(cursor: PaintingBoardCursor, search: string): string {
  const normalized = normalizePaintingBoardSearch(search);
  if (!validCursor(cursor.id, cursor.updatedAt)) throw Error('Invalid painting board cursor');
  return JSON.stringify({ id: cursor.id, updatedAt: cursor.updatedAt, ...(normalized ? { search: normalized } : {}) });
}
export function decodePaintingBoardCursor(value: string, search: string): PaintingBoardCursor {
  const normalized = normalizePaintingBoardSearch(search);
  if (typeof value !== 'string' || value.length > 2048) throw Error('Invalid painting board cursor');
  const data: unknown = JSON.parse(value);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid painting board cursor');
  const x = data as Record<string, unknown>;
  const keys = Object.keys(x);
  if (!validCursor(x.id, x.updatedAt) || keys.length !== (normalized ? 3 : 2) ||
      keys.some((key) => !['id', 'updatedAt', ...(normalized ? ['search'] : [])].includes(key)) ||
      (normalized ? x.search !== normalized : Object.hasOwn(x, 'search'))) throw Error('Invalid painting board cursor');
  return { id: x.id, updatedAt: x.updatedAt as number };
}
