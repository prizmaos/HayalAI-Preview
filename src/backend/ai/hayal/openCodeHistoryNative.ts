import {createMMKV} from 'react-native-mmkv';
import {makeOpenCodeHistory} from './openCodeHistory';
/** Only account-scoped job status metadata; no raw token, prompt, code or output. */
const db=createMMKV({id:'hayalai-opencode-history'});
export const openCodeHistory=makeOpenCodeHistory({get:key=>db.getString(key),set:(key,value)=>db.set(key,value)});
