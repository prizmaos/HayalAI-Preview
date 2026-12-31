/** Read-only, exact text intake for Code Studio, not the lossy/truncating document viewer. */
export const CODE_TEXT_MAX_BYTES = 800_000;
const MAX_CHARS=200_000;
const MAX_READ=65_536;
type CodeReadHandle={readBytes(count:number):Promise<Uint8Array>;close():void};
type CodeReadResult = {ok:true;text:string}|{ok:false;reason:'too_large'|'unreadable'|'invalid_text'|'stale'};

export async function readCodeText(open:()=>CodeReadHandle,expectedSize:number|undefined,signal:AbortSignal):Promise<CodeReadResult>{
 if(signal.aborted)return {ok:false,reason:'stale'};
 if(expectedSize!==undefined){
  if(!Number.isSafeInteger(expectedSize)||expectedSize<0)return {ok:false,reason:'unreadable'};
  if(expectedSize>CODE_TEXT_MAX_BYTES)return {ok:false,reason:'too_large'};
 }
 let handle:CodeReadHandle|undefined;
 try{
  handle=open();
  const bytes=new Uint8Array(CODE_TEXT_MAX_BYTES+1);
  let offset=0;
  // Bound even unexpectedly short native reads; never accept an incomplete read as complete.
  for(let attempt=0;attempt<128;attempt++){
   if(signal.aborted)return {ok:false,reason:'stale'};
   const count=Math.min(MAX_READ,bytes.length-offset);
   const chunk=await handle.readBytes(count);
   if(signal.aborted)return {ok:false,reason:'stale'};
   if(!(chunk instanceof Uint8Array)||chunk.length>count)return {ok:false,reason:'unreadable'};
   if(!chunk.length){
    if(expectedSize!==undefined&&expectedSize!==offset)return {ok:false,reason:'unreadable'};
    let text:string;
    // Preserve a BOM, if one exists, and reject malformed UTF-8 instead of substituting characters.
    try{text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes.subarray(0,offset));}
    catch{return {ok:false,reason:'invalid_text'};}
    if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))return {ok:false,reason:'invalid_text'};
    if(text.length>MAX_CHARS)return {ok:false,reason:'too_large'};
    return {ok:true,text};
   }
   bytes.set(chunk,offset);offset+=chunk.length;
   if(offset>CODE_TEXT_MAX_BYTES)return {ok:false,reason:'too_large'};
  }
  return {ok:false,reason:'unreadable'};
 }catch{
  return {ok:false,reason:signal.aborted?'stale':'unreadable'};
 }finally{
  // Read-only descriptor closure is unconditional; no source file is deleted or written.
  try{handle?.close();}catch{/* Native descriptor cleanup must not reveal its path. */}
 }
}

type CodeImportScope={owner:AbortController|null;revision:number;path:string|null};
/** Every picker action belongs to the route session, exact revision and selected file. */
export function canCommitCodeImport(snapshot:CodeImportScope,current:CodeImportScope):boolean{
 return snapshot.owner!==null&&!snapshot.owner.signal.aborted&&snapshot.owner===current.owner&&
  snapshot.revision===current.revision&&snapshot.path===current.path;
}
