/** Server-only transport for the future owner-authorized proxy; never bundle a fal key in the mobile client.
 * https://fal.ai/models/fal-ai/kling-video/v2.6/pro/text-to-video/api
 * https://fal.ai/docs/api-reference/inference-api
 * Price checked 2026-12-27: 0.07 USD/sec without audio. No actual provider requests in tests.
 */
export const FAL_MODEL='fal-ai/kling-video/v2.6/pro/text-to-video';
export const FAL_ESTIMATE_CENTS=35;
const ROOT='https://queue.fal.run/', JOB=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, OPAQUE=/^[A-Za-z0-9_.:-]{1,128}$/;
const PRIVATE=/-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:sk-or-v1-|gsk_|gh[pousr]_)[A-Za-z0-9_-]{12,}|\bBearer\s+[A-Za-z0-9_.-]{12,}|\b(?:api[_ -]?key|token|password|secret|parola|şifre)\s*[:=]\s*[^\s]{4,}|\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b|\b(?:ssh|scp)\s+[^\s]*@|https?:\/\//i;
export type FalRequest={taskId:string;accountRef:string;prompt:string};
export type FalConsent=FalRequest & {model:typeof FAL_MODEL; duration:5;aspect:'16:9';audio:false;maxCents:35;confirmed:boolean;providerBudgetVerified:boolean;expiresAt:number};
export type FalCheckpoint={taskId:string;accountRef:string;model:typeof FAL_MODEL;state:'submitting'|'accepted'|'uncertain'|'rejected'|'completed';reservedCents:35;jobId?:string;statusUrl?:string;resultUrl?:string;nextPollAt:number;outputAvailable?:boolean};
export interface FalStore {
 withTask<T>(id:string,f:()=>Promise<T>):Promise<T>;read(id:string):Promise<FalCheckpoint|undefined>;write(s:FalCheckpoint):Promise<void>;
}
type Fetcher=(u:string,i:RequestInit)=>Promise<Response>;
function valid(req:FalRequest,a:FalConsent){
 if(!OPAQUE.test(req.taskId)||!OPAQUE.test(req.accountRef)||typeof req.prompt!=='string'||!req.prompt.trim()||new TextEncoder().encode(req.prompt).length>2048||PRIVATE.test(req.prompt))throw Error('Private or invalid video prompt');
 if(!a||a.taskId!==req.taskId||a.accountRef!==req.accountRef||a.prompt!==req.prompt||a.model!==FAL_MODEL||a.duration!==5||a.aspect!=='16:9'||a.audio!==false||a.maxCents!==35||!a.confirmed||!a.providerBudgetVerified||!Number.isFinite(a.expiresAt)||a.expiresAt<Date.now()||a.expiresAt>Date.now()+600000)throw Error('Exact separate paid approval required');
}
function validQueue(u:unknown,id:string,suffix:string):u is string{
 // Never construct/use a guessed API URL for an actual request: compare provider-returned URLs against exact expected host/path.
 return typeof u==='string'&&JOB.test(id)&&u===ROOT+'fal-ai/kling-video/requests/'+id+suffix;
}
function validOutput(u:unknown):boolean{
 if(typeof u!=='string'||u.length>4096)return false;
 try{const x=new URL(u);return x.protocol==='https:'&&x.hostname==='v3b.fal.media'&&x.port===''&&x.username===''&&x.password===''&&!x.hash&&/\.mp4$/i.test(x.pathname)}catch{return false}
}
async function boundedJson(r:Response){
 if(!r.ok||r.redirected||!(r.headers.get('content-type')??'').toLowerCase().startsWith('application/json')||!r.body)throw Error('response unavailable');
 const max=65536, len=r.headers.get('content-length');if(len!==null&&(!/^\d+$/.test(len)||Number(len)>max))throw Error('response exceeds bound');
 const rd=r.body.getReader();let total=0,parts:Uint8Array[]=[];try{while(true){const v=await rd.read();if(v.done)break;total+=v.value.length;if(total>max){await rd.cancel();throw Error('response exceeds bound')}parts.push(v.value)}}finally{rd.releaseLock()}
 const bytes=new Uint8Array(total);let pos=0;for(const v of parts){bytes.set(v,pos);pos+=v.length}
 const obj=JSON.parse(new TextDecoder().decode(bytes));if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('bad JSON');return obj as Record<string,unknown>;
}
export function canOfferFalAlternative(prior:{state:string;reason?:string;jobId?:string}):boolean{return prior.state==='rejected'&&prior.reason==='provider quota rejected'&&!prior.jobId}
// This is only an offer, NOT a automatic transfer. submit always demands new exact provider/payment approval.
export class FalVideoController{
 private store:FalStore;private f:Fetcher;private key:(account:string)=>Promise<string>;private now:()=>number;
 constructor(store:FalStore,f:Fetcher,key:(account:string)=>Promise<string>,now=Date.now){this.store=store;this.f=f;this.key=key;this.now=now;}
 private async api(account:string,url:string,method:'GET'|'POST',body?:unknown){
  if(!OPAQUE.test(account)||(method==='POST'?url!==ROOT+FAL_MODEL:!/^https:\/\/queue\.fal\.run\/fal-ai\/kling-video\/requests\/[0-9a-f-]{36}(?:\/status)?$/i.test(url)))throw Error('invalid destination');
  const key=await this.key(account);if(!/^[A-Za-z0-9_.:-]{8,512}$/.test(key))throw Error('invalid server credential');
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),15000);
  try{const r=await this.f(url,{method,headers:{Authorization:'Key '+key,Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json','X-Fal-No-Retry':'1','X-Fal-Store-IO':'0'}:{})},redirect:'error',signal:controller.signal,...(method==='POST'?{body:JSON.stringify(body)}:{})});if(r.redirected)throw Error('redirect denied');if(!r.ok){await r.body?.cancel();return {status:r.status}}return {status:r.status,body:await boundedJson(r)}}finally{clearTimeout(timer)}
 }
 async submit(req:FalRequest,a:FalConsent):Promise<FalCheckpoint>{
  valid(req,a);return this.store.withTask(req.taskId,async()=>{const prior=await this.store.read(req.taskId);if(prior){if(prior.accountRef!==req.accountRef||prior.model!==FAL_MODEL||prior.taskId!==req.taskId)throw Error('identity mismatch');if(prior.state==='submitting'){const s={...prior,state:'uncertain' as const};await this.store.write(s);return s}return prior}
  let s:FalCheckpoint={taskId:req.taskId,accountRef:req.accountRef,model:FAL_MODEL,reservedCents:35,state:'submitting',nextPollAt:0};await this.store.write(s);
  try{const r=await this.api(req.accountRef,ROOT+FAL_MODEL,'POST',{prompt:req.prompt,duration:'5',aspect_ratio:'16:9',generate_audio:false,enable_safety_checker:true});
  const b=r.body,id=b?.request_id;if(b?.status==='IN_QUEUE'&&typeof id==='string'&&validQueue(b.status_url,id,'/status')&&validQueue(b.response_url,id,''))s={...s,state:'accepted',jobId:id,statusUrl:b.status_url,resultUrl:b.response_url,nextPollAt:this.now()+5000};
  else if([400,401,403,422].includes(r.status))s={...s,state:'rejected'};else s={...s,state:'uncertain'};
  }catch{s={...s,state:'uncertain'}}await this.store.write(s);return s})
 }
 async poll(id:string,accountRef:string):Promise<FalCheckpoint>{
  if(!OPAQUE.test(id)||!OPAQUE.test(accountRef))throw Error('invalid identity');return this.store.withTask(id,async()=>{const s=await this.store.read(id);if(!s||s.taskId!==id||s.accountRef!==accountRef||s.model!==FAL_MODEL||s.reservedCents!==35)throw Error('invalid checkpoint');if(s.state!=='accepted'||this.now()<s.nextPollAt)return s;
  if(!s.jobId||!validQueue(s.statusUrl,s.jobId,'/status')||!validQueue(s.resultUrl,s.jobId,''))throw Error('invalid checkpoint URL');
  let n={...s,nextPollAt:this.now()+5000};await this.store.write(n);
  try{const r=await this.api(s.accountRef,s.statusUrl,'GET');if(r.body?.request_id!==s.jobId||r.body.status!=='COMPLETED')return n;
  // Completed can mean failed/cancelled; never submit again. Only verified result marks completed.
  const result=await this.api(s.accountRef,s.resultUrl,'GET');const video=result.body?.video as Record<string,unknown>|undefined;if(video?.content_type==='video/mp4'&&validOutput(video.url)){n={...n,state:'completed',outputAvailable:true};await this.store.write(n)}return n;
  }catch{return n}})
 }
 /** Explicit account-bound retrieval. No API key to the CDN, no redirect, bounded output. */
 async download(id:string,accountRef:string):Promise<Uint8Array>{
  if(!OPAQUE.test(id)||!OPAQUE.test(accountRef))throw Error('invalid identity');
  return this.store.withTask(id,async()=>{
   const s=await this.store.read(id);
   if(!s||s.taskId!==id||s.accountRef!==accountRef||s.model!==FAL_MODEL||s.state!=='completed'||!s.jobId||!validQueue(s.resultUrl,s.jobId,'')||this.now()<s.nextPollAt)throw Error('Result unavailable or wrong account');
   await this.store.write({...s,nextPollAt:this.now()+5000});
   const result=await this.api(accountRef,s.resultUrl,'GET');const v=result.body?.video as Record<string,unknown>|undefined;
   if(!v||v.content_type!=='video/mp4'||!validOutput(v.url))throw Error('Unverified output destination');
   const ctl=new AbortController();const timer=setTimeout(()=>ctl.abort(),30000);
   try{
    const response=await this.f(v.url as string,{method:'GET',headers:{Accept:'video/mp4'},redirect:'error',signal:ctl.signal});
    if(!response.ok||response.redirected||!(response.headers.get('content-type')??'').toLowerCase().startsWith('video/mp4')||!response.body)throw Error('Invalid video');
    const max=32*1024*1024,len=response.headers.get('content-length');
    if(len!==null&&(!/^\d+$/.test(len)||Number(len)>max))throw Error('Video exceeds limit');
    const reader=response.body.getReader();let total=0;const parts:Uint8Array[]=[];
    try{while(true){const v=await reader.read();if(v.done)break;total+=v.value.length;if(total>max){await reader.cancel();throw Error('Video exceeds limit')}parts.push(v.value)}}finally{reader.releaseLock()}
    const bytes=new Uint8Array(total);let pos=0;for(const p of parts){bytes.set(p,pos);pos+=p.length}
    if(bytes.length<8||String.fromCharCode(...bytes.slice(4,8))!=='ftyp')throw Error('Not MP4');return bytes;
   }finally{clearTimeout(timer)}
  })
 }
}
