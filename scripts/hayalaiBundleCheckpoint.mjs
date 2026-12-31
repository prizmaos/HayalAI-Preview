// Private, same-run React Native bundle checkpoint. Only APK inputs cross jobs.
import {createHash} from 'node:crypto';
import {lstatSync,existsSync,readdirSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,constants} from 'node:fs';
import {join,resolve,dirname,relative} from 'node:path';
import {fileURLToPath} from 'node:url';

const bundle='generated/assets/react/release/index.android.bundle';
const roots=['generated/assets/react/release','generated/res/react/release'];
const hex=/^[a-f0-9]{64}$/;
const filePattern=/^generated\/res\/react\/release\/(?:drawable|mipmap|raw|font)(?:-[a-zA-Z0-9-]+)?\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.(?:png|jpg|jpeg|webp|gif|xml|ttf|otf|mp3|wav|ogg|m4a|mp4|webm|json|txt|pdf|aac|flac|heic|avif|svg|html|lottie|m4v|caf|opus|wasm|bin)$/;
const maxFile=128*1024*1024,maxTotal=384*1024*1024,maxCount=4096,maxManifest=2*1024*1024;
const check=(ok,msg)=>{if(!ok) throw Error(msg)};
const sha=data=>createHash('sha256').update(data).digest('hex');
const allowed=p=>p===bundle||filePattern.test(p);
const identityOk=i=>i&&/^[a-f0-9]{40}$/.test(i.commit)&&/^[0-9]+$/.test(i.run)&&/^[0-9]+$/.test(i.attempt)&&hex.test(i.lock);
function checkDir(p){const s=lstatSync(p);check(s.isDirectory()&&!s.isSymbolicLink(),'Invalid directory')}
function checkParents(base,path){checkDir(base);let upto=base;for(const part of path.split('/').slice(0,-1)){upto=join(upto,part);if(existsSync(upto))checkDir(upto)}}
function inventory(base,paths=roots){
 const rows=[];let total=0;
 function walk(p){
  const stat=lstatSync(join(base,p));
  check(!stat.isSymbolicLink(),'Symlink rejected');
  if(stat.isDirectory()){for(const item of readdirSync(join(base,p)).sort()){
   check(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(item),'Invalid path segment');walk(p+'/'+item);
  }}else{
   check(stat.isFile()&&stat.nlink===1&&allowed(p),'Unapproved checkpoint file');
   check(stat.size>0&&stat.size<=maxFile,'Invalid file size');total+=stat.size;
   check(total<=maxTotal&&rows.length<maxCount,'Checkpoint size or count exceeded');
   const bytes=readFileSync(join(base,p));check(bytes.length===stat.size,'File changed while reading');
   if(p===bundle)check(bytes.subarray(0,8).equals(Buffer.from('c61fbc03c103191f','hex')),'Expected compiled Hermes bytecode');
   rows.push({path:p,size:bytes.length,sha256:sha(bytes)});
  }
 }
 for(const p of paths){checkParents(base,p);walk(p)}
 rows.sort((a,b)=>a.path.localeCompare(b.path,'en'));
 check(rows.some(r=>r.path===bundle)&&rows.some(r=>r.path!==bundle),'Bundle or Android resources absent');
 return rows;
}
function requireExactContents(base,rows){
 // No unknown directory/file can be hidden outside the two allowlisted roots.
 const actual=[];
 function walk(p){const st=lstatSync(join(base,p));check(!st.isSymbolicLink(),'Symlink rejected');if(st.isDirectory()){
   check(rows.some(r=>r.path.startsWith(p+'/')),'Unexpected checkpoint directory');
   for(const child of readdirSync(join(base,p)))walk(p+'/'+child);
 }else{check(st.isFile()&&st.nlink===1&&allowed(p),'Unexpected checkpoint file');actual.push(p)}}
 checkDir(base);for(const child of readdirSync(base))walk(child);
 check(actual.length===rows.length&&actual.every(p=>rows.some(r=>r.path===p)),'Unexpected checkpoint inventory');
}
function copyStrict(from,to,rows){
 for(const r of rows){checkParents(from,r.path);checkParents(to,r.path);mkdirSync(dirname(join(to,r.path)),{recursive:true});
  copyFileSync(join(from,r.path),join(to,r.path),constants.COPYFILE_EXCL);
 }
}
export function createCheckpoint(build,artifact,identity){
 check(identityOk(identity),'Invalid checkpoint identity');
 checkDir(build);check(!existsSync(artifact),'Artifact destination already exists');
 const rows=inventory(build);mkdirSync(artifact);const files=join(artifact,'files');mkdirSync(files);
 copyStrict(build,files,rows);requireExactContents(files,rows);
 check(JSON.stringify(inventory(files))===JSON.stringify(rows),'Checkpoint copy does not verify');
 const manifest=Buffer.from(JSON.stringify({schema:1,...identity,files:rows})+'\n');
 check(manifest.length<=maxManifest,'Manifest too large');
 writeFileSync(join(artifact,'manifest.json'),manifest,{flag:'wx'});
 return {manifestSha:sha(manifest),bundleSha:rows.find(r=>r.path===bundle).sha256,files:rows.length};
}
export function restoreCheckpoint(artifact,build,identity,manifestSha){
 check(identityOk(identity)&&hex.test(manifestSha),'Invalid expected identity or digest');
 checkDir(artifact);checkDir(build);
 check(readdirSync(artifact).sort().join(',')==='files,manifest.json','Unexpected artifact entries');
 const mp=join(artifact,'manifest.json'),st=lstatSync(mp);
 check(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&st.size>0&&st.size<=maxManifest,'Invalid manifest');
 const bytes=readFileSync(mp);check(sha(bytes)===manifestSha,'Manifest hash mismatch');
 const m=JSON.parse(bytes.toString('utf8'));
 check(m.schema===1&&m.commit===identity.commit&&m.run===identity.run&&m.attempt===identity.attempt&&m.lock===identity.lock,'Checkpoint identity mismatch');
 check(Array.isArray(m.files)&&m.files.length>1&&m.files.length<=maxCount,'Invalid manifest inventory');
 check(new Set(m.files.map(r=>r.path)).size===m.files.length&&m.files.every(r=>typeof r.path==='string'&&allowed(r.path)&&Number.isSafeInteger(r.size)&&r.size>0&&r.size<=maxFile&&hex.test(r.sha256)),'Invalid manifest entry');
 const files=join(artifact,'files');
 requireExactContents(files,m.files);
 check(JSON.stringify(inventory(files))===JSON.stringify(m.files),'Checkpoint content hash mismatch');
 for(const p of roots){checkParents(build,p);check(!existsSync(join(build,p)),'Refusing to overwrite existing Gradle output')}
 copyStrict(files,build,m.files);
 check(JSON.stringify(inventory(build))===JSON.stringify(m.files),'Restored content hash mismatch');
 return {bundleSha:m.files.find(r=>r.path===bundle).sha256,files:m.files.length};
}
// Failed-job reruns preserve the successful producer's outputs. Only the attempt
// changes; the repository's same-run, commit, lock and manifest checks stay exact.
export function checkpointIdentity(mode,env,lock){
 check(mode==='create'||mode==='restore','Unknown checkpoint operation');
 const validAttempt=value=>typeof value==='string'&&/^[1-9][0-9]{0,8}$/.test(value);
 const current=env.GITHUB_RUN_ATTEMPT;
 check(validAttempt(current),'Invalid consumer run attempt');
 const attempt=mode==='create'?current:env.HAYALAI_BUNDLE_ATTEMPT;
 check(validAttempt(attempt)&&Number(attempt)<=Number(current),'Invalid producer run attempt');
 const identity={commit:env.GITHUB_SHA,run:env.GITHUB_RUN_ID,attempt,lock};
 check(identityOk(identity),'Invalid checkpoint identity');
 return identity;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [mode,build,artifact,digest]=process.argv.slice(2);
 check(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted','Private checkpoint requires disposable GitHub-hosted job');
 const identity=checkpointIdentity(mode,process.env,sha(readFileSync('pnpm-lock.yaml')));
 const result=mode==='create'?createCheckpoint(build,artifact,identity):mode==='restore'?restoreCheckpoint(artifact,build,identity,digest):null;
 check(result,'Unknown checkpoint operation');
 console.log(JSON.stringify(result));
}
