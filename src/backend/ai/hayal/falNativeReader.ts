/** Explicit read-only patient of the owner-configured HTTPS fal proxy.
 * No provider key, submission, approval creation, automatic poll or paid-model fallback. */
import {checkStudioMp4} from './videoStudioPolicy.ts';
const ID=/^[A-Za-z0-9_.:-]{1,128}$/;
// Require an operator-generated high-entropy session token for the local account-derived file key.
const SESSION=/^[A-Za-z0-9_.:-]{32,512}$/;
const states=['submitting','accepted','uncertain','rejected','completed'] as const;
export type FalRemoteRow={taskId:string;state:typeof states[number];reservedCents:35;nextPollAt:number;outputAvailable:boolean};
export type FalConnection=Readonly<{origin:string;token:string}>;
type Fetcher=(url:string,init:RequestInit)=>Promise<Response>;
const fail=()=>Error('Remote video response unavailable or invalid');
export function falConnection(address:string,token:string):FalConnection{
 if(typeof address!=='string'||address.length>300||typeof token!=='string'||!SESSION.test(token))throw fail();
 const u=new URL(address);
 if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||u.pathname!=='/'||
  !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(u.hostname)||u.hostname.endsWith('.local')||u.hostname.endsWith('.localhost'))throw fail();
 return Object.freeze({origin:u.origin,token});
}
function row(value:unknown):FalRemoteRow{
 if(!value||typeof value!=='object'||Array.isArray(value))throw fail();
 const x=value as Record<string,unknown>;
 if(Object.keys(x).length!==5||typeof x.taskId!=='string'||!ID.test(x.taskId)||typeof x.state!=='string'||!states.includes(x.state as FalRemoteRow['state'])||x.reservedCents!==35||
  typeof x.nextPollAt!=='number'||!Number.isSafeInteger(x.nextPollAt)||x.nextPollAt<0||typeof x.outputAvailable!=='boolean'||(x.outputAvailable&&x.state!=='completed'))throw fail();
 return {taskId:x.taskId,state:x.state as FalRemoteRow['state'],reservedCents:35,nextPollAt:x.nextPollAt,outputAvailable:x.outputAvailable};
}
function maybeAbort(signal?:AbortSignal){if(signal?.aborted)throw fail();}
async function readBytes(response:Response,max:number,signal?:AbortSignal){
 const len=response.headers.get('content-length');
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>max))throw fail();
 if(!response.body||typeof response.body.getReader!=='function')throw fail();
 const reader=response.body.getReader();const parts:Uint8Array[]=[];let size=0;
 try{for(;;){maybeAbort(signal);const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>max){await reader.cancel();throw fail();}parts.push(next.value);}}
 finally{reader.releaseLock();}
 maybeAbort(signal);
 if(len!==null&&size!==Number(len))throw fail();
 const bytes=new Uint8Array(size);let pos=0;for(const part of parts){bytes.set(part,pos);pos+=part.byteLength;}return bytes;
}
export function makeFalReader(connection:FalConnection,fetcher:Fetcher){
 const {origin,token}=falConnection(connection.origin,connection.token);
 async function call(path:'history'|'poll'|'result',payload:Record<string,string>,signal?:AbortSignal){
  maybeAbort(signal);
  const url=origin+'/v1/video/'+path;
  const response=await fetcher(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:path==='result'?'video/mp4':'application/json'},body:JSON.stringify(payload),redirect:'error',signal});
  if(!response.ok||response.redirected||(response.url&&response.url!==url)){await response.body?.cancel();throw fail();}
  const type=(response.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
  if(type!==(path==='result'?'video/mp4':'application/json')){await response.body?.cancel();throw fail();}
  return readBytes(response,path==='result'?32*1024*1024:32768,signal);
 }
 const parse=(bytes:Uint8Array):unknown=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
 return {
  async history(cursor:string,signal?:AbortSignal){
   if(typeof cursor!=='string'||(cursor!==''&&!ID.test(cursor)))throw fail();
   const value=parse(await call('history',{cursor},signal));
   if(!value||typeof value!=='object'||Array.isArray(value))throw fail();
   const x=value as Record<string,unknown>;
   if(Object.keys(x).length!==2||!Array.isArray(x.tasks)||x.tasks.length>20||
    (x.nextCursor!==null&&(typeof x.nextCursor!=='string'||!ID.test(x.nextCursor)||x.nextCursor===cursor||x.tasks.length===0)))throw fail();
   const tasks=x.tasks.map(row);if(new Set(tasks.map(x=>x.taskId)).size!==tasks.length)throw fail();
   return {tasks,nextCursor:x.nextCursor as string|null};
  },
  async poll(expected:FalRemoteRow,signal?:AbortSignal){
   const prior=row(expected);if(prior.state!=='accepted'||prior.nextPollAt>Date.now())throw fail();
   const result=row(parse(await call('poll',{taskId:prior.taskId},signal)));
   if(result.taskId!==prior.taskId||!['accepted','completed'].includes(result.state))throw fail();return result;
  },
  async download(expected:FalRemoteRow,signal?:AbortSignal){
   const prior=row(expected);if(prior.state!=='completed'||!prior.outputAvailable||prior.nextPollAt>Date.now())throw fail();
   const bytes=await call('result',{taskId:prior.taskId},signal);
   if(!checkStudioMp4(bytes.length,bytes.subarray(0,16)))throw fail();return bytes;
  }
 };
}
/** Account-specific local random-looking name. Never interpolate a provider task or token in a path. */
export async function falOutputId(c:FalConnection,taskId:string,digest:(text:string)=>Promise<string>){
 const {origin,token}=falConnection(c.origin,c.token);if(!ID.test(taskId))throw fail();
 const hex=await digest(JSON.stringify(['hayalai-fal-local-v1',origin,token,taskId]));
 if(!/^[0-9a-f]{64}$/.test(hex))throw fail();
 return hex.slice(0,8)+'-'+hex.slice(8,12)+'-4'+hex.slice(13,16)+'-8'+hex.slice(17,20)+'-'+hex.slice(20,32);
}
