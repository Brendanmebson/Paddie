// Reads the daily campaign export of Google Ads, Meta Ads Manager, or a plain spreadsheet.
import type { AdPlatform, AdSpend } from "@/data/types";

export type ParsedAds = { platform: AdPlatform; rows: Omit<AdSpend, "platform">[] };

const COLUMNS = {
  date: ["day", "date", "reporting starts"],
  until: ["reporting ends"],
  campaign: ["campaign", "campaign name"],
  spend: ["cost", "amount spent", "spend"],
  clicks: ["clicks", "link clicks", "clicks all"],
  impressions: ["impressions", "impr."],
};
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Splits delimited text, keeping quoted delimiters and line breaks inside their cell. */
function cells(text: string, delimiter: string): string[][] {
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === delimiter || c === "\n") {
      rows.at(-1)!.push(cell.trim());
      cell = "";
      if (c === "\n") rows.push([]);
    } else if (c !== "\r") cell += c;
  }
  rows.at(-1)!.push(cell.trim());
  return rows.filter((r) => r.some(Boolean));
}

// Meta puts the currency after the name, as in "Amount spent (USD)".
const heading = (name: string) => name.toLowerCase().replace(/\s*\([a-z]{3}\)$/, "").replace(/[()]/g, "").trim();

function day(value: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const named = /^([A-Za-z]{3})[a-z]* (\d{1,2}), (\d{4})$/.exec(value);
  const [year, month, date] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : named ? [Number(named[3]), MONTHS.indexOf(named[1]!.toLowerCase()) + 1, Number(named[2])] : [0, 0, 0];
  const at = new Date(Date.UTC(year!, month! - 1, date));
  return year && at.getUTCMonth() === month! - 1 ? at.toISOString().slice(0, 10) : null;
}

/** Null for something that is not an amount. A dash or nothing is zero. */
function amount(value: string): number | null {
  const bare = value.replace(/[^\d.,-]/g, "");
  if (!bare || /^-+$/.test(bare)) return 0;
  // A comma before the last two digits is a decimal point, which this does not guess at.
  if (/,\d{1,2}$/.test(bare)) return null;
  const n = Number(bare.replace(/,/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Throws with a sentence for the person uploading when the file cannot be read in full. */
export function parseAds(text: string): ParsedAds {
  const delimiter = (text.match(/\t/g)?.length ?? 0) > (text.match(/,/g)?.length ?? 0) ? "\t" : ",";
  const table = cells(text.replace(/^﻿/, ""), delimiter);
  // Google puts a title and the date range above the headings.
  const start = table.findIndex((row) => {
    const names = row.map(heading);
    return COLUMNS.campaign.some((n) => names.includes(n)) && COLUMNS.spend.some((n) => names.includes(n));
  });
  if (start < 0) throw new Error("No columns for campaign and cost were found. Export a campaign report as CSV.");
  const names = table[start]!.map(heading);
  const at = (options: string[]) => options.map((n) => names.indexOf(n)).find((i) => i >= 0) ?? -1;
  const column = Object.fromEntries(Object.entries(COLUMNS).map(([k, v]) => [k, at(v)])) as Record<keyof typeof COLUMNS, number>;
  if (column.date < 0) throw new Error("There is no day column. Break the report down by day before exporting it.");

  const found = new Map<string, Omit<AdSpend, "platform">>();
  for (const [index, row] of table.slice(start + 1).entries()) {
    const campaign = row[column.campaign] ?? "";
    // Totals rows carry no campaign, or say so.
    if (!campaign || campaign === "--" || /^total\b/i.test(campaign) || /^total\b/i.test(row[0] ?? "")) continue;
    const line = `Line ${start + index + 2}`;
    const date = day(row[column.date] ?? "");
    if (!date) throw new Error(`${line}: "${row[column.date] ?? ""}" is not a date this can read. Use the form 2026-12-31.`);
    if (column.until >= 0 && day(row[column.until] ?? "") !== date) throw new Error("Each line must cover one day. Break the report down by day.");
    const spend = amount(row[column.spend] ?? "");
    const clicks = column.clicks < 0 ? 0 : amount(row[column.clicks] ?? "");
    const impressions = column.impressions < 0 ? 0 : amount(row[column.impressions] ?? "");
    if (spend === null || clicks === null || impressions === null) throw new Error(`${line}: a figure could not be read. Use a point for decimals.`);
    const id = `${date}\u0000${campaign}`;
    const sum = found.get(id) ?? { date, campaign: campaign.slice(0, 200), spend: 0, clicks: 0, impressions: 0 };
    // Exports split by ad set or device add up to the campaign.
    found.set(id, { ...sum, spend: sum.spend + spend, clicks: sum.clicks + Math.round(clicks), impressions: sum.impressions + Math.round(impressions) });
  }
  if (!found.size) throw new Error("The file has no campaign lines.");
  const platform: AdPlatform = names.includes("amount spent") ? "meta" : names.includes("cost") ? "google" : "other";
  return { platform, rows: [...found.values()] };
}

/** Excel's export from Google Ads is UTF-16; the rest are UTF-8. */
export function decodeFile(buffer: ArrayBuffer): string {
  const [a, b] = new Uint8Array(buffer.slice(0, 2));
  return new TextDecoder(a === 0xff && b === 0xfe ? "utf-16le" : a === 0xfe && b === 0xff ? "utf-16be" : "utf-8").decode(buffer);
}
