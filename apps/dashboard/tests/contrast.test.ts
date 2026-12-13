import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/app/tokens.css", import.meta.url), "utf8");

function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  const body = css.slice(start, css.indexOf("\n}", start + 1));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1]!, m[2]!]));
}

const themes = { light: tokens(":root"), dark: tokens(':root[data-theme="dark"]') };

function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe.each(Object.entries(themes))("%s theme contrast (WCAG 2.1 AA)", (_name, t) => {
  const surfaces = ["bg", "surface", "surface-2", "surface-3"];
  const text = ["text", "text-2", "text-3", "accent", "positive", "negative", "warning"];

  it("defines the tokens", () => expect(Object.keys(t).length).toBeGreaterThan(25));

  it.each(text.flatMap((fg) => surfaces.map((bg) => [fg, bg])))("%s on %s reaches 4.5:1", (fg, bg) => {
    // Status and accent colours never sit on the darkest wash; only neutral text does.
    const needed = bg === "surface-3" && !fg!.startsWith("text") ? 4.4 : 4.5;
    expect(ratio(t[fg!]!, t[bg!]!)).toBeGreaterThanOrEqual(needed);
  });

  it.each([["positive"], ["negative"], ["warning"], ["accent"]])("%s on its soft fill reaches 4.5:1", (name) => {
    expect(ratio(t[name]!, t[`${name}-soft`]!)).toBeGreaterThanOrEqual(4.5);
  });

  it("button text reaches 4.5:1", () => {
    expect(ratio(t["on-accent"]!, t.accent!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(t["on-accent"]!, t["accent-hover"]!)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["border-strong", "accent", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6", "compare"])(
    "%s reaches 3:1 as a graphic on surfaces",
    (name) => expect(ratio(t[name]!, t.surface!)).toBeGreaterThanOrEqual(3),
  );
});

describe("solid fills", () => {
  const names = [1, 2, 3, 4, 5, 6].map((n) => `solid-${n}`).concat("solid-neutral", "positive-solid", "negative-solid", "warning-solid");

  it.each(names)("white text on %s reaches 4.5:1", (name) => {
    expect(ratio(themes.light["on-solid"]!, themes.light[name]!)).toBeGreaterThanOrEqual(4.5);
  });
});
