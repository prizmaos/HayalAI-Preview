import { useCallback, useRef, useState } from 'react';
import OpenCodeTaskCard from './OpenCodeTaskCard';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { File, FileMode } from 'expo-file-system';
import { readCodeText, canCommitCodeImport } from './codeTextImport';
import { inspectCodePatch, simulateCodePatchFile, pagePatchText, type PatchReview, type PatchSimulation } from '@/backend/ai/hayal/codePatchReview';
import { useTranslation } from 'react-i18next';
import { shareTextFile } from '@/frontend/appShell/fileExport/shareFile';

const simulationError = {
 invalid_patch:'codeStudio.errorPatch',invalid_base:'codeStudio.errorBase',
 file_missing:'codeStudio.errorFile',mismatch:'codeStudio.errorMismatch',too_large:'codeStudio.errorLimit',
} as const;
export default function CodeStudioScreen() {
 const {t}=useTranslation();
 const [selectedPath,setSelectedPath]=useState<string|null>(null);
 const selected=useRef<string|null>(null),revision=useRef(0);
 const [importError,setImportError]=useState<{kind:'patch'|'original';reason:'too_large'|'unreadable'|'invalid_text'}|null>(null);
 const [base,setBase]=useState('');
 const [simulation,setSimulation]=useState<PatchSimulation|null>(null);
 const [page,setPage]=useState(0);
 const clearSimulation=useCallback(()=>{selected.current=null;setSelectedPath(null);setBase('');setSimulation(null);setPage(0);},[]);
 const preview=simulation?.ok?pagePatchText(simulation.text,page):null;
 const [patch,setPatch]=useState('');
 const [review,setReview]=useState<PatchReview|null>(null);
 const [busy,setBusy]=useState(false);
 const current=useRef(''), focus=useRef<AbortController|null>(null), pending=useRef(false);
 useFocusEffect(useCallback(()=>{
  const controller=new AbortController();focus.current=controller;
  return ()=>{controller.abort();if(focus.current===controller)focus.current=null;revision.current++;current.current='';setPatch('');setReview(null);clearSimulation();setImportError(null);pending.current=false;setBusy(false);};
 },[clearSimulation]));
 const change=(value:string)=>{revision.current++;current.current=value;setPatch(value);setReview(null);clearSimulation();setImportError(null);};
 const selectFile=(path:string)=>{if(selected.current===path)return;revision.current++;selected.current=path;setSelectedPath(path);setBase('');setSimulation(null);setPage(0);setImportError(null);};
 const changeBase=(value:string)=>{revision.current++;setBase(value);setSimulation(null);setPage(0);setImportError(null);};
 const pickLocalText=async(kind:'patch'|'original')=>{
  const owner=focus.current;
  if(!owner||owner.signal.aborted||pending.current||busy||(kind==='original'&&!selected.current))return;
  const snapshot={owner,revision:revision.current,path:selected.current};
  const isCurrent=()=>canCommitCodeImport(snapshot,{owner:focus.current,revision:revision.current,path:selected.current});
  pending.current=true;setBusy(true);setImportError(null);
  try{
   const picked=await DocumentPicker.getDocumentAsync({multiple:false,copyToCacheDirectory:false,type:'*/*'});
   if(!isCurrent()||picked.canceled)return;
   if(picked.assets.length!==1){setImportError({kind,reason:'unreadable'});return;}
   const asset=picked.assets[0];
   if(!/^(?:file|content):\/\//i.test(asset.uri)){setImportError({kind,reason:'unreadable'});return;}
   const result=await readCodeText(()=>new File(asset.uri).open(FileMode.ReadOnly),asset.size,owner.signal);
   if(!isCurrent())return;
   if(!result.ok){if(result.reason!=='stale')setImportError({kind,reason:result.reason});return;}
   if(kind==='patch')change(result.text);else changeBase(result.text);
  }catch{if(isCurrent())setImportError({kind,reason:'unreadable'});}
  finally{if(focus.current===owner){pending.current=false;setBusy(false);}}
 };
 const simulate=()=>{
  if(!review?.ok||review.text!==current.current||!selectedPath||!focus.current||focus.current.signal.aborted||busy)return;
  setSimulation(simulateCodePatchFile(review.text,selectedPath,base));setPage(0);
 };
 const exportReviewed=()=>{
  if(!review?.ok||review.restricted||review.text!==current.current||pending.current||!focus.current)return;
  const snapshot=review.text;const owner=focus.current;pending.current=true;
  Alert.alert('İncelenen kod farkını paylaş?',
   'Bu metin uygulamadan dışarı paylaşılacaktır. Gizli bilgi denetimi yalnızca belirgin örnekleri tanır. Dosyayı okuyucu uygulamanın erişimine açmadan önce içeriği kontrol edin. Hiçbir dosya değiştirilmez ve komut çalıştırılmaz.',
   [{text:'Vazgeç',style:'cancel',onPress:()=>{if(focus.current===owner)pending.current=false;}},
    {text:'Paylaş',onPress:()=>{if(focus.current!==owner||owner.signal.aborted||current.current!==snapshot){if(focus.current===owner)pending.current=false;return;}
     const checked=inspectCodePatch(snapshot);if(!checked.ok||checked.restricted){pending.current=false;return;}
     setBusy(true);
     void shareTextFile(async()=>({text:snapshot,filename:'hayalai-reviewed.patch',mediaType:'text/x-diff'}),owner.signal)
       .catch(()=>{if(!owner.signal.aborted)Alert.alert('Paylaşılamadı','Dosya paylaşımını ve cihaz izinlerini kontrol edin.');})
       .finally(()=>{if(focus.current===owner){pending.current=false;setBusy(false);}});
    }}],{cancelable:false});
 };
 const importNotice=(kind:'patch'|'original')=>importError?.kind===kind?<Text style={S.warn} accessibilityRole="alert">{t(importError.reason==='too_large'?'codeStudio.errorLimit':importError.reason==='invalid_text'?'codeStudio.importInvalid':'codeStudio.importUnreadable')}</Text>:null;
 const button=(label:string,fn:()=>void,disabled=false)=><Pressable accessibilityRole="button" disabled={disabled||busy} onPress={fn} style={[S.button,(disabled||busy)&&S.disabled]}><Text style={S.buttonText}>{label}</Text></Pressable>;
 return <><Stack.Screen options={{title:'HayalAI Kod Stüdyosu'}}/><ScrollView style={S.page} contentContainerStyle={S.content} keyboardShouldPersistTaps="handled">
  <View style={S.hero}><Text style={S.kicker}>HAYALAI / KOD İNCELEME</Text><Text style={S.title}>Değişiklikleri gör, karar ver.</Text><Text style={S.body}>Git metin farkını yapıştır, dosya ve satır değişikliklerini yerel olarak doğrula. Bu ekran kod çalıştırmaz, depoya yazmaz ve sağlayıcıya veri göndermez.</Text></View>
  <OpenCodeTaskCard/>
  <View style={S.card}><Text style={S.head}>01 · Kod farkı</Text><Text style={S.body}>Standart git diff biçimi. En fazla 200.000 karakter ve 100 dosya. Özel içerik gereksiz yere yapıştırılmamalı; ekrandan çıkınca taslak temizlenir.</Text>
   <TextInput accessibilityLabel="Git metin farkı" multiline maxLength={200001} editable={!busy} autoCapitalize="none" autoCorrect={false} value={patch} onChangeText={change} placeholder="diff --git a/src/main.ts b/src/main.ts" placeholderTextColor="#91aebd" style={S.input}/>
   {button(t('codeStudio.pickPatch'),()=>void pickLocalText('patch'))}
   {importNotice('patch')}
   {button('Farkı incele',()=>{revision.current++;clearSimulation();setReview(inspectCodePatch(current.current));},!patch.trim()||patch.length>200000)}
   {patch.length>200000&&<Text style={S.warn}>{t('codeStudio.errorLimit')}</Text>}
   {button('Metni temizle',()=>change(''),!patch)}
  </View>
  {review&&<View style={S.card}><Text style={S.head}>02 · İnceleme sonucu</Text>
   {!review.ok?<Text style={S.warn}>{review.error}</Text>:<>
    <View style={S.stats}><Text style={S.stat}>{review.files.length} dosya</Text><Text style={S.plus}>+{review.added}</Text><Text style={S.minus}>−{review.removed}</Text></View>
    {review.files.map(f=><View key={f.path} style={S.file}><Text selectable style={S.fileName}>{f.path}</Text><Text style={S.body}>{f.kind==='add'?'Yeni dosya':f.kind==='delete'?'Silinen dosya':'Değişiklik'} · {f.hunks} blok · +{f.added} / −{f.removed}</Text>
     <Pressable accessibilityRole="button" accessibilityState={{selected:selectedPath===f.path,disabled:busy}} disabled={busy} onPress={()=>selectFile(f.path)} style={[S.select,selectedPath===f.path&&S.selected]}>
      <Text style={S.buttonText}>{t(selectedPath===f.path?'codeStudio.selected':'codeStudio.select')}</Text>
     </Pressable>
    </View>)}
    <Text style={review.restricted?S.warn:S.body}>{review.restricted?'Hassas bir yol veya olası kimlik bilgisi tespit edildi. Bu farkın dışa aktarımı engellendi.':'Belirgin hassas işaret bulunmadı; bu bir güvenlik garantisi değildir. İçeriği kendin kontrol et.'}</Text>
    {button('İncelenen .patch dosyasını paylaş',exportReviewed,review.restricted)}
   </>}
  </View>}
  {review?.ok&&selectedPath&&<View style={S.card}>
   <Text style={S.head}>{t('codeStudio.title')}</Text>
   <Text selectable style={S.fileName}>{selectedPath}</Text>
   <Text style={S.body}>{t('codeStudio.hint')}</Text>
   <TextInput accessibilityLabel={t('codeStudio.original')} multiline maxLength={200001} editable={!busy} autoCapitalize="none" autoCorrect={false} value={base}
    onChangeText={changeBase} placeholder={t('codeStudio.original')} placeholderTextColor="#91aebd" style={S.input}/>
   {button(t('codeStudio.pickOriginal'),()=>void pickLocalText('original'))}
   {importNotice('original')}
   {button(t('codeStudio.simulate'),simulate,base.length>200000)}
   {button(t('codeStudio.clear'),()=>changeBase(''),!base&&!simulation)}
   {simulation&&!simulation.ok&&<Text style={S.warn} accessibilityRole="alert">{t(simulationError[simulation.reason])}</Text>}
   {preview&&<View style={S.result}>
    <Text style={S.head}>{t('codeStudio.result')}</Text>
    <Text style={S.body}>{t('codeStudio.resultStatus',{lines:preview.totalLines,page:preview.page+1,pages:preview.pageCount})}</Text>
    <Text style={S.body}>{t(preview.endsWithNewline?'codeStudio.newlineYes':'codeStudio.newlineNo')}</Text>
    {preview.rows.length===0&&<Text style={S.body}>{t('codeStudio.empty')}</Text>}
    {preview.rows.map(row=><View key={row.number} style={S.line}>
     <Text style={S.lineNumber}>{row.number}</Text><View style={S.lineBody}><Text selectable style={S.lineText}>{row.text||' '}</Text>
      {row.truncated&&<Text style={S.warn}>{t('codeStudio.truncated')}</Text>}</View>
    </View>)}
    <View style={S.stats}>{button(t('codeStudio.previous'),()=>setPage(n=>n-1),preview.page===0)}{button(t('codeStudio.next'),()=>setPage(n=>n+1),preview.page===preview.pageCount-1)}</View>
   </View>}
  </View>}
 </ScrollView></>;
}
const S=StyleSheet.create({
 page:{flex:1,backgroundColor:'#08151c'},content:{padding:16,gap:14,paddingBottom:36},hero:{padding:22,borderRadius:24,backgroundColor:'#12343c',gap:10},
 kicker:{fontSize:11,fontWeight:'700',letterSpacing:2,color:'#85e4cc'},title:{fontSize:28,fontWeight:'800',color:'#f3fffb'},body:{fontSize:14,lineHeight:21,color:'#b2c7cf'},
 head:{fontSize:18,fontWeight:'700',color:'#f4fffc'},card:{padding:16,backgroundColor:'#10242d',borderRadius:20,gap:12,borderWidth:1,borderColor:'#234754'},
 input:{minHeight:180,textAlignVertical:'top',fontFamily:'monospace',fontSize:13,color:'#edfffa',backgroundColor:'#08151c',borderColor:'#34616a',borderWidth:1,borderRadius:12,padding:12},
 button:{padding:13,borderRadius:12,backgroundColor:'#24816f',alignItems:'center'},disabled:{opacity:.45},buttonText:{fontWeight:'700',color:'#fff',textAlign:'center'},
 stats:{flexDirection:'row',gap:14,flexWrap:'wrap'},stat:{color:'#f4fffc',fontWeight:'700'},plus:{color:'#85e4cc',fontWeight:'700'},minus:{color:'#ff91a4',fontWeight:'700'},warn:{color:'#ffb8b8',fontSize:14,lineHeight:21},
 select:{backgroundColor:'#25444c',padding:10,borderRadius:10,alignItems:'center'},selected:{backgroundColor:'#24816f'},
 result:{gap:8},line:{flexDirection:'row',gap:8,borderTopWidth:1,borderColor:'#25444c',paddingVertical:7},
 lineNumber:{fontSize:12,color:'#91aebd',minWidth:28,textAlign:'right'},lineBody:{flex:1,minWidth:0,gap:4},lineText:{fontFamily:'monospace',fontSize:12,color:'#edfffa'},
 file:{borderTopWidth:1,borderColor:'#34616a',paddingTop:10,gap:4},fileName:{color:'#f4fffc',fontSize:14,fontWeight:'700'}
});
