import { parseOpenCodeTask, type OpenCodeTask } from './openCodeTask.ts';
import { parseOpenCodeResult } from './openCodeResult.ts';
export type OpenCodeJobStatus='pending_approval'|'started'|'exited'|'failed'|'unknown'|'rejected';
export type OpenCodeReceipt=Pick<OpenCodeTask,'id'|'project'|'model'|'mode'>&{sha256:string;status:OpenCodeJobStatus;exitCode:number|null};
export type OpenCodeIdentity=Pick<OpenCodeReceipt,'id'|'project'|'model'|'mode'|'sha256'>;
export type OpenCodeQueueRow=OpenCodeReceipt|{id:string;status:'blocked'};
export type OpenCodeQueuePage={items:OpenCodeQueueRow[];nextCursor:string|null};
export function sameOpenCodeIdentity(a:OpenCodeIdentity,b:OpenCodeIdentity){
 return a.id===b.id&&a.project===b.project&&a.model===b.model&&a.mode===b.mode&&a.sha256===b.sha256;
}
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MODEL=/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\/[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const PROJECT=/^[a-z0-9][a-z0-9-]{0,62}$/;
const statuses=['pending_approval','started','exited','failed','unknown','rejected'] as const;
type Fetcher=(url:string,init:RequestInit)=>Promise<Response>;
type Digest=(raw:string)=>Promise<string>;
const webDigest:Digest=async raw=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,'0')).join('');
export function openCodeWorkerOrigin(value:string){
 if(typeof value!=='string'||value.length>300)throw Error('Invalid worker address');
 const u=new URL(value);
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||
  !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(u.hostname)||
  u.hostname.endsWith('.local')||u.hostname.endsWith('.localhost'))throw Error('HTTPS worker origin required');
 return u.origin;
}
export function parseOpenCodeReceipt(data:unknown,id:string):OpenCodeReceipt{
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid worker status');
 const x=data as Record<string,unknown>;
 if(Object.keys(x).length!==7||typeof x.id!=='string'||x.id!==id||!ID.test(x.id)||typeof x.project!=='string'||!PROJECT.test(x.project)||
 typeof x.model!=='string'||!MODEL.test(x.model)||(x.mode!=='review'&&x.mode!=='edit')||
 typeof x.sha256!=='string'||!/^[0-9a-f]{64}$/.test(x.sha256)||typeof x.status!=='string'||!statuses.includes(x.status as OpenCodeJobStatus)||
 (x.status==='exited'?x.exitCode!==0:x.status==='failed'?typeof x.exitCode!=='number'||!Number.isSafeInteger(x.exitCode)||x.exitCode===0:x.exitCode!==null))throw Error('Invalid worker status');
 return {id:x.id,project:x.project,model:x.model,mode:x.mode,sha256:x.sha256,status:x.status as OpenCodeJobStatus,exitCode:x.exitCode as number|null};
}
function checkedPageParams(cursor:string|null,limit:number){
 if(!Number.isSafeInteger(limit)||limit<1||limit>10||cursor!==null&&(typeof cursor!=='string'||!ID.test(cursor)))throw Error('Invalid worker queue page');
}
export function parseOpenCodeQueuePage(data:unknown,cursor:string|null,limit:number):OpenCodeQueuePage{
 checkedPageParams(cursor,limit);
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid worker queue');
 const x=data as Record<string,unknown>;
 if(Object.keys(x).length!==2||!Array.isArray(x.items)||x.items.length>limit||
  (x.nextCursor!==null&&(typeof x.nextCursor!=='string'||!ID.test(x.nextCursor))))throw Error('Invalid worker queue');
 let previous=cursor;
 const items:OpenCodeQueueRow[]=x.items.map((item:unknown)=>{
  if(!item||typeof item!=='object'||Array.isArray(item))throw Error('Invalid worker queue row');
  const row=item as Record<string,unknown>;
  if(typeof row.id!=='string'||!ID.test(row.id)||previous!==null&&row.id<=previous)throw Error('Invalid worker queue identity');
  previous=row.id;
  if(row.status==='blocked'){
   if(Object.keys(row).length!==2)throw Error('Invalid blocked queue row');
   return {id:row.id,status:'blocked'};
  }
  return parseOpenCodeReceipt(row,row.id);
 });
 if(x.nextCursor!==null&&(items.length!==limit||x.nextCursor!==previous))throw Error('Invalid worker queue cursor');
 return {items,nextCursor:x.nextCursor as string|null};
}
/** User-selected, explicit staging and read-only status/queue; never executes a job or retries a POST. */
export function createOpenCodeClient(address:string,token:string,fetcher:Fetcher=fetch,digest:Digest=webDigest){
 const base=openCodeWorkerOrigin(address);
 if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(token))throw Error('Worker token required');
 async function requestJson(url:string,method:'GET'|'POST',limit:number,body?:string,signal?:AbortSignal){
  const response=await fetcher(url,{method,headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},body,redirect:'error',signal});
  if(response.redirected||response.url&&response.url!==url||!response.ok)throw Error('Worker request unavailable; verify status before retry');
  const len=response.headers.get('content-length');
  if(len!==null&&(!/^\d+$/.test(len)||Number(len)>limit))throw Error('Worker status too large');
  let raw:string;
  if(response.body&&typeof response.body.getReader==='function'){
   const reader=response.body.getReader();const parts:Uint8Array[]=[];let size=0;
   try{for(;;){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>limit){void reader.cancel().catch(()=>{});throw Error('Worker status too large');}parts.push(next.value);}}
   finally{reader.releaseLock();}
   const bytes=new Uint8Array(size);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}
   raw=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
  }else{
   if(len===null)throw Error('Worker response size unavailable');
   raw=await response.text();if(new TextEncoder().encode(raw).byteLength>limit)throw Error('Worker status too large');
  }
  return JSON.parse(raw) as unknown;
 }
 async function call(id:string,method:'GET'|'POST',body?:string,signal?:AbortSignal,review=false){
  if(!ID.test(id))throw Error('Invalid task ID');
  const url=base+'/v1/code/jobs'+(method==='GET'?'/'+id:'')+(review?'/result':'');
  return requestJson(url,method,review?32000:8192,body,signal);
 }
 return {
  async list(cursor:string|null=null,limit=10,signal?:AbortSignal){
   checkedPageParams(cursor,limit);
   const url=base+'/v1/code/jobs?limit='+limit+(cursor!==null?'&cursor='+encodeURIComponent(cursor):'');
   return parseOpenCodeQueuePage(await requestJson(url,'GET',8192,undefined,signal),cursor,limit);
  },
  async stage(task:OpenCodeTask,signal?:AbortSignal){
   const raw=JSON.stringify(task),checked=parseOpenCodeTask(raw),sha=await digest(raw);
   if(!/^[0-9a-f]{64}$/.test(sha))throw Error('Task digest unavailable');
   const out=parseOpenCodeReceipt(await call(checked.id,'POST',raw,signal),checked.id);
   if(out.sha256!==sha||out.project!==checked.project||out.model!==checked.model||out.mode!==checked.mode)throw Error('Worker status identity mismatch');
   return out;
  },
  async status(id:string,signal?:AbortSignal){return parseOpenCodeReceipt(await call(id,'GET',undefined,signal),id);},
  async result(expected:OpenCodeReceipt,signal?:AbortSignal){
   const r=parseOpenCodeReceipt(expected,expected.id);
   if(r.status!=='exited'&&r.status!=='failed')throw Error('Terminal receipt required');
   const result=parseOpenCodeResult(await call(r.id,'GET',undefined,signal,true),r);
   if(await digest(result.summary)!==result.summarySha256)throw Error('Review digest mismatch');
   return result;
  },
 };
}
