import { createMMKV } from 'react-native-mmkv';
import { validateVideoCheckpoint } from './videoStudioPolicy';
import type { VideoCheckpoint, VideoStore } from './runwayVideo';
/** Device-local job metadata; one JS runtime. No secret, prompt, output URL or media bytes. */
const db=createMMKV({id:'hayalai-runway-video-jobs'});
const locks=new Map<string,Promise<void>>();
const key=(id:string)=>'job:'+id;
export class LocalRunwayVideoStore implements VideoStore{
 async withTask<T>(id:string,work:()=>Promise<T>):Promise<T>{
  const prev=locks.get(id)??Promise.resolve();let release!:()=>void;
  const current=new Promise<void>(r=>release=r),queued=prev.then(()=>current);locks.set(id,queued);
  await prev;try{return await work();}finally{release();if(locks.get(id)===queued)locks.delete(id);}
 }
 async read(id:string):Promise<VideoCheckpoint|undefined>{
  const raw=db.getString(key(id));if(!raw)return undefined;
  if(raw.length>4096)throw new Error('invalid video job metadata');
  const s=JSON.parse(raw) as VideoCheckpoint;
  if(!validateVideoCheckpoint(s,id))throw new Error('invalid video job identity');
  return s;
 }
 async list():Promise<VideoCheckpoint[]>{
  const out:VideoCheckpoint[]=[];
  for(const k of db.getAllKeys().filter(k=>k.startsWith('job:'))){
   try{const s=await this.read(k.slice(4));if(s)out.push(s);}catch{/* invalid metadata is never replayed */}
  }
  return out;
 }
 async write(s:VideoCheckpoint):Promise<void>{
  if(!validateVideoCheckpoint(s,s.taskId))throw new Error('invalid video checkpoint');
  const raw=JSON.stringify(s);if(raw.length>4096)throw new Error('video job metadata limit');
  db.set(key(s.taskId),raw);
 }
}
