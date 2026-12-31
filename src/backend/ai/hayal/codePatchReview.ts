/** Local read-only review for ordinary Git unified text diffs; never applies or executes patches. */
type FileReview = {path:string;kind:'modify'|'add'|'delete';added:number;removed:number;hunks:number};
export type PatchReview = {ok:true; files:FileReview[];added:number;removed:number;restricted:boolean;text:string} |
 {ok:false;error:string};
const MAX=200_000;
const validPath=(p:string)=>p.length<=240&&/^[A-Za-z0-9_.\-/]+$/.test(p)&&!p.startsWith('/')&&
 !p.split('/').some(x=>!x||x==='.'||x==='..'||x.toLowerCase()==='.git');
const sensitivePath=(p:string)=>p.toLowerCase().split('/').some(x=>
 /^\.env(?:\.|$)/.test(x)||/^(?:id_rsa|id_ed25519|key\.properties|credentials(?:\.json)?|secrets?(?:\.|$))$/.test(x)||
 /\.(?:pem|key|p12|pfx|jks|keystore)$/.test(x));
const sensitiveText=/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization)\s*[:=]\s*["']?[^\s"']{4,}|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,})\b)/i;
type PatchLine = { kind: ' '|'+'|'-'; text: string; newline: boolean };
type PatchHunk = { oldStart:number; oldCount:number; newStart:number; newCount:number; lines:PatchLine[] };
export function inspectCodePatch(text:string):PatchReview {
 return parseCodePatch(text);
}
function parseCodePatch(text:string, collect?:Map<string,PatchHunk[]>):PatchReview{
 const fail=():PatchReview=>({ok:false,error:'Yalnız geçerli, sınırlı Git metin farkı desteklenir. İkili dosya, yeniden adlandırma, izin değişimi ve geçersiz yollar reddedilir.'});
 if(typeof text!=='string'||!text.trim()||text.length>MAX||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))return fail();
 const normalized=text.replace(/\r\n/g,'\n');if(normalized.includes('\r'))return fail();
 const lines=normalized.split('\n');if(lines.at(-1)==='')lines.pop();
 if(lines.length>8000)return fail();
 const files:FileReview[]=[];const paths=new Set<string>();let i=0,restricted=false;
 while(i<lines.length){
  const header=/^diff --git a\/(\S+) b\/(\S+)$/.exec(lines[i++]);
  if(!header||header[1]!==header[2]||!validPath(header[1])||paths.has(header[1])||files.length>=100)return fail();
  const path=header[1];paths.add(path);restricted ||= sensitivePath(path);
  let mode:'add'|'delete'|undefined;
  if(lines[i]==='new file mode 100644'){mode='add';i++;}
  else if(lines[i]==='deleted file mode 100644'){mode='delete';i++;}
  if(/^index [0-9a-f]{4,64}\.\.[0-9a-f]{4,64}(?: 100644)?$/.test(lines[i]??''))i++;
  const before=lines[i++],after=lines[i++];
  const kind=before==='--- /dev/null'&&after==='+++ b/'+path?'add':before==='--- a/'+path&&after==='+++ /dev/null'?'delete':
      before==='--- a/'+path&&after==='+++ b/'+path?'modify':null;
  if(!kind||mode&&mode!==kind||kind!=='modify'&&mode!==kind)return fail();
  const review:FileReview={path,kind,added:0,removed:0,hunks:0};
  let lastOldEnd=-1,lastNewEnd=-1;
  const hunks:PatchHunk[]=[];
  while(i<lines.length&&!lines[i].startsWith('diff --git ')){
   const h=/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(lines[i++]);
   if(!h)return fail();
   const [oldStart,oldCount,newStart,newCount]=[Number(h[1]),Number(h[2]??1),Number(h[3]),Number(h[4]??1)];
   if([oldStart,oldCount,newStart,newCount].some(n=>!Number.isSafeInteger(n)||n<0||n>10_000_000)||
     oldCount+newCount===0||oldStart===0&&oldCount>0||newStart===0&&newCount>0||
     oldStart<lastOldEnd||newStart<lastNewEnd||
     (kind==='add'&&oldCount!==0)||(kind==='delete'&&newCount!==0))return fail();
   lastOldEnd=oldStart+Math.max(oldCount,1);lastNewEnd=newStart+Math.max(newCount,1);
   let oldSeen=0,newSeen=0,lastBody=false;
   const body:PatchLine[]=[];
   while(i<lines.length&&!lines[i].startsWith('@@ ')&&!lines[i].startsWith('diff --git ')){
    const line=lines[i++];
    if(line==='\\ No newline at end of file'){if(!lastBody)return fail();if(collect)body[body.length-1].newline=false;lastBody=false;continue;}
    lastBody=true;restricted ||= sensitiveText.test(line);
    if(line.startsWith(' ')){oldSeen++;newSeen++;}
    else if(line.startsWith('+')){newSeen++;review.added++;}
    else if(line.startsWith('-')){oldSeen++;review.removed++;}
    else return fail();
    if(oldSeen>oldCount||newSeen>newCount)return fail();
    if(collect)body.push({kind:line[0] as PatchLine['kind'],text:line.slice(1),newline:true});
   }
   if(oldSeen!==oldCount||newSeen!==newCount)return fail();
   review.hunks++;
   if(collect)hunks.push({oldStart,oldCount,newStart,newCount,lines:body});
  }
  if(!review.hunks)return fail();
  files.push(review);
  if(collect)collect.set(path,hunks);
 }
 const added=files.reduce((n,f)=>n+f.added,0),removed=files.reduce((n,f)=>n+f.removed,0);
 if(!files.length||!added&&!removed)return fail();
 return {ok:true,files,added,removed,restricted,text};
}


export type PatchSimulation = {ok:true; text:string; added:number; removed:number} | {ok:false;reason:'invalid_patch'|'invalid_base'|'file_missing'|'mismatch'|'too_large'};

/** Simulate one reviewed file against user-supplied LF text, exactly, with no fuzzy matching or writes. */
export function simulateCodePatchFile(patch:string, path:string, base:string):PatchSimulation {
 const parsed = new Map<string,PatchHunk[]>();
 const review = parseCodePatch(patch,parsed);
 if(!review.ok)return {ok:false,reason:'invalid_patch'};
 const file=review.files.find(f=>f.path===path);
 const hunks=parsed.get(path);
 if(!file||!hunks)return {ok:false,reason:'file_missing'};
 if(typeof base!=='string'||/[\x00-\x08\x0b-\x1f\x7f]/.test(base))return {ok:false,reason:'invalid_base'};
 if(base.length>MAX)return {ok:false,reason:'too_large'};
 const source=splitTextLines(base);
 if(source.length>8000)return {ok:false,reason:'too_large'};
 if(file.kind==='add'&&source.length!==0)return {ok:false,reason:'mismatch'};
 const output:{text:string;newline:boolean}[]=[];
 let cursor=0;
 for(const hunk of hunks){
  // For a zero-count range, Git records the position *after* that line.
  const oldIndex=hunk.oldCount===0?hunk.oldStart:hunk.oldStart-1;
  const newIndex=hunk.newCount===0?hunk.newStart:hunk.newStart-1;
  if(oldIndex<cursor||oldIndex>source.length)return {ok:false,reason:'mismatch'};
  output.push(...source.slice(cursor,oldIndex));
  cursor=oldIndex;
  if(newIndex!==output.length)return {ok:false,reason:'mismatch'};
  for(const line of hunk.lines){
   if(line.kind!=='+'){
    const actual=source[cursor++];
    if(!actual||actual.text!==line.text||actual.newline!==line.newline)return {ok:false,reason:'mismatch'};
   }
   if(line.kind!=='-')output.push({text:line.text,newline:line.newline});
  }
 }
 output.push(...source.slice(cursor));
 if(file.kind==='delete'&&output.length!==0)return {ok:false,reason:'mismatch'};
 // A no-newline marker in the middle cannot describe a valid text file.
 if(output.slice(0,-1).some(line=>!line.newline))return {ok:false,reason:'mismatch'};
 if(output.length>8000||output.reduce((n,line)=>n+line.text.length+(line.newline?1:0),0)>MAX)return {ok:false,reason:'too_large'};
 return {ok:true,text:output.map(line=>line.text+(line.newline?'\n':'')).join(''),added:file.added,removed:file.removed};
}

function splitTextLines(text:string):{text:string;newline:boolean}[] {
 if(!text)return [];
 const lines=text.split('\n');
 const finalNewline=text.endsWith('\n');
 if(finalNewline)lines.pop();
 return lines.map((value,index)=>({text:value,newline:finalNewline||index<lines.length-1}));
}

/** Bound native display work, not the simulation: preserve line indexes and mark long lines. */
export function pagePatchText(text:string,requestedPage:number){
 const lines=splitTextLines(text);
 const pageCount=Math.max(1,Math.ceil(lines.length/40));
 const page=Math.min(pageCount-1,Math.max(0,Number.isFinite(requestedPage)?Math.trunc(requestedPage):0));
 return {page,pageCount,totalLines:lines.length,endsWithNewline:text.endsWith('\n'),
  rows:lines.slice(page*40,page*40+40).map((line,index)=>({number:page*40+index+1,text:line.text.slice(0,4000),truncated:line.text.length>4000}))};
}
