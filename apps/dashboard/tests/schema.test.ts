import { readFileSync } from "node:fs";
import { EVENT_TYPES } from "@paddie/shared";
import { describe, expect, it } from "vitest";

describe("database schema", () => {
  it("accepts exactly the shared event types", () => {
    const sql = readFileSync(new URL("../../../supabase/migrations/20261213000001_core_tables.sql", import.meta.url), "utf8");
    const list = /type text not null check \(type in \(([^)]+)\)\)/.exec(sql)?.[1] ?? "";
    expect([...list.matchAll(/'(\w+)'/g)].map((m) => m[1])).toEqual([...EVENT_TYPES]);
  });
});
