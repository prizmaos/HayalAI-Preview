import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as policy from '../src/backend/ai/hayal/videoStudioPolicy.ts';
const {localStudioVideoName,checkStudioMp4,selectStudioHistory,createVideoConsentGate}=policy;
const taskId='17f20503-6c24-4c16-946b-35dbbce2af2f';
const jobId='67f20503-6c24-4c16-946b-35dbbce2af2f';
const finished={taskId,accountRef:'acct',jobId,state:'downloaded',resultRef:'local:'+taskId+'.mp4',model:'seedance2_5',ratio:'1280:720',duration:5,reservedCredits:150,nextPollAt:0,failures:0};
const header=new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109,0,0,2,0]);
test('local video path is derived from exact downloaded task, never an unrelated path or URL',()=>{
 assert.equal(localStudioVideoName(finished),taskId+'.mp4');
 for(const j of [{...finished,state:'completed'},{...finished,resultRef:'local:other.mp4'},{...finished,resultRef:'https://remote.invalid/a.mp4'},{...finished,taskId:'../secret'},{...finished,jobId:undefined},{...finished,extra:'unexpected'}]){
  assert.equal(localStudioVideoName(j),null);
 }
});
test('local MP4 preview requires plausible bounded size and actual ftyp header, not extension alone',()=>{
 assert.equal(checkStudioMp4(1500,header),true);
 for(const size of [0,7,16,23,32*1024*1024+1,NaN,12.5])assert.equal(checkStudioMp4(size,header),false);
 assert.equal(checkStudioMp4(1500,new Uint8Array(16)),false);
 assert.equal(checkStudioMp4(1500,header.slice(0,8)),false);
 assert.equal(checkStudioMp4(1500,new Uint8Array([0,0,0,0,...header.slice(4)])),false);
});
test('history account and status filters retain every admitted job and clamp pagination',()=>{
 const rows=Array.from({length:19},(_,i)=>({...finished,taskId:'task-'+i,accountRef:i%2?'other':'acct',state:i%3===0?'accepted':i%3===1?'downloaded':'uncertain'}));
 const all=selectStudioHistory(rows,'all',undefined,99);
 assert.equal(all.total,19);assert.equal(all.page,2);assert.equal(all.pageCount,3);assert.equal(all.rows.length,3);
 const current=selectStudioHistory(rows,'all','acct',0);
 assert.equal(current.total,10);assert.ok(current.rows.every(x=>x.accountRef==='acct'));
 assert.deepEqual(current.counts,{all:10,active:4,ready:3,attention:3});
 const attention=selectStudioHistory([...rows,{state:'completed',outputAvailable:false,taskId:'broken'},{state:'submitting',taskId:'unknown'}],'attention',undefined,0);
 assert.equal(attention.total,8);assert.ok(attention.rows.every(x=>['uncertain','completed','submitting'].includes(x.state)));
 assert.equal(selectStudioHistory(rows,'ready','nonexistent',100).page,0);
});
test('blur invalidates outstanding paid confirmation while next new approval remains possible',()=>{
 const req={taskId:'a',accountRef:'b',promptText:'boat',ratio:'1280:720',duration:5};
 const gate=createVideoConsentGate();const one=gate.begin(req,10);gate.invalidate();
 assert.equal(gate.consume(one,{accountRef:'b',promptText:'boat',verified:true},11),false);
 const two=gate.begin(req,12);assert.ok(two);assert.equal(gate.consume(two,{accountRef:'b',promptText:'boat',verified:true},13),true);
});
test('native local MP4 preview and share revalidate fresh device file, no provider call or new package',async()=>{
 const {readFileSync}=await import('node:fs');
 const screen=readFileSync(new URL('../src/frontend/features/settings/video/VideoStudioScreen.tsx',import.meta.url),'utf8');
 const native=readFileSync(new URL('../src/backend/ai/hayal/videoStudioNative.ts',import.meta.url),'utf8');
 for(const x of ['openStudioVideo(j)','f.canPreview({mimeType:','f.preview({mimeType:','useFocusEffect','consent.current.invalidate()','selectStudioHistory(','t(\'videoStudio.localPreview\')','t(\'videoStudio.historyAllAccounts\')'])assert.ok(screen.includes(x),x);
 for(const x of ['localStudioVideoName','checkStudioMp4','FileMode.ReadOnly','readBytes(16)','studioStore.withTask','studioStore.read'])assert.ok(native.includes(x),x);
 assert.ok(!screen.includes('https://'+taskId));
});
test('local MP4 commit awaits staging and refuses to overwrite differing existing output',async()=>{
 const bytes=new Uint8Array(32);bytes.set(header);
 const files=new Map();const calls=[];
 const port={
  stat:async n=>files.has(n)?files.get(n).length:null,
  read:async n=>files.get(n),
  removeStage:async n=>{calls.push('remove:'+n);files.delete(n)},
  writeStage:async(n,b)=>{await Promise.resolve();calls.push('write');files.set(n,b.slice())},
  moveStage:async(a,b)=>{calls.push('move');if(files.has(b))throw Error('existing');files.set(b,files.get(a));files.delete(a)},
 };
 assert.equal(await policy.persistStudioVideo(bytes,taskId,port),'local:'+taskId+'.mp4');
 assert.deepEqual(calls,['write','move']);assert.deepEqual(files.get(taskId+'.mp4'),bytes);
 assert.equal(await policy.persistStudioVideo(bytes,taskId,port),'local:'+taskId+'.mp4');
 assert.deepEqual(calls,['write','move']);
 const changed=bytes.slice();changed[26]=9;
 await assert.rejects(()=>policy.persistStudioVideo(changed,taskId,port));
 assert.deepEqual(files.get(taskId+'.mp4'),bytes);
 const next='27f20503-6c24-4c16-946b-35dbbce2af2f';
 const bad={...port,writeStage:async(n,b)=>files.set(n,b.slice(0,-1))};
 await assert.rejects(()=>policy.persistStudioVideo(bytes,next,bad));assert.equal(files.has(next+'.mp4'),false);
});
