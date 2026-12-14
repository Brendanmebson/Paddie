import { describe, expect, it } from "vitest";
import { decodeFile, parseAds } from "../src/lib/ad-csv";

describe("ad spend files", () => {
  it("reads a Google Ads export, past its title and totals", () => {
    const file = [
      "Campaign report",
      '"December 1, 2026 - December 2, 2026"',
      "Day,Campaign,Currency code,Cost,Clicks,Impr.",
      '2026-12-01,Spring,USD,"1,204.50",30,"4,000"',
      "2026-12-02,Spring,USD,10,2,100",
      "Total: Campaigns,--,USD,1214.50,32,4100",
    ].join("\r\n");
    expect(parseAds(file)).toEqual({
      platform: "google",
      rows: [
        { date: "2026-12-01", campaign: "Spring", spend: 1204.5, clicks: 30, impressions: 4000 },
        { date: "2026-12-02", campaign: "Spring", spend: 10, clicks: 2, impressions: 100 },
      ],
    });
  });

  it("reads a Meta export and adds up ad sets", () => {
    const file = [
      '"Reporting starts","Reporting ends","Campaign name","Ad set name","Amount spent (NGN)","Link clicks",Impressions',
      '2026-12-01,2026-12-01,"Sale, big",A,100.25,3,50',
      '2026-12-01,2026-12-01,"Sale, big",B,50,,10',
    ].join("\n");
    expect(parseAds(file)).toEqual({ platform: "meta", rows: [{ date: "2026-12-01", campaign: "Sale, big", spend: 150.25, clicks: 3, impressions: 60 }] });
  });

  it("reads a tab-separated UTF-16 file", () => {
    const text = "Day\tCampaign\tCost\n\"Dec 3, 2026\"\tX\t5\n";
    const bytes = new Uint8Array([0xff, 0xfe, ...[...text].flatMap((c) => [c.charCodeAt(0), 0])]);
    expect(parseAds(decodeFile(bytes.buffer)).rows).toEqual([{ date: "2026-12-03", campaign: "X", spend: 5, clicks: 0, impressions: 0 }]);
  });

  it("refuses what it would otherwise get wrong", () => {
    expect(() => parseAds("Name,Value\na,1")).toThrow("No columns");
    expect(() => parseAds("Campaign,Cost\nA,1")).toThrow("no day column");
    expect(() => parseAds("Day,Campaign,Cost\n03/04/2026,A,1")).toThrow("not a date");
    expect(() => parseAds("Day,Campaign,Cost\n2026-02-30,A,1")).toThrow("not a date");
    expect(() => parseAds('Day,Campaign,Cost\n2026-12-01,A,"12,50"')).toThrow("could not be read");
    expect(() => parseAds("Reporting starts,Reporting ends,Campaign name,Amount spent\n2026-12-01,2026-12-07,A,1")).toThrow("one day");
  });
});
