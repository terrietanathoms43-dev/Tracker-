import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";

const [operation, shared, ...sources] = process.argv.slice(2);

function* files(directory, relative = "") {
  for (const entry of readdirSync(join(directory, relative), { withFileTypes: true })) {
    const path = join(relative, entry.name);
    if (entry.isDirectory()) yield* files(directory, path);
    else if (entry.isFile()) yield path;
    else throw new Error("Unexpected entry in a static asset directory.");
  }
}

if (operation === "publish") {
  for (const directory of sources) {
    for (const file of files(directory)) {
      const from = join(directory, file);
      const to = join(shared, file);
      mkdirSync(dirname(to), { recursive: true, mode: 0o755 });
      try {
        linkSync(from, to);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        if (!readFileSync(from).equals(readFileSync(to))) {
          throw new Error(`Static asset changed at the same path: ${file}`);
        }
      }
    }
  }
} else if (operation === "prune") {
  const referenced = new Set(sources.filter(existsSync).flatMap((directory) => [...files(directory)]));
  for (const file of files(shared)) {
    if (!referenced.has(file)) unlinkSync(join(shared, file));
  }
} else {
  throw new Error("Unknown static asset operation.");
}
