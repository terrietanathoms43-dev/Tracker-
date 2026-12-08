#!/usr/bin/env bash
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/scripts/deploy/release.sh"

prepare
if [[ -f $shared/hold && $(cat "$shared/hold") == "$TRACKWISE_COMMIT" ]]; then
  msg "A rollback is holding this commit. A new branch tip is required."
  exit 0
fi
if [[ -f $shared/high-water ]]; then
  read -r high_water < "$shared/high-water"
  [[ $high_water =~ ^[a-f0-9]{40}$ ]] || die "Invalid deployment history."
  if ! git -C "$repo" merge-base --is-ancestor "$high_water" "$TRACKWISE_COMMIT"; then
    msg "Commit is older than or unrelated to the last successful deployment."
    exit 0
  fi
fi
begin
cleanup || die "Could not safely clean up abandoned builds."
shopt -s nullglob
builds=("$releases"/*)
[[ ${#builds[@]} -lt 5 ]] || die "Five build directories are still in use or need operator review."
available=$(df -Pk "$releases" | awk 'NR == 2 { print $4 }')
[[ $available =~ ^[0-9]+$ && $available -ge 3145728 ]] || die "Need at least 3 GiB free on the release filesystem."
msg "$TRACKWISE_APP: building tested commit $TRACKWISE_COMMIT."
candidate=$(mktemp -d "$releases/$(date -u +%Y%m%d%H%M%S)-$TRACKWISE_COMMIT-XXXXXX")
chmod 755 -- "$candidate"
git -C "$repo" archive "$TRACKWISE_COMMIT" | tar -x -C "$candidate"
ln -s -- "$shared/app-env" "$candidate/.env.local"
printf '%s\n' "$TRACKWISE_COMMIT" > "$candidate/.commit"
(
  cd -- "$candidate"
  npm ci --include=dev
  export TRACKWISE_RELEASE_ID="${candidate##*/}"
  export NEXT_DEPLOYMENT_ID="$TRACKWISE_RELEASE_ID"
  export NEXT_SERVER_ACTIONS_ENCRYPTION_KEY
  read -r NEXT_SERVER_ACTIONS_ENCRYPTION_KEY < "$shared/action-key"
  npm run build
)
[[ -s $candidate/.next/BUILD_ID && -d $candidate/.next/static ]] || die "The build did not produce Next.js output."
mv -- "$candidate/.next/static" "$candidate/.static-assets"
sources=("$candidate/.static-assets")
if [[ -d $repo/.next/static ]]; then sources+=("$repo/.next/static"); fi
node "$tools/assets.mjs" publish "$assets" "${sources[@]}"
ln -s -- "$assets" "$candidate/.next/static"
activate "$candidate" "$TRACKWISE_COMMIT"
msg "Deployment successful: ${candidate##*/}."
