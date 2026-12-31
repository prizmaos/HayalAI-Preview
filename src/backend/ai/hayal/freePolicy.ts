/** HayalAI's initial free text lane. No model-controlled execution or paid fallback. */
export const FREE_MODEL = 'openrouter/free';
export const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';
const PRIVATE = /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:sk-or-v1-|gsk_|gh[pousr]_)[A-Za-z0-9_-]{12,}|\bBearer\s+[A-Za-z0-9_.-]{12,}|\b(?:api[_ -]?key|password|secret|access[_ -]?token|parola|şifre)\s*[:=]\s*[^\s]{4,}|\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b|\b(?:ssh|scp)\s+[^\s]*@/i;
export class HayalFreePolicyError extends Error {
  readonly retryable = false;
  constructor(message: string) { super(message); this.name = 'HayalFreePolicyError'; }
}
const invalid = (m: string): never => { throw new HayalFreePolicyError(m); };
export class HayalQuotaError extends HayalFreePolicyError { readonly status=429; readonly code='QUOTA_EXHAUSTED'; constructor(message:string){super(message);this.name='HayalQuotaError';} }
function dictionary(x: unknown): Record<string, unknown> {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return invalid('Geçersiz model isteği.');
  return x as Record<string, unknown>;
}
export function assertHayalFreeModel(provider: string, base: string, model: string): void {
  if (provider !== 'openrouter' || base.replace(/\/+$/, '') !== OPENROUTER_BASE || model !== FREE_MODEL)
    invalid('HayalAI önizlemesinde yalnızca OpenRouter Free metin modeli etkin. Diğer modeller henüz doğrulanmadı.');
}
export function rewriteFreeChat(raw: unknown) {
  const body = dictionary(raw);
  if (body.model !== FREE_MODEL || !Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 32)
    return invalid('Yalnız openrouter/free metin sohbeti kullanılabilir.');
  let total = 0;
  const messages = body.messages.map((entry) => {
    const m = dictionary(entry);
    if (typeof m.role !== 'string' || !['user', 'assistant', 'system'].includes(m.role))
      return invalid('Araç mesajları ve yürütme kapalı.');
    if (Object.keys(m).some((k) => !['role', 'content'].includes(k)))
      return invalid('Araç veya dosya içeriği gönderilemez.');
    const text = typeof m.content === 'string'
      ? m.content
      : Array.isArray(m.content)
        ? m.content.map((p) => {
          const part = dictionary(p);
          if (Object.keys(part).some((k) => !['type', 'text'].includes(k)) || part.type !== 'text' || typeof part.text !== 'string')
            return invalid('Dosya, görsel ve araç gönderimi kapalı.');
          return part.text;
        }).join('\n')
        : invalid('Yalnızca metin.');
    total += text.length;
    if (total > 12000 || PRIVATE.test(text)) return invalid('Özel veri veya bağlam sınırı algılandı; metni kontrol edin.');
    return { role: m.role, content: text };
  });
  // Never pass caller-provided tools, plugins, paid fallback models, routing overrides, files, keys, or unsupported options.
  return {
    model: FREE_MODEL,
    messages,
    stream: body.stream !== false,
    max_tokens: 1024,
    provider: { allow_fallbacks: false, data_collection: 'deny', require_parameters: true,
      max_price: { prompt: 0, completion: 0, request: 0 } },
  };
}
export function readFreeAccount(raw: unknown): { remaining: number; limit: number } {
  const data = dictionary(dictionary(raw).data);
  const q = dictionary(data.free_model_daily_requests);
  if (data.is_free_tier !== true || !Number.isSafeInteger(q.remaining) || !Number.isSafeInteger(q.limit)
      || Number(q.remaining) < 0 || Number(q.limit) < Number(q.remaining) || Number(q.limit) > 1000000)
    return invalid('Ücretsiz hesap ve günlük kota doğrulanamadı. Ücretli kullanım engellendi.');
  return { remaining: Number(q.remaining), limit: Number(q.limit) };
}
export function authorizeHayalFetch(url: string, method: string, body: unknown) {
  if (url !== OPENROUTER_BASE + '/chat/completions' || method !== 'POST' || typeof body !== 'string' || body.length > 32768)
    return invalid('Desteklenmeyen sağlayıcı adresi veya istek.');
  try { return rewriteFreeChat(JSON.parse(body)); }
  catch (e) { if (e instanceof HayalFreePolicyError) throw e; return invalid('Geçersiz model JSON isteği.'); }
}
type FetchPort = (input: string, init: RequestInit) => Promise<Response>;
let requestTimes: number[] = [];
let inFlight = false;
/** Provider is authoritative; local 18/min safety cap does not create a misleading daily cap. */
export function createHayalFreeFetch(fetcher: FetchPort): typeof fetch {
 return async (input, init) => {
  if (typeof input !== 'string' && !(input instanceof URL)) return invalid('Sabit sağlayıcı adresi gerekli.');
  const payload = authorizeHayalFetch(String(input), init?.method ?? 'GET', init?.body);
  const headers = new Headers(init?.headers); const auth = headers.get('authorization');
  if (!auth || !/^Bearer sk-or-v1-[A-Za-z0-9_-]{32,120}$/.test(auth)) return invalid('Geçerli kullanıcı OpenRouter anahtarı gerekli.');
  if (inFlight) return invalid('Bir HayalAI yanıtı zaten hazırlanıyor.');
  const now = Date.now();requestTimes = requestTimes.filter((t) => now >= t && now - t < 60000);
  if (requestTimes.length >= 18) return invalid('Yerel dakika sınırı doldu; bir dakika sonra yeniden deneyin.');
  inFlight = true;
  try {
   const q = await fetcher(OPENROUTER_BASE + '/key', { method: 'GET',
     headers: { Authorization: auth, Accept: 'application/json' }, redirect: 'error', signal: init?.signal });
   if(q.status===429&&!q.redirected)throw new HayalQuotaError('Sağlayıcı kota/hız sınırı.');
   if (q.redirected || !q.ok) return invalid('Ücretsiz anahtar doğrulanamadı.');
   const raw = await q.text(); if (raw.length > 32768) return invalid('Kota yanıtı çok büyük.');
   const quota = readFreeAccount(JSON.parse(raw)); if (quota.remaining === 0) throw new HayalQuotaError('Sağlayıcı günlük ücretsiz kotası doldu.');
   requestTimes.push(Date.now());
   const reply = await fetcher(OPENROUTER_BASE + '/chat/completions', {
     method: 'POST', headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
     body: JSON.stringify(payload), redirect: 'error', signal: init?.signal,
   });
   if (reply.redirected) return invalid('Sağlayıcı yönlendirmesi reddedildi.');
   return reply;
  } finally { inFlight = false; }
 };
}

/** Non-free path, authorized exact model only, never automatically repeats a POST.
 * Native provider adapters can still be configured; a multi-step charged workflow
 * requires another user permit, not an invisible re-execution.
 */
export function createHayalManualFetch(fetcher: typeof fetch, authorize?: () => Promise<void>, baseUrl?: string): typeof fetch {
 const approved=baseUrl ? new URL(baseUrl) : null;
 let sent = false;
 return async (input, init) => {
  if (sent) return invalid('Bu model izni bir istekle sınırlı; yeni onay gerekli.');
  if(approved){
    const target=new URL(typeof input==='string'||input instanceof URL?String(input):input.url);
    const method=(init?.method??(typeof input==='object'&&!(input instanceof URL)?input.method:'GET')).toUpperCase();
    if(target.origin!==approved.origin||!['https:','http:'].includes(target.protocol)||target.username||target.password||method!=='POST')return invalid('Onaylanan sağlayıcı veya istek değişti.');
  }
  sent = true;
  if(authorize)await authorize();
  const result=await fetcher(input, { ...init, redirect: 'error' });
  if(result.redirected)return invalid('Sağlayıcı yönlendirmesi reddedildi.');
  return result;
 };
}

/** Image SDK may read a submitted task. Admit one POST and bounded same-origin read-only polling;
 * no repeated mutation or cross-origin forwarding. Multi-submit vendor flows need a separate grant. */
export function createHayalManualSubmissionFetch(fetcher: typeof fetch, baseUrl: string, authorize: () => Promise<void>): typeof fetch {
  const approved = new URL(baseUrl);
  if (!['https:', 'http:'].includes(approved.protocol) || approved.username || approved.password) return invalid('Geçersiz sağlayıcı adresi.');
  let submitted = false, accepted = false, reads = 0;
  return async (input, init) => {
    const target = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url);
    if(target.origin !== approved.origin || target.username || target.password) return invalid('Onaylanan sağlayıcı adresi değişti.');
    const method=(init?.method ?? (typeof input==='object' && !(input instanceof URL) ? input.method : 'GET')).toUpperCase();
    if(method==='POST'){
      if(submitted)return invalid('Yeni üretim isteği için yeni kullanıcı onayı gerekli.');
      submitted=true;
    }else if((method==='GET'||method==='HEAD')&&accepted&&reads<60){reads++;}
    else return invalid('Bu işlem tek onayla desteklenmiyor.');
    await authorize();
    const response=await fetcher(input,{...init,redirect:'error'});
    if(response.redirected)return invalid('Sağlayıcı yönlendirmesi reddedildi.');
    if(method==='POST')accepted=response.ok;
    return response;
  };
}
