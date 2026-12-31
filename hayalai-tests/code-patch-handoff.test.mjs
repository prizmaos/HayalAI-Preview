import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { inspectLocalPatch, applyLocalPatch } from '../server/hayalai/codePatchHandoff.mjs';

const sha=s=>createHash('sha256').update(s).digest('hex');
const patch=(body,path='src/main.ts')=>'diff --git a/'+path+' b/'+path+'\n--- a/'+path+'\n+++ b/'+path+'\n'+body;
const change=patch('@@ -1,3 +1,3 @@\n intro\n-old\n+new\n trailer\n');
function fixture(t){
 const outer=mkdtempSync(join(tmpdir(),'hayal-patch-handoff-'));t.after(()=>rmSync(outer,{recursive:true,force:true}));
 const root=join(outer,'project');mkdirSync(root);mkdirSync(join(root,'src'));
 const git=(...args)=>{const r=spawnSync('/usr/bin/git',args,{cwd:root,encoding:'utf8',env:{PATH:'/usr/bin:/bin',HOME:outer,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 git('init','-q');git('config','user.name','Fixture');git('config','user.email','fixture@example.invalid');
 const file=join(root,'src','main.ts');writeFileSync(file,'intro\nold\ntrailer\n');git('add','.');git('commit','-qm','fixture baseline');
 const original=git('rev-parse','HEAD');const path=join(outer,'reviewed.patch');
 writeFileSync(path,change);
 return {outer,root,path,file,git,original};
}
test('dry-run preserves the checkout; exact patch and HEAD approval applies locally without commit or staged changes',t=>{
 const f=fixture(t);
 const info=inspectLocalPatch(f.root,f.path);
 assert.equal(info.head,f.original);assert.equal(info.sha256,sha(change));assert.equal(info.files[0].path,'src/main.ts');
 assert.equal(f.git('status','--porcelain'),'');assert.equal(readFileSync(f.file,'utf8'),'intro\nold\ntrailer\n');
 assert.throws(()=>applyLocalPatch(f.root,f.path,'0'.repeat(64),f.original),/approval/i);
 assert.throws(()=>applyLocalPatch(f.root,f.path,info.sha256,'0'.repeat(40)),/approval|HEAD/i);
 assert.equal(f.git('status','--porcelain'),'');
 const result=applyLocalPatch(f.root,f.path,info.sha256,info.head);
 assert.equal(result.status,'applied');assert.equal(f.git('rev-parse','HEAD'),f.original);
 assert.equal(f.git('diff','--cached','--name-only'),'');assert.equal(f.git('diff','--name-only'),'src/main.ts');
 assert.equal(readFileSync(f.file,'utf8'),'intro\nnew\ntrailer\n');
 assert.throws(()=>applyLocalPatch(f.root,f.path,info.sha256,info.head),/clean/i);
});
test('rejects changed patch bytes and stale HEAD; dirty or untracked files cannot be overwritten',t=>{
 const f=fixture(t);const info=inspectLocalPatch(f.root,f.path);
 writeFileSync(f.path,change.replace('+new','+different'));
 assert.throws(()=>applyLocalPatch(f.root,f.path,info.sha256,info.head),/approval/i);
 writeFileSync(f.path,change);
 f.git('commit','--allow-empty','-qm','different HEAD');
 assert.throws(()=>applyLocalPatch(f.root,f.path,info.sha256,info.head),/approval|HEAD/i);
 writeFileSync(join(f.root,'scratch.txt'),'keep');
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/clean/i);
 assert.equal(readFileSync(join(f.root,'scratch.txt'),'utf8'),'keep');
});
test('exact simulation rejects a shifted hunk even when Git could relocate it',t=>{
 const f=fixture(t);
 writeFileSync(f.file,'extra\nintro\nold\ntrailer\n');f.git('add','.');f.git('commit','-qm','relocated');
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/exact/i);
 assert.equal(f.git('status','--porcelain'),'');
});
test('blocks sensitive paths, unsafe text, symlink patch/repo and nonregular target',t=>{
 const f=fixture(t);
 writeFileSync(f.path,patch('@@ -1 +1 @@\n-old\n+new\n','.env'));
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/restricted|invalid/i);
 writeFileSync(f.path,patch('@@ -1 +1 @@\n-old\n+password=fixture-secret\n'));
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/restricted|invalid/i);
 writeFileSync(f.path,change);
 const link=join(f.outer,'link.patch');symlinkSync(f.path,link);
 assert.throws(()=>inspectLocalPatch(f.root,link),/patch|symlink/i);
 const rootLink=join(f.outer,'repo-link');symlinkSync(f.root,rootLink);
 assert.throws(()=>inspectLocalPatch(rootLink,f.path),/checkout|symlink/i);
 rmSync(f.file);symlinkSync('/etc/passwd',f.file);f.git('add','.');f.git('commit','-qm','symlink');
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/regular|symlink/i);
});
test('blocks repository filters and includes before reading status; leaves source untouched',t=>{
 const f=fixture(t);
 f.git('config','filter.fixture.clean','false');
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/configuration/i);
 assert.equal(readFileSync(f.file,'utf8'),'intro\nold\ntrailer\n');
});
test('multiple-file patch supports exact addition and deletion; existing ignored files cannot be overwritten',t=>{
 const f=fixture(t);
 const add='diff --git a/src/new.ts b/src/new.ts\nnew file mode 100644\n--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1 @@\n+hello\n';
 const del='diff --git a/src/main.ts b/src/main.ts\ndeleted file mode 100644\n--- a/src/main.ts\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-intro\n-old\n-trailer\n';
 writeFileSync(f.path,add+del);
 const ignored=join(f.root,'src','new.ts');
 writeFileSync(join(f.root,'.git','info','exclude'),'src/new.ts\n');
 writeFileSync(ignored,'untouched');
 assert.equal(f.git('status','--porcelain'),'');
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/already exists/i);
 rmSync(ignored);
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/ignored/i);
 writeFileSync(join(f.root,'.git','info','exclude'),'');
 const reviewed=inspectLocalPatch(f.root,f.path);
 assert.equal(reviewed.files.length,2);
 applyLocalPatch(f.root,f.path,reviewed.sha256,reviewed.head);
 assert.equal(readFileSync(ignored,'utf8'),'hello\n');
 assert.throws(()=>readFileSync(f.file,'utf8'),{code:'ENOENT'});
 assert.equal(f.git('rev-parse','HEAD'),f.original);
 assert.equal(f.git('diff','--cached','--name-only'),'');
});
test('staged modifications and index skip-worktree are rejected',t=>{
 const f=fixture(t);
 writeFileSync(f.file,'changed');f.git('add','src/main.ts');
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/clean/i);
 f.git('reset','--hard','HEAD');
 f.git('update-index','--skip-worktree','src/main.ts');
 assert.throws(()=>inspectLocalPatch(f.root,f.path),/hidden|sparse/i);
});
test('documented operator commands work end-to-end, returning only metadata and refusing repeat',t=>{
 const f=fixture(t);
 const script=new URL('../server/hayalai/codePatchHandoff.mjs',import.meta.url);
 const call=(...args)=>spawnSync(process.execPath,[script.pathname,...args],{encoding:'utf8',cwd:f.outer});
 const checked=call('inspect',f.root,f.path);
 assert.equal(checked.status,0,checked.stderr);
 const receipt=JSON.parse(checked.stdout);
 assert.equal(receipt.status,'checked');assert.equal(receipt.sha256,sha(change));
 assert.ok(!checked.stdout.includes('intro'));assert.ok(!checked.stdout.includes('trailer'));
 const applied=call('apply',f.root,f.path,receipt.sha256,receipt.head);
 assert.equal(applied.status,0,applied.stderr);
 assert.equal(JSON.parse(applied.stdout).status,'applied');
 assert.equal(f.git('rev-parse','HEAD'),f.original);
 assert.equal(call('apply',f.root,f.path,receipt.sha256,receipt.head).status,1);
});
