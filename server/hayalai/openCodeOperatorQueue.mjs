/** Local operator queue for the staged OpenCode bridge. No HTTP listener, no automatic approvals.
 * Run under the same dedicated unprivileged operator account and reviewed sandbox as the runner.
 */
import { createHash } from 'node:crypto';
import { constants, openSync, closeSync, fstatSync, readSync, realpathSync, statSync, lstatSync, opendirSync, writeFileSync } from 'node:fs';
import { isAbsolute, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOpenCodeTask } from '../../src/backend/ai/hayal/openCodeTask.ts';
import { parseOpenCodeReceipt } from '../../src/backend/ai/hayal/openCodeClient.ts';
import { runApprovedTask } from './openCodeRunner.mjs';

const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA=/^[0-9a-f]{64}$/;
const MAX_QUEUE=1000,MAX_PAGE=100,MAX_TASK=360000;
const digest=raw=>createHash('sha256').update(raw,'utf8').digest('hex');
const contained=(parent,path)=>parent===path||path.startsWith(parent.endsWith('/')?parent:parent+'/');
function directory(path){
 if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path||realpathSync(path)!==path||!statSync(path).isDirectory())throw Error('Invalid configured directory');
 return path;
}
function readText(file,max){
 // Do not follow symlinks or block on FIFOs. A trusted private operator directory is required.
 if(typeof constants.O_NOFOLLOW!=='number'||typeof constants.O_NONBLOCK!=='number')throw Error('Safe local file access unavailable');
 const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const s=fstatSync(fd);
  if(!s.isFile()||s.size>max)throw Error('Invalid local file');
  const bytes=Buffer.alloc(max+1);let used=0;
  while(used<bytes.length){const n=readSync(fd,bytes,used,bytes.length-used,null);if(!n)break;used+=n;}
  if(used>max||used!==s.size||fstatSync(fd).size!==s.size)throw Error('File changed or exceeds limit');
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,used));
 }finally{closeSync(fd);}
}
function exists(path){
 try{lstatSync(path);return true;}catch(e){if(e?.code==='ENOENT')return false;throw e;}
}
function metadata(task,raw){return {id:task.id,project:task.project,model:task.model,mode:task.mode,sha256:digest(raw)};}
function sameIdentity(meta,receipt){return Object.entries(meta).every(([k,v])=>receipt[k]===v);}
function queueIds(dir){
 // Use bounded traversal, including unrelated files, rather than an unbounded readdir.
 const stream=opendirSync(dir),ids=[];let count=0;
 try{
  for(let entry;(entry=stream.readSync())!==null;){
   if(++count>MAX_QUEUE)throw Error('Queue capacity exceeded; inspect directory locally');
   if(entry.name.endsWith('.json')&&ID.test(entry.name.slice(0,-5)))ids.push(entry.name.slice(0,-5));
  }
 }finally{stream.closeSync();}
 return ids.sort();
}
export function createOpenCodeOperatorQueue(config){
 if(process.getuid?.()===0)throw Error('Root execution forbidden');
 if(!config||!Array.isArray(config.projects)||!Array.isArray(config.models))throw Error('Project and model allowlists required');
 const incoming=directory(config.incomingDir),state=directory(config.stateDir);
 if(contained(incoming,state)||contained(state,incoming))throw Error('Invalid directory boundary');
 function readStaged(id){
  if(typeof id!=='string'||!ID.test(id))throw Error('Invalid task ID');
  const raw=readText(join(incoming,id+'.json'),MAX_TASK),task=parseOpenCodeTask(raw);
  if(task.id!==id)throw Error('Staged task identity mismatch');
  return {raw,task,meta:metadata(task,raw)};
 }
 function getStatus(meta){
  const file=join(state,meta.id+'.json');
  let data;
  try{data=JSON.parse(readText(file,8192));}
  catch(e){
   if(e?.code!=='ENOENT'||exists(file))throw Error('Receipt invalid');
   // An orphaned output, reviewed result or crash-final file means absence of a receipt
   // does not prove the task has never been attempted. Preserve files for manual review.
   if(['.jsonl','.json.final','.review.json'].some(suffix=>exists(join(state,meta.id+suffix))))throw Error('Orphaned job artifacts');
   return {...meta,status:'pending_approval',exitCode:null};
  }
  if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Receipt invalid');
  // The existing runner writes the initial six-field started marker before spawning.
  if(data.status==='started'&&Object.keys(data).length===6&&!Object.hasOwn(data,'exitCode'))data={...data,exitCode:null};
  const r=parseOpenCodeReceipt(data,meta.id);
  if(!sameIdentity(meta,r)||r.status==='pending_approval')throw Error('Receipt identity or state mismatch');
  return r;
 }
 function review(id){
  const {raw,task,meta}=readStaged(id);
  const allowed=config.projects.includes(task.project)&&config.models.includes(task.model);
  const receipt=getStatus(meta);
  return {raw,task,meta,receipt,allowed};
 }
 function list({limit=25,cursor=null}={}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>MAX_PAGE||cursor!==null&&(typeof cursor!=='string'||!ID.test(cursor)))throw Error('Invalid queue page');
  const ids=queueIds(incoming).filter(id=>cursor===null||id>cursor);
  const page=ids.slice(0,limit);
  const items=page.map(id=>{
   try{
    const r=review(id);
    return r.allowed?r.receipt:{...r.meta,status:'blocked',reason:'not_allowlisted'};
   }catch{return {id,status:'blocked',reason:'invalid_or_inconsistent'};}
  });
  return {items,nextCursor:ids.length>page.length?page.at(-1):null};
 }
 function receipt(id){
  const r=review(id);
  if(!r.allowed)throw Error('Task not allowlisted');
  return r.receipt;
 }
 function inspect(id){
  const r=review(id);
  // Showing a reviewed task is not an approval. Inspection intentionally reveals its prompt locally.
  return {task:r.task,sha256:r.meta.sha256,status:r.allowed?r.receipt.status:'blocked',allowed:r.allowed};
 }
 function run(id,approval,execute){
  if(typeof approval!=='string'||!SHA.test(approval))throw Error('Exact task approval required');
  const r=review(id);
  if(!r.allowed||r.receipt.status!=='pending_approval')throw Error('Task is not eligible for execution; inspect local receipt');
  if(r.meta.sha256!==approval)throw Error('Exact staged task approval required');
  const root=directory(config.workspaceRoot),project=directory(join(root,r.task.project));
  if(contained(project,incoming)||contained(incoming,project)||contained(project,state)||contained(state,project))throw Error('Invalid operator project boundary');
  // runApprovedTask uses its exclusive, durable state receipt to reject competing execution.
  // No automatic retry, cancellation, or receipt deletion is allowed.
  const result=runApprovedTask(r.raw,approval,config,execute);
  const after=review(id),verified=after.receipt;
  if(after.meta.sha256!==approval||JSON.stringify(verified)!==JSON.stringify(result))throw Error('Execution receipt readback mismatch; inspect local state without retry');
  return verified;
 }
 function reject(id,approval){
  if(typeof approval!=='string'||!SHA.test(approval))throw Error('Exact task approval required');
  const r=review(id);
  if(!r.allowed||r.receipt.status!=='pending_approval')throw Error('Only an eligible pending task can be rejected');
  if(r.meta.sha256!==approval)throw Error('Exact staged task approval required');
  const rejected={...r.meta,status:'rejected',exitCode:null};
  // The same exclusive durable receipt as runApprovedTask: only one can win.
  // Never remove the marker, including on readback failure; no process cancellation.
  try{writeFileSync(join(state,id+'.json'),JSON.stringify(rejected)+'\n',{flag:'wx',mode:0o600,flush:true});}
  catch(e){if(e?.code==='EEXIST')throw Error('Task already decided; inspect local receipt');throw e;}
  const after=review(id);
  if(!after.allowed||JSON.stringify(after.receipt)!==JSON.stringify(rejected))throw Error('Rejection receipt readback mismatch; inspect local state without retry');
  return after.receipt;
 }
 return {list,receipt,inspect,run,reject};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [action,configPath,value,approval,...rest]=process.argv.slice(2);
  if(rest.length||!configPath||!['list','inspect','run','reject'].includes(action))throw Error('Usage: list CONFIG [CURSOR] | inspect CONFIG ID | run CONFIG ID SHA256 | reject CONFIG ID SHA256');
  if(action==='list'&&approval||action==='inspect'&&(!value||approval)||(action==='run'||action==='reject')&&(!value||!approval))throw Error('Invalid command arguments');
  const q=createOpenCodeOperatorQueue(JSON.parse(readText(resolve(configPath),65536)));
  if(action==='list')console.log(JSON.stringify(q.list({cursor:value??null}),null,2));
  else if(action==='inspect')console.log(JSON.stringify(q.inspect(value),null,2));
  else if(action==='reject')console.log(JSON.stringify(q.reject(value,approval)));
  else{const r=q.run(value,approval);console.log(JSON.stringify(r));if(r.status!=='exited')process.exitCode=1;}
 }catch(error){console.error('OpenCode operator queue:',error instanceof Error?error.message:'Operation unavailable');process.exitCode=1;}
}
