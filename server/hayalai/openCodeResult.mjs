/** Local operator tool; never publishes raw worker stdout or source diffs.
 * Review summary bytes manually and approve BOTH exact hashes. No model or network calls.
 */
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,statSync,realpathSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseOpenCodeTask} from '../../src/backend/ai/hayal/openCodeTask.ts';
import {parseOpenCodeReceipt} from '../../src/backend/ai/hayal/openCodeClient.ts';
import {makeOpenCodeResult,validateOpenCodeSummary} from '../../src/backend/ai/hayal/openCodeResult.ts';
const hash=text=>createHash('sha256').update(text,'utf8').digest('hex');
function directory(path){
 if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path||realpathSync(path)!==path||!statSync(path).isDirectory())throw Error('Invalid configured directory');
 return path;
}
function readText(path,max){
 if(!statSync(path).isFile()||realpathSync(path)!==path||statSync(path).size>max)throw Error('Invalid local file');
 return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(readFileSync(path));
}
export function publishOpenCodeResult(raw,taskSha,summary,summarySha,config){
 if(process.getuid?.()===0)throw Error('Root execution forbidden');
 const task=parseOpenCodeTask(raw),clean=validateOpenCodeSummary(summary);
 if(hash(raw)!==taskSha||hash(clean)!==summarySha)throw Error('Exact task and reviewed summary approvals required');
 if(!config||!Array.isArray(config.projects)||!config.projects.includes(task.project)||!Array.isArray(config.models)||!config.models.includes(task.model))throw Error('Project or model not operator-approved');
 const incoming=directory(config.incomingDir),state=directory(config.stateDir);
 if(incoming===state||incoming.startsWith(state+'/')||state.startsWith(incoming+'/'))throw Error('Invalid directory boundary');
 if(readText(join(incoming,task.id+'.json'),360000)!==raw)throw Error('Staged task mismatch');
 const r=parseOpenCodeReceipt(JSON.parse(readText(join(state,task.id+'.json'),8192)),task.id);
 if(r.sha256!==taskSha||r.project!==task.project||r.model!==task.model||r.mode!==task.mode)throw Error('Receipt mismatch');
 const result=makeOpenCodeResult(r,clean,summarySha);
 try{writeFileSync(join(state,task.id+'.review.json'),JSON.stringify(result)+'\n',{flag:'wx',mode:0o600,flush:true});}
 catch(e){if(e?.code==='EEXIST')throw Error('Reviewed result already published');throw e;}
 return result;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [action,job,summaryFile,configFile,taskSha,summarySha,...rest]=process.argv.slice(2);
  if(rest.length||!job||!summaryFile||!['inspect','publish'].includes(action))throw Error('Usage: inspect JOB SUMMARY or publish JOB SUMMARY CONFIG TASK_SHA256 SUMMARY_SHA256');
  const raw=readText(resolve(job),360000),task=parseOpenCodeTask(raw),summary=validateOpenCodeSummary(readText(resolve(summaryFile),16000));
  if(action==='inspect'){
   if(configFile||taskSha||summarySha)throw Error('Unexpected arguments');
   console.log(JSON.stringify({id:task.id,project:task.project,model:task.model,taskSha256:hash(raw),summary,summarySha256:hash(summary)},null,2));
  }else{
   if(!configFile||!taskSha||!summarySha)throw Error('Configuration and both exact approvals required');
   const r=publishOpenCodeResult(raw,taskSha,summary,summarySha,JSON.parse(readText(resolve(configFile),65536)));
   console.log(JSON.stringify({id:r.receipt.id,summarySha256:r.summarySha256,published:true}));
  }
 }catch(e){console.error('Review result:',e instanceof Error?e.message:'Operation failed');process.exitCode=1;}
}
