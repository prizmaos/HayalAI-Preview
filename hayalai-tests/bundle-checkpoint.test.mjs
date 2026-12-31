import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,symlinkSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {createCheckpoint,restoreCheckpoint,checkpointIdentity} from '../scripts/hayalaiBundleCheckpoint.mjs';
const identity={commit:'a'.repeat(40),run:'123',attempt:'1',lock:'b'.repeat(64)};
const bundle='generated/assets/react/release/index.android.bundle';
const image='generated/res/react/release/drawable-mdpi/test_image.png';
function fixture(t){
 const root=mkdtempSync(join(tmpdir(),'hayalai-checkpoint-test-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const src=join(root,'src'),artifact=join(root,'artifact'),dst=join(root,'dst');mkdirSync(src);mkdirSync(dst);
 for(const [p,value] of [[bundle,Buffer.concat([Buffer.from('c61fbc03c103191f','hex'),Buffer.alloc(64,7)])],[image,Buffer.from('fixture')]]){
  const file=join(src,p);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,value);
 }
 return {src,artifact,dst};
}
test('roundtrip only allowlisted bytecode and image, exact run/digest',t=>{
 const {src,artifact,dst}=fixture(t);const result=createCheckpoint(src,artifact,identity);
 assert.equal(result.manifestSha.length,64);
 const restored=restoreCheckpoint(artifact,dst,identity,result.manifestSha);
 assert.equal(restored.bundleSha,result.bundleSha);
 assert.deepEqual(readFileSync(join(dst,bundle)),readFileSync(join(src,bundle)));
 assert.deepEqual(readFileSync(join(dst,image)),readFileSync(join(src,image)));
});
test('reject wrong attempt, source, lock and tampered manifest before writes',t=>{
 const {src,artifact,dst}=fixture(t);const {manifestSha}=createCheckpoint(src,artifact,identity);
 for(const bad of [{...identity,attempt:'2'},{...identity,commit:'c'.repeat(40)},{...identity,lock:'d'.repeat(64)}])assert.throws(()=>restoreCheckpoint(artifact,dst,bad,manifestSha));
 assert.throws(()=>restoreCheckpoint(artifact,dst,identity,'c'.repeat(64)));
});
test('reject tampered resource and unexpected archive file before restore',t=>{
 const {src,artifact,dst}=fixture(t);const {manifestSha}=createCheckpoint(src,artifact,identity);
 writeFileSync(join(artifact,'files',image),'bad');
 assert.throws(()=>restoreCheckpoint(artifact,dst,identity,manifestSha));
});
test('reject symlinks and unexpected source files',t=>{
 const {src,artifact}=fixture(t);
 symlinkSync(join(src,image),join(src,'generated/res/react/release/drawable-mdpi/link.png'));
 assert.throws(()=>createCheckpoint(src,artifact,identity));
});
test('refuse restoring on top of an existing output directory',t=>{
 const {src,artifact,dst}=fixture(t);const {manifestSha}=createCheckpoint(src,artifact,identity);
 mkdirSync(join(dst,dirname(bundle)),{recursive:true});
 assert.throws(()=>restoreCheckpoint(artifact,dst,identity,manifestSha));
});
test('reject uncompiled raw JS bundle and unexpected resource extension',t=>{
 const {src,artifact}=fixture(t);writeFileSync(join(src,bundle),'not Hermes');
 assert.throws(()=>createCheckpoint(src,artifact,identity));
});
test('refuses additional archive file or directory outside manifest',t=>{
 const {src,artifact,dst}=fixture(t);const {manifestSha}=createCheckpoint(src,artifact,identity);
 mkdirSync(join(artifact,'files','unapproved'));
 assert.throws(()=>restoreCheckpoint(artifact,dst,identity,manifestSha),/Unexpected checkpoint directory/);
});
test('refuses an unapproved resource file even if it is in the generated directory',t=>{
 const {src,artifact}=fixture(t);
 writeFileSync(join(src,'generated/res/react/release/drawable-mdpi/test.keystore'),'not a real key');
 assert.throws(()=>createCheckpoint(src,artifact,identity),/Unapproved checkpoint file/);
});

test('failed-native-job rerun reads the successful producer attempt and preserves every other identity check',t=>{
 const env={GITHUB_SHA:identity.commit,GITHUB_RUN_ID:identity.run,GITHUB_RUN_ATTEMPT:'2',HAYALAI_BUNDLE_ATTEMPT:'1'};
 assert.deepEqual(checkpointIdentity('restore',env,identity.lock),identity);
 assert.equal(checkpointIdentity('create',env,identity.lock).attempt,'2');
 const {src,artifact,dst}=fixture(t);const result=createCheckpoint(src,artifact,identity);
 assert.equal(restoreCheckpoint(artifact,dst,checkpointIdentity('restore',env,identity.lock),result.manifestSha).bundleSha,result.bundleSha);
 for(const invalid of [undefined,'0','01','-1','3','1a','1.5','9999999999999'])assert.throws(()=>checkpointIdentity('restore',{...env,HAYALAI_BUNDLE_ATTEMPT:invalid},identity.lock));
 assert.throws(()=>checkpointIdentity('restore',{...env,GITHUB_RUN_ATTEMPT:'0'},identity.lock));
});
