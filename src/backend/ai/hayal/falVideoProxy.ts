/** Server-only route contract. No automatically mounted handler, authentication or storage implementation. */
import type {FalCheckpoint,FalConsent,FalRequest,FalVideoController} from './falVideoServer';
type Principal={accountRef:string};
type Action='submit'|'poll'|'result'|'history';
type PublicState=Pick<FalCheckpoint,'taskId'|'state'|'reservedCents'|'nextPollAt'> & {outputAvailable:boolean};
export type FalProxyDeps={
 /** Validate opaque session against owner-issued authorization, do not trust payload claims. */
 authenticate:(session:string)=>Promise<Principal|null>;
 /** Distributed limit per authenticated account and operation; fail closed. */
 allow:(account:string,operation:Action)=>Promise<boolean>;
 /** Atomically consume a verified, exact job approval bound to authenticated account, task and prompt. */
 consumeApproval:(account:string,approvalId:string,request:FalRequest)=>Promise<FalConsent|null>;
 /** Read only account-scoped metadata, with no provider locator. */
 listTasks?:(account:string,cursor:string,limit:number)=>Promise<{tasks:PublicState[];nextCursor:string|null}>;
 controller:Pick<FalVideoController,'submit'|'poll'|'download'>;
};
const ID=/^[A-Za-z0-9_.:-]{1,128}$/;
const SESSION=/^[A-Za-z0-9_.:-]{8,512}$/;
const BASE_HEADERS={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
function json(status:number,body:unknown){return new Response(JSON.stringify(body),{status,headers:{...BASE_HEADERS,'Content-Type':'application/json'}})}
function publicState(s:FalCheckpoint){return {taskId:s.taskId,state:s.state,reservedCents:s.reservedCents,nextPollAt:s.nextPollAt,outputAvailable:s.outputAvailable===true}}
async function readBody(r:Request):Promise<Record<string,unknown>>{
 const max=4096;const len=r.headers.get('content-length');if(len!==null&&(!/^\d+$/.test(len)||Number(len)>max))throw Error('size');
 if(r.headers.get('content-type')?.split(';')[0].trim()!=='application/json'||!r.body)throw Error('body');
 const rd=r.body.getReader();let bytes=0,parts:Uint8Array[]=[];try{while(true){const v=await rd.read();if(v.done)break;bytes+=v.value.length;if(bytes>max){await rd.cancel();throw Error('size')}parts.push(v.value)}}finally{rd.releaseLock()}
 const out=new Uint8Array(bytes);let off=0;for(const p of parts){out.set(p,off);off+=p.length}
 const a=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(out));if(!a||typeof a!=='object'||Array.isArray(a))throw Error('body');return a;
}
function exact(x:Record<string,unknown>,keys:string[]){return Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k)&&typeof x[k]==='string')}
export function makeFalProxy(d:FalProxyDeps){
 return async (request:Request):Promise<Response>=>{
  if(request.method!=='POST')return json(405,{error:'method'});
  const url=new URL(request.url),action:Action|undefined=url.pathname==='/v1/video/submit'?'submit':url.pathname==='/v1/video/poll'?'poll':url.pathname==='/v1/video/result'?'result':url.pathname==='/v1/video/history'?'history':undefined;
  if(!action||url.search||url.hash)return json(404,{error:'route'});
  const auth=request.headers.get('authorization')??'',session=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!SESSION.test(session))return json(401,{error:'authentication'});
  try{
   const principal=await d.authenticate(session);if(!principal||!ID.test(principal.accountRef))return json(401,{error:'authentication'});
   const account=principal.accountRef;if(!await d.allow(account,action))return json(429,{error:'proxy rate limit'});
   let body:Record<string,unknown>;try{body=await readBody(request)}catch(e){return json(e instanceof Error&&e.message==='size'?413:400,{error:'invalid body'})}
   if(action==='history'){
    if(!exact(body,['cursor'])||(body.cursor!==''&&!ID.test(body.cursor as string)))return json(400,{error:'invalid fields'});
    if(!d.listTasks)return json(409,{error:'history unavailable'});
    const page=await d.listTasks(account,body.cursor as string,20);
    // Re-project even trusted storage responses rather than serializing arbitrary stored fields.
    if(!page||!Array.isArray(page.tasks)||page.tasks.length>20||(page.nextCursor!==null&&!ID.test(page.nextCursor)))throw Error('invalid history');
    return json(200,{tasks:page.tasks.map(s=>({taskId:s.taskId,state:s.state,reservedCents:s.reservedCents,nextPollAt:s.nextPollAt,outputAvailable:s.outputAvailable===true})),nextCursor:page.nextCursor});
   }
   if(!exact(body,action==='submit'?['taskId','prompt','approvalId']:['taskId'])||!ID.test(body.taskId as string))return json(400,{error:'invalid fields'});
   const id=body.taskId as string;
   if(action==='submit'){
    const approvalId=body.approvalId as string,prompt=body.prompt as string;
    if(!ID.test(approvalId)||!prompt.trim()||new TextEncoder().encode(prompt).length>2048)return json(400,{error:'invalid request'});
    const req={taskId:id,accountRef:account,prompt};
    const approval=await d.consumeApproval(account,approvalId,req);if(!approval)return json(409,{error:'new exact approval required'});
    return json(200,publicState(await d.controller.submit(req,approval)));
   }
   if(action==='poll')return json(200,publicState(await d.controller.poll(id,account)));
   const bytes=await d.controller.download(id,account);
   if(bytes.byteLength>32*1024*1024)return json(502,{error:'result unavailable'});
   return new Response(new Uint8Array(bytes),{headers:{...BASE_HEADERS,'Content-Type':'video/mp4'}});
  }catch{return json(409,{error:'request unavailable'})}
 };
}
