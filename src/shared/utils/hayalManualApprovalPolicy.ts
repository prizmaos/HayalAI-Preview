/** Pure local manual-model consent contract. Only an opaque route digest is retained. */
export const MANUAL_APPROVAL_TTL = 10 * 60 * 1000;
export type ManualPurpose = 'agent' | 'translation' | 'naming' | 'image' | 'general' | 'probe';
export type ManualApprovalIdentity = { providerId: string; modelId: string; wireModelId: string; purpose: ManualPurpose; routeDigest: string };
export type ManualApproval = ManualApprovalIdentity & { id: string; createdAt: number; expiresAt: number };
export type ManualRouteInput = {
  providerId: string; modelId: string; wireModelId: string; authType: string;
  endpointType?: string; adapterFamily?: string; baseUrl: string;
  headers: Readonly<Record<string, string>>; enabledKeyIds: readonly string[]; credentialEpoch: string;
  providerEnabled: boolean; modelEnabled: boolean; modelHidden: boolean;
  providerSettings?: unknown; presetProviderId?: string;
};
const purposes = new Set<ManualPurpose>(['agent','translation','naming','image','general','probe']);
const identityKeys = ['providerId','modelId','wireModelId','purpose','routeDigest'] as const;
const approvalKeys = [...identityKeys,'id','createdAt','expiresAt'];
const bounded = (v: unknown, max = 250): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);
const digestOk = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const uuidOk = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function validIdentity(value: unknown): value is ManualApprovalIdentity {
  return record(value) && bounded(value.providerId) && bounded(value.modelId, 500) && bounded(value.wireModelId) && purposes.has(value.purpose as ManualPurpose) && digestOk(value.routeDigest);
}
function stableValue(value: unknown, depth = 0): unknown {
  if (depth > 8) throw Error('Provider configuration too deep');
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (Array.isArray(value)) return value.map(item => stableValue(item,depth+1));
  if (!record(value)) throw Error('Provider configuration is invalid');
  return Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key,stableValue(value[key],depth+1)]));
}

/** In-memory material for SHA-256: includes endpoint/headers/settings and credential identity,
 * but this string must never be written to MMKV, logs, or a remote service. */
export function manualRouteMaterial(input: ManualRouteInput): string {
  if (!input.providerEnabled || !input.modelEnabled || input.modelHidden || !bounded(input.providerId) || !bounded(input.modelId,500) || !bounded(input.wireModelId) || !bounded(input.authType) || !bounded(input.baseUrl,4096) || !bounded(input.credentialEpoch)) throw Error('Model route is not available');
  const url = new URL(input.baseUrl);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw Error('Unsupported provider route');
  const headerNames = new Set<string>();
  const headers = Object.entries(input.headers).map(([name,value])=>{
    const key=name.toLowerCase();
    if (!bounded(key,200) || !bounded(value,8192) || headerNames.has(key)) throw Error('Invalid provider headers');
    headerNames.add(key);
    return [key,value];
  }).sort(([a],[b])=>a.localeCompare(b,'en'));
  if (headers.length > 64 || input.enabledKeyIds.length > 64 || input.enabledKeyIds.some(id=>!bounded(id)) || new Set(input.enabledKeyIds).size!==input.enabledKeyIds.length) throw Error('Invalid provider credential references');
  const material=JSON.stringify([input.providerId,input.presetProviderId??'',input.modelId,input.wireModelId,input.authType,input.endpointType??'',input.adapterFamily??'',input.baseUrl,headers,[...input.enabledKeyIds].sort(),input.credentialEpoch,stableValue(input.providerSettings??null)]);
  if (material.length > 65536) throw Error('Provider configuration too large');
  return material;
}
export function createManualApproval(identity: ManualApprovalIdentity,id:string,now=Date.now()): ManualApproval {
  if (!validIdentity(identity) || !uuidOk(id) || !Number.isSafeInteger(now) || now < 0 || now > Number.MAX_SAFE_INTEGER-MANUAL_APPROVAL_TTL) throw Error('Invalid one-request approval');
  return {providerId:identity.providerId,modelId:identity.modelId,wireModelId:identity.wireModelId,purpose:identity.purpose,routeDigest:identity.routeDigest,id,createdAt:now,expiresAt:now+MANUAL_APPROVAL_TTL};
}
export function isManualApprovalUsable(value: unknown,now=Date.now()): value is ManualApproval {
  if (!validIdentity(value) || !record(value) || Object.keys(value).length !== approvalKeys.length || Object.keys(value).some(key=>!approvalKeys.includes(key as typeof approvalKeys[number]))) return false;
  const p=value as ManualApproval;
  return uuidOk(p.id) && Number.isSafeInteger(p.createdAt) && Number.isSafeInteger(p.expiresAt) && p.createdAt >= 0 && p.expiresAt-p.createdAt===MANUAL_APPROVAL_TTL && Number.isSafeInteger(now) && now>=p.createdAt && now<p.expiresAt;
}
export function decodeManualApproval(raw: unknown,now=Date.now()): ManualApproval|null {
  if(typeof raw !== 'string' || raw.length>2048)return null;
  try { const value:unknown=JSON.parse(raw);return isManualApprovalUsable(value,now)?value:null; } catch {return null;}
}
export function matchesManualApproval(permit:unknown,identity:ManualApprovalIdentity,now=Date.now()): permit is ManualApproval {
  return isManualApprovalUsable(permit,now) && validIdentity(identity) && identityKeys.every(key=>permit[key]===identity[key]);
}
export function manualPurposeForSetting(kind: 'default'|'translate'|'naming'|'painting'): ManualPurpose {
  return { default:'agent', translate:'translation', naming:'naming', painting:'image' }[kind] as ManualPurpose;
}
