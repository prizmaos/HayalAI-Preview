/** Operator-side bridge. Run only under a dedicated unprivileged sandbox with reviewed OpenCode config.
 * No network listener, automatic spend authorization, credential transfer, or shell interpolation.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, statSync, writeFileSync, renameSync, readFileSync } from 'node:fs';
import { isAbsolute, join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseOpenCodeTask } from '../../src/backend/ai/hayal/openCodeTask.ts';

const digest=raw=>createHash('sha256').update(raw,'utf8').digest('hex');
function canonicalDirectory(p){
 if(typeof p!=='string'||!isAbsolute(p)||resolve(p)!==p||realpathSync(p)!==p||!statSync(p).isDirectory())throw new Error('Configured directory is invalid or a symlink');
 return p;
}
export function runApprovedTask(raw,approval,config,execute=spawnSync){
 const task=parseOpenCodeTask(raw);
 if(approval!==digest(raw))throw new Error('Exact task approval required');
 if(process.getuid?.()===0)throw new Error('Root execution forbidden');
 if(!config||typeof config.binary!=='string'||!isAbsolute(config.binary)||resolve(config.binary)!==config.binary||
   !Array.isArray(config.models)||!config.models.includes(task.model)||!Array.isArray(config.projects)||!config.projects.includes(task.project))
  throw new Error('Project or model not operator-approved');
 const root=canonicalDirectory(config.workspaceRoot),project=canonicalDirectory(join(root,task.project)),state=canonicalDirectory(config.stateDir);
 if(dirname(project)!==root||state===project||state.startsWith(project+'/'))throw new Error('Invalid state or project boundary');
 const timeout=config.timeoutMs;
 if(!Number.isSafeInteger(timeout)||timeout<1000||timeout>30*60*1000)throw new Error('Invalid timeout');
 const receiptPath=join(state,task.id+'.json'),outputPath=join(state,task.id+'.jsonl');
 const identity={id:task.id,project:task.project,model:task.model,mode:task.mode,sha256:approval};
 // The exclusive marker is durable before the external process is started. Never clear it on error.
 try{writeFileSync(receiptPath,JSON.stringify({...identity,status:'started'})+'\n',{flag:'wx',mode:0o600,flush:true});}
 catch(error){if(error?.code==='EEXIST')throw new Error('Task already started; inspect existing receipt');throw error;}
 let result;
 const args=['run','--standalone','--format','json','--model',task.model,'--agent',task.mode==='review'?'plan':'build',
  'HayalAI authorized task. Work only in the approved disposable checkout. Never expose credentials, publish or push changes. '+(task.mode==='review'?'Read and report; do not edit. ':'Make source changes only within this checkout. ')+'\n\n'+task.prompt];
 try{result=execute(config.binary,args,{cwd:project,shell:false,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout,maxBuffer:2*1024*1024,killSignal:'SIGTERM'});}
 catch{result={status:null,error:true};}
 const status=result?.error||!Number.isInteger(result?.status)?'unknown':result.status===0?'exited':'failed';
 let receipt={...identity,status,exitCode:status==='unknown'?null:result.status};
 try{
  if(typeof result?.stdout==='string'&&Buffer.byteLength(result.stdout)<=2*1024*1024)
   writeFileSync(outputPath,result.stdout,{flag:'wx',mode:0o600,flush:true});
 }catch{receipt={...receipt,status:'unknown',exitCode:null};}
 // A previously started or unknown task must not be repeated automatically.
 const temporary=receiptPath+'.final';
 writeFileSync(temporary,JSON.stringify(receipt)+'\n',{flag:'wx',mode:0o600,flush:true});renameSync(temporary,receiptPath);
 return receipt;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [action,job,configPath,approval,...rest]=process.argv.slice(2);
  if(rest.length||!job||!['inspect','run'].includes(action))throw new Error('Usage: inspect JOB or run JOB CONFIG SHA256');
  if(statSync(job).size>360000)throw new Error('Task file too large');
  const raw=readFileSync(job,'utf8');const task=parseOpenCodeTask(raw);
  if(action==='inspect'){
   if(configPath||approval)throw new Error('Unexpected arguments');
   console.log(JSON.stringify({task,sha256:digest(raw)},null,2));
  }else{
   if(!configPath||!approval||statSync(configPath).size>65536)throw new Error('Configuration and exact digest required');
   const receipt=runApprovedTask(raw,approval,JSON.parse(readFileSync(configPath,'utf8')));
   console.log(JSON.stringify(receipt));if(receipt.status!=='exited')process.exitCode=1;
  }
 }catch(error){console.error('OpenCode bridge:',error instanceof Error?error.message:'Operation failed');process.exitCode=1;}
}
