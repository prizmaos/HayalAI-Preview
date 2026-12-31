/** Node-only single-host SQLite persistence. Never import into Expo/mobile bundle.
 * Authentication, budget verification, approval UI, provider secrets and deployment remain external.
 * All writers must use the same private local database on one host. No network filesystem.
 * Task locks intentionally do not expire: a crash requires offline operator reconciliation,
 * not a repeated paid POST. No automatic lock recovery or approval issuance endpoint.
 */
import {DatabaseSync} from 'node:sqlite';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash,randomUUID} from 'node:crypto';
import {openSync,closeSync,lstatSync} from 'node:fs';
import {dirname,isAbsolute} from 'node:path';
import {FAL_MODEL} from '../../src/backend/ai/hayal/falVideoServer.ts';
const ID=/^[A-Za-z0-9_.:-]{1,128}$/;
const JOB=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROOT='https://queue.fal.run/fal-ai/kling-video/requests/';
const STATES=new Set(['submitting','accepted','uncertain','rejected','completed']);
const KEYS=new Set(['taskId','accountRef','model','state','reservedCents','jobId','statusUrl','resultUrl','nextPollAt','outputAvailable']);
const LIMITS=Object.freeze({submit:3,poll:40,result:8,history:20});
function id(x){return typeof x==='string'&&ID.test(x)}
function requestValid(r){return r&&id(r.taskId)&&id(r.accountRef)&&typeof r.prompt==='string'&&r.prompt.trim().length>0&&Buffer.byteLength(r.prompt,'utf8')<=2048}
function hash(prompt){return createHash('sha256').update(prompt,'utf8').digest('hex')}
function ensurePrivatePath(path){
 if(typeof path!=='string'||!isAbsolute(path))throw Error('Absolute private database path required');
 const parent=lstatSync(dirname(path));if(!parent.isDirectory()||parent.isSymbolicLink()||(parent.mode&0o077)!==0||parent.uid!==process.getuid?.())throw Error('Private owned database directory required');
 try{closeSync(openSync(path,'wx',0o600))}catch(e){if(e?.code!=='EEXIST')throw e}
 const s=lstatSync(path);if(!s.isFile()||s.isSymbolicLink()||(s.mode&0o077)!==0||s.uid!==process.getuid?.())throw Error('Database must be a private owned regular file');
}
function validCheckpoint(s){
 if(!s||Object.keys(s).some(k=>!KEYS.has(k))||!id(s.taskId)||!id(s.accountRef)||s.model!==FAL_MODEL||s.reservedCents!==35||!STATES.has(s.state)||!Number.isSafeInteger(s.nextPollAt)||s.nextPollAt<0)throw Error('Invalid checkpoint');
 const accepted=s.state==='accepted'||s.state==='completed';
 if(accepted){if(typeof s.jobId!=='string'||!JOB.test(s.jobId)||s.statusUrl!==ROOT+s.jobId+'/status'||s.resultUrl!==ROOT+s.jobId)throw Error('Invalid job locator');}
 else if(s.jobId!==undefined||s.statusUrl!==undefined||s.resultUrl!==undefined)throw Error('Unexpected provider locator');
 if(s.state==='completed'?s.outputAvailable!==true:s.outputAvailable!==undefined)throw Error('Invalid output state');
 return s;
}
function validateTransition(old,next){
 if(!old){if(next.state!=='submitting')throw Error('A new task must be claimed before submission');return;}
 if(old.accountRef!==next.accountRef||old.taskId!==next.taskId||old.model!==next.model||old.reservedCents!==next.reservedCents)throw Error('Task identity immutable');
 const allowed={submitting:['accepted','uncertain','rejected'],accepted:['accepted','completed'],uncertain:[],rejected:[],completed:['completed']};
 if(!allowed[old.state].includes(next.state))throw Error('Invalid state transition');
 if(old.jobId!==undefined&&(old.jobId!==next.jobId||old.statusUrl!==next.statusUrl||old.resultUrl!==next.resultUrl))throw Error('Provider job immutable');
 if(next.nextPollAt<old.nextPollAt)throw Error('Poll deadline cannot move backward');
}
export class FalDurableStore {
 #db;#scope=new AsyncLocalStorage();#closed=false;
 constructor(path){
  ensurePrivatePath(path);this.#db=new DatabaseSync(path);
  try{this.#db.exec(`PRAGMA busy_timeout=1500; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS task_locks(task_id TEXT PRIMARY KEY,owner_token TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS checkpoints(task_id TEXT PRIMARY KEY, checkpoint TEXT NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS approvals(approval_id TEXT PRIMARY KEY,account_ref TEXT NOT NULL,task_id TEXT NOT NULL,prompt_hash TEXT NOT NULL,expires_at INTEGER NOT NULL,consumed_at INTEGER) STRICT;
 CREATE TABLE IF NOT EXISTS action_limits(account_ref TEXT NOT NULL,action TEXT NOT NULL,window_start INTEGER NOT NULL,count INTEGER NOT NULL,PRIMARY KEY(account_ref,action)) STRICT;`)}catch(e){this.#db.close();throw e}
 }
 close(){if(!this.#closed){this.#db.close();this.#closed=true}}
 #transaction(fn){this.#db.exec('BEGIN IMMEDIATE');try{const x=fn();this.#db.exec('COMMIT');return x}catch(e){try{this.#db.exec('ROLLBACK')}catch{}throw e}}
 /** Only invoke from a trusted server approval process AFTER verifying identity, current price,
  * owner explicit consent and provider budget. Not a client route, no self-approval endpoint. */
 recordVerifiedApproval(approvalId,a){
  const now=Date.now();if(!id(approvalId)||!requestValid(a)||a.model!==FAL_MODEL||a.duration!==5||a.aspect!=='16:9'||a.audio!==false||a.maxCents!==35||a.confirmed!==true||a.providerBudgetVerified!==true||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=now||a.expiresAt>now+600000)throw Error('Exact verified approval required');
  this.#db.prepare('INSERT INTO approvals(approval_id,account_ref,task_id,prompt_hash,expires_at) VALUES (?,?,?,?,?)').run(approvalId,a.accountRef,a.taskId,hash(a.prompt),a.expiresAt);
 }
 async consumeApproval(account,approvalId,req){
  if(!id(account)||!id(approvalId)||!requestValid(req)||account!==req.accountRef)return null;
  const now=Date.now();return this.#transaction(()=>{
   const row=this.#db.prepare('UPDATE approvals SET consumed_at=? WHERE approval_id=? AND account_ref=? AND task_id=? AND prompt_hash=? AND consumed_at IS NULL AND expires_at>=? AND expires_at<=? RETURNING expires_at').get(now,approvalId,account,req.taskId,hash(req.prompt),now,now+600000);
   return row?{taskId:req.taskId,accountRef:account,prompt:req.prompt,model:FAL_MODEL,duration:5,aspect:'16:9',audio:false,maxCents:35,confirmed:true,providerBudgetVerified:true,expiresAt:row.expires_at}:null;
  });
 }
 async allow(account,action){
  if(!id(account)||!Object.hasOwn(LIMITS,action))return false;
  const now=Date.now();return this.#transaction(()=>{
   const row=this.#db.prepare('SELECT window_start,count FROM action_limits WHERE account_ref=? AND action=?').get(account,action);
   if(row&&now<row.window_start)return false;
   if(!row||now-row.window_start>=60000){this.#db.prepare('INSERT INTO action_limits VALUES (?,?,?,1) ON CONFLICT(account_ref,action) DO UPDATE SET window_start=excluded.window_start,count=1').run(account,action,now);return true}
   if(row.count>=LIMITS[action])return false;
   this.#db.prepare('UPDATE action_limits SET count=count+1 WHERE account_ref=? AND action=?').run(account,action);return true;
  });
 }
 /** Account-scoped read-only history; never talks to the model or discloses a provider locator. */
 async listTasks(account,cursor='',limit=20){
  if(!id(account)||(cursor!==''&&!id(cursor))||!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error('Invalid history cursor');
  const rows=this.#db.prepare("SELECT task_id,checkpoint FROM checkpoints WHERE json_extract(checkpoint,'$.accountRef')=? AND task_id>? ORDER BY task_id LIMIT ?").all(account,cursor,limit+1);
  const tasks=rows.slice(0,limit).map(row=>{const s=validCheckpoint(JSON.parse(row.checkpoint));if(s.accountRef!==account||s.taskId!==row.task_id)throw Error('Stored identity mismatch');return {taskId:s.taskId,state:s.state,reservedCents:s.reservedCents,nextPollAt:s.nextPollAt,outputAvailable:s.outputAvailable===true}});
  return {tasks,nextCursor:rows.length>limit?tasks.at(-1).taskId:null};
 }
 async withTask(taskId,fn){
  if(!id(taskId)||typeof fn!=='function')throw Error('Invalid task');
  const token=randomUUID();const inserted=this.#db.prepare('INSERT OR IGNORE INTO task_locks VALUES (?,?)').run(taskId,token);
  if(inserted.changes!==1)throw Error('Task busy or recovery required');
  const context={taskId,token,active:true};
  try{return await this.#scope.run(context,fn)}finally{context.active=false;this.#db.prepare('DELETE FROM task_locks WHERE task_id=? AND owner_token=?').run(taskId,token)}
 }
 #check(taskId){
  const x=this.#scope.getStore();if(!x?.active||x.taskId!==taskId||!this.#db.prepare('SELECT 1 FROM task_locks WHERE task_id=? AND owner_token=?').get(taskId,x.token))throw Error('Task lock required');
 }
 async read(taskId){this.#check(taskId);const row=this.#db.prepare('SELECT checkpoint FROM checkpoints WHERE task_id=?').get(taskId);if(!row)return undefined;const s=validCheckpoint(JSON.parse(row.checkpoint));if(s.taskId!==taskId)throw Error('Stored identity mismatch');return s}
 async write(s){
  validCheckpoint(s);this.#transaction(()=>{this.#check(s.taskId);const row=this.#db.prepare('SELECT checkpoint FROM checkpoints WHERE task_id=?').get(s.taskId);validateTransition(row?validCheckpoint(JSON.parse(row.checkpoint)):undefined,s);this.#db.prepare('INSERT INTO checkpoints VALUES (?,?) ON CONFLICT(task_id) DO UPDATE SET checkpoint=excluded.checkpoint').run(s.taskId,JSON.stringify(s));});
 }
}
