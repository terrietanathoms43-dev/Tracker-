// eslint-disable-next-line @typescript-eslint/no-require-imports
const { join } = require("node:path");

module.exports = function ecosystem(name, port) {
  const root = process.env.TRACKWISE_RELEASE_ROOT;
  const release = process.env.TRACKWISE_RELEASE_DIR;
  const instances = Number(process.env.TRACKWISE_WORKERS || 2);
  if (!root || !release || !Number.isInteger(instances) || instances < 1 || instances > 4) {
    throw new Error("Use the release deploy gate with a worker count from 1 to 4.");
  }
  return {
    apps: [{
      name,
      cwd: root,
      script: join(root, "launcher.cjs"),
      exec_mode: "cluster",
      instances,
      watch: false,
      autorestart: true,
      min_uptime: "20s",
      max_restarts: 20,
      restart_delay: 4000,
      max_memory_restart: "600M",
      listen_timeout: 15000,
      kill_timeout: 15000,
      merge_logs: true,
      out_file: join(root, "shared/logs/out.log"),
      error_file: join(root, "shared/logs/error.log"),
      env: {
        NODE_ENV: "production",
        PORT: String(port),
        TRACKWISE_RELEASE_DIR: release,
        TRACKWISE_RELEASE_ID: process.env.TRACKWISE_RELEASE_ID,
        TRACKWISE_HEALTH_DIR: process.env.TRACKWISE_HEALTH_DIR,
        TRACKWISE_STATIC_DIR: join(root, "shared/_next/static"),
      },
    }],
  };
};
