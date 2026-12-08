#!/usr/bin/env bash

# Sourced by the two release entry points, under the gate's VPS-wide lock.
set -euo pipefail
umask 022

: "${TRACKWISE_REPOSITORY:?Run through the Trackwise deploy gate}"
: "${TRACKWISE_RELEASE_ROOT:?Run through the Trackwise deploy gate}"
: "${TRACKWISE_APP:?Run through the Trackwise deploy gate}"
: "${TRACKWISE_PUBLIC_ORIGIN:?Run through the Trackwise deploy gate}"
: "${TRACKWISE_PORT:?Run through the Trackwise deploy gate}"
: "${TRACKWISE_COMMIT:?Run through the Trackwise deploy gate}"
: "${TRACKWISE_ECOSYSTEM:?Run through the Trackwise deploy gate}"

root=$TRACKWISE_RELEASE_ROOT
repo=$TRACKWISE_REPOSITORY
tools=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
shared=$root/shared
releases=$root/releases
assets=$shared/_next/static
launcher=$root/launcher.cjs
candidate=
original=
former_previous=
mode=
activated=false
completed=false

msg() { printf '[deploy] %s\n' "$*"; }
die() { msg "$*" >&2; exit 1; }
atomic_file() {
  local temporary
  temporary=$(mktemp "$1.XXXXXX")
  printf '%s\n' "$2" > "$temporary"
  mv -fT -- "$temporary" "$1"
}
point() {
  local destination=$1 path=$2 scratch
  if [[ -z $path ]]; then
    rm -f -- "$destination"
    return
  fi
  scratch=$(mktemp -d "$root/.pointer.XXXXXX")
  ln -s -- "$path" "$scratch/link"
  mv -fT -- "$scratch/link" "$destination"
  rmdir -- "$scratch"
}

is_release() {
  local path=$1 name
  name=${path##*/}
  [[ $path == "$releases/$name" && $name =~ ^[0-9]{14}-[a-f0-9]{40}-[A-Za-z0-9]{6}$ && -d $path && ! -L $path ]]
}
read_pointer() {
  if [[ -e $1 || -L $1 ]]; then
    local target
    [[ -L $1 ]] || return 1
    target=$(readlink -- "$1") || return 1
    is_release "$target" && [[ -f $target/.successful ]] || return 1
    printf '%s' "$target"
  fi
}
pm_state() { node "$tools/verify.mjs" mode "$TRACKWISE_APP" "$repo" "$launcher"; }
prepare() {
  [[ -f $shared/enabled && -r $shared/app-env && -r $shared/action-key && -f $launcher ]] ||
    die "Release deployment is not prepared for $TRACKWISE_APP."
  [[ -d $releases && ! -L $releases && -d $assets && ! -L $assets ]] || die "Unexpected release directories."
  workers=2
  if [[ -f $shared/workers ]]; then read -r workers < "$shared/workers"; fi
  [[ $workers =~ ^[1-4]$ ]] || die "Set the worker count to 1–4 in shared/workers."
  if [[ -e $shared/activation ]]; then recover; fi
  original=$(read_pointer "$root/current") || die "Current release pointer is invalid."
  former_previous=$(read_pointer "$root/previous") || die "Previous release pointer is invalid."
  mode=$(pm_state) || die "Cannot identify the PM2 app."
  if [[ -n $original && $mode == legacy ]]; then die "PM2 still uses the old checkout. Check the release pointers."; fi
  if [[ -z $original && $mode == cluster ]]; then die "Cluster is running without a verified release pointer."; fi
}
select_release() {
  export TRACKWISE_RELEASE_DIR=$1
  export TRACKWISE_RELEASE_ID=${1##*/}
  export TRACKWISE_WORKERS=$workers
  TRACKWISE_HEALTH_DIR=$(mktemp -d "$shared/health/$TRACKWISE_RELEASE_ID.XXXXXX")
  export TRACKWISE_HEALTH_DIR
}
start_release() {
  select_release "$1" || return 1
  local config=$1/$TRACKWISE_ECOSYSTEM
  pm2 startOrReload "$config" --only "$TRACKWISE_APP" --update-env || return 1
  local count
  count=$(node "$tools/verify.mjs" count "$TRACKWISE_APP") || return 1
  if [[ $count != "$workers" ]]; then pm2 scale "$TRACKWISE_APP" "$workers" || return 1; fi
  node "$tools/verify.mjs" ready "$TRACKWISE_APP" "$1" "$launcher" "$TRACKWISE_RELEASE_ID" "$workers" "$TRACKWISE_HEALTH_DIR" "$TRACKWISE_PORT" "$TRACKWISE_PUBLIC_ORIGIN"
}
restore() {
  msg "Restoring the last verified app."
  if [[ -n $original ]]; then
    start_release "$original" || return 1
  elif [[ $mode == legacy ]]; then
    if [[ $(pm_state) == cluster ]]; then pm2 delete "$TRACKWISE_APP" || return 1; fi
    if [[ $(pm_state) == missing ]]; then
      (unset TRACKWISE_RELEASE_DIR TRACKWISE_RELEASE_ID TRACKWISE_HEALTH_DIR
       cd -- "$repo" && pm2 start "$shared/legacy/$TRACKWISE_ECOSYSTEM" --only "$TRACKWISE_APP") || return 1
    fi
    local attempt healthy=false
    for attempt in {1..15}; do
      if [[ $(pm_state) == legacy ]] &&
          curl -fsS --max-time 3 -o /dev/null "http://127.0.0.1:$TRACKWISE_PORT/" 2>/dev/null &&
          curl -fsS --max-time 3 -o /dev/null "$TRACKWISE_PUBLIC_ORIGIN/" 2>/dev/null; then
        healthy=true
        break
      fi
      sleep 1
    done
    [[ $healthy == true ]] || return 1
  else
    if [[ $(pm_state) == cluster ]]; then pm2 delete "$TRACKWISE_APP" || return 1; fi
  fi
  point "$root/current" "$original" &&
    point "$root/previous" "$former_previous" &&
    pm2 save && rm -f -- "$shared/activation"
}
recover() {
  msg "Recovering a deployment interrupted during activation."
  local -a interrupted
  mapfile -t interrupted < "$shared/activation"
  [[ ${#interrupted[@]} == 3 ]] || die "Invalid activation journal. Restore manually."
  original=${interrupted[0]}
  former_previous=${interrupted[1]}
  mode=${interrupted[2]}
  if [[ -n $original ]]; then is_release "$original" && [[ -f $original/.successful ]] || die "Invalid recovery release."; fi
  if [[ -n $former_previous ]]; then is_release "$former_previous" && [[ -f $former_previous/.successful ]] || die "Invalid previous release."; fi
  [[ $mode == legacy || $mode == missing || $mode == cluster ]] || die "Invalid recovery mode."
  restore || die "Recovery failed. Inspect PM2 and shared/activation before retrying."
}

cleanup() {
  local failure=false path pid_paths active_now prior_now folder
  active_now=$(read_pointer "$root/current") || return 1
  prior_now=$(read_pointer "$root/previous") || return 1
  pid_paths=$(node "$tools/verify.mjs" active "$TRACKWISE_APP") || return 1
  local -a assets_in_use=()
  if [[ -d $repo/.next/static ]]; then assets_in_use+=("$repo/.next/static"); fi
  for path in "$releases"/*; do
    is_release "$path" || continue
    if [[ $path == "$active_now" || $path == "$prior_now" ]] || grep -Fxq -- "$path" <<< "$pid_paths"; then
      assets_in_use+=("$path/.static-assets")
    else
      rm -rf -- "$path" || failure=true
    fi
  done
  for folder in "$shared"/health/*; do
    [[ -d $folder && ! -L $folder ]] || continue
    if ! grep -Fxq -- "$folder" <<< "$pid_paths"; then rm -rf -- "$folder" || failure=true; fi
  done
  node "$tools/assets.mjs" prune "$assets" "${assets_in_use[@]}" || failure=true
  [[ $failure == false ]]
}

finish() {
  local status=$?
  trap - EXIT HUP INT TERM
  set +e
  if [[ $completed == true ]]; then
    cleanup || msg "Cleanup needs attention; no active release was removed."
  elif [[ $activated == true ]]; then
    if restore; then
      msg "Activation failed. Previous app restored."
      cleanup || msg "Cleanup needs attention."
    else
      msg "Activation and recovery failed. The recovery journal and releases were kept." >&2
    fi
  elif [[ -n $candidate ]] && is_release "$candidate"; then
    cleanup || msg "Cleanup needs attention."
  fi
  exit "$status"
}
begin() {
  trap finish EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
}

activate() {
  local target=$1 deployed_commit=${2:-} journal
  journal=$(mktemp "$shared/.activation.XXXXXX")
  printf '%s\n' "$original" "$former_previous" "$mode" > "$journal"
  mv -fT -- "$journal" "$shared/activation"
  activated=true
  if [[ $mode == legacy ]]; then
    msg "One-time switch from fork to cluster. Traffic can pause briefly."
    pm2 delete "$TRACKWISE_APP"
  fi
  msg "Activating ${target##*/}."
  start_release "$target"
  touch -- "$target/.successful"
  point "$root/previous" "$original"
  point "$root/current" "$target"
  pm2 save
  if [[ -n $deployed_commit ]]; then atomic_file "$shared/high-water" "$deployed_commit"; fi
  rm -f -- "$shared/activation"
  completed=true
}
