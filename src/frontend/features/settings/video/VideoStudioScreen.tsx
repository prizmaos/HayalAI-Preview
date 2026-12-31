import * as Crypto from 'expo-crypto';
import * as Sharing from 'expo-sharing';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import type { VideoCheckpoint, VideoRequest } from '@/backend/ai/hayal/runwayVideo';
import { buildVideoConsent, createVideoConsentGate, resumeVideoState, selectStudioHistory, STUDIO_CREDITS, type StudioHistoryFilter } from '@/backend/ai/hayal/videoStudioPolicy';
import { getStudioAccount, saveStudioAccount, saveStudioVideo, studioController, openStudioVideo, studioStore } from '@/backend/ai/hayal/videoStudioNative';

import { useTranslation } from 'react-i18next';
import FalRemoteVideoCard from './FalRemoteVideoCard';

const states={submitting:'Gönderim sonucu bilinmiyor',accepted:'Sağlayıcı işi kabul etti',uncertain:'Gönderim sonucu belirsiz',rejected:'İstek reddedildi',failed:'İş tamamlanamadı',completed:'Video hazır',downloaded:'Cihaza kaydedildi'};
export default function VideoStudioScreen(){
 const {t}=useTranslation();
 const [filter,setFilter]=useState<StudioHistoryFilter>('all');
 const [accountOnly,setAccountOnly]=useState(false);
 const [page,setPage]=useState(0);
 const [account,setAccount]=useState(getStudioAccount);
 const [key,setKey]=useState('');
 const [prompt,setPrompt]=useState('');
 const [verified,setVerified]=useState(false);
 const [jobs,setJobs]=useState<VideoCheckpoint[]>([]);
 const [busy,setBusy]=useState(false);
 const active=useRef(false),focus=useRef<object|null>(null);
 const consent=useRef(createVideoConsentGate());
 const latest=useRef({accountRef:account,promptText:prompt.trim(),verified});
 latest.current={accountRef:account,promptText:prompt.trim(),verified};
 const reload=useCallback(async(owner:object)=>{const list=await studioStore.list();if(focus.current===owner)setJobs(list);},[]);
 useFocusEffect(useCallback(()=>{
  const owner={};focus.current=owner;setAccount(getStudioAccount());setBusy(active.current);
  void reload(owner).catch(()=>{if(focus.current===owner)Alert.alert('Video stüdyosu','Yerel işler okunamadı.');});
  return ()=>{if(focus.current===owner)focus.current=null;consent.current.invalidate();setVerified(false);setKey('');setPrompt('');};
 },[reload]));
 const history=selectStudioHistory(jobs,filter,accountOnly&&account?account:undefined,page);
 const run=async(work:(owner:object)=>Promise<void>)=>{
  const owner=focus.current;if(active.current||!owner)return;active.current=true;setBusy(true);
  try{await work(owner);}catch{if(focus.current===owner)Alert.alert('İşlem tamamlanamadı','Bağlantı veya yerel kayıt sorununu kontrol edin. Belirsiz işleri yeniden göndermeyin.');}
  finally{const visible=focus.current;if(visible){setAccount(getStudioAccount());try{await reload(visible);}catch{/* do not resubmit */}}active.current=false;if(focus.current)setBusy(false);}
 };
 const save=()=>void run(async(owner)=>{const id=await saveStudioAccount(key.trim());if(focus.current===owner){setAccount(id);setKey('');setVerified(false);setPage(0);}});
 const presentLocal=(j:VideoCheckpoint,preview:boolean)=>void run(async(owner)=>{
  try{
   const f=await openStudioVideo(j);
   if(focus.current!==owner)return;
   if(preview){
    if(!await f.canPreview({mimeType:'video/mp4'}))throw Error('Preview unavailable');
    if(focus.current!==owner)return;
    await f.preview({mimeType:'video/mp4'});
   }else{
    if(!await Sharing.isAvailableAsync())throw Error('Share unavailable');
    if(focus.current!==owner)return;
    await Sharing.shareAsync(f.uri,{mimeType:'video/mp4'});
   }
  }catch{
   if(focus.current===owner)Alert.alert(t('videoStudio.localUnavailable'));
  }
 });
 const prepare=()=>{
  const owner=focus.current;if(!owner||active.current||!account||!prompt.trim()||!verified)return;
  const req:VideoRequest={taskId:Crypto.randomUUID(),accountRef:account,promptText:prompt.trim(),ratio:'1280:720',duration:5};
  const token=consent.current.begin(req);if(!token)return;
  Alert.alert('Ücretli video işi', 'Runway · Seedance 2.5 · 720p · 5 saniye\nTahmini 150 kredi (1,50 USD). Bu metin Runway’e gönderilir. Hesabınızın güncel fiyat ve bütçe sınırını kontrol ettiyseniz yalnızca bu işi onaylayın. Otomatik tekrar veya ödeme yok.', [
   {text:'Vazgeç',style:'cancel',onPress:()=>consent.current.cancel(token)},
   {text:'150 krediyi onayla',style:'destructive',onPress:()=>{if(focus.current!==owner||!consent.current.consume(token,latest.current))return;void run(async(scope)=>{
    await studioController.submit(req,buildVideoConsent(req,true,true,STUDIO_CREDITS));if(focus.current===scope){setPrompt('');setVerified(false);}
   })}}
  ],{cancelable:true,onDismiss:()=>consent.current.cancel(token)});
 };
 const button=(label:string,action:()=>void,disabled=false,secondary=false)=><Pressable accessibilityRole="button" disabled={disabled||busy} onPress={action} style={[S.button,secondary&&S.secondary,(disabled||busy)&&S.disabled]}><Text style={S.buttonText}>{label}</Text></Pressable>;
 return <><Stack.Screen options={{title:'HayalAI Video Stüdyosu'}}/><ScrollView style={S.page} contentContainerStyle={S.content} keyboardShouldPersistTaps="handled">
  <View style={S.hero}><Text style={S.kicker}>HAYALAI / YARATICI STÜDYO</Text><Text style={S.title}>Fikrini videoya dönüştür</Text><Text style={S.body}>Runway Dev · Gerçek asenkron iş takibi. Video üretimi ücretlidir ve yalnızca açık onayınızla başlar.</Text></View>
  <View style={S.card}><Text style={S.label}>01 · Sağlayıcı hesabı</Text><Text style={S.body}>{account?'Anahtar bu cihazın güvenli kasasında kayıtlı.':'Runway API anahtarınızı girin.'} Hesap bakiyesi veya anahtar geçerliliği henüz doğrulanmamış olabilir.</Text>
  <TextInput style={S.input} placeholder="Runway API anahtarı" placeholderTextColor="#8c9aad" value={key} editable={!busy} onChangeText={setKey} secureTextEntry autoCorrect={false} autoCapitalize="none" maxLength={512}/>
  {button('Anahtarı güvenli kaydet',save,key.trim().length<16)}
  {button('Runway geliştirici hesabı',()=>void Linking.openURL('https://dev.runwayml.com/'),false,true)}
  </View>
  <View style={S.card}><Text style={S.label}>02 · Yeni video</Text><Text style={S.head}>Seedance 2.5</Text><Text style={S.body}>16:9 · 1280 × 720 · 5 saniye · 150 kredi (~1,50 USD)</Text>
  <Text style={S.body}>Bu aşamada yalnızca bu belgelenmiş boyut ve süre desteklenir. Özel veri, kimlik bilgileri veya bağlantı göndermeyin.</Text>
  <TextInput style={[S.input,S.prompt]} placeholder="Örn. Rüzgârda salınan bir kâğıt tekne..." placeholderTextColor="#8c9aad" multiline maxLength={1000} editable={!busy} value={prompt} onChangeText={setPrompt}/>
  <View style={S.row}><Text style={[S.body,{flex:1}]}>Sağlayıcı hesabındaki güncel ücreti ve yeterli harcama sınırını kontrol ettim.</Text><Switch value={verified} onValueChange={setVerified} disabled={busy}/></View>
  {button('İşi incele ve onayla',prepare,!account||!verified||!prompt.trim())}
  </View>
  <View style={S.card}><Text style={S.label}>03 · Yerel iş geçmişi</Text><Text style={S.body}>Uygulama kapansa bile kabul edilen işin kimliği saklanır. Belirsiz gönderimler tekrar başlatılmaz. Sonucu kontrol etmek için aşağıdaki düğmeyi kullanın.</Text>
  {busy&&<ActivityIndicator color="#85e4cc"/>}
  <View style={S.filterRow}>
   {button(t('videoStudio.historyAllAccounts'),()=>{setAccountOnly(false);setPage(0);},!accountOnly,true)}
   {button(t('videoStudio.historyCurrentAccount'),()=>{setAccountOnly(true);setPage(0);},!account||accountOnly,true)}
  </View>
  <View style={S.filterRow}>
   {button(t('videoStudio.historyAll',{n:history.counts.all}),()=>{setFilter('all');setPage(0);},filter==='all',true)}
   {button(t('videoStudio.historyActive',{n:history.counts.active}),()=>{setFilter('active');setPage(0);},filter==='active',true)}
   {button(t('videoStudio.historyReady',{n:history.counts.ready}),()=>{setFilter('ready');setPage(0);},filter==='ready',true)}
   {button(t('videoStudio.historyAttention',{n:history.counts.attention}),()=>{setFilter('attention');setPage(0);},filter==='attention',true)}
  </View>
  <Text style={S.body}>{t('videoStudio.historyPage',{total:history.total,page:history.page+1,pages:history.pageCount})}</Text>
  {!history.total&&<Text style={S.body}>{t('videoStudio.historyEmpty')}</Text>}
  {history.rows.map(j=>{const state=resumeVideoState(j.state);return <View key={j.taskId} style={S.job}><Text style={S.head}>{states[state]}</Text><Text style={S.body}>İş: {j.taskId.slice(0,8)} · 150 kredi tahmini</Text>{j.jobId&&<Text selectable style={S.body}>Sağlayıcı ID: {j.jobId}</Text>}
   {state==='accepted'&&button('Durumu kontrol et',()=>void run(async()=>{await studioController.poll(j.taskId);}),false,true)}
   {state==='uncertain'&&button('Sağlayıcı panelini kontrol et',()=>void Linking.openURL('https://dev.runwayml.com/'),false,true)}
   {state==='completed'&&j.outputAvailable&&button('MP4 dosyasını cihaza kaydet',()=>void run(async()=>{await studioController.download(j.taskId,saveStudioVideo);}))}
   {state==='completed'&&!j.outputAvailable&&<Text style={S.body}>Doğrulanmış indirme adresi yok; sağlayıcı panelini kullanın.</Text>}
   {state==='downloaded'&&<>
    <Text style={S.body}>{t('videoStudio.localPreviewNotice')}</Text>
    {button(t('videoStudio.localPreview'),()=>presentLocal(j,true),false,true)}
    {button('Yerel MP4 paylaş',()=>presentLocal(j,false),false,true)}
   </>}
   </View>;})}
   <View style={S.filterRow}>{button(t('videoStudio.previous'),()=>setPage(history.page-1),history.page===0,true)}{button(t('videoStudio.next'),()=>setPage(history.page+1),history.page===history.pageCount-1,true)}</View>
  </View>
  <FalRemoteVideoCard/>
 </ScrollView></>;
}
const S=StyleSheet.create({
 page:{flex:1,backgroundColor:'#08151c'},content:{padding:16,gap:14,paddingBottom:36},hero:{padding:22,borderRadius:24,backgroundColor:'#12343c',gap:10},kicker:{fontSize:11,fontWeight:'700',letterSpacing:2,color:'#85e4cc'},title:{fontSize:28,fontWeight:'800',color:'#f3fffb'},label:{fontSize:12,fontWeight:'700',letterSpacing:1.3,color:'#85e4cc'},body:{fontSize:14,lineHeight:21,color:'#b2c7cf'},head:{fontSize:18,fontWeight:'700',color:'#f4fffc'},card:{padding:16,backgroundColor:'#10242d',borderRadius:20,gap:12,borderWidth:1,borderColor:'#234754'},row:{flexDirection:'row',alignItems:'center',gap:12},input:{backgroundColor:'#08151c',borderWidth:1,borderColor:'#34616a',borderRadius:12,padding:12,color:'#f7ffff',fontSize:15},prompt:{minHeight:110,textAlignVertical:'top'},button:{padding:13,borderRadius:12,backgroundColor:'#24816f',alignItems:'center'},secondary:{backgroundColor:'#213942'},disabled:{opacity:.45},buttonText:{fontWeight:'700',color:'#fff',textAlign:'center'},filterRow:{flexDirection:'row',flexWrap:'wrap',gap:8},job:{borderTopWidth:1,borderColor:'#34616a',paddingTop:14,gap:10}
});
