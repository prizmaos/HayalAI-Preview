import {openCodeWorkerOrigin,parseOpenCodeReceipt,type OpenCodeReceipt} from './openCodeClient.ts';
import {parseOpenCodeTask,type OpenCodeTask} from './openCodeTask.ts';
export type OpenCodeHistoryRow=Omit<OpenCodeReceipt,'status'>&{status:OpenCodeReceipt['status']|'unconfirmed';updatedAt:number};
type Storage={get:(key:string)=>string|undefined;set:(key:string,value:string)=>void};
const HEX=/^[a-f0-9]{64}$/;
const MAX_ROWS=128;
const key=(scope:string)=>{if(!HEX.test(scope))throw Error('Invalid worker scope');return 'jobs-v1:'+scope;};
export async function deriveOpenCodeScope(address:string,token:string,digest:(raw:string)=>Promise<string>){
 const origin=openCodeWorkerOrigin(address);
 if(typeof token!=='string'||!/^[A-Za-z0-9_-]{43,128}$/.test(token))throw Error('Worker token required');
 const value=await digest(JSON.stringify(['hayalai-opencode-history-v1',origin,token]));
 if(!HEX.test(value))throw Error('Invalid scope digest');return value;
}
function time(value:number){if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid time');return value;}
function validate(data:unknown):OpenCodeHistoryRow{
 if(!data||typeof data!=='object'||Array.isArray(data))throw Error('Invalid history');
 const x=data as Record<string,unknown>;
 if(Object.keys(x).length!==8||typeof x.id!=='string'||typeof x.updatedAt!=='number')throw Error('Invalid history');
 const {updatedAt,status,...rest}=x;
 const r=parseOpenCodeReceipt({...rest,status:status==='unconfirmed'?'pending_approval':status},x.id);
 return {...r,status:status==='unconfirmed'?'unconfirmed':r.status,updatedAt:time(updatedAt)};
}
function allowed(before:OpenCodeHistoryRow['status'],after:OpenCodeReceipt['status']){
 if(before===after)return true;
 if(before==='unconfirmed'||before==='pending_approval')return true;
 if(before==='started')return after==='exited'||after==='failed'||after==='unknown';
 if(before==='unknown')return after==='exited'||after==='failed';
 return false;
}
export function makeOpenCodeHistory(storage:Storage){
 function list(scope:string){
  const raw=storage.get(key(scope));if(raw===undefined)return [];
  if(raw.length>131072)throw Error('History too large');
  const data:unknown=JSON.parse(raw);
  if(!Array.isArray(data)||data.length>MAX_ROWS)throw Error('Invalid history');
  const rows=data.map(validate);
  if(new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('Duplicate job');
  return rows;
 }
 function save(scope:string,rows:OpenCodeHistoryRow[]){
  if(rows.length>MAX_ROWS)throw Error('History full; preserve unresolved jobs');
  const serialized=JSON.stringify(rows.map(validate));
  if(serialized.length>131072)throw Error('History too large');
  storage.set(key(scope),serialized);
  if(storage.get(key(scope))!==serialized)throw Error('Job persistence not confirmed');
 }
 function replace(scope:string,rows:OpenCodeHistoryRow[],row:OpenCodeHistoryRow){
  save(scope,[row,...rows.filter(x=>x.id!==row.id)]);
  return row;
 }
 return {
  list,
  prepare(scope:string,task:OpenCodeTask,sha256:string,now:number){
   const checked=parseOpenCodeTask(JSON.stringify(task)),rows=list(scope);
   if(rows.some(x=>x.id===checked.id))throw Error('Job already prepared; check status');
   const {id,project,model,mode}=checked;
   return replace(scope,rows,validate({id,project,model,mode,sha256,status:'unconfirmed',exitCode:null,updatedAt:time(now)}));
  },
  reconcile(scope:string,value:OpenCodeReceipt,now:number){
   const r=parseOpenCodeReceipt(value,value.id),rows=list(scope),old=rows.find(x=>x.id===r.id);
   if(old&&(old.sha256!==r.sha256||old.project!==r.project||old.model!==r.model||old.mode!==r.mode||!allowed(old.status,r.status)||(old.status===r.status&&old.exitCode!==r.exitCode)))throw Error('Worker receipt conflicts with saved job');
   return replace(scope,rows,{...r,updatedAt:Math.max(old?.updatedAt??0,time(now))});
  },
 };
}
