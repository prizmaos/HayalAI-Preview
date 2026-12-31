/** Strict local, one-public-text-turn approvals. No prompts, raw credentials or provider budgets. */
export const FALLBACK_TTL_MS=600_000;
export type AlternativeLane='zai'|'groq';
type Identity={providerId:string;presetId:string;modelId:string;wireModelId:string;name:string;lane:AlternativeLane};
export type FallbackChoiceInput=Identity&{keyId:string;credentialEpoch:string};
export type FallbackChoice=Identity&{keyId:string|null;credentialEpoch:string|null;approvedAt:number;expiresAt:number};
export type FallbackGrant={version:2;nonce:string;choices:FallbackChoice[];expires:number};
const ID=/^[A-Za-z0-9_.:-]{1,160}$/;
const MODEL=/^[A-Za-z0-9_./:@-]{1,160}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const epoch=(x:unknown):x is string=>typeof x==='string'&&(x==='initial'||UUID.test(x));
const id=(x:unknown):x is string=>typeof x==='string'&&ID.test(x);
const time=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0&&x<=Number.MAX_SAFE_INTEGER-FALLBACK_TTL_MS;
function exact(x:unknown,keys:string[]):x is Record<string,unknown>{
 return !!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
}
const identities=['providerId','presetId','modelId','wireModelId','name','lane'];
export function alternativeIdentity(preset:string,wire:string):AlternativeLane|null{
 if(preset==='zhipu'&&(wire==='glm-4.7-flash'||wire==='glm-4.5-flash'))return 'zai';
 if(preset==='groq'&&wire==='openai/gpt-oss-120b')return 'groq';
 return null;
}
function identity(x:Record<string,unknown>):Identity|null{
 if(!id(x.providerId)||!id(x.presetId)||typeof x.modelId!=='string'||!MODEL.test(x.modelId)||
  typeof x.wireModelId!=='string'||!MODEL.test(x.wireModelId)||typeof x.name!=='string'||x.name.trim()===''||
  x.name.length>160||/[\x00-\x1f\x7f]/.test(x.name))return null;
 const lane=alternativeIdentity(x.presetId,x.wireModelId);
 if(!lane||lane!==x.lane)return null;
 return {providerId:x.providerId,presetId:x.presetId,modelId:x.modelId,wireModelId:x.wireModelId,name:x.name,lane};
}
function decodeChoice(value:unknown,legacy:boolean):FallbackChoice|null{
 if(!exact(value,legacy?identities:[...identities,'keyId','credentialEpoch','approvedAt','expiresAt']))return null;
 const base=identity(value);if(!base)return null;
 // Legacy grants retain durable task/route identity only. Reapprove to send any fresh alternative.
 if(legacy)return {...base,keyId:null,credentialEpoch:null,approvedAt:0,expiresAt:0};
 if(value.keyId===null&&value.credentialEpoch===null&&value.approvedAt===0&&value.expiresAt===0)
  return {...base,keyId:null,credentialEpoch:null,approvedAt:0,expiresAt:0};
 if(!id(value.keyId)||!epoch(value.credentialEpoch)||!time(value.approvedAt)||!time(value.expiresAt)||
 value.expiresAt!==value.approvedAt+FALLBACK_TTL_MS)return null;
 return {...base,keyId:value.keyId,credentialEpoch:value.credentialEpoch,approvedAt:value.approvedAt,expiresAt:value.expiresAt};
}
export function decodeFallbackGrant(raw:string|undefined|null):FallbackGrant|null{
 if(typeof raw!=='string'||raw.length>8192)return null;
 try{
  const v:unknown=JSON.parse(raw);
  const legacy=exact(v,['nonce','choices','expires']);
  if(!legacy&&(!exact(v,['version','nonce','choices','expires'])||v.version!==2))return null;
  const x=v as Record<string,unknown>;
  if(typeof x.nonce!=='string'||!UUID.test(x.nonce)||!time(x.expires)||!Array.isArray(x.choices)||x.choices.length<1||x.choices.length>2)return null;
  const choices=x.choices.map(c=>decodeChoice(c,legacy));
  if(choices.some(c=>!c))return null;
  const valid=choices as FallbackChoice[];
  if(new Set(valid.map(c=>c.providerId)).size!==valid.length||new Set(valid.map(c=>c.lane)).size!==valid.length)return null;
  const expires=Math.max(...valid.map(c=>c.expiresAt));
  if(!legacy&&x.expires!==expires)return null;
  return {version:2,nonce:x.nonce,choices:valid,expires};
 }catch{return null;}
}
export function choiceUsable(choice:FallbackChoice,now=Date.now()):boolean{
 return time(now)&&id(choice.keyId)&&epoch(choice.credentialEpoch)&&time(choice.approvedAt)&&time(choice.expiresAt)&&
  choice.expiresAt===choice.approvedAt+FALLBACK_TTL_MS&&now>=choice.approvedAt&&now<=choice.expiresAt;
}
export function activeFallbackChoices(grant:FallbackGrant|null,now=Date.now()):FallbackChoice[]{
 return grant?.choices.filter(c=>choiceUsable(c,now))??[];
}
function assemble(nonce:string,choices:FallbackChoice[]):FallbackGrant|null{
 if(!choices.length)return null;
 return {version:2,nonce,choices,expires:Math.max(...choices.map(c=>c.expiresAt))};
}
export function grantAlternative(previous:FallbackGrant|null,input:FallbackChoiceInput,nonce:string,now=Date.now()):FallbackGrant{
 if(!UUID.test(nonce)||!time(now))throw Error('Invalid grant');
 const next=decodeChoice({...input,approvedAt:now,expiresAt:now+FALLBACK_TTL_MS},false);
 if(!next)throw Error('Invalid alternative model or credential');
 const choices=activeFallbackChoices(previous,now).filter(c=>c.providerId!==next.providerId&&c.lane!==next.lane);
 return assemble(nonce,[...choices,next])!;
}
export function revokeAlternative(previous:FallbackGrant|null,lane:AlternativeLane,now=Date.now()):FallbackGrant|null{
 if(!previous)return null;
 return assemble(previous.nonce,activeFallbackChoices(previous,now).filter(c=>c.lane!==lane));
}
export function consentEpochMatches(choice:FallbackChoice,keys:readonly {id:string;isEnabled:boolean}[],currentEpoch:string,now=Date.now()):boolean{
 const enabled=keys.filter(k=>k.isEnabled);
 return choiceUsable(choice,now)&&enabled.length===1&&enabled[0].id===choice.keyId&&choice.credentialEpoch===currentEpoch;
}
