#!/usr/bin/env bash
# Reclaim only documented, unused preinstalled tools on the disposable GitHub
# hosted Linux image. Never run this from a user's local/own runner.
set -euo pipefail
export LC_ALL=C
fail(){ printf 'HayalAI hosted disk preparation: %s\n' "$*" >&2; exit 1; }
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted &&
   "${RUNNER_OS:-}" == Linux && "$(id -un)" == runner ]] ||
  fail 'Only a disposable GitHub-hosted Linux runner is supported.'
workspace="$(pwd -P)"
[[ -n "${GITHUB_WORKSPACE:-}" && "$workspace" == "$GITHUB_WORKSPACE" &&
   "$workspace" == /home/runner/work/* && ! -L "$workspace" ]] ||
  fail 'Unexpected hosted checkout path.'
sdk=/usr/local/lib/android/sdk
[[ "${ANDROID_HOME:-}" == "$sdk" &&
   ( -z "${ANDROID_SDK_ROOT:-}" || "$ANDROID_SDK_ROOT" == "$sdk" ) &&
   -d "$sdk" && ! -L "$sdk" && "$(realpath -e -- "$sdk")" == "$sdk" &&
   -x "$sdk/cmdline-tools/latest/bin/sdkmanager" ]] ||
  fail 'Unexpected preinstalled hosted Android SDK path.'
root_device="$(stat -c %d -- "$workspace")"
disk_kib(){ df -Pk -- "$workspace" | awk 'NR==2{print $4}'; }
# Previous hosted run reached zero free disk during prefab transform, before
# C++ compilation. Reclaim space before SDK installation and dependencies.
target_kib=$((28*1024*1024))
remove_image_dir(){
  local path="$1" available resolved device size
  available="$(disk_kib)"
  [[ "$available" =~ ^[0-9]+$ ]] || fail 'Cannot measure free disk.'
  (( available < target_kib )) || return 0
  # No dynamic arbitrary paths, no workspace, pnpm, Gradle, keys, or pinned
  # tools. Only known image directories and strict non-pinned NDK versions.
  case "$path" in
    /usr/share/dotnet|/opt/ghc|/usr/local/.ghcup|/opt/hostedtoolcache/CodeQL|/usr/local/share/boost|/usr/local/lib/android/sdk/system-images|/usr/local/lib/android/sdk/emulator|/usr/local/share/powershell) ;;
    /usr/local/lib/android/sdk/ndk/*)
      [[ "${path##*/}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ &&
         "${path##*/}" != 27.1.12297006 ]] || fail 'Refusing unrecognized or pinned NDK.' ;;
    *) fail 'Refusing non-allowlisted path.' ;;
  esac
  [[ -d "$path" && ! -L "$path" ]] || return 0
  resolved="$(realpath -e -- "$path")"
  device="$(stat -c %d -- "$path")"
  [[ "$resolved" == "$path" && "$device" == "$root_device" ]] ||
    fail 'Refusing redirected or separate-filesystem image directory.'
  size="$(du -skx -- "$path" 2>/dev/null | awk 'NR==1{print $1}' || true)"
  printf 'reclaim_image_tool=%s estimated_kib=%s\n' "${path}" "${size:-unknown}"
  sudo -n rm -rf --one-file-system -- "$path"
  [[ ! -e "$path" && ! -L "$path" ]] || fail 'Image directory was not fully reclaimed.'
}
printf 'hosted_disk_before_kib=%s\n' "$(disk_kib)"
for path in /usr/share/dotnet /opt/ghc /usr/local/.ghcup /opt/hostedtoolcache/CodeQL /usr/local/share/boost "$sdk/system-images" "$sdk/emulator"; do
  remove_image_dir "$path"
done
# Glob only immediate, numeric installed NDK versions; the pinned NDK is never
# passed to deletion. Android platform/build-tools, CMake and cmdline-tools stay.
for path in "$sdk"/ndk/*; do
  [[ -d "$path" && "${path##*/}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ &&
     "${path##*/}" != 27.1.12297006 ]] || continue
  remove_image_dir "$path"
done
remove_image_dir /usr/local/share/powershell
available="$(disk_kib)"
[[ "$available" =~ ^[0-9]+$ ]] || fail 'Cannot measure free disk after reclamation.'
printf 'hosted_disk_after_kib=%s\n' "$available"
# A larger/paid runner is intentionally not selected. Stop clearly before
# beginning a native build that cannot safely fit the measured workspace.
(( available >= 23*1024*1024 )) || fail 'Need at least 23 GiB after image reclamation, before SDK setup.'
