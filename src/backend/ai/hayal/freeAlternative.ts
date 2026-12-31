import { alternativeIdentity } from '../../../shared/utils/hayalFallbackPolicy.ts';
import { HayalFreePolicyError, rewriteFreeChat } from './freePolicy.ts';
export type FreeLane = 'openrouter'|'zai'|'groq';
export function freeLane(provider:string,model:string,base:string):FreeLane|null{
 const u=base.replace(/\/+$/,'');
 if(provider==='openrouter'&&model==='openrouter/free'&&u==='https://openrouter.ai/api/v1')return 'openrouter';
 const alt=alternativeIdentity(provider,model);
 if(alt==='zai'&&u==='https://api.z.ai/api/paas/v4')return alt;
 if(alt==='groq'&&u==='https://api.groq.com/openai/v1')return alt;
 return null;
}
/** An automatic free route always uses a deliberately selected single enabled account. */
export function hasSingleEnabledFreeKey(authType:string,keys:readonly {isEnabled:boolean}[]):boolean{
 return authType==='api-key'&&keys.filter(key=>key.isEnabled).length===1;
}
export function plainPublicTurn(messages:unknown[],hasTools:boolean):boolean{
 if(hasTools||messages.length===0||messages.length>32)return false;
 try{
  const converted=messages.map((entry)=>{
   if(!entry||typeof entry!=='object')throw new Error();
   const m=entry as Record<string,unknown>;
   if(!['user','assistant','system'].includes(String(m.role)))throw new Error();
   if(typeof m.content==='string')return {role:m.role,content:m.content};
   if(!Array.isArray(m.content))throw new Error();
   const parts=m.content.map((part)=>{
    if(!part||typeof part!=='object'||part.type!=='text'||typeof part.text!=='string')throw new Error();
    return {type:'text',text:part.text};
   });
   return {role:m.role,content:parts};
  });
  rewriteFreeChat({model:'openrouter/free',messages:converted});
  return true;
 }catch{return false;}
}
type FetchPort=(input:string,init:RequestInit)=>Promise<Response>;
/** Free plan owner attestation must be checked by caller. Exact model and route only. */
export function createAlternativeFreeFetch(fetcher:FetchPort,lane:'zai'|'groq',wireModel:string,authorize?:(authorization:string)=>Promise<void>):typeof fetch{
 let sent=false;
 const url=lane==='zai'?'https://api.z.ai/api/paas/v4/chat/completions':'https://api.groq.com/openai/v1/chat/completions';
 return async(input,init)=>{
  if(sent)throw new HayalFreePolicyError('Onaylı ücretsiz alternatif bir isteğe sınırlı.');
  if(typeof input!=='string'&&!(input instanceof URL)||String(input)!==url||init?.method!=='POST'||typeof init.body!=='string'||init.body.length>32768)throw new HayalFreePolicyError('Desteklenmeyen ücretsiz uç nokta.');
  if(alternativeIdentity(lane==='zai'?'zhipu':'groq',wireModel)!==lane)throw new HayalFreePolicyError('Model ücretsiz listede doğrulanamadı.');
  const src=JSON.parse(init.body);if(src.model!==wireModel)throw new HayalFreePolicyError('Model değişikliği reddedildi.');
  const safe=rewriteFreeChat({...src,model:'openrouter/free'});
  const headers=new Headers(init.headers);const auth=headers.get('authorization');
  if(!auth||!(lane==='groq'?/^Bearer gsk_[A-Za-z0-9_-]{20,120}$/:/^Bearer [A-Za-z0-9_.-]{16,128}$/).test(auth))throw new HayalFreePolicyError('Kullanıcı sağlayıcı anahtarı gerekli.');
  const body={model:wireModel,messages:safe.messages,stream:safe.stream, ...(lane==='groq'?{max_completion_tokens:1024,reasoning_effort:'low'}:{max_tokens:1024,thinking:{type:'disabled'}})};
  sent=true;
  if(authorize)await authorize(auth);
  const response=await fetcher(url,{method:'POST',headers:{Authorization:auth,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify(body),redirect:'error',signal:init.signal});
  if(response.redirected)throw new HayalFreePolicyError('Sağlayıcı yönlendirmesi reddedildi.');
  return response;
 };
}
