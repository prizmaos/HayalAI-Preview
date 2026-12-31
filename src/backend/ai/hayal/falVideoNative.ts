/** Native-only, explicit local storage for remote fal output. No fal credentials are stored.
 * Separate directory and opaque account/task digest prevent collision with Runway output. */
import * as Crypto from 'expo-crypto';
import {fetch} from 'expo/fetch';
import {Directory,File,FileMode,Paths} from 'expo-file-system';
import {falOutputId,makeFalReader,type FalConnection,type FalRemoteRow} from './falNativeReader';
import {checkStudioMp4,persistStudioVideo,videoFileName} from './videoStudioPolicy';
const base=()=>new Directory(Paths.document,'hayalai-fal-videos');
const activeWrites=new Set<string>();
const digest=(text:string)=>Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,text);
export const nativeFalReader=(connection:FalConnection)=>makeFalReader(connection,(url,init)=>fetch(url,init as Parameters<typeof fetch>[1]) as unknown as Promise<Response>);
async function outputId(connection:FalConnection,row:FalRemoteRow){
 if(row.state!=='completed'||!row.outputAvailable)throw Error('Output unavailable');return falOutputId(connection,row.taskId,digest);
}
export async function saveFalLocal(connection:FalConnection,row:FalRemoteRow,bytes:Uint8Array,signal:AbortSignal){
 const id=await outputId(connection,row);if(signal.aborted)throw Error('Cancelled');
 if(activeWrites.has(id))throw Error('File write in progress');activeWrites.add(id);
 try{
 const dir=base();dir.create({intermediates:true,idempotent:true});
 const entry=(name:string)=>new File(dir,name);
 return await persistStudioVideo(bytes,id,{
  async stat(name){const f=entry(name);if(!f.exists)return null;const size=f.size;if(typeof size!=='number'||!Number.isSafeInteger(size)||size<0)throw Error('Unknown size');return size;},
  async read(name){return entry(name).bytes();},
  async removeStage(name){if(name!==id+'.part')throw Error('Invalid stage');const f=entry(name);if(f.exists)f.delete();},
  async writeStage(name,data){if(signal.aborted)throw Error('Cancelled');const f=entry(name);f.create();await f.write(data);},
  async moveStage(source,destination){if(signal.aborted)throw Error('Cancelled');await entry(source).move(entry(destination),{overwrite:false});},
 });
 }finally{activeWrites.delete(id);}
}
export async function openFalLocal(connection:FalConnection,row:FalRemoteRow):Promise<File|null>{
 const id=await outputId(connection,row);const f=new File(base(),videoFileName(id));
 if(!f.exists)return null;
 const size=f.size,handle=f.open(FileMode.ReadOnly);
 try{const header=await handle.readBytes(16);if(!f.exists||f.size!==size||!checkStudioMp4(size,header))throw Error('Invalid local MP4');return f;}
 finally{handle.close();}
}
