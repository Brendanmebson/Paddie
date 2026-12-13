// Applies PADDIE's migrations to the linked Supabase project, which other apps may share.
// It keeps its own record in paddie.migrations and leaves Supabase's migration history alone.
// Usage: supabase link --project-ref <ref>, then pnpm db:apply
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const migrations = new URL("../supabase/migrations/", import.meta.url);
const work = mkdtempSync(join(tmpdir(), "paddie-db-"));

function run(sql) {
  const file = join(work, "query.sql");
  writeFileSync(file, sql);
  const out = execFileSync("supabase", ["db", "query", "--linked", "-o", "json", "-f", file], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (!/[[{]/.test(out)) return [];
  const parsed = JSON.parse(out.slice(out.search(/[[{]/)));
  return Array.isArray(parsed) ? parsed : (parsed.rows ?? []);
}

try {
  run(`create schema if not exists paddie;
create table if not exists paddie.migrations (name text primary key, applied_at timestamptz not null default now());
alter table paddie.migrations enable row level security;`);
  const applied = new Set(run("select name from paddie.migrations").map((row) => row.name));

  for (const name of readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort()) {
    if (applied.has(name)) continue;
    const sql = readFileSync(new URL(name, migrations), "utf8");
    // One transaction each: a migration that fails leaves nothing behind.
    run(`begin;\n${sql}\ninsert into paddie.migrations (name) values ('${name.replaceAll("'", "''")}');\ncommit;`);
    console.log(`applied ${name}`);
  }
  console.log("PADDIE's schema is up to date.");
} finally {
  rmSync(work, { recursive: true, force: true });
}
