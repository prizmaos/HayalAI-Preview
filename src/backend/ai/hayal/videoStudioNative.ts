import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { fetch } from 'expo/fetch';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import { createMMKV } from 'react-native-mmkv';
import { RunwayVideoAdapter, RunwayVideoController, type VideoCheckpoint } from './runwayVideo';
import { LocalRunwayVideoStore } from './runwayVideoStore';
import { videoFileName, localStudioVideoName, checkStudioMp4, persistStudioVideo } from './videoStudioPolicy';

const db=createMMKV({id:'hayalai-runway-studio'});
const opts={keychainAccessible:SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY};
const check=(id:string)=>{videoFileName(id);return 'hayalai.runway.'+id;};
export const studioStore=new LocalRunwayVideoStore();
export const getStudioAccount=()=>db.getString('accountRef');
export async function saveStudioAccount(key:string){
 if(!/^[A-Za-z0-9._~-]{16,512}$/.test(key))throw new Error('Geçersiz API anahtarı.');
 const id=Crypto.randomUUID();
 // New key always creates separate immutable account reference; accepted old jobs retain original identity.
 await SecureStore.setItemAsync(check(id),key,opts);
 db.set('accountRef',id);
 return id;
}
export const studioController=new RunwayVideoController(studioStore,new RunwayVideoAdapter(
 (url,init)=>fetch(url,init as Parameters<typeof fetch>[1]) as unknown as Promise<Response>,
 async id=>{const key=await SecureStore.getItemAsync(check(id),opts);if(!key)throw new Error('Hesap anahtarı bulunamadı.');return key;}
));
const base=()=>new Directory(Paths.document,'hayalai-videos');
export function studioFile(id:string){return new File(base(),videoFileName(id));}
export async function saveStudioVideo(bytes:Uint8Array,id:string):Promise<string>{
 videoFileName(id); // authorize only this exact UUID's media and staging path
 const dir=base();dir.create({intermediates:true,idempotent:true});
 const entry=(name:string)=>new File(dir,name);
 return persistStudioVideo(bytes,id,{
  async stat(name){const f=entry(name);if(!f.exists)return null;const size=f.size;if(typeof size!=='number'||!Number.isSafeInteger(size)||size<0)throw Error('Unknown file size');return size;},
  async read(name){return entry(name).bytes();},
  async removeStage(name){if(name!==id+'.part')throw Error('Invalid staging path');const f=entry(name);if(f.exists)f.delete();},
  async writeStage(name,content){const f=entry(name);f.create();await f.write(content);},
  async moveStage(source,destination){await entry(source).move(entry(destination),{overwrite:false});},
 });
}

/** Recheck the displayed job and bounded actual local bytes before preview or explicit share. */
export async function openStudioVideo(expected:VideoCheckpoint):Promise<File>{
 const name=localStudioVideoName(expected);if(!name)throw Error('Local output identity invalid');
 return studioStore.withTask(expected.taskId,async()=>{
  const current=await studioStore.read(expected.taskId);
  if(!current||current.accountRef!==expected.accountRef||current.jobId!==expected.jobId||localStudioVideoName(current)!==name)throw Error('Local job changed');
  const f=studioFile(current.taskId);
  if(!f.exists)throw Error('File unavailable');
  const size=f.size,handle=f.open(FileMode.ReadOnly);
  try{
   const header=await handle.readBytes(16);
   if(!f.exists||f.size!==size||!checkStudioMp4(size,header))throw Error('Invalid local MP4');
  }finally{handle.close();}
  return f;
 });
}
