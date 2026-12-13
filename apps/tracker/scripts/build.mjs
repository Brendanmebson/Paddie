// Compiles the tracker into the dashboard's public folder and holds it to its size budget.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const BUDGET = 5 * 1024;
const root = fileURLToPath(new URL("..", import.meta.url));
execFileSync(process.execPath, [createRequire(import.meta.url).resolve("typescript/bin/tsc"), "-p", "tsconfig.json"], { cwd: root, stdio: "inherit" });

const size = gzipSync(readFileSync(new URL("../../dashboard/public/paddie.js", import.meta.url))).length;
console.log(`paddie.js: ${size} bytes gzipped (budget ${BUDGET})`);
if (size > BUDGET) process.exit(1);
