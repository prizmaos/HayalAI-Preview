/** Runway text-to-video asynchronous adapter, paid-only. No live calls made in tests.
 * API docs: https://docs.dev.runwayml.com/guides/using-the-api/
 * Pricing: https://docs.dev.runwayml.com/guides/pricing/
 * Output URL shape: https://docs.dev.runwayml.com/assets/outputs/
 * No documented generation POST idempotency guarantee: one submission only.
 */
export const RUNWAY_BASE='https://api.dev.runwayml.com/v1';
export const RUNWAY_MODEL='seedance2_5';
export const RUNWAY_VERSION='2024-11-06';
const CDN_HOST='dnznrvs05pmza.cloudfront.net'; // exact example host in official output documentation; unknown hosts fail closed
const JOB=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const OPAQUE=/^[a-zA-Z0-9_.:-]{1,128}$/;
const PRIV=/-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:sk-or-v1-|gsk_|gh[pousr]_)[A-Za-z0-9_-]{12,}|\bBearer\s+[A-Za-z0-9_.-]{12,}|\b(?:api[_ -]?key|token|password|secret|parola|şifre)\s*[:=]\s*[^\s]{4,}|\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b|\b(?:ssh|scp)\s+[^\s]*@/i;
const JSON_LIMIT=65536,VIDEO_LIMIT=32*1024*1024,MIN_POLL_MS=5000;
export interface VideoRequest {
 taskId:string; accountRef:string; promptText:string; ratio:'1280:720'; duration:5;
}
export interface PaidApproval {
 taskId:string; accountRef:string; model:'seedance2_5'; ratio:'1280:720'; duration:5;
 maxCredits:number; confirmed:boolean; providerBudgetVerified:boolean; approvedPrompt:string; expiresAt:number;
}
export type VideoState='submitting'|'accepted'|'uncertain'|'rejected'|'failed'|'completed'|'downloaded';
export interface VideoCheckpoint {
 taskId:string; accountRef:string; model:'seedance2_5'; ratio:'1280:720'; duration:5;
 state:VideoState; reservedCredits:number; jobId?:string; nextPollAt:number; failures:number;
 reason?:string; resultRef?:string; outputAvailable?:boolean;
}
export interface VideoStore {
 withTask<T>(taskId:string,work:()=>Promise<T>):Promise<T>;
 read(taskId:string):Promise<VideoCheckpoint|undefined>;
 write(checkpoint:VideoCheckpoint):Promise<void>;
}
type FetchPort=(input:string,init:RequestInit)=>Promise<Response>;
type KeyPort=(accountRef:string)=>Promise<string>;
type SubmitResult={kind:'accepted';jobId:string}|{kind:'rejected';reason:string}|{kind:'uncertain'};
type PollResult={kind:'pending'}|{kind:'failed'}|{kind:'completed';outputAvailable:boolean;locator?:string}|{kind:'unavailable';reason:string;retryAfterMs?:number};
const clone=<T>(x:T):T=>JSON.parse(JSON.stringify(x)) as T;
function record(value:unknown):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('unexpected provider response');
 return value as Record<string,unknown>;
}
export function estimateRunwayCredits():number{return 30*5;} // 720p, 30 credits/s, >80-credit minimum; price reviewed 2026-12-27
function validate(req:VideoRequest,a:PaidApproval){
 if(!OPAQUE.test(req.taskId)||!OPAQUE.test(req.accountRef)||req.ratio!=='1280:720'||req.duration!==5||typeof req.promptText!=='string'||!req.promptText.trim()||new TextEncoder().encode(req.promptText).length>2048||PRIV.test(req.promptText)||/https?:\/\//i.test(req.promptText))throw new Error('Video isteği özel veri veya geçersiz metin içeriyor.');
 if(!a||a.taskId!==req.taskId||a.accountRef!==req.accountRef||a.model!=='seedance2_5'||a.ratio!==req.ratio||a.duration!==req.duration||a.approvedPrompt!==req.promptText||a.confirmed!==true||a.providerBudgetVerified!==true||!Number.isSafeInteger(a.maxCredits)||a.maxCredits<estimateRunwayCredits()||!Number.isFinite(a.expiresAt)||a.expiresAt<Date.now()||a.expiresAt>Date.now()+10*60000)throw new Error('Kesin metin, model, süre ve ücret bütçesi onayı gerekli.');
}
function validLocator(s:unknown):s is string{
 if(typeof s!=='string'||s.length>4096)return false;
 try{const u=new URL(s);return u.protocol==='https:'&&u.hostname===CDN_HOST&&u.port===''&&u.username===''&&u.password===''&&u.hash===''&&/\.mp4$/i.test(u.pathname);}catch{return false;}
}
/** Bound body before decoding; no unbounded response.text()/arrayBuffer() reads. */
async function readBounded(response:Response,max:number):Promise<Uint8Array>{
 const len=response.headers.get('Content-Length');if(len!==null&&(!/^\d+$/.test(len)||Number(len)>max))throw new Error('response exceeds bound');
 if(!response.body)throw new Error('response missing');
 const reader=response.body.getReader();let n=0;const chunks:Uint8Array[]=[];
 try{while(true){const p=await reader.read();if(p.done)break;if(p.value){n+=p.value.length;if(n>max){await reader.cancel();throw new Error('response exceeds bound');}chunks.push(p.value);}}}finally{reader.releaseLock();}
 const b=new Uint8Array(n);let offset=0;for(const q of chunks){b.set(q,offset);offset+=q.length;}return b;
}
async function readJson(response:Response):Promise<Record<string,unknown>>{
 if(!(response.headers.get('Content-Type')??'').toLowerCase().startsWith('application/json'))throw new Error('unexpected response');
 return record(JSON.parse(new TextDecoder().decode(await readBounded(response,JSON_LIMIT))));
}
function retryAfterMs(response:Response):number{
 const h=response.headers.get('Retry-After');if(!h)return MIN_POLL_MS;
 if(/^\d{1,8}$/.test(h))return Math.max(MIN_POLL_MS,Number(h)*1000);
 const date=Date.parse(h);return Number.isFinite(date)?Math.max(MIN_POLL_MS,date-Date.now()):MIN_POLL_MS;
}
export class RunwayVideoAdapter {
 private fetcher:FetchPort;private keyForAccount:KeyPort;
 constructor(fetcher:FetchPort,keyForAccount:KeyPort){this.fetcher=fetcher;this.keyForAccount=keyForAccount;}
 private async api(accountRef:string,path:string,method:'POST'|'GET',body?:unknown):Promise<{status:number;ok:boolean;retryAfterMs:number;body?:Record<string,unknown>}>{
  if(!OPAQUE.test(accountRef)||(method==='POST'?path!=='/text_to_video':!path.startsWith('/tasks/')||!JOB.test(path.slice(7))))throw new Error('invalid runway endpoint');
  const key=await this.keyForAccount(accountRef);
  if(typeof key!=='string'||!/^[A-Za-z0-9._~-]{16,512}$/.test(key))throw new Error('missing user-owned runway key');
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),15000);
  try {
   const response=await this.fetcher(RUNWAY_BASE+path,{method,headers:{Authorization:'Bearer '+key,'X-Runway-Version':RUNWAY_VERSION,Accept:'application/json',...(method==='POST'?{'Content-Type':'application/json'}:{})},redirect:'error',signal:controller.signal,...(method==='POST'?{body:JSON.stringify(body)}:{})});
   if(response.redirected)throw new Error('redirect denied');
   const info={status:response.status,ok:response.ok,retryAfterMs:retryAfterMs(response)};
   if(!response.ok){try{await response.body?.cancel();}catch{}return info;}
   return {...info,body:await readJson(response)};
  } finally {clearTimeout(timer);}
 }
 /** Must be preceded by durable submitting claim and explicit paid approval. */
 async submit(request:VideoRequest,approval:PaidApproval):Promise<SubmitResult>{
  validate(request,approval);
  try{
   const r=await this.api(request.accountRef,'/text_to_video','POST',{model:RUNWAY_MODEL,promptText:request.promptText,ratio:request.ratio,duration:request.duration});
   // No retry, including quota. 5xx/timeout/malformed successful response may
   // imply acceptance and require the user to check provider task dashboard.
   if([400,401,402,403,404,422,429].includes(r.status))return {kind:'rejected',reason:r.status===429?'provider quota rejected':'provider rejected request'};
   if(!r.ok)return {kind:'uncertain'};
   const body=r.body??{};
   return typeof body.id==='string'&&JOB.test(body.id)?{kind:'accepted',jobId:body.id}:{kind:'uncertain'};
  }catch{return {kind:'uncertain'};}
 }
 async poll(accountRef:string,jobId:string):Promise<PollResult>{
  if(!JOB.test(jobId))throw new Error('invalid task id');
  try{
   const r=await this.api(accountRef,'/tasks/'+jobId,'GET');
   if(!r.ok)return {kind:'unavailable',reason:'poll unavailable; accepted task retained',retryAfterMs:r.retryAfterMs};
   const body=r.body??{};
   if(body.id!==jobId)return {kind:'unavailable',reason:'task identity mismatch'};
   const status=body.status;
   if(status==='PENDING'||status==='THROTTLED'||status==='RUNNING')return {kind:'pending'};
   if(status==='FAILED'||status==='CANCELED')return {kind:'failed'};
   if(status==='SUCCEEDED'){
    const output=Array.isArray(body.output)&&body.output.length===1?body.output[0]:null;
    return {kind:'completed',outputAvailable:validLocator(output),...(validLocator(output)?{locator:output}:{})};
   }
   return {kind:'unavailable',reason:'unknown task status'};
  }catch{return {kind:'unavailable',reason:'poll transport unavailable'};}
 }
 /** Explicit download only, no API key or auth at the CDN, no redirects, bounded MP4. */
 async download(locator:string):Promise<Uint8Array>{
  if(!validLocator(locator))throw new Error('Unverified output destination; retrieve media through provider dashboard.');
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),30000);
  try{
   const response=await this.fetcher(locator,{method:'GET',headers:{Accept:'video/mp4'},redirect:'error',signal:controller.signal});
   if(!response.ok||response.redirected||!(response.headers.get('Content-Type')??'').toLowerCase().startsWith('video/mp4'))throw new Error('invalid video response');
   const bytes=await readBounded(response,VIDEO_LIMIT);
   if(bytes.length<8||String.fromCharCode(...bytes.slice(4,8))!=='ftyp')throw new Error('not an MP4');
   return bytes;
  }finally{clearTimeout(timer);}
 }
}
export class MemoryRunwayJobStore implements VideoStore {
 private values=new Map<string,VideoCheckpoint>();private lock=new Map<string,Promise<void>>();
 async withTask<T>(id:string,work:()=>Promise<T>):Promise<T>{
  const prev=this.lock.get(id)??Promise.resolve();let release!:()=>void;const current=new Promise<void>(r=>release=r),queued=prev.then(()=>current);this.lock.set(id,queued);await prev;
  try{return await work();}finally{release();if(this.lock.get(id)===queued)this.lock.delete(id);}
 }
 async read(id:string){const v=this.values.get(id);return v&&clone(v);}
 async write(c:VideoCheckpoint){this.values.set(c.taskId,clone(c));}
}
/** Durable single-submit controller. Only metadata is persisted; no prompt, key, signed CDN URL or video bytes. */
export class RunwayVideoController{
 private store:VideoStore;private adapter:RunwayVideoAdapter;private clock:()=>number;
 constructor(store:VideoStore,adapter:RunwayVideoAdapter,clock=Date.now){this.store=store;this.adapter=adapter;this.clock=clock;}
 async submit(req:VideoRequest,a:PaidApproval):Promise<VideoCheckpoint>{
  validate(req,a);
  return this.store.withTask(req.taskId,async()=>{
   const prev=await this.store.read(req.taskId);
   if(prev){
    if(prev.accountRef!==req.accountRef||prev.ratio!==req.ratio||prev.duration!==req.duration)throw new Error('task identity mismatch');
    if(prev.state==='submitting'){const uncertain={...prev,state:'uncertain' as const,reason:'Previous submission acceptance unknown; check provider dashboard.'};await this.store.write(uncertain);return uncertain;}
    return prev;
   }
   let s:VideoCheckpoint={taskId:req.taskId,accountRef:req.accountRef,model:RUNWAY_MODEL,ratio:req.ratio,duration:req.duration,state:'submitting',reservedCredits:estimateRunwayCredits(),nextPollAt:0,failures:0};
   await this.store.write(s); // durable claim BEFORE POST
   const out=await this.adapter.submit(req,a);
   if(out.kind==='accepted')s={...s,state:'accepted',jobId:out.jobId,nextPollAt:this.clock()+MIN_POLL_MS};
   else if(out.kind==='rejected')s={...s,state:'rejected',reason:out.reason};
   else s={...s,state:'uncertain',reason:'Submission acceptance unknown; never resend automatically.'};
   await this.store.write(s);return s;
  });
 }
 async poll(taskId:string):Promise<VideoCheckpoint>{
  return this.store.withTask(taskId,async()=>{
   const s=await this.store.read(taskId);if(!s)throw new Error('unknown task');
   if(s.state!=='accepted'||!s.jobId||this.clock()<s.nextPollAt)return s;
   // persist poll schedule before network; restart cannot hammer provider
   let next:VideoCheckpoint={...s,nextPollAt:this.clock()+MIN_POLL_MS};await this.store.write(next);
   const r=await this.adapter.poll(s.accountRef,s.jobId);
   if(r.kind==='completed')next={...next,state:'completed',outputAvailable:r.outputAvailable,failures:0,reason:r.outputAvailable?undefined:'Output host not verified; use provider dashboard.'};
   else if(r.kind==='failed')next={...next,state:'failed',reason:'Accepted task ended without output; do not resubmit.'};
   else if(r.kind==='unavailable'){const failures=Math.min(10,s.failures+1);next={...next,failures,reason:r.reason,nextPollAt:this.clock()+Math.max(Math.min(60000,MIN_POLL_MS*2**failures),r.retryAfterMs??0)};}
   else next={...next,failures:0};
   await this.store.write(next);return next;
  });
 }
 async download(taskId:string,sink:(bytes:Uint8Array,taskId:string)=>Promise<string>):Promise<VideoCheckpoint>{
  return this.store.withTask(taskId,async()=>{
   const s=await this.store.read(taskId);if(!s)throw new Error('unknown task');
   if(s.state==='downloaded')return s;
   if(s.state!=='completed'||!s.jobId||this.clock()<s.nextPollAt)throw new Error('Task result not ready for download');
   const next={...s,nextPollAt:this.clock()+MIN_POLL_MS};await this.store.write(next);
   const r=await this.adapter.poll(s.accountRef,s.jobId);
   if(r.kind!=='completed'||!r.locator)throw new Error('Verified output URL not available');
   const bytes=await this.adapter.download(r.locator);
   // Sink must be device-local and idempotent by taskId. Never persist signed locator.
   const resultRef=await sink(bytes,s.taskId);
   if(typeof resultRef!=='string'||!/^local:[A-Za-z0-9_.:-]{1,160}$/.test(resultRef))throw new Error('Local output ref required');
   const saved={...next,state:'downloaded' as const,resultRef};await this.store.write(saved);return saved;
  });
 }
}
