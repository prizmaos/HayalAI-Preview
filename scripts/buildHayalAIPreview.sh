#!/usr/bin/env bash
# Builds only the independent HayalAI preview. Run in a fresh disposable copy.
set -euo pipefail
umask 077
export LC_ALL=C
cd "$(dirname "${BASH_SOURCE[0]}")/.."
fail(){ printf 'HayalAI preview: %s\n' "$*" >&2; exit 1; }
mode=all
if [[ $# -ne 0 ]]; then
  [[ $# -eq 2 && "$1" == --stage ]] || fail 'Use no arguments, or --stage <name> in GitHub Actions.'
  mode="$2"
  case "$mode" in prepare|install|prebuild|bundle|restore_bundle|assemble|verify|cleanup) ;; *) fail 'Unknown build stage.' ;; esac
  [[ "${GITHUB_ACTIONS:-}" == true ]] || fail 'Staged invocation is reserved for a disposable GitHub Actions job.'
fi
[[ -f app.json && -f app.config.ts && -f pnpm-lock.yaml ]] || fail 'Run from the HayalAI source.'
[[ "${PROFILE:-preview}" == preview ]] || fail 'This script accepts PROFILE=preview only.'
export PROFILE=preview CI=true EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 SENTRY_DISABLE_AUTO_UPLOAD=true
export APK_UPDATES_ENABLED=false DOMESTIC_STORES_ENABLED=false REPORTING_ENABLED=false
export ANYDOC_SKIP_IOS_CORE=1 HAYALAI_PREVIEW_SKIP_GIT_HOOKS=1
# Do not inherit external build/reporting/OAuth credentials or cloud distribution channels.
unset EXPO_TOKEN EAS_BUILD_PROFILE EAS_BUILD_IOS_BUILD_NUMBER SENTRY_AUTH_TOKEN SENTRY_URL SENTRY_DSN
unset CHERRY_CLOUD_CLIENT_SECRET CHERRYAI_CLIENT_SECRET MAIN_VITE_CHERRYAI_CLIENT_SECRET CONFIG_SERVICE_ORIGIN
unset EXPO_PUBLIC_GITHUB_OAUTH_CLIENT_ID EXPO_PUBLIC_GITHUB_OAUTH_CLIENT_SECRET CLOUD_DISTRIBUTION_CHANNEL
for f in .env*; do [[ ! -e "$f" || "$f" == .env.example ]] || fail 'Remove local .env files from the disposable preview copy.'; done

# Each CI phase is a distinct Actions step. Private state and diagnostic files
# live in separate run/attempt-specific directories, never under an upload glob.
lock=.hayalai-preview-build.lock
scratch=''
checkpoint_dir=''
active_phase=''
if [[ "$mode" == all ]]; then
  scratch="$(mktemp -d)"
  if ! mkdir "$lock" 2>/dev/null; then
    rmdir "$scratch"
    fail 'Another preview build is active in this directory.'
  fi
else
  [[ "${GITHUB_RUN_ID:-}" =~ ^[0-9]+$ && "${GITHUB_RUN_ATTEMPT:-}" =~ ^[0-9]+$ ]] || fail 'Missing valid run identity.'
  [[ "${RUNNER_TEMP:-}" == /* && -d "$RUNNER_TEMP" && ! -L "$RUNNER_TEMP" ]] || fail 'Missing disposable runner temp directory.'
  scratch="$RUNNER_TEMP/hayalai-preview-private-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  checkpoint_dir="$RUNNER_TEMP/hayalai-preview-checkpoints-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  [[ "${GITHUB_SHA:-}" =~ ^[a-f0-9]{40}$ && "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]] || fail 'Checkout identity differs from requested source.' 
  if [[ "$mode" == cleanup ]]; then
    # Only remove this attempt's own private temp files and empty lock, not
    # dependencies or any other checkout. Diagnostic artifacts remain separate.
    if [[ -d "$scratch" && ! -L "$scratch" && -f "$scratch/owner" && ! -L "$scratch/owner" ]] &&
      [[ "$(cat "$scratch/owner")" == "$GITHUB_RUN_ID:$GITHUB_RUN_ATTEMPT" ]]; then
      if [[ -f "$scratch/expected-sha.txt" && -f android/app/debug.keystore && ! -L android/app/debug.keystore ]]; then
        rm -f -- android/app/debug.keystore
      fi
      rm -rf -- "$scratch"
      rmdir "$lock" 2>/dev/null || true
    fi
    exit 0
  fi
  if [[ "$mode" == prepare ]]; then
    [[ ! -e "$scratch" && ! -L "$scratch" && ! -e "$checkpoint_dir" && ! -L "$checkpoint_dir" ]] ||
      fail 'Use a fresh GitHub Actions attempt.'
    mkdir "$lock" 2>/dev/null || fail 'Another preview build is active in this directory.'
    mkdir -m 700 "$scratch" "$checkpoint_dir"
    printf '%s\n' "$GITHUB_RUN_ID:$GITHUB_RUN_ATTEMPT" >"$scratch/owner"
  fi
  [[ -d "$lock" && ! -L "$lock" && -d "$scratch" && ! -L "$scratch" &&
     -d "$checkpoint_dir" && ! -L "$checkpoint_dir" &&
     -f "$scratch/owner" && ! -L "$scratch/owner" &&
     "$(cat "$scratch/owner")" == "$GITHUB_RUN_ID:$GITHUB_RUN_ATTEMPT" ]] ||
    fail 'Staged build state is missing or not owned by this attempt.'
fi

disk_available_kib(){ df -Pk . | awk 'NR==2{print $4}'; }
mem_kib(){ awk -v key="$1:" '$1==key{print $2}' /proc/meminfo; }
metric(){ if [[ "$1" =~ ^[0-9]+$ ]]; then printf '%s' "$1"; else printf 'unknown'; fi; }
checkpoint(){
  # Allowlisted, numerical diagnostics only: no env dump, credentials,
  # command output, generated config, key, Gradle log or dependency tree.
  local phase="$1" status="$2" code="$3" report
  report="$(printf 'stage=%s status=%s exit=%s utc=%s disk_available_kib=%s memory_total_kib=%s memory_available_kib=%s cpu_count=%s\n' \
    "$phase" "$status" "$code" "$(date -u +%FT%TZ)" \
    "$(metric "$(disk_available_kib)")" "$(metric "$(mem_kib MemTotal)")" \
    "$(metric "$(mem_kib MemAvailable)")" "$(metric "$(nproc)")")"
  printf '%s\n' "$report"
  if [[ -n "$checkpoint_dir" ]]; then
    printf '%s\n' "$report" >>"$checkpoint_dir/$phase.txt"
  fi
}
finish(){
  local status=$?
  trap - EXIT
  if [[ -n "$active_phase" ]]; then
    checkpoint "$active_phase" failed "$status" || true
  fi
  if [[ "$mode" == all ]]; then
    rm -rf -- "$scratch"
    rmdir "$lock" || true
  fi
  exit "$status"
}
trap finish EXIT

require_resources(){
  # Keep the local-copy guard, but staged GitHub jobs must have measured
  # headroom for native transforms, C++ objects and APK packaging.
  local floor_kib="$1" available
  if [[ "$mode" != all ]]; then floor_kib="$2"; fi
  available="$(disk_available_kib)"
  [[ "$available" =~ ^[0-9]+$ ]] || fail 'Cannot measure available workspace disk.'
  (( available >= floor_kib )) || fail 'Insufficient workspace disk for the next build phase; see numeric checkpoint.'
}
check_tools(){
  command -v node >/dev/null || fail 'Node 24.19.0 required.'
  [[ "$(node -p 'process.versions.node')" == 24.19.0 ]] || fail 'Install exact Node 24.19.0.'
  command -v pnpm >/dev/null && [[ "$(pnpm --version)" == 12.2.1 ]] || fail 'Install exact pnpm 12.2.1.'
  command -v java >/dev/null && command -v keytool >/dev/null || fail 'Install JDK 17.'
  java -version 2>&1 | grep -Eq 'version "17([."]|$)' || fail 'Use JDK 17.'
  command -v unzip >/dev/null && command -v sha256sum >/dev/null || fail 'Install unzip and sha256sum.'
  sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
  [[ -n "$sdk" && -d "$sdk" ]] || fail 'Set ANDROID_HOME or ANDROID_SDK_ROOT.'
  sdk="$(cd "$sdk" && pwd -P)"
  [[ -z "${ANDROID_HOME:-}" || -z "${ANDROID_SDK_ROOT:-}" || "$ANDROID_HOME" == "$ANDROID_SDK_ROOT" ]] || fail 'ANDROID_HOME and ANDROID_SDK_ROOT must agree.'
  export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
  for dir in platforms/android-37.0 build-tools/37.0.0 ndk/27.1.12297006 cmake/3.22.1; do [[ -d "$sdk/$dir" ]] || fail "Missing Android SDK component: $dir"; done
  [[ -s "$sdk/platforms/android-37.0/android.jar" ]] || fail 'Android 37.0 android.jar missing.'
  aapt="$sdk/build-tools/37.0.0/aapt"
  apksigner="$sdk/build-tools/37.0.0/apksigner"
  [[ -x "$aapt" && -x "$apksigner" ]] || fail 'Android 37.0.0 verification tools missing.'
}
prepare(){
  [[ ! -e android && ! -e node_modules && ! -e dist/hayalai-preview ]] ||
    fail 'Use a fresh checkout/extraction (android, node_modules and output must not exist).'
  # This gate runs before dependencies, and performs no model/API calls.
  node --experimental-strip-types --test hayalai-tests/*.test.mjs
  require_resources $((3*1024*1024)) $((20*1024*1024))
}
install(){
  require_resources $((3*1024*1024)) $((20*1024*1024))
  # Freeze lockfile and run a single clean install. No EAS login, remote build, rebuild or publication.
  pnpm install --frozen-lockfile
}
prebuild(){
  require_resources $((1024*1024)) $((14*1024*1024))
  [[ -d node_modules && ! -e android ]] || fail 'Expected installed dependencies and no generated Android project.'
  pnpm exec expo config --type public --json >"$scratch/preview-config.json"
  node scripts/hayalaiPreviewContract.mjs config "$scratch/preview-config.json" app.json
  pnpm exec expo prebuild --platform android --no-install
  [[ -f android/app/build.gradle && -x android/gradlew && -f android/gradle/wrapper/gradle-wrapper.properties ]] || fail 'Generated Android project not found.'
  grep -Eq '^distributionUrl=.*gradle-9\.4\.1-(bin|all)\.zip$' android/gradle/wrapper/gradle-wrapper.properties || fail 'Unexpected generated Gradle wrapper version.'
  node scripts/hayalaiPreviewContract.mjs signing-plan android/app/build.gradle
  # Replace ONLY the freshly generated template debug key with a new isolated test key.
  # The certificate is not a production signing identity; it is verified and deliberately not distributed.
  [[ -f android/app/debug.keystore && ! -L android/app/debug.keystore ]] || fail 'Generated test keystore not found.'
  keytool -genkeypair -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 3650 -storetype JKS \
    -keystore "$scratch/preview-debug.keystore" -storepass android -keypass android -dname 'CN=HayalAI Preview,O=HayalAI,C=TR' >/dev/null
  expected="$(keytool -list -v -keystore "$scratch/preview-debug.keystore" -storepass android -alias androiddebugkey | awk '/SHA256:/{gsub(/:/,"",$2);print tolower($2)}')"
  [[ "$expected" =~ ^[a-f0-9]{64}$ ]] || fail 'Unable to inspect preview key certificate.'
  cp -- "$scratch/preview-debug.keystore" android/app/debug.keystore
  chmod 600 android/app/debug.keystore
  printf '%s\n' "$expected" >"$scratch/expected-sha.txt"
}
assert_generated_test_signer(){
  [[ -f android/app/build.gradle && -x android/gradlew && -f android/gradle/wrapper/gradle-wrapper.properties ]] ||
    fail 'Generated Android project not found.'
  grep -Eq '^distributionUrl=.*gradle-9\.4\.1-(bin|all)\.zip$' android/gradle/wrapper/gradle-wrapper.properties ||
    fail 'Unexpected generated Gradle wrapper version.'
  node scripts/hayalaiPreviewContract.mjs signing-plan android/app/build.gradle
  [[ -f "$scratch/expected-sha.txt" && ! -L "$scratch/expected-sha.txt" &&
     -f android/app/debug.keystore && ! -L android/app/debug.keystore ]] || fail 'Private test signing state missing.'
  expected="$(cat "$scratch/expected-sha.txt")"
  [[ "$expected" =~ ^[a-f0-9]{64}$ ]] || fail 'Invalid expected test fingerprint.'
  local actual
  actual="$(keytool -list -v -keystore android/app/debug.keystore -storepass android -alias androiddebugkey | awk '/SHA256:/{gsub(/:/,"",$2);print tolower($2)}')"
  [[ "$actual" == "$expected" ]] || fail 'Generated test signer changed unexpectedly.'
}
require_bundle_contract(){
  [[ "$(node -p 'require("./node_modules/react-native/package.json").version')" == 0.88.1 ]] ||
    fail 'React Native task version mismatch.'
  [[ -f scripts/hayalaiBundleTask.init.gradle && ! -L scripts/hayalaiBundleTask.init.gradle ]] ||
    fail 'Bundle task contract missing.'
}
bundle(){
  require_resources $((4*1024*1024)) $((14*1024*1024))
  assert_generated_test_signer
  require_bundle_contract
  # The completed Metro output was followed by an actual V8 heap-limit
  # abort in the RN bundle task (default ~2 GiB). This job compiles no
  # native ABI; allocate headroom to Node and constrain the Gradle JVM.
  local total available heap
  total="$(mem_kib MemTotal)"
  available="$(mem_kib MemAvailable)"
  [[ "$total" =~ ^[0-9]+$ && "$available" =~ ^[0-9]+$ ]] ||
    fail 'Cannot measure bundle runner memory.'
  (( total >= 7*1024*1024 && available >= 6*1024*1024 )) ||
    fail 'Insufficient measured memory for isolated 4 GiB Node / 2 GiB Gradle bundle.'
  heap="$(NODE_OPTIONS='--max-old-space-size=4096' node -p 'require("node:v8").getHeapStatistics().heap_size_limit')"
  [[ "$heap" =~ ^[0-9]+$ ]] && (( heap >= 4096*1024*1024 && heap <= 4352*1024*1024 )) ||
    fail 'Node did not accept expected bundle heap bounds.'
  printf 'Bundle Node heap_limit_bytes=%s; Gradle max_heap_mib=2048\n' "$heap"
  (
    cd android
    NODE_OPTIONS='--max-old-space-size=4096' PROFILE=preview ./gradlew :app:createBundleReleaseJsAndAssets -I ../scripts/hayalaiBundleTask.init.gradle -PreactNativeArchitectures=arm64-v8a -Dorg.gradle.jvmargs=-Xmx2048m --max-workers=1 --no-parallel --no-daemon --no-configuration-cache --stacktrace
  )
  local checkpoint="$RUNNER_TEMP/hayalai-bundle-export-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
  node scripts/hayalaiBundleCheckpoint.mjs create android/app/build "$checkpoint" >"$scratch/bundle-result.json"
  local digest
  digest="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).manifestSha' "$scratch/bundle-result.json")"
  [[ "$digest" =~ ^[a-f0-9]{64}$ && -n "${GITHUB_OUTPUT:-}" ]] || fail 'Bundle digest output missing.'
  printf 'manifest_sha=%s\nproducer_attempt=%s\n' "$digest" "$GITHUB_RUN_ATTEMPT" >>"$GITHUB_OUTPUT"
}
restore_bundle(){
  assert_generated_test_signer
  require_bundle_contract
  [[ "${HAYALAI_BUNDLE_SHA:-}" =~ ^[a-f0-9]{64}$ ]] || fail 'Missing same-run manifest digest.'
  mkdir -p android/app/build
  node scripts/hayalaiBundleCheckpoint.mjs restore android/app/build "$RUNNER_TEMP/hayalai-bundle-received-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" "$HAYALAI_BUNDLE_SHA" >"$scratch/bundle-result.json"
  local digest
  digest="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).bundleSha' "$scratch/bundle-result.json")"
  [[ "$digest" =~ ^[a-f0-9]{64}$ ]] || fail 'Restored bundle digest missing.'
  printf '%s\n' "$digest" >"$scratch/restored-bundle-sha.txt"
}
assemble(){
  require_resources $((4*1024*1024)) $((14*1024*1024))
  local total
  total="$(mem_kib MemTotal)"
  [[ "$total" =~ ^[0-9]+$ ]] && (( total >= 6*1024*1024 )) ||
    fail 'Native Gradle build needs at least 6 GiB RAM total for its 4 GiB JVM and other processes.'
  assert_generated_test_signer
  # Keep the existing 4 GiB heap and serialize native Gradle work on the small
  # hosted runner. Do not change package, dependencies, or the final APK gates.
  local extra=()
  if [[ "$mode" != all ]]; then
    require_bundle_contract
    [[ -f "$scratch/restored-bundle-sha.txt" ]] || fail 'No validated checkpoint restore.'
    local expected_bundle actual_bundle
    expected_bundle="$(cat "$scratch/restored-bundle-sha.txt")"
    actual_bundle="$(sha256sum android/app/build/generated/assets/react/release/index.android.bundle | awk '{print $1}')"
    [[ "$expected_bundle" =~ ^[a-f0-9]{64}$ && "$actual_bundle" == "$expected_bundle" ]] || fail 'Restored bundle changed.'
    extra=(-I ../scripts/hayalaiBundleTask.init.gradle -PhayalaiRestoredBundleSha="$expected_bundle" --no-configuration-cache)
  fi
  (
   cd android
   PROFILE=preview ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a -Dorg.gradle.jvmargs=-Xmx4096m --max-workers=1 --no-parallel --no-daemon --stacktrace "${extra[@]}"
  )
}
verify(){
  assert_generated_test_signer
  [[ ! -e dist/hayalai-preview ]] || fail 'Preview output already exists.'
  # Verify a single release APK, correct package, arm64-only native payload, embedded JS, and exact test signer.
  mapfile -t apks < <(find android/app/build/outputs/apk/release -maxdepth 1 -type f -name '*.apk' -print)
  [[ "${#apks[@]}" == 1 ]] || fail 'Expected exactly one release APK.'
  apk="${apks[0]}"
  unzip -tq "$apk"
  if [[ "$mode" != all ]]; then
    local expected_bundle embedded_bundle
    expected_bundle="$(cat "$scratch/restored-bundle-sha.txt")"
    embedded_bundle="$(unzip -p "$apk" assets/index.android.bundle | sha256sum | awk '{print $1}')"
    [[ "$expected_bundle" =~ ^[a-f0-9]{64}$ && "$embedded_bundle" == "$expected_bundle" ]] || fail 'APK embedded bytecode differs from verified checkpoint.'
  fi
  unzip -Z1 "$apk" >"$scratch/entries.txt"
  "$aapt" dump badging "$apk" >"$scratch/badging.txt"
  "$apksigner" verify --verbose --print-certs "$apk" >"$scratch/signers.txt"
  node scripts/hayalaiPreviewContract.mjs artifact "$scratch/badging.txt" "$scratch/signers.txt" "$expected" "$scratch/entries.txt"
  # Do not upload the temporary key, environment, generated tree or raw build logs.
  mkdir -p dist/hayalai-preview
  cp -- "$apk" dist/hayalai-preview/HayalAI-preview-arm64.apk
  (
   cd dist/hayalai-preview
   sha256sum HayalAI-preview-arm64.apk > SHA256SUMS
   sha256sum -c SHA256SUMS
  )
  {
   printf 'HayalAI isolated Android preview; test signature only\nPackage: com.hayal.ai.preview\nABI: arm64-v8a\n'
   printf 'Node: %s\npnpm: %s\nGradle: 9.4.1\nSDK/NDK/CMake: 37 / 27.1.12297006 / 3.22.1\n' "$(node -p 'process.versions.node')" "$(pnpm --version)"
   printf 'Certificate SHA-256: %s\n' "$expected"
   head -n 1 "$scratch/badging.txt"
   printf 'APK ZIP, package, SDK, embedded bundle, ABI and matching signer verified. Physical device acceptance not performed.\n'
  } >dist/hayalai-preview/BUILD-REPORT.txt
  printf 'Verified preview fixture: dist/hayalai-preview/HayalAI-preview-arm64.apk\n'
}
run_phase(){
  local phase="$1" prior="$2"
  if [[ "$phase" != prepare ]]; then
    [[ -f "$scratch/phase" && ! -L "$scratch/phase" && "$(cat "$scratch/phase")" == "$prior" ]] ||
      fail "Stage $phase requires successful $prior."
  else
    [[ ! -e "$scratch/phase" && ! -L "$scratch/phase" ]] || fail 'Prepare already ran.'
  fi
  active_phase="$phase"
  checkpoint "$phase" started 0
  check_tools
  "$phase"
  printf '%s\n' "$phase" >"$scratch/phase"
  checkpoint "$phase" complete 0
  active_phase=''
}

case "$mode" in
  all)
    run_phase prepare ''
    run_phase install prepare
    run_phase prebuild install
    run_phase assemble prebuild
    run_phase verify assemble
    ;;
  prepare) run_phase prepare '' ;;
  install) run_phase install prepare ;;
  prebuild) run_phase prebuild install ;;
  bundle) run_phase bundle prebuild ;;
  restore_bundle) run_phase restore_bundle prebuild ;;
  assemble) run_phase assemble restore_bundle ;;
  verify) run_phase verify assemble ;;
esac
