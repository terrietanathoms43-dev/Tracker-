import { execFileSync } from "node:child_process";
import { readFileSync, readlinkSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [command, app, ...args] = process.argv.slice(2);
function processes() {
  try {
    return JSON.parse(execFileSync("pm2", ["jlist"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    // PM2's process JSON contains environment values. Never include it in error output.
    throw new Error("Could not read the PM2 process list.");
  }
}
const workers = () => processes().filter((process) => process.name === app);
const setting = (env, key) => env[key] ?? env.env?.[key];

async function healthy(url, release) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3500), headers: { connection: "close" }, redirect: "error" });
    if (!response.ok) return false;
    const body = await response.json();
    return body.ready === true && body.database === true && body.release === release;
  } catch {
    return false;
  }
}

async function servesAsset(origin, directory) {
  try {
    const root = join(directory, ".static-assets");
    const asset = readdirSync(root, { recursive: true, withFileTypes: true }).find((entry) => entry.isFile() && entry.name.endsWith(".js"));
    if (!asset) return false;
    const path = join(asset.parentPath, asset.name);
    const url = relative(root, path).split(sep).map(encodeURIComponent).join("/");
    const response = await fetch(new URL("/trackwise-assets/_next/static/" + url, origin), {
      signal: AbortSignal.timeout(3500), redirect: "error",
    });
    return response.ok && Buffer.from(await response.arrayBuffer()).equals(readFileSync(path));
  } catch {
    return false;
  }
}

function signature(directory, launcher, release, count, healthDir) {
  const active = workers();
  if (active.length !== count) return null;
  for (const entry of active) {
    const env = entry.pm2_env;
    if (env.exec_mode !== "cluster_mode" || env.status !== "online" || env.pm_exec_path !== launcher ||
        setting(env, "TRACKWISE_RELEASE_DIR") !== directory || setting(env, "TRACKWISE_RELEASE_ID") !== release || entry.pid <= 0) return null;
    try {
      if (readlinkSync(`/proc/${entry.pid}/cwd`) !== directory ||
          readFileSync(join(healthDir, String(entry.pid)), "utf8") !== release) return null;
    } catch {
      return null;
    }
  }
  return active.map((entry) => `${entry.pid}:${entry.pm2_env.restart_time}`).sort().join(",");
}

if (command === "mode") {
  const [legacy, launcher] = args;
  const active = workers();
  if (active.length === 0) console.log("missing");
  else if (active.length === 1 && active[0].pm2_env.exec_mode === "fork_mode" && active[0].pm2_env.pm_cwd === legacy) console.log("legacy");
  else if (active.every((entry) => entry.pm2_env.exec_mode === "cluster_mode" && entry.pm2_env.pm_exec_path === launcher)) console.log("cluster");
  else throw new Error("PM2 application exists with an unexpected configuration.");
} else if (command === "count") {
  console.log(workers().length);
} else if (command === "active") {
  for (const entry of processes()) {
    const directory = setting(entry.pm2_env, "TRACKWISE_RELEASE_DIR");
    const healthDir = setting(entry.pm2_env, "TRACKWISE_HEALTH_DIR");
    if (directory) console.log(directory);
    if (healthDir) console.log(healthDir);
    if (entry.pid > 0) {
      try { console.log(readlinkSync(`/proc/${entry.pid}/cwd`)); } catch (error) {
        // A process can exit between listing it and reading /proc. Treat other read errors as unsafe.
        if (error.code !== "ENOENT") throw error;
      }
    }
  }
} else if (command === "ready") {
  const [directory, launcher, release, count, healthDir, port, origin] = args;
  const until = Date.now() + 60000;
  let previous = null;
  let stableSince = 0;
  while (Date.now() < until) {
    const ready = await healthy(`http://127.0.0.1:${port}/api/health`, release);
    const current = ready ? signature(directory, launcher, release, Number(count), healthDir) : null;
    if (!current || current !== previous) stableSince = Date.now();
    previous = current;
    if (current && Date.now() - stableSince >= 3000 &&
        await healthy(new URL("/api/health", origin), release) &&
        await servesAsset(origin, directory) &&
        signature(directory, launcher, release, Number(count), healthDir) === current) {
      console.log(`[deploy] Verified ${count} stable workers and public readiness for ${release}.`);
      process.exit(0);
    }
    await delay(400);
  }
  console.error("[deploy] Workers or the public readiness endpoint failed verification.");
  process.exitCode = 1;
} else {
  throw new Error("Unknown deployment verification command.");
}
