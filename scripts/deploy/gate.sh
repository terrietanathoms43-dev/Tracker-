#!/usr/bin/env bash
# Install outside both git checkouts as /var/www/trackwise-deploy.sh.
set -euo pipefail

lock=/var/www/.trackwise-deploy.lock
if [[ $# == 0 ]]; then
  request=${SSH_ORIGINAL_COMMAND:-}
  case "$request" in
    check)
      for target in production staging; do
        directory=/var/www/Tracker-
        if [[ $target == staging ]]; then directory=/var/www/Tracker-staging; fi
        current=$(readlink -- "/var/www/trackwise-releases/$target/current" 2>/dev/null || true)
        printf '%s: checkout %s, release %s\n' "$target" "$(git -C "$directory" rev-parse --short HEAD)" "${current##*/}"
      done
      exit 0
      ;;
    production|staging)
      operation=legacy; target=$request; value=
      ;;
    *)
      if [[ $request =~ ^deploy\ (production|staging)\ ([a-f0-9]{40})$ ]]; then
        operation=deploy; target=${BASH_REMATCH[1]}; value=${BASH_REMATCH[2]}
      elif [[ $request =~ ^rollback\ (production|staging)(\ ([0-9]{14}-[a-f0-9]{40}-[A-Za-z0-9]{6}))?$ ]]; then
        operation=rollback; target=${BASH_REMATCH[1]}; value=${BASH_REMATCH[3]}
      else
        printf '%s\n' "Use check, deploy <environment> <commit>, or rollback <environment> [release]." >&2
        exit 2
      fi
      ;;
  esac
  exec flock -w 1200 -E 75 "$lock" bash "$0" --locked "$operation" "$target" "$value"
fi

# The forced SSH command doesn't receive argv. Only the invocation under flock reaches here.
[[ $# == 4 && $1 == --locked ]] || exit 2
operation=$2 target=$3 value=$4
case "$target" in
  production)
    branch=main; repo=/var/www/Tracker-; app=tracker; port=3015
    config=ecosystem.config.js; origin=https://dev-tracker.squaremaxtech.com
    ;;
  staging)
    branch=staging; repo=/var/www/Tracker-staging; app=tracker-staging; port=3016
    config=ecosystem.staging.config.js; origin=https://tracker-staging.squaremaxtech.com
    ;;
  *) exit 2 ;;
esac

export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if ! command -v pm2 >/dev/null 2>&1; then
  set +eu
  . "$NVM_DIR/nvm.sh"
  set -eu
fi

root=/var/www/trackwise-releases/$target
[[ $(git -C "$repo" branch --show-current) == "$branch" ]] || exit 1
git -C "$repo" fetch --no-tags origin "+refs/heads/$branch:refs/remotes/origin/$branch"
head=$(git -C "$repo" rev-parse --verify "refs/remotes/origin/$branch^{commit}")
if [[ $operation == legacy ]]; then
  # A queued old workflow must not pull the new deployment code into the live checkout.
  if [[ -L $root/current ]] || git -C "$repo" cat-file -e "$head:scripts/deploy/gate.sh" 2>/dev/null; then
    echo "[deploy] This branch now uses the exact-commit release workflow." >&2
    exit 1
  fi
  exec bash "$repo/deploy.sh"
fi
[[ $operation == deploy || $operation == rollback ]] || exit 2
[[ -f $root/shared/enabled ]] || { echo "[deploy] Prepare $target on the VPS first." >&2; exit 1; }
if [[ $operation == deploy && $value != "$head" ]]; then
  echo "[deploy] The tested commit is no longer the branch tip. Leaving the current release in place."
  exit 0
fi

driver=$(mktemp -d)
trap 'rm -f -- "$driver/deploy.sh" "$driver/rollback.sh" "$driver/scripts/deploy/"*; rmdir -- "$driver/scripts/deploy" "$driver/scripts" "$driver" 2>/dev/null || true' EXIT
git -C "$repo" archive "$head" deploy.sh rollback.sh scripts/deploy | tar -x -C "$driver"
export TRACKWISE_REPOSITORY=$repo TRACKWISE_RELEASE_ROOT=$root TRACKWISE_APP=$app
export TRACKWISE_PUBLIC_ORIGIN=$origin TRACKWISE_PORT=$port TRACKWISE_COMMIT=$head TRACKWISE_ECOSYSTEM=$config
if [[ $operation == deploy ]]; then
  bash "$driver/deploy.sh" 2>&1 | tee -a "$root/shared/logs/deploy.log"
elif [[ -n $value ]]; then
  bash "$driver/rollback.sh" "$value" 2>&1 | tee -a "$root/shared/logs/deploy.log"
else
  bash "$driver/rollback.sh" 2>&1 | tee -a "$root/shared/logs/deploy.log"
fi
