// Writes the demo projects and their recent sessions as newline-delimited JSON.
// Usage: pnpm seed [days]
import { mkdirSync, writeFileSync } from "node:fs";
import { PROFILES } from "../src/data/seed/catalog.ts";
import { dayNumber, generateDay, HISTORY_DAYS } from "../src/data/seed/generate.ts";

const days = Math.min(HISTORY_DAYS, Math.max(1, Number(process.argv[2]) || 30));
const now = Date.now();
mkdirSync("seed-output", { recursive: true });

for (const profile of PROFILES) {
  const today = dayNumber(now, profile.project.timezone);
  const lines: string[] = [];
  for (let day = today - days + 1; day <= today; day++) {
    for (const session of generateDay(profile, day, today)) {
      if (session.start <= now) lines.push(JSON.stringify(session));
    }
  }
  writeFileSync(`seed-output/${profile.project.id}.ndjson`, `${lines.join("\n")}\n`);
  console.log(`${profile.project.name}: ${lines.length} sessions over ${days} days`);
}
