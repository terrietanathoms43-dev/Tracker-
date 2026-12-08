/* eslint-disable @typescript-eslint/no-require-imports */
const { realpathSync } = require("node:fs");
const { join } = require("node:path");

// PM2 runs this as its Node entry point. Resolve once, so a worker stays bound to its own build.
const release = realpathSync(process.env.TRACKWISE_RELEASE_DIR);
process.chdir(release);
const next = join(release, "node_modules/next/dist/bin/next");
process.argv = [process.execPath, next, "start", "-H", "127.0.0.1", "-p", process.env.PORT];
require(next);
