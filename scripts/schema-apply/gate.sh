#!/usr/bin/env bash
# Installed outside the checkouts and called by a dedicated schema SSH key.
set -euo pipefail
umask 077
request=${SSH_ORIGINAL_COMMAND:-}
[[ $request =~ ^schema\ (staging|production)\ ([a-f0-9]{40})\ ([a-z0-9][a-z0-9_-]{0,79}\.sql)$ ]] || {
  echo "Expected a schema environment, approved commit and SQL filename." >&2; exit 2;
}
target=${BASH_REMATCH[1]} commit=${BASH_REMATCH[2]} change=${BASH_REMATCH[3]}
[[ $# == 1 && $target == "$1" ]] || { echo "This key is for another database environment." >&2; exit 2; }
case "$target" in
  staging) checkout=/var/www/Tracker-staging; branch=staging ;;
  production) checkout=/var/www/Tracker-; branch=main ;;
esac
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if ! command -v node >/dev/null; then
  set +eu
  . "$NVM_DIR/nvm.sh"
  set -eu
fi
gate_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
exec 9>/var/www/.trackwise-deploy.lock
flock -w 1200 -E 75 9
git -C "$checkout" fetch --no-tags origin "+refs/heads/$branch:refs/remotes/origin/$branch"
[[ "$(git -C "$checkout" rev-parse "refs/remotes/origin/$branch")" == "$commit" ]] || {
  echo "Target branch moved. Start a new run to review its current commit." >&2; exit 1;
}
file="db/changes/$change"
entry=$(git -C "$checkout" ls-tree "$commit" -- "$file")
[[ $entry == "100644 blob "* ]] || { echo "SQL file is missing from the approved commit." >&2; exit 1; }
candidate=$(mktemp)
trap 'rm -f -- "$candidate"' EXIT
git -C "$checkout" show "$commit:$file" >"$candidate"
node --env-file="$checkout/.env.local" "$gate_dir/apply.mjs" "$target" "$commit" "$change" "$candidate" "$gate_dir/backups"
