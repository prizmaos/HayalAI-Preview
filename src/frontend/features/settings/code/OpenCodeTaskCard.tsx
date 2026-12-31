import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { randomUUID, digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { useTranslation } from 'react-i18next';
import { makeOpenCodeTask, type OpenCodeDraft, type OpenCodeTask } from '@/backend/ai/hayal/openCodeTask';
import { createOpenCodeClient, sameOpenCodeIdentity, type OpenCodeReceipt, type OpenCodeIdentity, type OpenCodeQueuePage } from '@/backend/ai/hayal/openCodeClient';
import type { OpenCodeResult } from '@/backend/ai/hayal/openCodeResult';
import { deriveOpenCodeScope, type OpenCodeHistoryRow } from '@/backend/ai/hayal/openCodeHistory';
import { openCodeHistory } from '@/backend/ai/hayal/openCodeHistoryNative';
import { shareTextFile } from '@/frontend/appShell/fileExport/shareFile';

type Draft=Omit<OpenCodeDraft,'id'>;
const empty:Draft={project:'',model:'',mode:'review',prompt:''};
export default function OpenCodeTaskCard(){
 const {t}=useTranslation();
 const [draft,setDraft]=useState<Draft>(empty),[busy,setBusy]=useState(false),[error,setError]=useState(false);
 const [address,setAddress]=useState(''),[token,setToken]=useState(''),[jobId,setJobId]=useState(''),[status,setStatus]=useState<OpenCodeReceipt|null>(null);
 const [review,setReview]=useState<OpenCodeResult|null>(null),[reviewError,setReviewError]=useState(false);
 const [history,setHistory]=useState<OpenCodeHistoryRow[]|null>(null),[historyPage,setHistoryPage]=useState(0);
 const [remotePage,setRemotePage]=useState<OpenCodeQueuePage|null>(null),[queueError,setQueueError]=useState(false);
 const connection=useRef({address:'',token:''}),lastTask=useRef<OpenCodeIdentity|null>(null);
 const current=useRef<Draft>(empty),scope=useRef<AbortController|null>(null),pending=useRef(false);
 useFocusEffect(useCallback(()=>{
  const owner=new AbortController();scope.current=owner;
  return ()=>{owner.abort();if(scope.current===owner){scope.current=null;current.current=empty;setDraft(empty);connection.current={address:'',token:''};setAddress('');setToken('');setStatus(null);setReview(null);setReviewError(false);setJobId('');setHistory(null);setHistoryPage(0);setRemotePage(null);setQueueError(false);lastTask.current=null;pending.current=false;setBusy(false);setError(false);}};
 },[]));
 const change=(patch:Partial<Draft>)=>{if(pending.current)return;current.current={...current.current,...patch};setDraft(current.current);setError(false);};
 const changeConnection=(field:'address'|'token',value:string)=>{
  if(pending.current)return;connection.current={...connection.current,[field]:value};setError(false);setStatus(null);setReview(null);setReviewError(false);setJobId('');setHistory(null);setHistoryPage(0);setRemotePage(null);setQueueError(false);lastTask.current=null;
  if(field==='address')setAddress(value);else setToken(value);
 };
 const digest=(raw:string)=>digestStringAsync(CryptoDigestAlgorithm.SHA256,raw);
 const workerScope=(conn:{address:string;token:string})=>deriveOpenCodeScope(conn.address,conn.token,digest);
 const worker=()=>createOpenCodeClient(connection.current.address,connection.current.token,fetch,raw=>digestStringAsync(CryptoDigestAlgorithm.SHA256,raw));
 const stageTask=()=>{
  const owner=scope.current,snapshot=current.current,conn=connection.current;
  if(!owner||owner.signal.aborted||pending.current||jobId)return;
  let task:OpenCodeTask,client:ReturnType<typeof createOpenCodeClient>;
  try{task=makeOpenCodeTask({...snapshot,id:randomUUID()});client=worker();}catch{setError(true);return;}
  pending.current=true;setBusy(true);
  const release=()=>{if(scope.current===owner){pending.current=false;setBusy(false);}};
  Alert.alert(t('openCode.stage'),conn.address+'\n'+task.project+' · '+task.model+'\n'+t('openCode.stageConfirm'),[
   {text:t('openCode.cancel'),style:'cancel',onPress:release},
   {text:t('openCode.stage'),onPress:()=>{
    if(scope.current!==owner||owner.signal.aborted||current.current!==snapshot||connection.current!==conn){release();return;}
    // Keep ID even if request fails: check rather than silently resubmitting.
    setJobId(task.id);setStatus(null);setReview(null);setReviewError(false);setError(false);
    void (async()=>{
     const [sha256,accountScope]=await Promise.all([digest(JSON.stringify(task)),workerScope(conn)]);
     if(scope.current!==owner||owner.signal.aborted||connection.current!==conn)return;
     // If persistence fails, do not POST. A crash after prepare remains unconfirmed.
     openCodeHistory.prepare(accountScope,task,sha256,Date.now());
     lastTask.current={id:task.id,project:task.project,model:task.model,mode:task.mode,sha256};setHistory(openCodeHistory.list(accountScope));setHistoryPage(0);
     const result=await client.stage(task,owner.signal);
     openCodeHistory.reconcile(accountScope,result,Date.now());
     if(scope.current===owner&&!owner.signal.aborted&&connection.current===conn){setStatus(result);setHistory(openCodeHistory.list(accountScope));}

    })().catch(()=>{if(scope.current===owner&&!owner.signal.aborted)setError(true);}).finally(release);
   }}
  ],{cancelable:false});
 };
 const poll=()=>{
  const owner=scope.current,id=jobId,conn=connection.current;
  if(!owner||owner.signal.aborted||pending.current||!id)return;
  let client:ReturnType<typeof createOpenCodeClient>;try{client=worker();}catch{setError(true);return;}
  pending.current=true;setBusy(true);setError(false);setReview(null);setReviewError(false);
  void (async()=>{
   const accountScope=await workerScope(conn);
   if(scope.current!==owner||owner.signal.aborted||connection.current!==conn)return;
   const result=await client.status(id,owner.signal);
   const known=lastTask.current;if(known&&!sameOpenCodeIdentity(known,result))throw Error('Receipt mismatch');
   openCodeHistory.reconcile(accountScope,result,Date.now());
   if(scope.current===owner&&!owner.signal.aborted&&connection.current===conn){setStatus(result);setHistory(openCodeHistory.list(accountScope));setHistoryPage(0);}
  })().catch(()=>{if(scope.current===owner&&!owner.signal.aborted)setError(true);}).finally(()=>{if(scope.current===owner){pending.current=false;setBusy(false);}});
 };
 const loadReview=()=>{
  const owner=scope.current,conn=connection.current,selected=status;
  if(!owner||owner.signal.aborted||pending.current||!selected||selected.id!==jobId||(selected.status!=='exited'&&selected.status!=='failed'))return;
  let client:ReturnType<typeof createOpenCodeClient>;try{client=worker();}catch{setReviewError(true);return;}
  pending.current=true;setBusy(true);setReview(null);setReviewError(false);
  void client.result(selected,owner.signal).then(result=>{
   if(scope.current===owner&&!owner.signal.aborted&&connection.current===conn)setReview(result);
  }).catch(()=>{if(scope.current===owner&&!owner.signal.aborted&&connection.current===conn)setReviewError(true);}).finally(()=>{if(scope.current===owner){pending.current=false;setBusy(false);}});
 };
 const reloadHistory=()=>{
  const owner=scope.current,conn=connection.current;
  if(!owner||owner.signal.aborted||pending.current)return;
  pending.current=true;setBusy(true);setError(false);
  void workerScope(conn).then(accountScope=>{
   if(scope.current===owner&&!owner.signal.aborted&&connection.current===conn){setHistory(openCodeHistory.list(accountScope));setHistoryPage(0);}
  }).catch(()=>{if(scope.current===owner&&!owner.signal.aborted)setError(true);}).finally(()=>{if(scope.current===owner){pending.current=false;setBusy(false);}});
 };
 const loadRemoteQueue=(cursor:string|null)=>{
  const owner=scope.current,conn=connection.current;
  if(!owner||owner.signal.aborted||pending.current)return;
  let client:ReturnType<typeof createOpenCodeClient>;try{client=worker();}catch{setQueueError(true);setRemotePage(null);return;}
  pending.current=true;setBusy(true);setRemotePage(null);setQueueError(false);
  void client.list(cursor,10,owner.signal).then(page=>{
   if(scope.current===owner&&!owner.signal.aborted&&connection.current===conn)setRemotePage(page);
  }).catch(()=>{if(scope.current===owner&&!owner.signal.aborted&&connection.current===conn)setQueueError(true);}).finally(()=>{if(scope.current===owner){pending.current=false;setBusy(false);}});
 };
 const renderedConnection=connection.current,renderedOwner=scope.current;
 const selectJob=(row:OpenCodeIdentity)=>{
  if(pending.current||!renderedOwner||renderedOwner.signal.aborted||scope.current!==renderedOwner||connection.current!==renderedConnection)return;
  lastTask.current={id:row.id,project:row.project,model:row.model,mode:row.mode,sha256:row.sha256};
  // The list snapshot never updates local status automatically. Explicit poll revalidates identity.
  setJobId(row.id);setStatus(null);setReview(null);setReviewError(false);setError(false);
 };
 const exportTask=()=>{
  const owner=scope.current,snapshot=current.current;
  if(!owner||owner.signal.aborted||pending.current)return;
  let task:OpenCodeTask;
  try{task=makeOpenCodeTask({...snapshot,id:randomUUID()});}catch{setError(true);return;}
  pending.current=true;setBusy(true);
  const release=()=>{if(scope.current===owner){pending.current=false;setBusy(false);}};
  Alert.alert(t('openCode.export'),t('openCode.confirm'),[
   {text:t('openCode.cancel'),style:'cancel',onPress:release},
   {text:t('openCode.export'),onPress:()=>{
    if(scope.current!==owner||owner.signal.aborted||current.current!==snapshot){release();return;}
    void shareTextFile(async()=>({text:JSON.stringify(task,null,2)+'\n',filename:'hayalai-opencode-'+task.id+'.json',mediaType:'application/json'}),owner.signal)
     .catch(()=>{if(scope.current===owner&&!owner.signal.aborted)setError(true);}).finally(release);
   }}
  ],{cancelable:false});
 };
 return <View style={S.card}>
  <Text style={S.kicker}>HAYALAI / OPENCODE</Text>
  <Text style={S.head}>{t('openCode.title')}</Text>
  <Text style={S.body}>{t('openCode.project')}</Text>
  <TextInput accessibilityLabel={t('openCode.project')} value={draft.project} editable={!busy} onChangeText={project=>change({project})} autoCapitalize="none" autoCorrect={false} maxLength={63} placeholder="hayalos" placeholderTextColor="#91aebd" style={S.input}/>
  <Text style={S.body}>{t('openCode.model')}</Text>
  <TextInput accessibilityLabel={t('openCode.model')} value={draft.model} editable={!busy} onChangeText={model=>change({model})} autoCapitalize="none" autoCorrect={false} maxLength={193} placeholder="provider/model" placeholderTextColor="#91aebd" style={S.input}/>
  <View style={S.row}>{(['review','edit'] as const).map(mode=><Pressable key={mode} accessibilityRole="button" accessibilityState={{selected:draft.mode===mode,disabled:busy}} disabled={busy} onPress={()=>change({mode})} style={[S.option,draft.mode===mode&&S.selected]}><Text style={S.buttonText}>{t('openCode.'+mode)}</Text></Pressable>)}</View>
  <TextInput accessibilityLabel={t('openCode.prompt')} placeholder={t('openCode.prompt')} placeholderTextColor="#91aebd" value={draft.prompt} editable={!busy} onChangeText={prompt=>change({prompt})} multiline maxLength={20000} style={[S.input,S.prompt]}/>
  {error&&!address&&!token&&<Text accessibilityRole="alert" style={S.error}>{t('openCode.error')}</Text>}
  <Pressable accessibilityRole="button" disabled={busy||!draft.project||!draft.model||!draft.prompt.trim()} onPress={exportTask} style={[S.selected,S.option,(busy||!draft.project||!draft.model||!draft.prompt.trim())&&S.disabled]}><Text style={S.buttonText}>{t('openCode.export')}</Text></Pressable>
  <View style={S.divider}>
   <Text style={S.head}>{t('openCode.worker')}</Text>
   <Text style={S.body}>{t('openCode.workerHint')}</Text>
   <TextInput accessibilityLabel={t('openCode.workerAddress')} placeholder="https://..." placeholderTextColor="#91aebd" editable={!busy} autoCapitalize="none" autoCorrect={false} value={address} onChangeText={v=>changeConnection('address',v)} maxLength={300} style={S.input}/>
   <TextInput accessibilityLabel={t('openCode.token')} placeholder={t('openCode.token')} placeholderTextColor="#91aebd" secureTextEntry editable={!busy} autoCapitalize="none" autoCorrect={false} value={token} onChangeText={v=>changeConnection('token',v)} maxLength={128} style={S.input}/>
   <Pressable accessibilityRole="button" disabled={busy||!!jobId||!address||!token||!draft.project||!draft.model||!draft.prompt.trim()} onPress={stageTask} style={[S.option,S.selected,(busy||!!jobId||!address||!token||!draft.project||!draft.model||!draft.prompt.trim())&&S.disabled]}><Text style={S.buttonText}>{t('openCode.stage')}</Text></Pressable>
   <TextInput accessibilityLabel={t('openCode.jobId')} placeholder={t('openCode.jobId')} placeholderTextColor="#91aebd" editable={!busy&&!lastTask.current} value={jobId} onChangeText={v=>{setJobId(v);setStatus(null);setReview(null);setReviewError(false);setError(false);}} autoCorrect={false} autoCapitalize="none" maxLength={36} style={S.input}/>
   <Pressable accessibilityRole="button" disabled={busy||!jobId||!address||!token} onPress={poll} style={[S.option,(busy||!jobId||!address||!token)&&S.disabled]}><Text style={S.buttonText}>{t('openCode.poll')}</Text></Pressable>
   {jobId&&<Text selectable style={S.body}>{jobId}</Text>}
   {status&&<View style={S.divider}><Text style={S.head}>{t('openCode.status.'+status.status)}</Text><Text style={S.body}>{status.project} · {status.model}</Text></View>}
   {status&&status.id===jobId&&(status.status==='exited'||status.status==='failed')&&<View style={S.divider}>
    <Text style={S.head}>{t('openCode.resultTitle')}</Text>
    <Text style={S.body}>{t('openCode.resultHint')}</Text>
    <Pressable accessibilityRole="button" disabled={busy} onPress={loadReview} style={[S.option,busy&&S.disabled]}><Text style={S.buttonText}>{t('openCode.resultLoad')}</Text></Pressable>
    {reviewError&&<Text accessibilityRole="alert" style={S.error}>{t('openCode.resultError')}</Text>}
    {review&&review.receipt.id===jobId&&review.receipt.sha256===status.sha256&&<View style={S.divider}>
     <Text selectable style={S.body}>{review.summary}</Text>
     <Text selectable style={S.body}>SHA-256: {review.summarySha256}</Text>
    </View>}
   </View>}
   {!!jobId&&(lastTask.current?.id===jobId||history?.some(row=>row.id===jobId))&&<Pressable accessibilityRole="button" disabled={busy} style={S.option} onPress={()=>{const owner=scope.current,id=jobId;Alert.alert(t('openCode.historyClose'),t('openCode.historyCloseHint'),[{text:t('openCode.cancel'),style:'cancel'},{text:t('openCode.historyClose'),onPress:()=>{if(scope.current===owner&&!owner?.signal.aborted&&!pending.current&&id===jobId&&(!lastTask.current||lastTask.current.id===id)){lastTask.current=null;setJobId('');setStatus(null);setReview(null);setReviewError(false);setError(false);}}}]);}}><Text style={S.buttonText}>{t('openCode.historyClose')}</Text></Pressable>}
   <View style={S.divider}>
    <Text style={S.head}>{t('openCode.history')}</Text>
    <Text style={S.body}>{t('openCode.historyHint')}</Text>
    <Pressable accessibilityRole="button" disabled={busy||!address||!token} onPress={reloadHistory} style={[S.option,(busy||!address||!token)&&S.disabled]}><Text style={S.buttonText}>{t('openCode.historyReload')}</Text></Pressable>
    {history?.length===0&&<Text style={S.body}>{t('openCode.historyEmpty')}</Text>}
    {history?.slice(historyPage*8,historyPage*8+8).map(row=><Pressable key={row.id} accessibilityRole="button" disabled={busy} style={[S.option,jobId===row.id&&S.selected]} onPress={()=>selectJob(row)}>
     <Text style={S.buttonText}>{row.project} · {t('openCode.status.'+row.status)}</Text><Text style={S.body}>{row.model}</Text><Text selectable style={S.body}>{row.id}</Text>
    </Pressable>)}
    {!!history&&history.length>8&&<View style={S.row}>
     <Pressable accessibilityRole="button" disabled={busy||historyPage===0} onPress={()=>setHistoryPage(p=>Math.max(0,p-1))} style={[S.option,historyPage===0&&S.disabled]}><Text style={S.buttonText}>{t('videoStudio.previous')}</Text></Pressable>
     <Text style={S.body}>{historyPage+1}/{Math.ceil(history.length/8)}</Text>
     <Pressable accessibilityRole="button" disabled={busy||((historyPage+1)*8>=history.length)} onPress={()=>setHistoryPage(p=>p+1)} style={[S.option,((historyPage+1)*8>=history.length)&&S.disabled]}><Text style={S.buttonText}>{t('videoStudio.next')}</Text></Pressable>
    </View>}
   </View>
   <View style={S.divider}>
    <Text style={S.head}>{t('openCode.queueTitle')}</Text>
    <Text style={S.body}>{t('openCode.queueHint')}</Text>
    <Pressable accessibilityRole="button" disabled={busy||!address||!token} onPress={()=>loadRemoteQueue(null)} style={[S.option,(busy||!address||!token)&&S.disabled]}><Text style={S.buttonText}>{t('openCode.queueRefresh')}</Text></Pressable>
    {queueError&&<Text accessibilityRole="alert" style={S.error}>{t('openCode.queueError')}</Text>}
    {remotePage?.items.length===0&&<Text style={S.body}>{t('openCode.queueEmpty')}</Text>}
    {remotePage?.items.map(row=>row.status==='blocked'?<View key={row.id} style={S.option}>
     <Text style={S.body}>{t('openCode.queueBlocked')}</Text><Text selectable style={S.body}>{row.id}</Text>
    </View>:<Pressable key={row.id} accessibilityRole="button" disabled={busy} style={[S.option,jobId===row.id&&S.selected]} onPress={()=>selectJob(row)}>
     <Text style={S.buttonText}>{row.project} · {t('openCode.status.'+row.status)}</Text><Text style={S.body}>{row.model}</Text><Text selectable style={S.body}>{row.id}</Text>
    </Pressable>)}
    {!!remotePage?.nextCursor&&<Pressable accessibilityRole="button" disabled={busy} onPress={()=>loadRemoteQueue(remotePage.nextCursor)} style={[S.option,busy&&S.disabled]}><Text style={S.buttonText}>{t('videoStudio.next')}</Text></Pressable>}
   </View>
   {error&&<Text accessibilityRole="alert" style={S.error}>{t('openCode.workerError')}</Text>}
  </View>
 </View>;
}
const S=StyleSheet.create({
 card:{padding:16,backgroundColor:'#10242d',borderRadius:20,gap:12,borderWidth:1,borderColor:'#234754'},
 kicker:{fontSize:11,fontWeight:'700',letterSpacing:2,color:'#85e4cc'},head:{fontSize:18,fontWeight:'700',color:'#f4fffc'},
 body:{fontSize:14,lineHeight:21,color:'#b2c7cf'},input:{color:'#edfffa',backgroundColor:'#08151c',borderColor:'#34616a',borderWidth:1,borderRadius:12,padding:12},
 divider:{borderTopWidth:1,borderColor:'#34616a',paddingTop:12,gap:10},prompt:{minHeight:110,textAlignVertical:'top'},row:{flexDirection:'row',gap:8},option:{padding:12,borderRadius:12,backgroundColor:'#25444c',flexGrow:1,alignItems:'center'},
 selected:{backgroundColor:'#24816f'},buttonText:{fontWeight:'700',color:'#fff',textAlign:'center'},error:{color:'#ffb8b8'},disabled:{opacity:.45},
});
