/** Task-scoped quota-only routing. Checkpoints contain opaque local refs, never prompts, files or credentials. */
export type Modality = 'chat' | 'code' | 'image' | 'video';
export type Candidate = {
 id: string; provider: string; model: string; modality: Modality;
 capabilities: Modality[]; quotaPool: string; price: 'free' | 'paid' | 'unknown';
 verifiedFree?: boolean; maxCostMicros?: number; supportsIdempotency?: boolean;
};
export type Context = {
 taskId: string; checkpointRef: string; modality: Modality;
 sensitivity: 'public' | 'private' | 'secret'; consentedProviders: string[];
 maxAttempts: number;
 paidApproval: null | { candidateIds: string[]; maxCostMicros: number; expiresAt: number };
};
export type Reply =
 | { kind: 'completed'; resultRef: string }
 | { kind: 'accepted-partial'; resultRef: string }
 | { kind: 'accepted-job'; jobId: string }
 | { kind: 'pending' }
 | { kind: 'quota-rejected'; httpStatus: number; accepted?: boolean; global?: boolean; jobId?: string }
 | { kind: 'auth' | 'safety' | 'timeout' | 'unknown' | 'cancelled'; httpStatus?: number };
export type Request = { taskId: string; checkpointRef: string; candidate: Candidate; idempotencyKey: string };
export type Adapter = {
 run?: (request: Request) => Promise<Reply>;
 submit?: (request: Request) => Promise<Reply>;
 poll?: (jobId: string, request: Request) => Promise<Reply>;
};
type Status = 'pending' | 'running' | 'accepted' | 'uncertain' | 'partial' | 'blocked' | 'complete';
export type Checkpoint = {
 taskId: string; checkpointRef: string; modality: Modality; state: Status; sensitivity: Context['sensitivity'];
 attempts: number; attemptedIds: string[]; exhaustedPools: string[]; reservedPaidMicros: number;
 /** Provider IDs exhausted in this task, independent of account/pool labels. Optional only for legacy checkpoints. */
 exhaustedProviders?: string[];
 provider?: string; candidate?: Candidate; jobId?: string; resultRef?: string; idempotencyKey?: string;
 reason?: string;
};
export interface CheckpointStore {
 /** Atomically load and create/update; implementations must serialize claims across runners. */
 withTask<T>(taskId: string, work: () => Promise<T>): Promise<T>;
 read(taskId: string): Promise<Checkpoint | undefined>;
 write(checkpoint: Checkpoint): Promise<void>;
}
const ID=/^[A-Za-z0-9_.:-]{1,160}$/;
const REF=/^[A-Za-z0-9_.:/-]{1,256}$/;
const MODALITIES=new Set<Modality>(['chat','code','image','video']);
const validRef=(v:unknown):v is string=>typeof v==='string'&&REF.test(v)&&!v.includes('..')&&!v.startsWith('/')&&!/^[a-z]+:\/\//i.test(v);
const validId=(v:unknown):v is string=>typeof v==='string'&&ID.test(v);
const positiveInt=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
export function classifyQuota(e:unknown):boolean {
 if (!e || typeof e!=='object') return false;
 const o=e as Record<string,unknown>;
 return o.kind==='quota-rejected' && o.httpStatus===429 && isStructuredQuotaRejection(o);
}
function validContext(ctx:Context) {
 if (!validId(ctx.taskId)||!validRef(ctx.checkpointRef)||!MODALITIES.has(ctx.modality)||!['public','private','secret'].includes(ctx.sensitivity)
   ||!positiveInt(ctx.maxAttempts)||ctx.maxAttempts<1||ctx.maxAttempts>5||!Array.isArray(ctx.consentedProviders)||ctx.consentedProviders.length>12||!ctx.consentedProviders.every(validId)) throw new Error('invalid task context');
 if(ctx.paidApproval&&(!positiveInt(ctx.paidApproval.maxCostMicros)||ctx.paidApproval.maxCostMicros===0||!positiveInt(ctx.paidApproval.expiresAt)||!Array.isArray(ctx.paidApproval.candidateIds)||!ctx.paidApproval.candidateIds.every(validId)))throw new Error('invalid paid approval');
}
function allowedPaid(ctx:Context,c:Candidate,used=0):boolean {
 const p=ctx.paidApproval;
 return !!p && p.expiresAt>=Date.now() && p.candidateIds.includes(c.id) && positiveInt(c.maxCostMicros) && c.maxCostMicros>0 && used+c.maxCostMicros<=p.maxCostMicros;
}
const candidateKeys=new Set(['id','provider','model','modality','capabilities','quotaPool','price','verifiedFree','maxCostMicros','supportsIdempotency']);
const checkpointReasons=new Set(['acceptance unknown; do not repeat','invalid response','no safe automatic fallback','no verified equivalent capacity; checkpoint preserved','previous attempt acceptance unknown','provider quota rejected before acceptance','resume needs explicit continuation']);
function validCandidate(c:Candidate):boolean {
 return !!c && typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).every(k=>candidateKeys.has(k))&&
   ['free','paid','unknown'].includes(c.price)&&(c.verifiedFree===undefined||typeof c.verifiedFree==='boolean')&&
   (c.maxCostMicros===undefined||positiveInt(c.maxCostMicros))&&(c.supportsIdempotency===undefined||typeof c.supportsIdempotency==='boolean')&& validId(c.id)&&validId(c.provider)&&typeof c.model==='string'&&c.model.length<=160&&c.model.length>0&&/^[A-Za-z0-9_./:@-]+$/.test(c.model)&&validId(c.quotaPool)&&MODALITIES.has(c.modality)&&Array.isArray(c.capabilities)&&c.capabilities.length<=4&&new Set(c.capabilities).size===c.capabilities.length&&c.capabilities.every(x=>MODALITIES.has(x));
}
export function validateStoredCheckpoint(value:unknown,id:string):value is Checkpoint{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const s=value as Checkpoint;
 const allowed=new Set(['taskId','checkpointRef','modality','state','sensitivity','attempts','attemptedIds','exhaustedPools','exhaustedProviders','reservedPaidMicros','provider','candidate','jobId','resultRef','idempotencyKey','reason']);
 if(Object.keys(s).some(k=>!allowed.has(k))||s.taskId!==id||!validId(id)||!validRef(s.checkpointRef)||!MODALITIES.has(s.modality)||!['public','private','secret'].includes(s.sensitivity)||!['pending','running','accepted','uncertain','partial','blocked','complete'].includes(s.state)||!positiveInt(s.attempts)||s.attempts>5||!positiveInt(s.reservedPaidMicros)||!Array.isArray(s.attemptedIds)||s.attemptedIds.length!==s.attempts||!s.attemptedIds.every(validId)||!Array.isArray(s.exhaustedPools)||s.exhaustedPools.length>s.attempts||!s.exhaustedPools.every(validId))return false;
 if(s.exhaustedProviders!==undefined&&(!Array.isArray(s.exhaustedProviders)||s.exhaustedProviders.length!==s.exhaustedPools.length||new Set(s.exhaustedProviders).size!==s.exhaustedProviders.length||!s.exhaustedProviders.every(validId)))return false;
 if(s.state==='pending'&&s.attempts>0&&s.exhaustedProviders!==undefined&&(!s.provider||s.exhaustedProviders.length!==s.attempts||!s.exhaustedProviders.includes(s.provider)))return false;
 if(s.provider!==undefined&&!validId(s.provider)||s.jobId!==undefined&&!validId(s.jobId)||s.resultRef!==undefined&&!validRef(s.resultRef))return false;
 if(s.candidate!==undefined&&(!validCandidate(s.candidate)||s.candidate.provider!==s.provider||!s.attemptedIds.includes(s.candidate.id)))return false;
 if(s.reason!==undefined&&!checkpointReasons.has(s.reason))return false;
 if(s.idempotencyKey!==undefined&&(!s.candidate||s.idempotencyKey!=='hayal:'+s.taskId+':'+s.attempts+':'+s.candidate.id))return false;
 if(s.state==='accepted'&&(!s.candidate||!s.jobId||!s.idempotencyKey))return false;
 if((s.state==='complete'||s.state==='partial')&&!s.resultRef)return false;
 return true;
}
export function selectCandidates(ctx:Context,candidates:Candidate[]):Candidate[] {
 validContext(ctx);
 if(ctx.sensitivity==='secret'||(ctx.sensitivity==='private'&&new Set(ctx.consentedProviders).size!==1)) return [];
 const filtered=candidates.filter(c=>validCandidate(c)&&c.modality===ctx.modality&&c.capabilities.includes(ctx.modality)&&ctx.consentedProviders.includes(c.provider)&&
   ((c.price==='free'&&c.verifiedFree===true)||(c.price==='paid'&&allowedPaid(ctx,c)))&&
   (ctx.modality!=='video'||c.supportsIdempotency===true));
 return [...filtered.filter(c=>c.price==='free'),...filtered.filter(c=>c.price==='paid')];
}
function copy<T>(x:T):T{return JSON.parse(JSON.stringify(x)) as T;}
export class InMemoryCheckpointStore implements CheckpointStore {
 private rows=new Map<string,Checkpoint>();
 private locks=new Map<string,Promise<void>>();
 async withTask<T>(taskId:string,work:()=>Promise<T>):Promise<T>{
  const prev=this.locks.get(taskId)??Promise.resolve();let release!:()=>void;
  const current=new Promise<void>(r=>release=r);const queued=prev.then(()=>current);this.locks.set(taskId,queued);
  await prev;try{return await work();}finally{release();if(this.locks.get(taskId)===queued)this.locks.delete(taskId);}
 }
 async read(id:string){const r=this.rows.get(id);return r&&copy(r);}
 async write(c:Checkpoint){this.rows.set(c.taskId,copy(c));}
}
export class TaskRouter {
 private store:CheckpointStore;private adapters:Record<string,Adapter>;
 constructor(store:CheckpointStore,adapters:Record<string,Adapter>){this.store=store;this.adapters={...adapters};}
 async run(ctx:Context,candidates:Candidate[]):Promise<Checkpoint>{
  validContext(ctx);
  return this.store.withTask(ctx.taskId,async()=>{
   let s=await this.store.read(ctx.taskId);
   if(s&&!validateStoredCheckpoint(s,ctx.taskId))throw new Error('invalid checkpoint metadata');
   if(s&&(s.checkpointRef!==ctx.checkpointRef||s.modality!==ctx.modality||s.sensitivity!==ctx.sensitivity))throw new Error('checkpoint mismatch');
   s??={taskId:ctx.taskId,checkpointRef:ctx.checkpointRef,modality:ctx.modality,sensitivity:ctx.sensitivity,state:'pending',attempts:0,attemptedIds:[],exhaustedPools:[],exhaustedProviders:[],reservedPaidMicros:0};
   const save=async (patch:Partial<Checkpoint>)=>{s={...s!,...patch};await this.store.write(s);return copy(s);};
   if(s.state==='complete'||s.state==='partial'||s.state==='uncertain'||s.state==='blocked')return copy(s);
   if(s.state==='running')return save({state:'uncertain',reason:'previous attempt acceptance unknown'});
   if(s.state==='accepted'){
    const c=s.candidate,job=s.jobId;
    if(!c||!job||!validId(job)||(ctx.sensitivity==='private'&&new Set(ctx.consentedProviders).size!==1)||!ctx.consentedProviders.includes(c.provider)||!validCandidate(c)||!this.adapters[c.provider]?.poll)return copy(s);
    let reply:Reply;
    try{reply=await this.adapters[c.provider].poll!(job,{taskId:ctx.taskId,checkpointRef:ctx.checkpointRef,candidate:c,idempotencyKey:s.idempotencyKey!});}
    catch{return copy(s);} // polling failure must never trigger re-submission.
    if(reply.kind==='completed'&&validRef(reply.resultRef))return save({state:'complete',resultRef:reply.resultRef,reason:undefined});
    // any other polling outcome remains tied to same accepted job.
    return copy(s);
   }
   // A pre-upgrade interrupted route lacks proof of every previously exhausted provider.
   // Preserve its checkpoint; a new, explicit task can be created after quota resets.
   if(s.state==='pending'&&s.attempts>0&&!s.exhaustedProviders)return save({state:'blocked',reason:'no safe automatic fallback'});
   for(const c of selectCandidates(ctx,candidates)){
    if(ctx.sensitivity==='private'&&s.provider&&s.provider!==c.provider)continue;
    if(s.attempts>=ctx.maxAttempts||s.attemptedIds.includes(c.id)||s.exhaustedPools.includes(c.quotaPool)||s.exhaustedProviders?.includes(c.provider))continue;
    const a=this.adapters[c.provider];
    if(!a||!(ctx.modality==='video'?a.submit&&a.poll:a.run||a.submit&&a.poll))continue;
    if(c.price==='paid'&&!allowedPaid(ctx,c,s.reservedPaidMicros))continue;
    const cost=c.price==='paid'?c.maxCostMicros!:0;
    const idempotencyKey='hayal:'+ctx.taskId+':'+(s.attempts+1)+':'+c.id;
    const req={taskId:ctx.taskId,checkpointRef:ctx.checkpointRef,candidate:copy(c),idempotencyKey};
    // Durable claim precedes network. An interrupted running claim is never re-submitted.
    await save({state:'running',attempts:s.attempts+1,attemptedIds:[...s.attemptedIds,c.id],reservedPaidMicros:s.reservedPaidMicros+cost,provider:c.provider,candidate:copy(c),idempotencyKey,reason:undefined});
    let reply:Reply;
    try{
     reply=await (ctx.modality==='video'||!a.run?a.submit!(req):a.run(req));
    }catch{return save({state:'uncertain',reason:'acceptance unknown; do not repeat'});}
    if(!reply||typeof reply!=='object')return save({state:'uncertain',reason:'invalid response'});
    if(reply.kind==='completed'&&validRef(reply.resultRef))return save({state:'complete',resultRef:reply.resultRef});
    if(reply.kind==='accepted-partial'&&validRef(reply.resultRef))return save({state:'partial',resultRef:reply.resultRef,reason:'resume needs explicit continuation'});
    if(reply.kind==='accepted-job'&&validId(reply.jobId))return save({state:'accepted',jobId:reply.jobId});
    if(classifyQuota(reply)){
     await save({state:'pending',exhaustedPools:[...s.exhaustedPools,c.quotaPool],exhaustedProviders:[...(s.exhaustedProviders??[]),c.provider],reason:'provider quota rejected before acceptance'});continue;
    }
    return save({state:reply.kind==='auth'||reply.kind==='safety'||reply.kind==='cancelled'?'blocked':'uncertain',reason:'no safe automatic fallback'});
   }
   return save({state:'blocked',reason:'no verified equivalent capacity; checkpoint preserved'});
  });
 }
}

/** Bridge from SDK diagnostics: no text heuristics, any explicit deny/accept evidence stops fallback. */
export function isStructuredQuotaRejection(error:unknown):boolean {
 let quota=false,blocked=false;const seen=new Set<object>(),queue:unknown[]=[error];
 const forbidden=new Set([400,401,402,403,404,408,409,426,500,502,503,504]);
 while(queue.length&&seen.size<64){
  const v=queue.shift();if(!v||typeof v!=='object'||seen.has(v))continue;seen.add(v);
  const o=v as Record<string,unknown>;
  if((o.accepted!==undefined&&o.accepted!==false)||(o.partial!==undefined&&o.partial!==false)||(o.global!==undefined&&o.global!==false)||o.jobId!==undefined||o.stopReason==='aborted'||o.name==='AbortError')blocked=true;
  for(const st of [o.status,o.statusCode,o.httpStatus])if(typeof st==='number'){
   if(st===429)quota=true;else if(forbidden.has(st)||st>=400)blocked=true;
  }
  if(typeof o.code==='string'&&/^(?:INVALID.*|AUTH.*|FORBIDDEN|SAFETY.*|CONCURRENCY_LIMITED|UPSTREAM_TIMEOUT)$/i.test(o.code))blocked=true;
  for(const k of ['error','cause','details','response'])if(o[k]!==undefined)queue.push(o[k]);
  if(Array.isArray(o.diagnostics)){if(o.diagnostics.length>32)blocked=true;else queue.push(...o.diagnostics);}
  if(Array.isArray(v)){if(v.length>32)blocked=true;else queue.push(...v);}
 }
 return quota&&!blocked&&queue.length===0;
}
