#!/usr/bin/env bash
# Linux integration check using real PM2 and a tiny fixture. No live app, database, or SSH keys.
set -euo pipefail
project=$(cd "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
scratch=$(mktemp -d)
export PM2_HOME=$scratch/pm2
cleanup_smoke() {
  pm2 kill >/dev/null 2>&1 || true
  [[ -n $scratch && $PM2_HOME == "$scratch/pm2" && -d $scratch && ! -L $scratch ]] && rm -rf -- "$scratch"
}
trap cleanup_smoke EXIT

export TRACKWISE_REPOSITORY=$scratch/repo TRACKWISE_RELEASE_ROOT=$scratch/runtime TRACKWISE_APP=tracker
export TRACKWISE_ECOSYSTEM=ecosystem.config.js
# Use the actual production ecosystem's port argument with a test-only replacement below.
export TRACKWISE_PORT
TRACKWISE_PORT=$(node -e 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
export TRACKWISE_PUBLIC_ORIGIN="http://127.0.0.1:$TRACKWISE_PORT"
root=$TRACKWISE_RELEASE_ROOT
mkdir -p "$TRACKWISE_REPOSITORY/scripts/deploy" "$root/releases" "$root/shared/"{_next/static,logs,health} "$scratch/bin"
touch "$root/shared/"{enabled,app-env}
printf '%s\n' fixture-key > "$root/shared/action-key"
cp "$project/scripts/deploy/launcher.cjs" "$root/launcher.cjs"
cp "$project/scripts/deploy/ecosystem.cjs" "$TRACKWISE_REPOSITORY/scripts/deploy/"
sed "s/3015/$TRACKWISE_PORT/" "$project/ecosystem.config.js" > "$TRACKWISE_REPOSITORY/ecosystem.config.js"

cat > "$TRACKWISE_REPOSITORY/fixture.cjs" <<'NODE'
const { createServer } = require("node:http");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
createServer((req,res)=>{
  const release=process.env.TRACKWISE_RELEASE_ID;
  if (req.url==="/api/health") {
    if (existsSync("fail-health")) {res.statusCode=503;res.end();return;}
    writeFileSync(join(process.env.TRACKWISE_HEALTH_DIR,String(process.pid)),release);
    res.end(JSON.stringify({ready:true,database:true,release}));
  } else if(req.url.startsWith("/trackwise-assets/_next/static/")) {
    try {res.end(readFileSync(join(process.env.TRACKWISE_STATIC_DIR,req.url.split("/").at(-1))));}
    catch {res.statusCode=404;res.end();}
  } else {res.end(release);}
}).listen(Number(process.env.PORT),"127.0.0.1");
NODE
cat > "$scratch/bin/npm" <<'SH'
#!/bin/bash
set -eu
if [[ $1 == ci ]]; then exit 0; fi
[[ ! -e fail-build ]] || exit 1
mkdir -p node_modules/next/dist/bin .next/static
cp fixture.cjs node_modules/next/dist/bin/next
echo "$TRACKWISE_RELEASE_ID" > .next/BUILD_ID
echo "$TRACKWISE_RELEASE_ID" > ".next/static/$TRACKWISE_RELEASE_ID.js"
SH
chmod +x "$scratch/bin/npm"
export PATH="$scratch/bin:$PATH"
cd "$TRACKWISE_REPOSITORY"
git init -q
git config user.name "Trackwise smoke"
git config user.email "trackwise-smoke@example.test"
commit() {
  git add -A
  git commit -qm "$1"
  export TRACKWISE_COMMIT
  TRACKWISE_COMMIT=$(git rev-parse HEAD)
}
commit first
mkdir "$root/shared/legacy"
cat > "$root/shared/legacy/$TRACKWISE_ECOSYSTEM" <<'NODE'
module.exports={apps:[{
  name:"tracker", cwd:process.env.TRACKWISE_REPOSITORY, script:"fixture.cjs",
  env:{PORT:process.env.TRACKWISE_PORT}
}]};
NODE
pm2 start "$root/shared/legacy/$TRACKWISE_ECOSYSTEM"
bash "$project/deploy.sh"
first=$(readlink "$root/current")
first_id=${first##*/}
echo second > generation
commit second
second_commit=$TRACKWISE_COMMIT
(
  while [[ ! -e $scratch/stop-probes ]]; do
    curl -fsS --max-time 3 -o /dev/null -w '%{time_total}\n' "$TRACKWISE_PUBLIC_ORIGIN/" >> "$scratch/timings" || echo error >> "$scratch/probes"
    sleep 0.1
  done
) &
probe_pid=$!
if ! bash "$project/deploy.sh"; then touch "$scratch/stop-probes"; wait "$probe_pid"; exit 1; fi
touch "$scratch/stop-probes"
wait "$probe_pid"
[[ ! -s $scratch/probes ]]
second=$(readlink "$root/current")
[[ $second != "$first" && $(readlink "$root/previous") == "$first" ]]
[[ $(curl -fsS "$TRACKWISE_PUBLIC_ORIGIN/trackwise-assets/_next/static/$first_id.js") == "$first_id" ]]
echo broken > fail-build
commit broken
if bash "$project/deploy.sh"; then echo "A failed build was accepted." >&2; exit 1; fi
[[ $(readlink "$root/current") == "$second" ]]
[[ $(find "$root/releases" -mindepth 1 -maxdepth 1 -type d | wc -l) == 2 ]]
rm -- fail-build
touch fail-health
commit unready
if bash "$project/deploy.sh"; then echo "An unready build was accepted." >&2; exit 1; fi
[[ $(readlink "$root/current") == "$second" ]]
[[ $(curl -fsS "$TRACKWISE_PUBLIC_ORIGIN/") == "${second##*/}" ]]
bash "$project/rollback.sh"
[[ $(readlink "$root/current") == "$first" ]]
bash "$project/deploy.sh"
[[ $(readlink "$root/current") == "$first" ]]
export TRACKWISE_COMMIT=$second_commit
[[ $(curl -fsS "$TRACKWISE_PUBLIC_ORIGIN/") == "$first_id" ]]
pm2 kill
pm2 resurrect
for attempt in {1..15}; do
  if [[ $(curl -fsS "$TRACKWISE_PUBLIC_ORIGIN/" 2>/dev/null) == "$first_id" ]]; then break; fi
  sleep 1
done
[[ $(curl -fsS "$TRACKWISE_PUBLIC_ORIGIN/") == "$first_id" ]]
awk '{ if ($1>max) max=$1 } END {printf "Rolling reload: %d requests, 0 failures, max %.3fs\n", NR, max}' "$scratch/timings"
echo "Smoke passed: fork conversion, retained assets, failed build isolation, failed-readiness recovery, rollback, queued deploy hold and PM2 resurrection."
