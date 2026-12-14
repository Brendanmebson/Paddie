export const DAY = 86_400_000;
export const HOUR = 3_600_000;

export type RangePreset = "today" | "yesterday" | "7d" | "30d" | "90d" | "12m" | "custom";
export type CompareMode = "off" | "previous" | "year";
export type Range = { from: number; to: number };
export type Granularity = "hour" | "day" | "week" | "month";

export const PRESET_LABELS: Record<RangePreset, string> = {
  today: "Today",
  yesterday: "Yesterday",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  "12m": "Last 12 months",
  custom: "Custom range",
};

const partsCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = partsCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsCache.set(timeZone, formatter);
  }
  return formatter;
}

export type ZonedParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

export function zonedParts(ms: number, timeZone: string): ZonedParts {
  const out: Record<string, number> = {};
  for (const part of partsFormatter(timeZone).formatToParts(ms)) {
    if (part.type !== "literal") out[part.type] = Number(part.value);
  }
  return out as ZonedParts;
}

/** Instant of a wall-clock time in a zone. Days past the end of a month roll over. */
export function zonedTime(timeZone: string, year: number, month: number, day: number, hour = 0): number {
  const wall = Date.UTC(year, month - 1, day, hour);
  const offsetAt = (instant: number) => {
    const p = zonedParts(instant, timeZone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000;
  };
  const first = wall - offsetAt(wall);
  return wall - offsetAt(first);
}

export function startOfDay(ms: number, timeZone: string, addDays = 0): number {
  const p = zonedParts(ms, timeZone);
  return zonedTime(timeZone, p.year, p.month, p.day + addDays);
}

/** The starts of the last eight weeks, the newest ending today. Retention cohorts are these. */
export const cohortWeeks = (now: number, timeZone: string) => Array.from({ length: 8 }, (_, i) => startOfDay(now, timeZone, -7 * (8 - i) + 1));

export function dayKey(ms: number, timeZone: string): string {
  const p = zonedParts(ms, timeZone);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export const todayKey = (timeZone: string) => dayKey(Date.now(), timeZone);

export function parseDayKey(key: string, timeZone: string, addDays = 0): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  return zonedTime(timeZone, Number(match[1]), Number(match[2]), Number(match[3]) + addDays);
}

/** Half-open range [from, to). Ranges that include today end at `now`. */
export function resolveRange(
  preset: RangePreset,
  now: number,
  timeZone: string,
  custom?: { from: string; to: string },
): Range {
  switch (preset) {
    case "today":
      return { from: startOfDay(now, timeZone), to: now };
    case "yesterday":
      return { from: startOfDay(now, timeZone, -1), to: startOfDay(now, timeZone) };
    case "7d":
      return { from: startOfDay(now, timeZone, -6), to: now };
    case "30d":
      return { from: startOfDay(now, timeZone, -29), to: now };
    case "90d":
      return { from: startOfDay(now, timeZone, -89), to: now };
    case "12m":
      return { from: startOfDay(now, timeZone, -364), to: now };
    case "custom": {
      const from = custom && parseDayKey(custom.from, timeZone);
      const end = custom && parseDayKey(custom.to, timeZone, 1);
      if (from === null || from === undefined || end === null || end === undefined || end <= from || from > now) {
        return resolveRange("30d", now, timeZone);
      }
      return { from, to: Math.min(end, now) };
    }
  }
}

/** The window the current range is compared against. A partial day compares with a partial day. */
export function comparisonRange(range: Range, mode: Exclude<CompareMode, "off">, timeZone: string): Range {
  if (mode === "year") {
    const shift = (ms: number) => {
      const p = zonedParts(ms, timeZone);
      return zonedTime(timeZone, p.year - 1, p.month, p.day, p.hour) + (ms % HOUR);
    };
    return { from: shift(range.from), to: shift(range.to) };
  }
  const length = Math.ceil((range.to - range.from) / DAY) * DAY;
  return { from: range.from - length, to: range.to - length };
}

export function granularityFor(range: Range): Granularity {
  const days = (range.to - range.from) / DAY;
  if (days <= 2) return "hour";
  if (days <= 92) return "day";
  if (days <= 190) return "week";
  return "month";
}

/** Bucket start instants covering the range, in the project's time zone. */
export function bucketStarts(range: Range, granularity: Granularity, timeZone: string): number[] {
  const starts: number[] = [];
  let cursor = range.from;
  while (cursor < range.to) {
    starts.push(cursor);
    const p = zonedParts(cursor, timeZone);
    if (granularity === "hour") cursor += HOUR;
    else if (granularity === "day") cursor = zonedTime(timeZone, p.year, p.month, p.day + 1);
    else if (granularity === "week") cursor = zonedTime(timeZone, p.year, p.month, p.day + 7);
    else cursor = zonedTime(timeZone, p.year, p.month + 1, 1);
  }
  return starts;
}

/** True when the last bucket has not finished, so its figure is still rising. */
export function isPartial(starts: readonly number[], now: number = Date.now()): boolean {
  const last = starts.at(-1);
  if (last === undefined || starts.length < 2) return false;
  return last + (last - (starts.at(-2) as number)) > now;
}

/** Drops the unfinished last value so a trend line does not end in a false fall. */
export const completeSeries = (starts: readonly number[], values: number[]) => (isPartial(starts) ? values.slice(0, -1) : values);

export function formatBucket(ms: number, granularity: Granularity, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions =
    granularity === "hour"
      ? { hour: "2-digit", hourCycle: "h23", minute: "2-digit" }
      : granularity === "month"
        ? { month: "short", year: "numeric" }
        : { month: "short", day: "numeric" };
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(ms);
}

export function formatDate(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone }).format(ms);
}

export function formatDateTime(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(ms);
}

export function formatRange(range: Range, timeZone: string): string {
  // `to` is exclusive, so step back before naming the last day.
  const first = formatDate(range.from, timeZone);
  const last = formatDate(range.to - 1, timeZone);
  return first === last ? first : `${first} to ${last}`;
}
