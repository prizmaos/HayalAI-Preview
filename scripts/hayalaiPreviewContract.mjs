// Independent preview delivery contract. No provider, EAS or production signing calls.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const fail = message => { throw new Error(message); };
const identity = 'com.hayal.ai.preview';
export function assertPreviewConfig(input, baseConfig=input) {
 const c = input?.expo ?? input;
 if(c?.name !== 'HayalAI Preview' || c.slug !== 'hayalai' || c.scheme !== 'hayalai-preview' ||
    c.android?.package !== identity || c.updates?.enabled !== false || c.extra?.isApkUpdatesEnabled !== false ||
    c.extra?.eas?.projectId || c.owner || c.extra?.configServiceOrigin ||
    c.extra?.reporting?.environment !== 'preview') fail('Unexpected preview identity or enabled distribution');
 const services = c.extra.reporting.services;
 if(!services || !Object.keys(services).length || Object.values(services).some(v=>v!==false))
  fail('Preview outbound reporting not disabled');
 const plugins=c.plugins ?? (baseConfig?.expo??baseConfig)?.plugins;
 const p=Array.isArray(plugins) ? plugins.filter(x=>Array.isArray(x)&&x[0]==='expo-build-properties') : [];
 const android = p?.length===1 ? p[0][1]?.android : undefined;
 if(android?.compileSdkVersion!==37 || android.targetSdkVersion!==36 || android.minSdkVersion!==26 ||
    android.buildToolsVersion!=='37.0.0' || android.usesCleartextTraffic!==false)
  fail('Unexpected Android preview SDK configuration');
}

export function assertPreviewSigningPlan(gradle) {
 if(typeof gradle!=='string')fail('Missing Gradle preview build plan');
 gradle=gradle.replace(/\/\*[\s\S]*?\*\//g,'').replace(/^\s*\/\/.*$/gm,'');
 if(!/\bapplicationId\s+['"]com\.hayal\.ai\.preview['"]/.test(gradle) ||
    !/\bstoreFile\s+file\(\s*['"]debug\.keystore['"]\s*\)/.test(gradle) ||
    !/\bkeyAlias\s+['"]androiddebugkey['"]/.test(gradle) ||
    !/\brelease\s*\{[\s\S]{0,1000}?\bsigningConfig\s+signingConfigs\.debug\b/.test(gradle))
  fail('Generated Gradle does not use the isolated preview debug signing plan');
 const configs=[...gradle.matchAll(/\bsigningConfig\s+([^\s;}]+)/g)];
 if(!configs.length||configs.some(x=>x[1]!=='signingConfigs.debug'))fail('Unexpected signingConfig');
 const stores=[...gradle.matchAll(/^\s*storeFile\s+(.+)$/gm)];
 if(stores.some(x=>!/^file\(\s*['"]debug\.keystore['"]\s*\)\s*$/.test(x[1].trim())))fail('Unexpected keystore');
}

export function assertPreviewArtifact({badging,signerOutput,expectedSha,zipEntries}) {
 const pkgLine = badging.split(/\r?\n/).find(x=>x.startsWith('package: '));
 if(!pkgLine || !/^package: name='com\.hayal\.ai\.preview'(?:\s|$)/.test(pkgLine) ||
    !/^sdkVersion:'26'\s*$/m.test(badging)||!/^targetSdkVersion:'36'\s*$/m.test(badging) ||
    /^application-debuggable\s*$/m.test(badging))fail('Invalid preview APK package/SDK/debuggability');
 const native = badging.split(/\r?\n/).find(x=>x.startsWith('native-code:'));
 if(native?.trim()!=="native-code: 'arm64-v8a'")fail('Unexpected APK native-code ABI');
 const lines=signerOutput.split(/\r?\n/).map(x=>x.trim());
 if(!lines.includes('Verifies')||lines.filter(x=>x.startsWith('Number of signers:')).join('\n')!=='Number of signers: 1'||!(/^[0-9a-f]{64}$/i.test(expectedSha)))fail('APK signature verification or signer count invalid');
 const digests=[];
 for(const line of lines.filter(x=>x.includes(' certificate SHA-256 digest: '))){
  if(/^Source Stamp Signer:? certificate SHA-256 digest: /i.test(line))continue;
  const match=line.match(/^(?:Signer #1|V(?:1|2|3\.0|3\.1) Signer(?: #1)?:(?: \(minSdkVersion=[0-9]+(?: \(dev release=true\))?, maxSdkVersion=[0-9]+\))?) certificate SHA-256 digest: ([0-9a-f]{64})$/i);
  if(!match)fail('Unrecognized APK certificate digest line');
  digests.push(match[1].toLowerCase());
 }
 if(!digests.length||digests.some(x=>x!==expectedSha.toLowerCase()))fail('APK certificate does not match the isolated preview test key');
 if(!Array.isArray(zipEntries)||!zipEntries.includes('AndroidManifest.xml')||!zipEntries.includes('assets/index.android.bundle')||
    !zipEntries.some(x=>/^lib\/arm64-v8a\/[^/]+\.so$/.test(x))||
    zipEntries.some(x=>/^lib\/(?!arm64-v8a\/)[^/]+\/[^/]+\.so$/.test(x)))fail('APK lacks standalone JS/native content or contains an unexpected ABI');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try {
  const [mode,...args]=process.argv.slice(2);
  if(mode==='config'&&args.length===2)assertPreviewConfig(JSON.parse(readFileSync(args[0],'utf8')),JSON.parse(readFileSync(args[1],'utf8')));
  else if(mode==='signing-plan'&&args.length===1)assertPreviewSigningPlan(readFileSync(args[0],'utf8'));
  else if(mode==='artifact'&&args.length===4)assertPreviewArtifact({badging:readFileSync(args[0],'utf8'),signerOutput:readFileSync(args[1],'utf8'),expectedSha:args[2],zipEntries:readFileSync(args[3],'utf8').split(/\r?\n/)});
  else fail('Usage: config PUBLIC_CONFIG BASE_CONFIG | signing-plan PATH | artifact BADGING SIGNERS EXPECTED_SHA ENTRIES');
  console.log('HayalAI preview contract verified: '+mode);
 }catch(error){console.error(error instanceof Error?error.message:'Preview contract rejected');process.exitCode=1;}
}
