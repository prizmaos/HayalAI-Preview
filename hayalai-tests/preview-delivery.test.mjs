import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertPreviewConfig, assertPreviewSigningPlan, assertPreviewArtifact } from '../scripts/hayalaiPreviewContract.mjs';
const root = fileURLToPath(new URL('../',import.meta.url));
const goodConfig = {name:'HayalAI Preview',slug:'hayalai',scheme:'hayalai-preview',android:{package:'com.hayal.ai.preview'},updates:{enabled:false},extra:{isApkUpdatesEnabled:false,reporting:{environment:'preview',services:{sentry:false,observe:false,insights:false}},eas:{build:{}}},plugins:[['expo-build-properties',{android:{compileSdkVersion:37,targetSdkVersion:36,minSdkVersion:26,buildToolsVersion:'37.0.0',usesCleartextTraffic:false}}]]};
test('preview config fails closed on production identity, OTA, reporting and upstream project',()=>{
 assert.doesNotThrow(()=>assertPreviewConfig(goodConfig));
 const {plugins,...publicConfig}=goodConfig;assert.doesNotThrow(()=>assertPreviewConfig(publicConfig,{expo:{plugins}}));
 for(const bad of [{...goodConfig,android:{package:'com.hayal.ai'}},{...goodConfig,updates:{enabled:true}},{...goodConfig,extra:{...goodConfig.extra,eas:{projectId:'upstream'}}},{...goodConfig,extra:{...goodConfig.extra,configServiceOrigin:'https://example.test'}},{...goodConfig,extra:{...goodConfig.extra,reporting:{environment:'preview',services:{sentry:true}}}},{...goodConfig,plugins:[['expo-build-properties',{android:{compileSdkVersion:36,targetSdkVersion:36,minSdkVersion:26,buildToolsVersion:'36.0.0',usesCleartextTraffic:false}}]]}])assert.throws(()=>assertPreviewConfig(bad));
});
const gradle=`android {
 defaultConfig { applicationId "com.hayal.ai.preview" }
 signingConfigs { debug { storeFile file('debug.keystore')
 storePassword 'android'
 keyAlias 'androiddebugkey'
 keyPassword 'android'
 }}
 buildTypes {
  debug { signingConfig signingConfigs.debug }
  release { signingConfig signingConfigs.debug }
 }
}`;
test('generated Gradle plan uses only preview application and debug keystore',()=>{
 assert.doesNotThrow(()=>assertPreviewSigningPlan(gradle));
 for(const wrong of [gradle.replace('com.hayal.ai.preview','com.hayal.ai'),gradle.replace(/release \{ signingConfig signingConfigs.debug/,'release { signingConfig signingConfigs.release'),gradle.replace("file('debug.keystore')","file('/production.jks')"),gradle+'\nsigningConfig signingConfigs.production'])assert.throws(()=>assertPreviewSigningPlan(wrong));
});
const sha='a'.repeat(64);
const fixture={badging:"package: name='com.hayal.ai.preview' versionCode='1' versionName='0.1.0'\nsdkVersion:'26'\ntargetSdkVersion:'36'\nnative-code: 'arm64-v8a'\n",signerOutput:"Verifies\nNumber of signers: 1\nSigner #1 certificate SHA-256 digest: "+sha+"\n",expectedSha:sha,zipEntries:['AndroidManifest.xml','assets/index.android.bundle','lib/arm64-v8a/libreactnative.so']};
test('artifact contract rejects wrong identity, unsigned/other signer, dev build, missing bundle and other ABI',()=>{
 assert.doesNotThrow(()=>assertPreviewArtifact(fixture));
 for(const bad of [{...fixture,badging:fixture.badging.replace('.preview','')},{...fixture,badging:fixture.badging+'application-debuggable\n'},{...fixture,signerOutput:'DOES NOT VERIFY'},{...fixture,expectedSha:'b'.repeat(64)},{...fixture,zipEntries:['AndroidManifest.xml','lib/arm64-v8a/libreactnative.so']},{...fixture,zipEntries:[...fixture.zipEntries,'lib/x86_64/libother.so']},{...fixture,signerOutput:fixture.signerOutput+'Signer #2 certificate SHA-256 digest: '+sha}])assert.throws(()=>assertPreviewArtifact(bad));
});
test('SDK 37 scheme signer names preserve strict one-certificate verification',()=>{
 const prefix='Verifies\nNumber of signers: 1\n';
 const line=(name,digest=sha)=>name+' certificate SHA-256 digest: '+digest+'\n';
 for(const report of [prefix+line('V3.0 Signer:'),prefix+line('V3.0 Signer: (minSdkVersion=28, maxSdkVersion=2147483647)')+line('V2 Signer:'),prefix+line('Source Stamp Signer:', 'b'.repeat(64))+line('V3.0 Signer:')])
  assert.doesNotThrow(()=>assertPreviewArtifact({...fixture,signerOutput:report}));
 for(const report of [prefix+line('Source Stamp Signer:'),prefix+line('V3.0 Signer:')+line('V2 Signer:', 'b'.repeat(64)),prefix+line('V3.0 Signer #2:'),prefix+line('Mystery Signer'),prefix.replace('1','2')+line('V3.0 Signer:'),line('V3.0 Signer:')])
  assert.throws(()=>assertPreviewArtifact({...fixture,signerOutput:report}));
});
test('only isolated manual preview workflow is active; upstream originals retained outside Actions',()=>{
 const active=readdirSync(root+'.github/workflows').filter(x=>/\.ya?ml$/.test(x));
 assert.equal(active.length,11); assert.ok(active.includes('hayalai-preview-android.yml'));
 for(const name of active.filter(x=>x!=='hayalai-preview-android.yml')){
  const stub=readFileSync(root+'.github/workflows/'+name,'utf8');
  assert.match(stub,/^on: workflow_dispatch$/m); assert.match(stub,/if: \$\{\{ false \}\}/);
  assert.doesNotMatch(stub,/^\s*(push|pull_request|schedule):|secrets\.|uses:|self-hosted,/m);
 }
 const workflow=readFileSync(root+'.github/workflows/hayalai-preview-android.yml','utf8');
 assert.match(workflow,/workflow_dispatch:/);
 assert.match(workflow,/contents: read/);
 assert.match(workflow,/persist-credentials: false/);
 assert.doesNotMatch(workflow,/\b(push|pull_request|schedule):|secrets\.|release:publish|publish-release|eas build/);
 assert.match(workflow,/buildHayalAIPreview\.sh/);
 assert.match(workflow,/if-no-files-found: error/);
 const archived=readdirSync(root+'.github/upstream-workflows').filter(x=>/\.ya?ml$/.test(x));
 assert.ok(archived.includes('release.yml')&&archived.includes('ota-update.yml')&&archived.length===10);
});

test('SDK 37.0 package and local platform directory agree and verify android.jar',()=>{
 const workflow=readFileSync(root+'.github/workflows/hayalai-preview-android.yml','utf8');
 const build=readFileSync(root+'scripts/buildHayalAIPreview.sh','utf8');
 assert.match(workflow,/"platforms;android-37\.0"/);
 assert.doesNotMatch(workflow,/"platforms;android-37"/);
 assert.match(workflow,/platforms\/android-37\.0\/android\.jar/);
 assert.match(build,/platforms\/android-37\.0 /);
 assert.match(build,/platforms\/android-37\.0\/android\.jar/);
 assert.doesNotMatch(build,/platforms\/android-37 /);
});

test('split CI publishes only fixed per-attempt resource checkpoints and exact same-run Metro artifact',()=>{
 const workflow=readFileSync(root+'.github/workflows/hayalai-preview-android.yml','utf8');
 const [bundle,native]=workflow.split('\n  preview:');
 assert.ok(bundle.includes('  bundle:')&&native.includes('needs: bundle'));
 for(const [job,order,prefix] of [[bundle,['prepare','install','prebuild','bundle'],'HayalAI-bundle-checkpoint-'],[native,['prepare','install','prebuild','restore_bundle','assemble','verify'],'HayalAI-checkpoint-']]){
  let previous=-1;
  for(const phase of order){
   const invoke=job.indexOf('run: bash scripts/buildHayalAIPreview.sh --stage '+phase);
   const upload=job.indexOf('name: '+prefix+phase+'-');
   assert.ok(invoke>previous&&upload>invoke,phase);
   assert.ok(job.includes("steps."+phase+".outcome == 'success'"));
   assert.ok(job.includes("steps."+phase+".outcome == 'failure'"));
   assert.ok(job.includes('/hayalai-preview-checkpoints-${{ github.run_id }}-${{ github.run_attempt }}/'+phase+'.txt'));
   previous=upload;
  }
 }
 assert.match(bundle,/manifest_sha: \$\{\{ steps.bundle.outputs.manifest_sha \}\}/);
 assert.match(native,/HAYALAI_BUNDLE_SHA: \$\{\{ needs.bundle.outputs.manifest_sha \}\}/);
 const artifact='HayalAI-Metro-${{ github.run_id }}-attempt-${{ github.run_attempt }}';
 assert.ok(bundle.includes('name: '+artifact));
 assert.match(bundle,/artifact_id: \$\{\{ steps\.upload_bundle\.outputs\.artifact-id \}\}/);
 assert.match(bundle,/producer_attempt: \$\{\{ steps\.bundle\.outputs\.producer_attempt \}\}/);
 assert.match(native,/artifact-ids: \$\{\{ needs\.bundle\.outputs\.artifact_id \}\}/);
 assert.match(native,/merge-multiple: true/);
 assert.match(native,/HAYALAI_BUNDLE_ATTEMPT: \$\{\{ needs\.bundle\.outputs\.producer_attempt \}\}/);
 assert.ok(!native.includes('name: '+artifact),'consumer must not look up an artifact from its own retry attempt');
 assert.ok(bundle.includes('retention-days: 3'));
 assert.ok(native.indexOf('name: Download exact same-run bundle checkpoint')<native.indexOf('name: Ensure pinned Android SDK'));
 assert.ok(native.indexOf('name: Fail early on a missing or changed bundle manifest')<native.indexOf('name: Install exact pnpm'));
 assert.match(native,/uses: actions\/download-artifact@v4/);
 assert.ok(native.indexOf('name: Download exact same-run bundle checkpoint')<native.indexOf('--stage restore_bundle'));
 assert.ok(native.indexOf('--stage restore_bundle')<native.indexOf('--stage assemble'));
 assert.ok(native.indexOf('name: Save verified preview artifact')>native.indexOf('--stage verify'));
 assert.ok(native.includes('name: HayalAI-preview-arm64-${{ github.run_id }}-attempt-${{ github.run_attempt }}'));
 assert.ok(native.indexOf('--stage cleanup')>native.indexOf('name: Save verified preview artifact'));
 assert.doesNotMatch(workflow,/path:.*(?:private|keystore|node_modules|\.env|\*)/);
 assert.equal((workflow.match(/if-no-files-found: error/g)||[]).length,2);
});

test('staged shell preserves ordered gates, private state and measured guardrails',()=>{
 const build=readFileSync(root+'scripts/buildHayalAIPreview.sh','utf8');
 assert.match(build,/GITHUB_ACTIONS:-.*true/);
 assert.match(build,/GITHUB_RUN_ID:-.*\[0-9\]/);
 assert.match(build,/hayalai-preview-private-\$GITHUB_RUN_ID-\$GITHUB_RUN_ATTEMPT/);
 assert.match(build,/hayalai-preview-checkpoints-\$GITHUB_RUN_ID-\$GITHUB_RUN_ATTEMPT/);
 assert.match(build,/Stage \$phase requires successful \$prior/);
 assert.match(build,/cat "\$scratch\/phase"\)" == "\$prior"/);
 assert.match(build,/run_phase prepare ''\s+run_phase install prepare\s+run_phase prebuild install\s+run_phase assemble prebuild\s+run_phase verify assemble/);
 assert.match(build,/disk_available_kib=%s memory_total_kib=%s memory_available_kib=%s cpu_count=%s/);
 assert.match(build,/df -Pk \./);
 assert.match(build,/require_resources \$\(\(4\*1024\*1024\)\)/);
 assert.match(build,/total >= 6\*1024\*1024/);
 assert.match(build,/--max-workers=1 --no-parallel --no-daemon --stacktrace/);
 assert.match(build,/checkpoint "\$active_phase" failed "\$status"/);
 if(process.platform==='linux'){
  const syntax=spawnSync('bash',['-n'],{input:build,encoding:'utf8'});
  assert.equal(syntax.status,0,syntax.stderr);
  for(const [stage,expected] of [['bogus','Unknown build stage'],['verify','reserved for a disposable GitHub Actions job']]){
   const invalid=spawnSync('bash',['-c','source <(printf %s "$1") --stage "$2"','fixture',build,stage],{encoding:'utf8',env:{...process.env,GITHUB_ACTIONS:'false'}});
   assert.equal(invalid.status,1,invalid.stderr);
   assert.ok(invalid.stderr.includes(expected),invalid.stderr);
  }
 }
});

test('each isolated native stage retains config, signer and APK contract checks',()=>{
 const build=readFileSync(root+'scripts/buildHayalAIPreview.sh','utf8');
 const install=build.slice(build.indexOf('\ninstall(){'),build.indexOf('\nprebuild(){'));
 const prebuild=build.slice(build.indexOf('\nprebuild(){'),build.indexOf('\nassert_generated_test_signer(){'));
 const assemble=build.slice(build.indexOf('\nassemble(){'),build.indexOf('\nverify(){'));
 const verify=build.slice(build.indexOf('\nverify(){'),build.indexOf('\nrun_phase(){'));
 assert.match(install,/pnpm install --frozen-lockfile/);
 assert.match(prebuild,/hayalaiPreviewContract\.mjs config/);
 assert.match(prebuild,/expo prebuild --platform android --no-install/);
 assert.match(prebuild,/hayalaiPreviewContract\.mjs signing-plan/);
 assert.match(prebuild,/keytool -genkeypair/);
 assert.match(prebuild,/expected-sha\.txt/);
 assert.match(assemble,/assert_generated_test_signer/);
 assert.match(assemble,/assembleRelease -PreactNativeArchitectures=arm64-v8a/);
 assert.match(verify,/assert_generated_test_signer/);
 assert.match(verify,/apksigner" verify --verbose --print-certs/);
 assert.match(verify,/hayalaiPreviewContract\.mjs artifact/);
 assert.match(verify,/sha256sum -c SHA256SUMS/);
 assert.ok(verify.indexOf('hayalaiPreviewContract.mjs artifact')<verify.indexOf('cp -- "$apk"'));
 assert.match(build,/\[\[ "\$actual" == "\$expected" \]\]/);
});

test('hosted image disk preparation is bounded and precedes SDK installation',()=>{
 const workflow=readFileSync(root+'.github/workflows/hayalai-preview-android.yml','utf8');
 const reclaim=readFileSync(root+'scripts/reclaimHayalAIHostedDisk.sh','utf8');
 const build=readFileSync(root+'scripts/buildHayalAIPreview.sh','utf8');
 const clean=workflow.indexOf('run: bash scripts/reclaimHayalAIHostedDisk.sh');
 assert.ok(clean>0&&workflow.indexOf('name: Ensure pinned Android SDK')>clean);
 assert.match(workflow,/runs-on: ubuntu-24\.04/);
 assert.match(reclaim,/RUNNER_ENVIRONMENT:-.*github-hosted/);
 assert.match(reclaim,/RUNNER_OS:-.*Linux.*id -un.*runner/);
 assert.match(reclaim,/workspace.*== \/home\/runner\/work\/\*/);
 assert.match(reclaim,/sdk=\/usr\/local\/lib\/android\/sdk/);
 assert.match(reclaim,/\$resolved.*==.*\$path.*\$device.*==.*\$root_device/);
 assert.match(reclaim,/sudo -n rm -rf --one-file-system -- "\$path"/);
 assert.equal((reclaim.match(/\brm -rf/g)||[]).length,1);
 assert.match(reclaim,/available >= 23\*1024\*1024/);
 assert.match(build,/require_resources \$\(\(3\*1024\*1024\)\) \$\(\(20\*1024\*1024\)\)/);
 assert.match(build,/require_resources \$\(\(4\*1024\*1024\)\) \$\(\(14\*1024\*1024\)\)/);
 assert.match(build,/if \[\[ "\$mode" != all \]\]; then floor_kib="\$2"; fi/);
 assert.doesNotMatch(reclaim,/rm[^\n]*(?:node_modules|\.gradle|\.keystore|GITHUB_WORKSPACE)/);
 if(process.platform==='linux'){
  const syntax=spawnSync('bash',['-n'],{input:reclaim,encoding:'utf8'});
  assert.equal(syntax.status,0,syntax.stderr);
  for(const env of [{GITHUB_ACTIONS:'false',RUNNER_ENVIRONMENT:'github-hosted'},{GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'self-hosted'}]){
   const refusal=spawnSync('bash',['-s'],{input:reclaim,encoding:'utf8',env:{...process.env,...env,RUNNER_OS:'Linux'}});
   assert.equal(refusal.status,1,refusal.stderr);
   assert.match(refusal.stderr,/Only a disposable GitHub-hosted Linux runner/);
   assert.doesNotMatch(refusal.stdout,/reclaim_image_tool/);
  }
 }
});

test('image cleanup refuses arbitrary paths, nonnumeric or pinned NDK; target reached is a no-op',()=>{
 if(process.platform!=='linux') return;
 const reclaim=readFileSync(root+'scripts/reclaimHayalAIHostedDisk.sh','utf8');
 const fn=reclaim.slice(reclaim.indexOf('\nremove_image_dir(){'),reclaim.indexOf('\nprintf \'hosted_disk_before'));
 assert.ok(fn.includes('case "$path"')&&fn.includes('sudo -n rm'));
 for(const [path,expected] of [['/home/runner/work/HayalAI','non-allowlisted path'],['/usr/local/lib/android/sdk/ndk/27.1.12297006','pinned NDK'],['/usr/local/lib/android/sdk/ndk/../','unrecognized or pinned NDK']]){
  // Exercise the exact function only with forbidden inputs, before any
  // filesystem lookup. sudo is replaced by a hard failure in this fixture.
  const body='set -euo pipefail\nfail(){ echo "$*" >&2; exit 1; }\ndisk_kib(){ echo 1; }\nsudo(){ exit 71; }\ntarget_kib=100\n'+fn+'\nremove_image_dir "$1"\n';
  const refusal=spawnSync('bash',['-c',body,'fixture',path],{encoding:'utf8'});
  assert.equal(refusal.status,1,refusal.stderr);
  assert.ok(refusal.stderr.includes(expected),refusal.stderr);
 }
 const skip='set -euo pipefail\nfail(){ exit 70; }\ndisk_kib(){ echo 100; }\nsudo(){ exit 71; }\ntarget_kib=100\n'+fn+'\nremove_image_dir /usr/share/dotnet\n';
 assert.equal(spawnSync('bash',['-c',skip],{encoding:'utf8'}).status,0);
});

test('native split keeps the pinned producer in the graph and skips actions only after verified restore',()=>{
 const build=readFileSync(root+'scripts/buildHayalAIPreview.sh','utf8');
 const init=readFileSync(root+'scripts/hayalaiBundleTask.init.gradle','utf8');
 assert.match(build,/createBundleReleaseJsAndAssets -I/);
 assert.match(build,/require\("\.\/node_modules\/react-native\/package\.json"\)\.version/);
 assert.match(build,/actual_bundle.*sha256sum android\/app\/build\/generated\/assets\/react\/release\/index.android.bundle/);
 assert.doesNotMatch(build,/-x :app:createBundleReleaseJsAndAssets/);
 assert.match(build,/-PhayalaiRestoredBundleSha="\$expected_bundle"/);
 assert.match(init,/findProperty\('hayalaiRestoredBundleSha'\)/);
 assert.match(init,/graph\.hasTask\(task\)/);
 assert.match(init,/task\.onlyIf\(/);
 assert.match(init,/MessageDigest\.getInstance\('SHA-256'\)/);
 assert.match(init,/actualSha != restoredSha/);
 assert.match(init,/GITHUB_ACTIONS/);
 assert.match(init,/RUNNER_ENVIRONMENT/);
 assert.match(build,/embedded_bundle=.*unzip -p "\$apk" assets\/index.android.bundle/);
 assert.match(build,/"\$embedded_bundle" == "\$expected_bundle"/);
 assert.match(init,/task\.outputs\.files\.files/);
 assert.match(init,/hermesEnabled\.get\(\)/);
 assert.match(init,/devEnabled\.get\(\)/);
});

test('React Native composite plugin builds are skipped but top-level app is still required',()=>{
 const init=readFileSync(root+'scripts/hayalaiBundleTask.init.gradle','utf8');
 const guard=init.match(/gradle\.projectsEvaluated\s*\{\s*\/\/[^\n]*\n\s*if \(gradle\.parent != null\) return\s*\n\s*def app = gradle\.rootProject\.findProject\(':app'\)/);
 assert.ok(guard,'included builds must return before looking for the application project');
 assert.match(init,/if \(app == null\) throw new GradleException\('Preview app project missing'\)/);
 assert.match(init,/task\.outputs\.files\.files/);
});

test('bundle-only Node heap is raised without increasing native Gradle memory',()=>{
 const build=readFileSync(root+'scripts/buildHayalAIPreview.sh','utf8');
 const bundle=build.slice(build.indexOf('\nbundle(){'),build.indexOf('\nrestore_bundle(){'));
 const native=build.slice(build.indexOf('\nassemble(){'),build.indexOf('\nverify(){'));
 assert.match(bundle,/NODE_OPTIONS=('--max-old-space-size=4096'|"--max-old-space-size=4096") PROFILE=preview \.\/gradlew :app:createBundleReleaseJsAndAssets/);
 assert.match(bundle,/-Dorg\.gradle\.jvmargs=-Xmx2048m/);
 assert.match(bundle,/MemAvailable/);
 assert.match(bundle,/heap_size_limit/);
 assert.match(native,/-Dorg\.gradle\.jvmargs=-Xmx4096m/);
 assert.doesNotMatch(native,/NODE_OPTIONS=.*max-old-space-size/);
});
