import type { CSSProperties } from "react";
import type { MetricId } from "@/data/types";

/** One of the six validated chart colours in tokens.css. */
export type Hue = 1 | 2 | 3 | 4 | 5 | 6;

/** 0 is grey, for a category that stands for "none of the others". */
export type CategoryHue = Hue | 0;

export const hueVar = (hue: CategoryHue) => (hue === 0 ? "var(--text-3)" : `var(--chart-${hue})`);

/** A translucent wash of a colour, light enough for body text to sit on. */
export const tint = (color: string, percent = 16) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/** Colours everything charted inside an element. */
export const seriesStyle = (hue: CategoryHue | undefined) => (hue !== undefined ? ({ "--series": hueVar(hue), "--series-solid": hue === 0 ? "var(--solid-neutral)" : `var(--solid-${hue})` } as CSSProperties) : undefined);

/** A metric keeps its colour wherever it appears. */
export const METRIC_HUE: Partial<Record<MetricId, Hue>> = {
  sessions: 1,
  bounceRate: 2,
  pageviews: 3,
  users: 4,
  avgDuration: 5,
  conversions: 6,
  conversionRate: 6,
};

/** Fixed colours for recurring categories, so a filter or a re-ranking never repaints them. */
const CATEGORY_HUE: Record<string, CategoryHue> = {
  unassigned: 0,
  direct: 1,
  email: 2,
  "organic search": 3,
  referral: 4,
  social: 5,
  paid: 6,
  desktop: 1,
  tablet: 3,
  mobile: 4,
  chrome: 1,
  firefox: 2,
  safari: 3,
  edge: 4,
  "samsung internet": 5,
};

export const categoryHue = (name: string): CategoryHue | undefined => CATEGORY_HUE[name.toLowerCase()];
