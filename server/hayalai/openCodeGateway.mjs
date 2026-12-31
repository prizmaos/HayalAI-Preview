/** Single-owner, loopback-only task staging + status server.
 * No agent execution or payment authorization through HTTP. Operator approval is separate.
 */
import {createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync,writeFileSync,statSync,realpathSync,readdirSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {Readable} from 'node:stream';
import {parseOpenCodeTask} from '../../src/backend/ai/hayal/openCodeTask.ts';
import {parseOpenCodeResult} from '../../src/backend/ai/hayal/openCodeResult.ts';
import {createOpenCodeOperatorQueue} from './openCodeOperatorQueue.mjs';

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const hash=s=>createHash('sha256').update(s).digest('hex');
const maxBody=360000;
function dir(p){
 if(typeof p!=='string'||!isAbsolute(p)||resolve(p)!==p||realpathSync(p)!==p||!statSync(p).isDirectory())throw Error('Invalid configured directory');
 return p;
}
function json(code,body){return new Response(JSON.stringify(body),{status:code,headers:{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'}});}
function safeRead(file,max){
 if(!statSync(file).isFile()||realpathSync(file)!==file||statSync(file).size>max)throw Error('Invalid file');
 return new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(file));
}
async function bodyText(r){
 const len=r.headers.get('content-length');
 if(len!==null&&(!/^\d+$/.test(len)||Number(len)>maxBody))throw Error('size');
 if(!r.body||r.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw Error('body');
 const reader=r.body.getReader();const parts=[];let n=0;
 try{while(true){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>maxBody){void reader.cancel().catch(()=>{});throw Error('size');}parts.push(Buffer.from(x.value));}}
 finally{reader.releaseLock();}
 return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts));
}
export function createOpenCodeGateway(config){
 const incoming=dir(config.incomingDir),state=dir(config.stateDir);
 if(incoming===state||incoming.startsWith(state+'/')||state.startsWith(incoming+'/')||
  typeof config.token!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(config.token)||
  !Array.isArray(config.projects)||!Array.isArray(config.models))throw Error('Invalid gateway config');
 const secret=Buffer.from(config.token);let requests=[];
 // Reuse the local queue's bounded safe traversal/receipt checks, exposing only metadata.
 const queue=createOpenCodeOperatorQueue(config);
 function status(id,raw){
  const receipt=queue.receipt(id);
  if(raw!==undefined&&receipt.sha256!==hash(raw))throw Error('Task changed during staging');
  return receipt;
 }
 return async r=>{
  const supplied=Buffer.from((r.headers.get('authorization')??'').replace(/^Bearer /,''));
  if(!r.headers.get('authorization')?.startsWith('Bearer ')||supplied.length!==secret.length||!timingSafeEqual(supplied,secret))return json(401,{error:'authentication'});
  const now=Date.now();requests=requests.filter(t=>now>=t&&now-t<60000);if(requests.length>=60)return json(429,{error:'rate limit'});requests.push(now);
  const u=new URL(r.url);if(u.hash)return json(404,{error:'route'});
  if(r.method==='GET'&&u.pathname==='/v1/code/jobs'){
   const names=[...u.searchParams.keys()];
   if(new Set(names).size!==names.length||names.some(name=>name!=='limit'&&name!=='cursor'))return json(400,{error:'invalid page'});
   const limit=u.searchParams.get('limit')??'10',cursor=u.searchParams.get('cursor');
   if(!/^(?:[1-9]|10)$/.test(limit)||cursor!==null&&!ID.test(cursor))return json(400,{error:'invalid page'});
   try{
    const page=queue.list({limit:Number(limit),cursor});
    return json(200,{items:page.items.map(item=>item.status==='blocked'?{id:item.id,status:'blocked'}:item),nextCursor:page.nextCursor});
   }catch{return json(409,{error:'queue unavailable'});}
  }
  if(u.search)return json(404,{error:'route'});
  if(r.method==='POST'&&u.pathname==='/v1/code/jobs'){
   let raw,task;
   try{raw=await bodyText(r);task=parseOpenCodeTask(raw);}catch(e){return json(e?.message==='size'?413:400,{error:'invalid task'});}
   if(!config.projects.includes(task.project)||!config.models.includes(task.model))return json(403,{error:'project or model'});
   const file=join(incoming,task.id+'.json');
   try{
    try{
     if(safeRead(file,maxBody)!==raw)return json(409,{error:'task identity conflict'});
     return json(200,status(task.id,raw));
    }catch(e){if(e?.code!=='ENOENT')throw e;}
    if(readdirSync(incoming).length>=1000)return json(429,{error:'queue capacity'});
    try{writeFileSync(file,raw,{flag:'wx',mode:0o600,flush:true});}
    catch(e){if(e?.code==='EEXIST')return json(409,{error:'check existing task'});throw e;}
    return json(201,status(task.id,raw));
   }catch{return json(409,{error:'staging unavailable'});}
  }
  const resultPath=/^\/v1\/code\/jobs\/([0-9a-f-]{36})\/result$/.exec(u.pathname);
  if(r.method==='GET'&&resultPath&&ID.test(resultPath[1])){
   const id=resultPath[1];
   try{
    const current=status(id);
    if(current.status!=='exited'&&current.status!=='failed')return json(404,{error:'review not available'});
    const result=parseOpenCodeResult(JSON.parse(safeRead(join(state,id+'.review.json'),32000)),current);
    if(hash(result.summary)!==result.summarySha256)throw Error('Review digest mismatch');
    return json(200,result);
   }catch(e){return json(e?.code==='ENOENT'?404:409,{error:'review unavailable'});}
  }
  const id=u.pathname.startsWith('/v1/code/jobs/')?u.pathname.slice('/v1/code/jobs/'.length):'';
  if(r.method==='GET'&&ID.test(id)){
   try{return json(200,status(id));}
   catch(e){return json(e?.code==='ENOENT'?404:409,{error:'status unavailable'});}
  }
  return json(404,{error:'route'});
 };
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.getuid?.()===0)throw Error('Root execution forbidden');
  if(process.argv.length!==3)throw Error('Usage: openCodeGateway.mjs LOCAL_CONFIG');
  const config=JSON.parse(safeRead(resolve(process.argv[2]),65536));
  const port=config.port??8789;
  if(!Number.isSafeInteger(port)||port<1024||port>65535)throw Error('Invalid port');
  // The token is supplied by the trusted host, not stored in source, config or logs.
  const handle=createOpenCodeGateway({...config,token:process.env.HAYALAI_CODE_GATEWAY_TOKEN});
  const server=createServer(async(req,res)=>{
   try{
    if(!req.url?.startsWith('/')||req.url.startsWith('//')){res.writeHead(400);res.end();return;}
    const method=req.method??'GET',headers=new Headers();
    for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);
    const r=new Request('http://127.0.0.1:'+port+req.url,{method,headers,...(method==='GET'||method==='HEAD'?{}:{body:Readable.toWeb(req),duplex:'half'})});
    const out=await handle(r);res.writeHead(out.status,Object.fromEntries(out.headers));res.end(await out.text());
   }catch{res.writeHead(400,{'cache-control':'no-store'});res.end();}
  });
  server.requestTimeout=10000;server.headersTimeout=5000;server.listen(port,'127.0.0.1');
 }catch(e){console.error('Gateway configuration unavailable');process.exitCode=1;}
}
