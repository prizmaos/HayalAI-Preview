import { test } from 'node:test'
import assert from 'node:assert/strict'
import { summarizeRoute, appendRoute, parseRouteHistory } from '../src/backend/ai/hayal/routeDiagnostics.ts'
import { routedStream } from '../src/backend/ai/hayal/nativeStreamRouting.ts'
import { InMemoryCheckpointStore } from '../src/backend/ai/hayal/taskRouter.ts'
const candidate=(id,p)=>({id,provider:'private-account-'+p,model:'private-model-'+p,modality:'chat',capabilities:['chat'],quotaPool:p,price:'free',verifiedFree:true})
const ctx={taskId:'private-session',checkpointRef:'private:ref',modality:'chat',sensitivity:'public',consentedProviders:['private-account-openrouter','private-account-zai'],maxAttempts:2,paidApproval:null}
const row={state:'complete',attempts:2,exhaustedPools:['openrouter'],candidate:candidate('x','zai'),taskId:'secret',resultRef:'secret-ref'}
test('route summary only exposes allowlisted lanes and bounded aggregate counts',()=>{
 assert.deepEqual(summarizeRoute(row,120000),{minute:2,state:'complete',attempts:2,quotaRejected:1,lane:'zai'})
 assert.equal(summarizeRoute({...row,candidate:{quotaPool:'secret'}},120000).lane,'other')
 assert.equal(summarizeRoute({...row,attempts:8},120000),null)
})
test('history capped at 20, malformed and injected fields rejected',()=>{
 let history=[]; for(let i=0;i<25;i++)history=appendRoute(history,summarizeRoute(row,i*60000))
 assert.equal(history.length,20);assert.equal(history[0].minute,24)
 assert.deepEqual(parseRouteHistory(JSON.stringify(history)),history)
 assert.deepEqual(parseRouteHistory('[{"minute":1,"state":"complete","attempts":1,"quotaRejected":0,"lane":"zai","secret":"x"}]'),[])
 assert.deepEqual(parseRouteHistory('not-json'),[])
})
test('actual router result reports quota rejection and fallback completion, observer failure cannot alter stream',async()=>{
 const cs=[candidate('a','openrouter'),candidate('b','zai')],events=[]
 const out=[]
 for await(const e of routedStream({store:new InMemoryCheckpointStore(),ctx,candidates:cs,classify:e=>e==='quota'?'quota':e==='done'?'done':'content',
  start:async c=>(async function*(){if(c.id==='a')yield 'quota';else {yield 'ok';yield 'done'}})(),
  terminal:()=> 'terminal',onOutcome:r=>{events.push(summarizeRoute(r,120000));throw Error('storage failed')}
 }))out.push(e)
 assert.deepEqual(out,['ok','done']);assert.deepEqual(events,[{minute:2,state:'complete',attempts:2,quotaRejected:1,lane:'zai'}])
})
test('source wiring reports actual checkpoint only and shows local refresh/clear',async()=>{
 const {readFile}=await import('node:fs/promises')
 const root=new URL('../',import.meta.url)
 const native=await readFile(new URL('src/backend/ai/agent/runtime/pi/piDurableModels.ts',root),'utf8')
 const screen=await readFile(new URL('src/frontend/features/settings/model/ModelSettingsScreen.tsx',root),'utf8')
 const store=await readFile(new URL('src/backend/ai/hayal/routeDiagnosticsStore.ts',root),'utf8')
 assert.match(native,/onOutcome:recordRouteDiagnostic/)
 assert.match(screen,/useFocusEffect\(useCallback\(\(\) => \{ setRouteHistory\(readRouteDiagnostics\(\)\)/)
 assert.match(screen,/clearRouteDiagnostics\(\)/)
 assert.match(store,/storage\.set\(KEY, JSON\.stringify\(appendRoute\(readRouteDiagnostics\(\), row\)\)\)/)
 assert.doesNotMatch(store,/JSON\.stringify\(checkpoint\)/)
})
