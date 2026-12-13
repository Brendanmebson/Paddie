import { describe, expect, it } from "vitest";
import { abbreviate, change, currencySymbol, formatChange, formatDuration, formatExact, formatPercent, formatValue } from "@/lib/format";

describe("abbreviate", () => {
  it.each([
    [0, "0"],
    [940, "940"],
    [1000, "1k"],
    [12_432, "12.4k"],
    [999_949, "999.9k"],
    [999_960, "1M"],
    [3_100_000, "3.1M"],
    [2_500_000_000, "2.5B"],
    [-1500, "-1.5k"],
  ])("formats %d as %s", (input, expected) => expect(abbreviate(input)).toBe(expected));

  it("shows a dash for a missing value", () => expect(abbreviate(Number.NaN)).toBe("-"));
});

describe("formatDuration", () => {
  it.each([
    [0, "0s"],
    [59.4, "59s"],
    [60, "1m 00s"],
    [134, "2m 14s"],
    [3600, "1h 00m"],
  ])("formats %d seconds as %s", (input, expected) => expect(formatDuration(input)).toBe(expected));
});

describe("value formatting", () => {
  it("formats ratios as percentages", () => expect(formatPercent(0.4235)).toBe("42.4%"));
  it("switches milliseconds to seconds", () => {
    expect(formatValue(940, "ms")).toBe("940ms");
    expect(formatValue(2450, "ms")).toBe("2.45s");
  });
  it("uses the project currency", () => {
    expect(currencySymbol("NGN")).toBe("₦");
    expect(formatValue(1_250_000, "money", "USD")).toBe("$1.3M");
  });
  it("keeps the exact number for hover text", () => {
    expect(formatExact(12_432, "count")).toBe("12,432");
    expect(formatExact(Number.NaN, "count")).toBe("No data");
  });
});

describe("change", () => {
  it("is relative to the previous value", () => {
    expect(change(120, 100)).toBeCloseTo(0.2);
    expect(change(80, 100)).toBeCloseTo(-0.2);
  });
  it("has no value without a baseline", () => {
    expect(change(10, 0)).toBeNull();
    expect(change(10, null)).toBeNull();
  });
  it("formats with a sign", () => {
    expect(formatChange(0.052)).toBe("+5.2%");
    expect(formatChange(-0.5)).toBe("-50.0%");
    expect(formatChange(2.5)).toBe("+250%");
    expect(formatChange(null)).toBe("No prior data");
  });
});
