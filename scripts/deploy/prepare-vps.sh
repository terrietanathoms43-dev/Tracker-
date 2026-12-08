#!/usr/bin/env bash
# Run as the existing app user, under /var/www/.trackwise-deploy.lock.
set -euo pipefail
umask 022
tools=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
workers=${2:-2}
[[ $# -ge 1 && $# -le 2 && $workers =~ ^[1-4]$ ]] || { echo "Usage: prepare-vps.sh <staging|production> [workers]" >&2; exit 2; }
case "$1" in
  production) checkout=/var/www/Tracker-; branch=main ;;
  staging) checkout=/var/www/Tracker-staging; branch=staging ;;
  *) exit 2 ;;
esac
[[ $(git -C "$checkout" branch --show-current) == "$branch" && -f $checkout/.env.local ]]
root=/var/www/trackwise-releases/$1
shared=$root/shared
install -d -m 755 "$root" "$root/releases" "$shared" "$shared/_next/static"
install -d -m 700 "$shared/logs" "$shared/legacy" "$shared/health"
if [[ ! -e $shared/app-env && ! -L $shared/app-env ]]; then ln -s -- "$checkout/.env.local" "$shared/app-env"; fi
[[ $(readlink -f -- "$shared/app-env") == "$(readlink -f -- "$checkout/.env.local")" ]]
if [[ ! -f $shared/action-key ]]; then
  (umask 077; set -o noclobber; node -e 'console.log(require("node:crypto").randomBytes(32).toString("base64"))' > "$shared/action-key")
fi
if [[ ! -f $root/launcher.cjs ]]; then install -m 644 "$tools/launcher.cjs" "$root/launcher.cjs"; fi
cmp -s "$tools/launcher.cjs" "$root/launcher.cjs" || { echo "Installed launcher differs. Plan its update separately." >&2; exit 1; }
if [[ ! -f $shared/legacy/ecosystem.config.js ]]; then
  git -C "$checkout" show HEAD:deploy.sh | grep -q 'pm2 startOrRestart' ||
    { echo "Cannot identify the original fork configuration." >&2; exit 1; }
  install -m 600 "$checkout/ecosystem.config.js" "$checkout/ecosystem.staging.config.js" "$shared/legacy/"
fi
printf '%s\n' "$workers" > "$shared/workers"
gate=/var/www/trackwise-deploy.sh
if [[ ! -e $gate.before-releases ]]; then cp -p -- "$gate" "$gate.before-releases"; fi
temporary=$(mktemp "$gate.XXXXXX")
trap 'rm -f -- "$temporary"' EXIT
install -m 755 "$tools/gate.sh" "$temporary"
bash -n "$temporary"
mv -fT -- "$temporary" "$gate"
touch -- "$shared/enabled"
echo "[deploy] $1 release paths and gate prepared. Existing app is running in its current mode."
