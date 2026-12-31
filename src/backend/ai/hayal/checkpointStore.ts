import { createMMKV } from 'react-native-mmkv';
import { validateStoredCheckpoint, type Checkpoint, type CheckpointStore } from './taskRouter';
/** One app JS runtime. Metadata only, no prompt, credentials, file body, or remote shell. */
const storage = createMMKV({ id: 'hayalai-task-checkpoints' });
const locks = new Map<string,Promise<void>>();
const key=(id:string)=>'task:'+id;
export class LocalCheckpointStore implements CheckpointStore {
 async withTask<T>(taskId:string,work:()=>Promise<T>):Promise<T>{
  const prev=locks.get(taskId)??Promise.resolve();let release!:()=>void;
  const current=new Promise<void>(r=>release=r);const q=prev.then(()=>current);locks.set(taskId,q);
  await prev;try{return await work();}finally{release();if(locks.get(taskId)===q)locks.delete(taskId);}
 }
 async read(taskId:string):Promise<Checkpoint|undefined>{
  const raw=storage.getString(key(taskId));if(!raw)return undefined;
  const state=JSON.parse(raw) as Checkpoint;
  if(!validateStoredCheckpoint(state,taskId))throw new Error('Stored task checkpoint invalid');
  return state;
 }
 async write(c:Checkpoint):Promise<void>{
  if(!validateStoredCheckpoint(c,c.taskId))throw new Error('Invalid task checkpoint');
  const raw=JSON.stringify(c);
  if(raw.length>16000)throw new Error('Local checkpoint metadata limit');
  storage.set(key(c.taskId),raw);
 }
}
