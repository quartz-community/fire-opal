// Texts that show a grammar's time growing faster than its text (one long line: a common token
// repeated, delimiters nested, a construct left unclosed, the grammar's own literals repeated), and
// the check `fire-opal compile` runs on a grammar with them. scripts/textmate/growth.ts runs the
// same texts on every grammar Fire Opal ships. No Node APIs.
import { Emitter } from "../textmate/emit";
import { type GrammarData, type Registry, tokenize } from "../textmate/engine";

/** A text: a prefix, then a unit repeated. */
export type Shape = readonly [label: string, prefix: string, unit: string];
const TOKENS = [
  "a < b ",
  "x = y + 1; ",
  "foo(bar) ",
  "a.b.c ",
  "<a> ",
  "</a> ",
  "{{x}} ",
  "# x ",
  "-- x ",
  "'a' ",
  '"a" ',
  "a, ",
  "a: b ",
  "$x ",
  "@x ",
  "\\x ",
  "a/b ",
  "a*b ",
  "x\t",
  "é < b ",
  "中 ",
  "😀 ",
];
const NESTED = [
  "(",
  "[",
  "{",
  "<",
  "<a ",
  "<a>",
  "{{",
  "{%",
  "<%",
  "<?",
  "${",
  "#{",
  "((a ",
  "[[",
  "/*",
  "<!--",
  '"(',
  "'(",
  "`${",
  "f(",
  "a[",
  "@{",
  "%{",
  "<<",
  "if (",
  "{-",
  "(*",
  "#|",
];
const UNCLOSED = [
  '"',
  "'",
  "`",
  "/*",
  "<!--",
  "<a ",
  "(* ",
  "#|",
  "{-",
  "--[[",
  '"""',
  "<<EOF ",
  'r#"',
];
export const GENERIC: Shape[] = [
  ...TOKENS.map((u): Shape => ["token", "", u]),
  ...NESTED.map((u): Shape => ["nested", "", u]),
  ...UNCLOSED.map((p): Shape => ["unclosed", p, "a b "]),
];

/** A grammar's literals (keywords, punctuation, delimiters), from its regexes' sources. */
export function literals(g: GrammarData, max = 40): string[] {
  const [, regexes] = JSON.parse(g.body ?? "[[],[]]") as [unknown, string[][]];
  const out = new Set<string>();
  for (const r of regexes) {
    if (r[7]) out.add(r[7]);
    const plain = (r[0] ?? "")
      .replace(/[-]/g, " ")
      .replace(/\(\?[<!=:>ix-]*/g, " ")
      .replace(/\\[pPuk]\{[^}]*\}|\\u[0-9a-fA-F]{4}|\\x[0-9a-fA-F]{2}|\\[gk]<[^>]*>/g, " ");
    for (const m of plain.matchAll(/(?:\\.|[^\\()[\]{}|?*+^$.\s])+/g)) {
      const t = m[0].replace(/\\([^A-Za-z0-9])/g, "$1").replace(/\\[A-Za-z0-9]/g, "");
      if (t && t.length <= 12) out.add(t);
    }
  }
  return [...out].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).slice(0, max);
}

export function text([, prefix, unit]: Shape, n: number): string {
  return prefix + unit.repeat(Math.ceil((n - prefix.length) / unit.length));
}

/** Shapes for a grammar: the generic ones, then its literals, alone and with a space. */
export function shapesOf(g: GrammarData, maxLiterals = 40): Shape[] {
  const out: Shape[] = [
    ...GENERIC,
    ...literals(g, maxLiterals).flatMap((l): Shape[] => [
      ["literal", "", l],
      ["literal", "", l + " "],
    ]),
  ];
  const seen = new Set<string>();
  return out.filter((s) => {
    const key = s[1] + "\0" + s[2];
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Wall-clock ms of tokenizing `code` (the best of `runs`). */
function time(reg: Registry, scope: string, code: string, runs = 1): number {
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    tokenize(reg, scope, code, new Emitter(scope));
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

export interface SlowText {
  shape: string;
  /** The text's start (its prefix and unit). */
  unit: string;
  /** ms at n, 4n and 16n characters (n only when that took over a second). */
  ms: number[];
  /** The texts' lengths, for each of `ms`. */
  chars: number[];
}

/**
 * Texts on which the grammar's time grows superlinearly: at n and 4n characters more than `growth`
 * times (linear: 4) and over `floor` ms, confirmed at 16n. `onSlow` hears each as it's found.
 */
export function slowTexts(
  reg: Registry,
  scope: string,
  shapes: readonly Shape[],
  { n = 4000, growth = 7, floor = 15 } = {},
): SlowText[] {
  const slow: SlowText[] = [];
  for (const shape of shapes) {
    const unit = shape[1] + shape[2];
    time(reg, scope, text(shape, 200));
    const a = time(reg, scope, text(shape, n));
    if (a > 1000) {
      slow.push({ shape: shape[0], unit, ms: [a], chars: [n] });
      continue;
    }
    const b = time(reg, scope, text(shape, 4 * n), 2);
    if (b > floor && b > growth * Math.max(a, 0.5)) {
      // again, larger: one slow run isn't growth
      const c = a * 16 > 20_000 ? Infinity : time(reg, scope, text(shape, 16 * n));
      if (c > floor * 4 && c > growth * b)
        slow.push({ shape: shape[0], unit, ms: [a, b, c], chars: [n, 4 * n, 16 * n] });
    }
  }
  return slow;
}
