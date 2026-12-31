import type { PaidApproval, VideoRequest, VideoState, VideoCheckpoint } from './runwayVideo';
export const STUDIO_CREDITS=150;
export function buildVideoConsent(req:VideoRequest,confirmed:boolean,providerVerified:boolean,maxCredits:number):PaidApproval{
 if(!confirmed||!providerVerified||maxCredits!==STUDIO_CREDITS)throw new Error('Bu iş için 150 kredi onayı gerekli.');
 return {taskId:req.taskId,accountRef:req.accountRef,model:'seedance2_5',ratio:req.ratio,duration:req.duration,maxCredits,confirmed,providerBudgetVerified:providerVerified,approvedPrompt:req.promptText,expiresAt:Date.now()+600000};
}
export function resumeVideoState(state:VideoState):VideoState{return state==='submitting'?'uncertain':state;}
export function videoFileName(id:string){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))throw new Error('Geçersiz dosya kimliği.');
 return id+'.mp4';
}

/** A confirmation cannot outlive the current account/prompt or be used twice. */
export function createVideoConsentGate(){
 let current:{token:object;request:VideoRequest;expires:number}|null=null;
 return {
  begin(request:VideoRequest,now=Date.now()){if(current&&now<=current.expires)return null;const token={};current={token,request:{...request},expires:now+600000};return token;},
  invalidate(){current=null;},
  cancel(token:object|null){if(current?.token===token)current=null;},
  consume(token:object|null,latest:{accountRef?:string;promptText:string;verified:boolean},now=Date.now()){
   if(!current||current.token!==token)return false;const claim=current;current=null;
   return now<=claim.expires&&latest.verified&&latest.accountRef===claim.request.accountRef&&latest.promptText===claim.request.promptText;
  }
 };
}
export function validateVideoCheckpoint(value:unknown,id:string):value is VideoCheckpoint{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const s=value as VideoCheckpoint;
 const allowed=new Set(['taskId','accountRef','model','ratio','duration','state','reservedCredits','jobId','nextPollAt','failures','reason','resultRef','outputAvailable']);
 const opaque=/^[A-Za-z0-9_.:-]{1,128}$/;
 if(Object.keys(s).some(k=>!allowed.has(k))||s.taskId!==id||!opaque.test(id)||typeof s.accountRef!=='string'||!opaque.test(s.accountRef)||s.model!=='seedance2_5'||s.ratio!=='1280:720'||s.duration!==5||!['submitting','accepted','uncertain','rejected','failed','completed','downloaded'].includes(s.state)||s.reservedCredits!==150||!Number.isSafeInteger(s.nextPollAt)||s.nextPollAt<0||!Number.isSafeInteger(s.failures)||s.failures<0||s.failures>10)return false;
 if(['accepted','failed','completed','downloaded'].includes(s.state)&&(!s.jobId||!opaque.test(s.jobId)))return false;
 if(s.state==='downloaded'&&(!s.resultRef||!/^local:[A-Za-z0-9_.:-]{1,160}$/.test(s.resultRef)))return false;
 return true;
}
export function sameVideoBytes(a:Uint8Array,b:Uint8Array){
 return a.length===b.length&&a.every((value,index)=>value===b[index]);
}


/** Never use a stored URI directly. Only the exact downloaded UUID's local MP4 is admissible. */
export function localStudioVideoName(job:unknown):string|null{
 if(!job||typeof job!=='object')return null;
 const id=(job as {taskId?:unknown}).taskId;
 if(typeof id!=='string'||!validateVideoCheckpoint(job,id)||job.state!=='downloaded')return null;
 try{const name=videoFileName(id);return job.resultRef==='local:'+name?name:null;}catch{return null;}
}

/** Lightweight container sanity check, not codec validation or a complete integrity proof. */
export function checkStudioMp4(size:unknown,header:Uint8Array):boolean{
 if(typeof size!=='number'||!Number.isSafeInteger(size)||size<24||size>32*1024*1024||header.length<16)return false;
 if(String.fromCharCode(...header.subarray(4,8))!=='ftyp')return false;
 const view=new DataView(header.buffer,header.byteOffset,header.byteLength);
 const box=view.getUint32(0);
 // Standard ftyp box only; extended-size and zero-size ftyp are not produced by our supported profile.
 return box>=16&&box<=size-8;
}

export type StudioHistoryFilter='all'|'active'|'ready'|'attention';
export function selectStudioHistory(jobs:readonly VideoCheckpoint[],filter:StudioHistoryFilter,account:string|undefined,requestedPage:number){
 const counts={all:0,active:0,ready:0,attention:0};
 const matching:VideoCheckpoint[]=[];
 for(const job of jobs){
  if(account!==undefined&&job.accountRef!==account)continue;
  const category=job.state==='accepted'?'active':job.state==='downloaded'||job.state==='completed'&&job.outputAvailable===true?'ready':'attention';
  counts.all++;counts[category]++;
  if(filter==='all'||filter===category)matching.push(job);
 }
 const pageCount=Math.max(1,Math.ceil(matching.length/8));
 const page=Math.max(0,Math.min(pageCount-1,Number.isFinite(requestedPage)?Math.trunc(requestedPage):0));
 return {counts,total:matching.length,page,pageCount,rows:matching.slice(page*8,page*8+8)};
}

type StudioVideoFiles={
 stat:(name:string)=>Promise<number|null>;
 read:(name:string)=>Promise<Uint8Array>;
 removeStage:(name:string)=>Promise<void>;
 writeStage:(name:string,bytes:Uint8Array)=>Promise<void>;
 moveStage:(source:string,destination:string)=>Promise<void>;
};
/** Staging is awaited, exact bytes are rechecked, and a differing existing output is never erased. */
export async function persistStudioVideo(bytes:Uint8Array,id:string,files:StudioVideoFiles):Promise<string>{
 const name=videoFileName(id),stage=id+'.part',ref='local:'+name;
 if(!checkStudioMp4(bytes.length,bytes.subarray(0,16)))throw Error('Invalid MP4 container');
 const matches=async(n:string)=>await files.stat(n)===bytes.length&&sameVideoBytes(await files.read(n),bytes);
 if(await files.stat(name)!==null){
  if(await matches(name))return ref;
  throw Error('Existing local video differs; it was preserved.');
 }
 try{
  if(await files.stat(stage)!==null)await files.removeStage(stage);
  await files.writeStage(stage,bytes);
  if(!await matches(stage))throw Error('Incomplete staged video');
  // Never allow a race to overwrite an existing file.
  if(await files.stat(name)!==null){if(await matches(name))return ref;throw Error('Existing local video differs');}
  await files.moveStage(stage,name);
  if(!await matches(name))throw Error('Local video could not be verified');
  return ref;
 }finally{
  try{if(await files.stat(stage)!==null)await files.removeStage(stage);}catch{/* Keep original error; stage may be recovered on retry. */}
 }
}
