import { describe, expect, it } from "vitest";
import { PROFILES } from "@/data/seed/catalog";
import { dayNumber, generateDay } from "@/data/seed/generate";

const profile = PROFILES[0]!;
const today = dayNumber(Date.UTC(2026, 11, 13, 12), profile.project.timezone);

describe("seed data", () => {
  it("is the same on every run", () => {
    expect(generateDay(profile, today - 3, today)).toEqual(generateDay(profile, today - 3, today));
  });
  it("produces ordered sessions whose duration matches their pages", () => {
    const sessions = generateDay(profile, today - 3, today);
    expect(sessions.length).toBeGreaterThan(50);
    expect([...sessions].sort((a, b) => a.start - b.start)).toEqual(sessions);
    for (const s of sessions) expect(s.duration).toBe(s.pages.reduce((sum, p) => sum + p.seconds, 0));
  });
});
