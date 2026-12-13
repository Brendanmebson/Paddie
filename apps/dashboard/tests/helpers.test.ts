import { describe, expect, it } from "vitest";
import { bucketStarts, comparisonRange, completeSeries, granularityFor, isPartial, resolveRange, DAY } from "@/lib/dates";
import { toCsv } from "@/lib/csv";
import { isValidOrigin, splitOrigins, validateProject } from "@/lib/validate";

const now = Date.UTC(2026, 11, 13, 10, 30);
const lagos = "Africa/Lagos";

describe("date ranges", () => {
  it("starts days at midnight in the project time zone", () => {
    expect(resolveRange("today", now, lagos).from).toBe(Date.UTC(2026, 11, 12, 23));
    expect(resolveRange("7d", now, lagos).from).toBe(Date.UTC(2026, 11, 6, 23));
  });
  it("compares a partial day with the same hours of the earlier period", () => {
    const range = resolveRange("today", now, "UTC");
    expect(comparisonRange(range, "previous", "UTC")).toEqual({ from: range.from - DAY, to: now - DAY });
  });
  it("compares with the same dates last year", () => {
    const range = resolveRange("7d", now, "UTC");
    expect(comparisonRange(range, "year", "UTC").from).toBe(Date.UTC(2025, 11, 7));
  });
  it("falls back to 30 days when a custom range is invalid", () => {
    const fallback = resolveRange("30d", now, "UTC");
    expect(resolveRange("custom", now, "UTC", { from: "2026-12-05", to: "2026-12-01" })).toEqual(fallback);
    expect(resolveRange("custom", now, "UTC", { from: "", to: "" })).toEqual(fallback);
  });
  it("includes the whole end day of a custom range", () => {
    expect(resolveRange("custom", now, "UTC", { from: "2026-11-01", to: "2026-11-30" })).toEqual({ from: Date.UTC(2026, 10, 1), to: Date.UTC(2026, 11, 1) });
  });
  it("picks a bucket size from the length of the range", () => {
    expect(granularityFor(resolveRange("today", now, "UTC"))).toBe("hour");
    expect(granularityFor(resolveRange("30d", now, "UTC"))).toBe("day");
    expect(granularityFor(resolveRange("12m", now, "UTC"))).toBe("month");
  });
  it("knows when the last bucket is unfinished", () => {
    const starts = bucketStarts(resolveRange("7d", now, "UTC"), "day", "UTC");
    expect(isPartial(starts, now)).toBe(true);
    expect(isPartial(starts, now + DAY)).toBe(false);
    expect(completeSeries([0, DAY], [1, 2])).toEqual([1, 2]);
  });
  it("creates one bucket per day", () => {
    expect(bucketStarts(resolveRange("7d", now, lagos), "day", lagos)).toHaveLength(7);
  });
});

describe("toCsv", () => {
  it("quotes separators and blocks spreadsheet formulas", () => {
    expect(toCsv(["a", "b"], [["x,y", '=HYPERLINK("u")'], [-4, Number.NaN]])).toBe('a,b\r\n"x,y","\'=HYPERLINK(""u"")"\r\n-4,');
  });
});

describe("project validation", () => {
  const form = { name: "Shop", domain: "HTTPS://Shop.example/path", timezone: lagos, currency: "ngn", origins: "https://shop.example/, http://localhost:3000" };

  it("normalises a valid project", () => {
    expect(validateProject(form, [])).toEqual({
      ok: true,
      value: { name: "Shop", domain: "shop.example", timezone: lagos, currency: "NGN", allowedOrigins: ["https://shop.example", "http://localhost:3000"] },
    });
  });
  it("reports every bad field", () => {
    const result = validateProject({ name: " ", domain: "nope", timezone: "Mars/Base", currency: "N", origins: "http://shop.example" }, []);
    expect(result.ok === false && Object.keys(result.errors).sort()).toEqual(["currency", "domain", "name", "origins", "timezone"]);
  });
  it("rejects a domain that is already tracked", () => {
    const result = validateProject(form, ["shop.example"]);
    expect(result.ok === false && result.errors.domain).toBe("A project already uses this domain.");
  });
  it("accepts only bare https origins, or http on localhost", () => {
    expect(isValidOrigin("https://a.example")).toBe(true);
    expect(isValidOrigin("https://a.example/path")).toBe(false);
    expect(isValidOrigin("http://a.example")).toBe(false);
    expect(splitOrigins("https://a.example/ https://a.example")).toEqual(["https://a.example"]);
  });
});
