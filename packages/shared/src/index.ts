export const EVENT_TYPES = [
  "pageview",
  "heartbeat",
  "pageleave",
  "click",
  "outbound",
  "download",
  "scroll",
  "form_submit",
  "error",
  "vital",
  "custom",
  "identify",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export type Plan = "free" | "pro";

export type Role = "owner" | "editor" | "viewer";

export type DeviceType = "desktop" | "mobile" | "tablet";

export const VITALS = ["LCP", "INP", "CLS", "FCP", "TTFB"] as const;

export type VitalName = (typeof VITALS)[number];

/** Upper bound of "good" and lower bound of "poor", from the Core Web Vitals definitions. */
export const VITAL_THRESHOLDS: Record<VitalName, { good: number; poor: number; unit: "ms" | "" }> = {
  LCP: { good: 2500, poor: 4000, unit: "ms" },
  INP: { good: 200, poor: 500, unit: "ms" },
  CLS: { good: 0.1, poor: 0.25, unit: "" },
  FCP: { good: 1800, poor: 3000, unit: "ms" },
  TTFB: { good: 800, poor: 1800, unit: "ms" },
};
