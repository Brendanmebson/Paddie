// Compiles the tracker into the dashboard's public folder and holds it to its size budget.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const BUDGET = 5 * 1024;
const root = fileURLToPath(new URL("..", import.meta.url));
execFileSync(process.execPath, [createRequire(import.meta.url).resolve("typescript/bin/tsc"), "-p", "tsconfig.json"], { cwd: root, stdio: "inherit" });

// The replay script carries rrweb's recorder, kept in a scope of its own so it cannot meet a site's module loader.
const replay = new URL("../../dashboard/public/paddie-replay.js", import.meta.url);
const recorder = readFileSync(createRequire(import.meta.url).resolve("@rrweb/record").replace(/record\.cjs$/, "record.umd.min.cjs"), "utf8");
// Only the last line: the same comment also appears inside the recorder's own code.
writeFileSync(replay, `(function(){var exports,module,define;\n${recorder.replace(/\n\/\/# sourceMappingURL=\S*\s*$/, "")}\n}).call(window);\n${readFileSync(replay, "utf8")}`);

const size = gzipSync(readFileSync(new URL("../../dashboard/public/paddie.js", import.meta.url))).length;
console.log(`paddie.js: ${size} bytes gzipped (budget ${BUDGET})`);
if (size > BUDGET) process.exit(1);
// A bundle that does not parse would fail silently on every site.
new Function(readFileSync(replay, "utf8"));
