/** Local operator-only Git patch handoff. Run in a trusted, disposable, idle checkout, not a live deployment.
 * No network, shell, commit, push, hooks, provider APIs or mobile filesystem writes. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectCodePatch, simulateCodePatchFile } from '../../src/backend/ai/hayal/codePatchReview.ts';

const MAX_BYTES=800_000;
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=message=>{throw new Error(message);};
const env={PATH:'/usr/bin:/bin',HOME:'/nonexistent',LANG:'C',LC_ALL:'C',GIT_CONFIG_NOSYSTEM:'1',
 GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_SYSTEM:'/dev/null',GIT_ATTR_NOSYSTEM:'1',GIT_OPTIONAL_LOCKS:'0',
 GIT_TERMINAL_PROMPT:'0',GIT_LITERAL_PATHSPECS:'1'};
const configKey=/^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|autocrlf|eol)|user\.(?:name|email)|remote\.[a-z0-9_.-]+\.(?:url|fetch|pushurl)|branch\.[a-z0-9_.-]+\.(?:remote|merge)|init\.defaultbranch)$/i;

function exists(path){try{return lstatSync(path);}catch(e){if(e?.code==='ENOENT')return null;throw e;}}
function canonical(path,kind){
 if(typeof path!=='string'||!isAbsolute(path)||resolve(path)!==path||realpathSync(path)!==path)fail('Invalid '+kind+' or symlink');
 return path;
}
function regular(path,max=MAX_BYTES){
 const stat=lstatSync(path);
 if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>max)fail('Invalid regular file or size limit');
 const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{
  const current=fstatSync(fd);
  if(!current.isFile()||current.nlink!==1||current.size>max||current.ino!==stat.ino||current.dev!==stat.dev)fail('File identity changed');
  const bytes=Buffer.alloc(max+1);
  let n=0;while(n<bytes.length){const got=readSync(fd,bytes,n,bytes.length-n,null);if(!got)break;n+=got;}
  if(n>max||n!==current.size)fail('File changed or size limit');
  return bytes.subarray(0,n);
 }finally{closeSync(fd);}
}
function decode(bytes){try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{fail('Invalid UTF-8 text');}}
function git(root,args,input,allowNoMatch=false){
 const out=spawnSync('/usr/bin/git',['-c','core.hooksPath=/dev/null','-c','core.fsmonitor=false','-c','core.untrackedCache=false',...args],
  {cwd:root,env:args[0]==='check-ignore'?{...env,GIT_LITERAL_PATHSPECS:'0'}:env,shell:false,input,encoding:'utf8',maxBuffer:4*1024*1024,timeout:15_000,killSignal:'SIGTERM',stdio:['pipe','pipe','pipe']});
 if(out.error||out.status!==0&&!(allowNoMatch&&out.status===1))fail('Git '+args[0]+' failed; inspect checkout locally (no automatic retry)');
 return allowNoMatch?out.status:out.stdout;
}
function checkout(root){
 if(process.getuid?.()===0)fail('Root execution forbidden');
 canonical(root,'checkout');
 if(!lstatSync(root).isDirectory())fail('Invalid checkout');
 const dot=join(root,'.git'),config=join(dot,'config');
 if(!exists(dot)?.isDirectory()||realpathSync(dot)!==dot)fail('A full disposable Git checkout is required (not a linked worktree)');
 regular(config,65_536);
 if(exists(join(dot,'config.worktree'))||exists(join(dot,'info','attributes'))||exists(join(dot,'objects','info','alternates')))fail('Unsupported checkout configuration');
 const keys=git(root,['config','--local','--no-includes','--name-only','--list','-z']).split('\0').filter(Boolean);
 if(keys.some(key=>!configKey.test(key)))fail('Unsupported Git configuration; use a clean trusted checkout');
 if(git(root,['rev-parse','--show-toplevel']).trim()!==root||git(root,['rev-parse','--is-bare-repository']).trim()!=='false')fail('Invalid checkout root');
 const head=git(root,['rev-parse','--verify','HEAD']).trim();
 if(!/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(head))fail('Invalid HEAD');
 const all=git(root,['ls-files','--stage','-z']).split('\0').filter(Boolean);
 if(all.some(row=>/^160000 /.test(row)))fail('Submodule checkout unsupported');
 const flags=git(root,['ls-files','-v','-z']).split('\0').filter(Boolean);
 if(flags.some(row=>!/^H /.test(row)))fail('Hidden or sparse index entries unsupported');
 if(git(root,['status','--porcelain=v1','-z','--untracked-files=all','--ignore-submodules=none']))fail('Checkout must be clean, including untracked files');
 return head;
}
function targetPath(root,path,kind){
 const parts=path.split('/');let current=root;
 for(let i=0;i<parts.length;i++){
  current=join(current,parts[i]);const stat=exists(current);
  if(!stat){if(kind==='add')continue;fail('Target file or directory missing');}
  if(stat.isSymbolicLink()||realpathSync(current)!==current)fail('Target symlink forbidden');
  if(i<parts.length-1&&!stat.isDirectory())fail('Target path is not a directory');
  if(i===parts.length-1&&kind==='add')fail('New file target already exists');
 }
 return current;
}
function prepare(root,patchPath){
 const head=checkout(root);canonical(patchPath,'patch');
 if(patchPath===root||patchPath.startsWith(root+'/'))fail('Keep reviewed patch outside checkout');
 const bytes=regular(patchPath),text=decode(bytes);
 if(text.includes('\r')||text.charCodeAt(0)===0xfeff)fail('Only UTF-8 LF patch bytes are supported');
 const review=inspectCodePatch(text);
 if(!review.ok||review.restricted)fail('Invalid or restricted patch');
 const expected=[];
 for(const file of review.files){
  const path=targetPath(root,file.path,file.kind);
  const index=git(root,['ls-files','--stage','-z','--',file.path]);
  let base='';
  if(file.kind==='add'){
   if(index)fail('New file is tracked already');
   if(git(root,['check-ignore','--quiet','--no-index','--',file.path],undefined,true)===0)fail('New file is ignored by Git; choose a trackable destination');
  }else{
   if(!/^100644 [0-9a-f]{40}(?:[0-9a-f]{24})? 0\t[^\0]+\0$/.test(index))fail('Only regular tracked nonexecutable files are supported');
   base=decode(regular(path));
  }
  const simulation=simulateCodePatchFile(text,file.path,base);
  if(!simulation.ok)fail('Patch does not exactly match checked-out text');
  expected.push({file,path,bytes:Buffer.from(simulation.text,'utf8')});
 }
 // No fuzzy offsets accepted by our prior exact simulation. Git checks its own implementation too.
 git(root,['apply','--check','--whitespace=nowarn','-'],bytes);
 return {head,sha256:sha256(bytes),bytes,review,expected};
}
function receipt(prepared,status){
 return {status,head:prepared.head,sha256:prepared.sha256,files:prepared.review.files,added:prepared.review.added,removed:prepared.review.removed};
}
/** Dry-run has no source mutation. Caller separately reviews the exact patch file and receipt. */
export function inspectLocalPatch(root,patchPath){return receipt(prepare(root,patchPath),'checked');}
/** Recheck exact bytes, clean HEAD, and every context line before applying only to the worktree. */
export function applyLocalPatch(root,patchPath,approval,expectedHead){
 const p=prepare(root,patchPath);
 if(approval!==p.sha256||expectedHead!==p.head)fail('Exact patch SHA256 and HEAD approval required');
 // Caller must stop other writers. This is not an OS sandbox or an atomic cross-process transaction.
 if(checkout(root)!==p.head)fail('HEAD changed before apply');
 git(root,['apply','--whitespace=nowarn','-'],p.bytes);
 for(const item of p.expected){
  if(item.file.kind==='delete'){
   if(exists(item.path))fail('Post-apply verification failed; inspect checkout (do not retry)');
  }else if(!regular(item.path).equals(item.bytes))fail('Post-apply verification failed; inspect checkout (do not retry)');
 }
 if(git(root,['rev-parse','--verify','HEAD']).trim()!==p.head||git(root,['diff','--cached','--name-only','-z']))fail('HEAD or index changed; inspect checkout (do not retry)');
 return receipt(p,'applied');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const [action,root,patch,approval,head,...rest]=process.argv.slice(2);
  if(!root||!patch||rest.length||action!=='inspect'&&action!=='apply'||action==='inspect'&&(approval||head)||action==='apply'&&(!approval||!head))fail('Usage: inspect CHECKOUT PATCH | apply CHECKOUT PATCH SHA256 HEAD');
  console.log(JSON.stringify(action==='inspect'?inspectLocalPatch(root,patch):applyLocalPatch(root,patch,approval,head),null,2));
 }catch(error){console.error('HayalAI patch handoff:',error instanceof Error?error.message:'Operation failed');process.exitCode=1;}
}
