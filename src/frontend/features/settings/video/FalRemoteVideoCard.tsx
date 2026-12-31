import * as Sharing from 'expo-sharing';
import {useCallback,useRef,useState} from 'react';
import {ActivityIndicator,Alert,Pressable,StyleSheet,Text,TextInput,View} from 'react-native';
import {useFocusEffect} from 'expo-router';
import {useTranslation} from 'react-i18next';
import {falConnection,type FalConnection,type FalRemoteRow} from '@/backend/ai/hayal/falNativeReader';
import {nativeFalReader,openFalLocal,saveFalLocal} from '@/backend/ai/hayal/falVideoNative';

/** Monitoring only: explicit owner-operated proxy, never a provider credential or paid submission. */
export default function FalRemoteVideoCard(){
 const {t}=useTranslation();
 const [address,setAddress]=useState(''),[token,setToken]=useState(''),[connected,setConnected]=useState(false);
 const [tasks,setTasks]=useState<FalRemoteRow[]>([]),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false);
 const [next,setNext]=useState<string|null>(null),[stack,setStack]=useState<string[]>(['']);
 const [saved,setSaved]=useState<Set<string>>(new Set());
 const connection=useRef<FalConnection|null>(null),focus=useRef<object|null>(null),operation=useRef<AbortController|null>(null),confirm=useRef<object|null>(null);
 const clear=useCallback(()=>{
  confirm.current=null;operation.current?.abort();operation.current=null;connection.current=null;
  setConnected(false);setTasks([]);setLoaded(false);setNext(null);setStack(['']);setSaved(new Set());setBusy(false);
 },[]);
 useFocusEffect(useCallback(()=>{const owner={};focus.current=owner;return ()=>{if(focus.current===owner){focus.current=null;clear();setAddress('');setToken('');}};},[clear]));
 const start=async(c:FalConnection,work:(signal:AbortSignal,current:()=>boolean)=>Promise<void>,timeout=30000)=>{
  const owner=focus.current;if(!owner||connection.current!==c||operation.current)return;
  const ctl=new AbortController();operation.current=ctl;setBusy(true);
  const current=()=>focus.current===owner&&connection.current===c&&operation.current===ctl&&!ctl.signal.aborted;
  const timer=setTimeout(()=>ctl.abort(),timeout);
  try{await work(ctl.signal,current);}
  catch{if(focus.current===owner&&connection.current===c&&operation.current===ctl)Alert.alert(t('falStudio.error'));}
  finally{clearTimeout(timer);if(operation.current===ctl){operation.current=null;setBusy(false);}}
 };
 const refresh=(c:FalConnection,cursors:string[])=>void start(c,async(signal,current)=>{
  const result=await nativeFalReader(c).history(cursors.at(-1)??'',signal);
  // Previously visited cursors may never create a pagination loop.
  if(result.nextCursor&&cursors.includes(result.nextCursor))throw Error('Invalid cursor');
  const local=new Set<string>();
  for(const row of result.tasks){if(!current())return;if(row.state==='completed'&&row.outputAvailable)try{if(await openFalLocal(c,row))local.add(row.taskId);}catch{/* corrupt files do not become available */}}
  if(current()){setTasks(result.tasks);setNext(result.nextCursor);setStack(cursors);setSaved(local);setLoaded(true);}
 });
 const connect=()=>{
  if(!focus.current||operation.current||confirm.current)return;
  let c:FalConnection;try{c=falConnection(address.trim(),token.trim());}catch{Alert.alert(t('falStudio.invalid'));return;}
  const owner=focus.current,proof={};confirm.current=proof;
  Alert.alert(t('falStudio.confirmTitle'),t('falStudio.confirmBody',{origin:c.origin}),[
   {text:t('falStudio.cancel'),style:'cancel',onPress:()=>{if(confirm.current===proof)confirm.current=null;}},
   {text:t('falStudio.connect'),onPress:()=>{if(focus.current!==owner||confirm.current!==proof)return;confirm.current=null;clear();connection.current=c;setConnected(true);setToken('');refresh(c,['']);}},
  ],{cancelable:false});
 };
 const check=(row:FalRemoteRow)=>{
  const c=connection.current;if(!c)return;
  void start(c,async(signal,current)=>{
   const result=await nativeFalReader(c).poll(row,signal);if(current())setTasks(old=>old.map(x=>x.taskId===result.taskId?result:x));
  });
 };
 const download=(row:FalRemoteRow)=>{
  const c=connection.current;if(!c)return;
  void start(c,async(signal,current)=>{
   const bytes=await nativeFalReader(c).download(row,signal);if(!current())return;
   await saveFalLocal(c,row,bytes,signal);if(!current())return;
   const file=await openFalLocal(c,row);if(!file)throw Error('Local file unavailable');
   if(current())setSaved(old=>new Set([...old,row.taskId]));
  });
 };
 const present=(row:FalRemoteRow,preview:boolean)=>{
  const c=connection.current;if(!c)return;
  void start(c,async(_signal,current)=>{
   const file=await openFalLocal(c,row);if(!file)throw Error('Local file unavailable');if(!current())return;
   if(preview){if(!await file.canPreview({mimeType:'video/mp4'}))throw Error('Preview unavailable');if(current())await file.preview({mimeType:'video/mp4'});}
   else{if(!await Sharing.isAvailableAsync())throw Error('Share unavailable');if(current())await Sharing.shareAsync(file.uri,{mimeType:'video/mp4'});}
  });
 };
 const button=(label:string,action:()=>void,disabled=false)=><Pressable accessibilityRole="button" disabled={disabled||busy} onPress={action} style={[S.button,(disabled||busy)&&S.disabled]}><Text style={S.buttonText}>{label}</Text></Pressable>;
 return <View style={S.card}>
  <Text style={S.label}>FAL / KLING</Text><Text style={S.head}>{t('falStudio.title')}</Text><Text style={S.body}>{t('falStudio.hint')}</Text>
  {!connected?<><TextInput accessibilityLabel={t('falStudio.address')} style={S.input} placeholder="https://…" placeholderTextColor="#8c9aad" value={address} editable={!busy} autoCapitalize="none" autoCorrect={false} maxLength={300} onChangeText={v=>{clear();setAddress(v);}}/>
   <TextInput accessibilityLabel={t('falStudio.token')} style={S.input} value={token} placeholder={t('falStudio.token')} placeholderTextColor="#8c9aad" editable={!busy} secureTextEntry autoCapitalize="none" autoCorrect={false} maxLength={512} onChangeText={v=>{clear();setToken(v);}}/>
   {button(t('falStudio.connect'),connect,!address||!token)}</>:<>
   <Text style={S.body}>{connection.current?.origin}</Text>
   <Pressable accessibilityRole="button" onPress={()=>{clear();setToken('');}} style={S.button}><Text style={S.buttonText}>{t('falStudio.disconnect')}</Text></Pressable>
   {button(t('falStudio.refresh'),()=>{const c=connection.current;if(c)refresh(c,stack);})}
  </>}
  {busy&&<ActivityIndicator color="#85e4cc"/>}
  {connected&&loaded&&<>
   {!tasks.length&&<Text style={S.body}>{t('videoStudio.historyEmpty')}</Text>}
   {tasks.map(row=><View style={S.job} key={row.taskId}>
    <Text style={S.head}>{t('falStudio.state.'+row.state)}</Text><Text selectable style={S.body}>{row.taskId}</Text>
    {row.state==='accepted'&&button(t('falStudio.check'),()=>check(row),Date.now()<row.nextPollAt)}
    {(row.state==='uncertain'||row.state==='submitting')&&<Text style={S.body}>{t('falStudio.reconcile')}</Text>}
    {row.state==='completed'&&row.outputAvailable&&button(t('falStudio.download'),()=>download(row),saved.has(row.taskId)||Date.now()<row.nextPollAt)}
    {saved.has(row.taskId)&&<>{button(t('videoStudio.localPreview'),()=>present(row,true))}{button(t('falStudio.share'),()=>present(row,false))}</>}
   </View>)}
   <View style={S.row}>{button(t('videoStudio.previous'),()=>{const c=connection.current;if(c)refresh(c,stack.slice(0,-1));},stack.length===1)}
   <Text style={S.body}>{stack.length}</Text>{button(t('videoStudio.next'),()=>{const c=connection.current;if(c&&next)refresh(c,[...stack,next]);},!next||stack.length>=100)}</View>
  </>}
 </View>;
}
const S=StyleSheet.create({card:{padding:16,backgroundColor:'#10242d',borderRadius:20,gap:12,borderWidth:1,borderColor:'#234754'},label:{fontSize:12,fontWeight:'700',letterSpacing:1.3,color:'#85e4cc'},head:{fontSize:18,fontWeight:'700',color:'#f4fffc'},body:{fontSize:14,lineHeight:21,color:'#b2c7cf'},input:{backgroundColor:'#08151c',borderWidth:1,borderColor:'#34616a',borderRadius:12,padding:12,color:'#f7ffff',fontSize:15},button:{padding:13,borderRadius:12,backgroundColor:'#213942',alignItems:'center'},disabled:{opacity:.45},buttonText:{fontWeight:'700',color:'#fff',textAlign:'center'},job:{borderTopWidth:1,borderColor:'#34616a',paddingTop:14,gap:10},row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8,flexWrap:'wrap'}});
