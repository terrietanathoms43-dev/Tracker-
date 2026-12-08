import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const identifier = "[a-z_][a-z0-9_]{0,62}";
const object = `public\\.${identifier}`;
const builtinType = "(?:text|uuid|boolean|smallint|integer|bigint|numeric|real|double precision|date|time|timestamp|timestamptz|json|jsonb|bytea)";
const type = `(?:${builtinType}|${object})(?:\\[\\])?`;
const newColumn = `${identifier} ${type}(?: NOT NULL| PRIMARY KEY)?`;
const statements = [
  new RegExp(`^ALTER TABLE ${object} ADD COLUMN ${identifier} ${type};$`, "i"),
  new RegExp(`^ALTER TYPE ${object} ADD VALUE '[a-z0-9_]{1,63}';$`, "i"),
  new RegExp(`^CREATE TABLE ${object} \\(${newColumn}(?:, ${newColumn})*\\);$`, "i"),
  new RegExp(`^CREATE INDEX ${identifier} ON ${object} \\(${identifier}(?:, ${identifier})*\\);$`, "i"),
];

export function readAdditiveSql(path) {
  const source = readFileSync(path, "utf8");
  if (Buffer.byteLength(source) > 32_768) throw new Error("SQL change exceeds 32 KiB.");
  const sql = [];
  for (const [index, text] of source.split(/\r?\n/).entries()) {
    const line = text.trim();
    if (!line) continue;
    if (/^--[ A-Za-z0-9.,_()/-]*$/.test(line)) continue;
    if (!statements.some((statement) => statement.test(line))) {
      throw new Error(`Line ${index + 1}: use one supported additive SQL statement per line. Ask an operator to handle other changes.`);
    }
    sql.push(line);
  }
  if (sql.length === 0) throw new Error("No SQL changes found.");
  return { source, sql: sql.join("\n") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    readAdditiveSql(process.argv[2]);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
