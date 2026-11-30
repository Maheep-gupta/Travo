// Reduced motion (P2-6, WCAG 2.2 SC 2.3.3; spec 13.3). jsdom can't emulate the
// media query, so this checks the stylesheets themselves: styles.css (loaded
// first, by main.tsx) turns every animation and transition off under
// prefers-reduced-motion: reduce, nothing can outrank that override, and the
// looping animations only start under no-preference anyway.
import { describe, expect, it } from "vitest";

// Vitest empties CSS imports, so read the files from disk (see contrast.test.ts).
const fsModule = "node:fs";
const { readFileSync, readdirSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readFileSync: (path: URL, encoding: "utf8") => string;
  readdirSync: (path: URL) => string[];
};
const here = new URL("./", import.meta.url);
const sheets = readdirSync(here)
  .filter((f) => f.endsWith(".css"))
  .map((f) => ({ file: f, css: readFileSync(new URL(f, here), "utf8").replace(/\/\*[\s\S]*?\*\//g, "") }));

/** [start, end) of each `@media (prefers-reduced-motion: <value>)` block, braces matched. */
function motionBlocks(css: string, value: "reduce" | "no-preference"): Array<[number, number]> {
  const blocks: Array<[number, number]> = [];
  for (const m of css.matchAll(new RegExp(String.raw`@media\s*\(\s*prefers-reduced-motion\s*:\s*${value}\s*\)\s*\{`, "g"))) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; depth > 0 && i < css.length; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
    blocks.push([m.index, i]);
  }
  return blocks;
}

const declarations = (css: string) =>
  [...css.matchAll(/(?<=[{;\s])(transition|animation)(?:-[\w-]+)?\s*:\s*([^;}]+)/g)].map((m) => ({ prop: m[0].slice(0, m[0].indexOf(":")).trim(), value: (m[2] ?? "").trim(), at: m.index }));

const inside = (at: number, blocks: Array<[number, number]>) => blocks.some(([s, e]) => at > s && at < e);

describe("prefers-reduced-motion", () => {
  it("styles.css stops every animation and transition, on every element, under reduce", () => {
    const styles = sheets.find((s) => s.file === "styles.css")?.css ?? "";
    const bodies = motionBlocks(styles, "reduce").map(([s, e]) => styles.slice(s, e));
    const universal = bodies.find((b) => /\*\s*,\s*\*::before\s*,\s*\*::after\s*\{/.test(b));
    expect(universal, "no universal reduced-motion rule in styles.css").toBeDefined();
    expect(universal).toMatch(/animation\s*:\s*none\s*!important/);
    expect(universal).toMatch(/transition\s*:\s*none\s*!important/);
    expect(universal).toMatch(/scroll-behavior\s*:\s*auto\s*!important/);
  });

  it("no other declaration can outrank that override", () => {
    const offenders = sheets.flatMap(({ file, css }) =>
      declarations(css)
        .filter((d) => d.value.includes("!important") && !inside(d.at, motionBlocks(css, "reduce")))
        .map((d) => `${file}: ${d.prop}: ${d.value}`),
    );
    expect(offenders).toEqual([]);
  });

  it("starts looping animations only when the user has no preference", () => {
    const offenders = sheets.flatMap(({ file, css }) => {
      const allowed = [...motionBlocks(css, "no-preference"), ...motionBlocks(css, "reduce")];
      return declarations(css)
        .filter((d) => d.prop.startsWith("animation") && !/^none\b/.test(d.value) && !inside(d.at, allowed))
        .map((d) => `${file}: ${d.prop}: ${d.value}`);
    });
    expect(offenders).toEqual([]);
  });

  it("found the stylesheets' motion at all (the parser isn't silently matching nothing)", () => {
    const all = sheets.flatMap(({ css }) => declarations(css));
    expect(all.filter((d) => d.prop === "transition").length).toBeGreaterThan(3);
    expect(all.filter((d) => d.prop === "animation").length).toBeGreaterThan(1);
  });
});

// L12: the tap highlight is off and hover is pointer-only, so touch needs :active.
describe("press feedback", () => {
  const TAPPABLE = [".btn", ".btn.primary", ".btn.danger", ".btn.ghost", ".session-card", ".session-card.attention", ".state-chip", ".stat", ".topnav a", ".tabbar a", ".icon-btn", ".search-clear"];
  /** Bodies of every rule whose selector list includes `<selector>:active`, outside any @media. */
  const activeBodies = (selector: string) =>
    sheets.flatMap(({ css }) =>
      [...css.matchAll(/(?<=^|\})\s*([^{}@]+)\{([^{}]*)\}/g)]
        .filter((m) => (m[1] ?? "").split(",").some((s) => s.trim() === `${selector}:active`))
        .map((m) => m[2] ?? ""),
    );

  it("gives every tappable control a visible pressed state, for every pointer", () => {
    const missing = TAPPABLE.filter((s) => !activeBodies(s).some((b) => /\b(background|color|border-color)\s*:/.test(b)));
    expect(missing).toEqual([]);
  });

  it("presses with colour only, so it needs no reduced-motion exception", () => {
    const moving = TAPPABLE.flatMap((s) => activeBodies(s).filter((b) => /\b(transform|animation|transition)\s*:/.test(b)).map(() => s));
    expect(moving).toEqual([]);
  });
});
