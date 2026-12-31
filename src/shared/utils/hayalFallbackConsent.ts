import { createMMKV } from 'react-native-mmkv';
import * as Crypto from 'expo-crypto';
import {activeFallbackChoices,choiceUsable,consentEpochMatches,decodeFallbackGrant,grantAlternative,revokeAlternative,
 type AlternativeLane,type FallbackChoice,type FallbackChoiceInput,type FallbackGrant} from './hayalFallbackPolicy';
/** Device-local approval for one next public text turn. No prompts, API keys or files stored. */
const store=createMMKV({id:'hayalai-route-consent'}), KEY='next-grant';
const providerIdOk=(id:string)=>/^[A-Za-z0-9_.:-]{1,160}$/.test(id);
const fingerprintOk=(value:string)=>/^[a-f0-9]{64}$/.test(value);
const epochKey=(id:string)=>{if(!providerIdOk(id))throw Error('Invalid provider');return 'epoch:'+id;};
const read=()=>decodeFallbackGrant(store.getString(KEY));
function write(grant:FallbackGrant|null){if(grant)store.set(KEY,JSON.stringify(grant));else store.remove(KEY);}
export function hayalCredentialEpoch(providerId:string):string{
 return store.getString(epochKey(providerId))??'initial';
}
/** Called before replacing the vault reference of a key; old account attestations become unusable. */
export function invalidateHayalCredentialEpoch(providerId:string){
 store.set(epochKey(providerId),Crypto.randomUUID());
}
export function configuredHayalAlternatives():FallbackChoice[]{
 try{return activeFallbackChoices(read()).filter(c=>c.credentialEpoch===hayalCredentialEpoch(c.providerId));}catch{return [];}
}
export function consentHayalAlternative(choice:FallbackChoiceInput){
 if(choice.credentialEpoch!==hayalCredentialEpoch(choice.providerId))throw Error('Credential changed. Reapprove.');
 const previous=read();
 const still=previous?{...previous,choices:configuredHayalAlternatives()}:null;
 write(grantAlternative(still,choice,Crypto.randomUUID()));
}
export function removeHayalAlternative(lane:AlternativeLane){write(revokeAlternative(read(),lane));}
export function clearHayalAlternatives(){store.remove(KEY);}
export function consumeHayalFallbackTurn(fingerprint:string):FallbackGrant|null{
 if(!fingerprintOk(fingerprint))throw Error('Invalid turn fingerprint');
 try{
  const raw=store.getString(KEY);
  if(raw){
   const grant=decodeFallbackGrant(raw);
   const choices=configuredHayalAlternatives();
   store.remove(KEY); // claim before network; no implicit replay for a subsequent turn
   if(grant&&choices.length){
    const current={...grant,choices,expires:Math.max(...choices.map(c=>c.expiresAt))};
    store.set('turn:'+fingerprint,JSON.stringify(current));
    return current;
   }
  }
  // Expired stored turns still retain the same nonce for durable TaskRouter reconciliation.
  return decodeFallbackGrant(store.getString('turn:'+fingerprint));
 }catch{return null;}
}
let nextExecution:{choice:FallbackChoice;used:boolean;sessionId:string}|null=null;
export async function withHayalAlternativePermit<T>(choice:FallbackChoice,sessionId:string,run:()=>Promise<T>):Promise<T>{
 if(nextExecution)throw new Error('Başka alternatif model hazırlanıyor.');
 if(!sessionId||!choiceUsable(choice)||choice.credentialEpoch!==hayalCredentialEpoch(choice.providerId))throw Error('Alternatif onayı sona erdi.');
 const lease={choice,used:false,sessionId};
 nextExecution=lease;
 try{return await run();}finally{if(nextExecution===lease)nextExecution=null;}
}
export function consumeHayalAlternativePermit(providerId:string,wireModelId:string,lane:AlternativeLane|'openrouter'|null,keys:readonly {id:string;isEnabled:boolean}[],sessionId:string):FallbackChoice|null{
 const lease=nextExecution,p=lease?.choice;
 if(!lease||!p)return null;
 // Never let a changed or concurrent route fall through to a paid/manual approval.
 if(lease.sessionId!==sessionId||p.providerId!==providerId||p.wireModelId!==wireModelId||p.lane!==lane)throw Error('Alternative route identity changed.');
 if(lease.used)throw Error('Alternative permit already consumed.');
 lease.used=true;
 if(!consentEpochMatches(p,keys,hayalCredentialEpoch(providerId)))throw Error('Alternative credential changed or approval expired.');
 return p;
}
export function verifyHayalAlternativeCredential(choice:FallbackChoice,keys:readonly {id:string;isEnabled:boolean}[],selectedKeyId:unknown){
 if(selectedKeyId!==choice.keyId||!consentEpochMatches(choice,keys,hayalCredentialEpoch(choice.providerId)))
  throw Error('Alternative credential changed or approval expired.');
}
export type HayalFallbackChoice=FallbackChoice;
