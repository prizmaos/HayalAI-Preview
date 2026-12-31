import { TaskRouter, isStructuredQuotaRejection, type Candidate, type Checkpoint, type CheckpointStore, type Context, type Reply } from './taskRouter.ts';
type EventKind='empty'|'content'|'done'|'quota'|'error'|'partial-error';
/** Backpressure: never buffer a whole assistant answer. Consumer cancellation stops the producer. */
class Queue<E>{
 private list:E[]=[];private sleepers:(()=>void)[]=[];private producers:(()=>void)[]=[];private closed=false;
 async push(x:E){while(!this.closed&&this.list.length>=32)await new Promise<void>(r=>this.producers.push(r));if(this.closed)throw new Error('stream consumer stopped');this.list.push(x);this.sleepers.shift()?.();}
 async next():Promise<IteratorResult<E>>{while(!this.closed&&!this.list.length)await new Promise<void>(r=>this.sleepers.push(r));if(!this.list.length)return {done:true,value:undefined};const x=this.list.shift()!;this.producers.shift()?.();return {done:false,value:x};}
 close(){this.closed=true;for(const wake of this.sleepers.splice(0))wake();for(const wake of this.producers.splice(0))wake();}
}
/** Actual event-stream adapter for chat/code. No event type is interpreted as a tool instruction. */
export async function* routedStream<E>({store,ctx,candidates,classify,start,terminal,signal,onOutcome}:{
 store:CheckpointStore;ctx:Context;candidates:Candidate[];
 classify:(event:E)=>EventKind;start:(candidate:Candidate,signal?:AbortSignal)=>Promise<AsyncIterable<E>>;
 terminal:(error?:unknown)=>E;signal?:AbortSignal; onOutcome?:(result:Checkpoint)=>void;
}):AsyncIterable<E>{
 const q=new Queue<E>();const own=new AbortController();const abort=()=>own.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
 let lastFailure:E|undefined,terminalSent=false;
 const providers:Record<string,{run:(r:{candidate:Candidate})=>Promise<Reply>}>={};
 for(const c of candidates)providers[c.provider]={run:async({candidate})=>{
  let emitted=false;let pre:E[]=[];lastFailure=undefined;
  const flush=async()=>{for(const e of pre)await q.push(e);pre=[];};
  try{
   own.signal.throwIfAborted();
   for await(const e of await start(candidate,own.signal)){
    own.signal.throwIfAborted();const kind=classify(e);
    if(kind==='empty'&&!emitted){if(pre.length<8)pre.push(e);continue;}
    if(kind==='quota'&&!emitted){lastFailure=e;return {kind:'quota-rejected',httpStatus:429};}
    if(kind==='error'&&!emitted){lastFailure=e;return {kind:'unknown'};}
    if(kind==='partial-error'||kind==='error'||kind==='quota'){
     await flush();await q.push(e);terminalSent=true;return {kind:'accepted-partial',resultRef:'local:'+ctx.taskId+':partial'};
    }
    emitted=true;await flush();await q.push(e);
    if(kind==='done'){terminalSent=true;return {kind:'completed',resultRef:'local:'+ctx.taskId+':complete'};}
   }
   if(emitted){lastFailure=terminal(new Error('stream ended without terminal event'));await q.push(lastFailure);terminalSent=true;return {kind:'accepted-partial',resultRef:'local:'+ctx.taskId+':partial'};}
   return {kind:'unknown'};
  }catch(e){
   lastFailure=terminal(e);
   if(emitted){await q.push(lastFailure);terminalSent=true;return {kind:'accepted-partial',resultRef:'local:'+ctx.taskId+':partial'};}
   if(own.signal.aborted)return {kind:'cancelled'};
   if(isStructuredQuotaRejection(e))return {kind:'quota-rejected',httpStatus:429};
   return {kind:'unknown'};
  }
 }};
 const router=new TaskRouter(store,providers);
 const worker=(async()=>{try{
  const result=await router.run(ctx,candidates);
  // Optional diagnostic observation is isolated from the route result and never triggers retries.
  try{onOutcome?.(result);}catch{/* diagnostics unavailable */}
  if(!terminalSent)await q.push(lastFailure??terminal(new Error(result.reason??'checkpoint already completed')));
 }catch(e){if(!terminalSent)try{await q.push(terminal(e));}catch{/* consumer gone */}}
 finally{q.close();}})();
 try{while(true){const x=await q.next();if(x.done)break;yield x.value;}}
 finally{own.abort();q.close();signal?.removeEventListener('abort',abort);void worker.catch(()=>{});}
}
