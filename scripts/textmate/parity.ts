// How close the TextMate mode's colours come to Shiki's, per non-space character, for each
// language and theme; the biggest remaining differences by Shiki scope; and the speed of each.
// tsx scripts/textmate/parity.ts [lang …]   (THEMES=a,b  BUDGET=chars  GAPS=n  RESOLVER=1)
import fs from "node:fs";
import { performance } from "node:perf_hooks";
import { corpus } from "../../test/parity/corpus";
import { loadTheme, shiki, THEMES } from "./shiki";
import { tokenizerFor } from "../../src/prism";
import { loadLanguages, scopeTokenizerFor, Theme } from "../../src/textmate/index";
import { category } from "../../src/category";

const langs = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["javascript", "python", "go", "typescript", "tsx", "jsx"];
const BUDGET = Number(process.env.BUDGET ?? 120_000);
const GAPS = Number(process.env.GAPS ?? 25);
/** Corpus ids (Prism's) where they differ from Shiki's. */
const CORPUS: Record<string, string> = { html: "markup" };
/** Shiki languages a language's code embeds (Markdown's fences: those Opal has scopes for). */
const EMBEDS: Record<string, string[]> = {
  markdown: [
    ...["javascript", "typescript", "tsx", "jsx", "python", "go", "java", "csharp", "kotlin"],
    ...["json", "css", "yaml", "html", "c", "cpp", "rust", "swift", "php", "ruby", "bash", "sql"],
  ],
};
await loadLanguages(langs);
const hl = await shiki.createHighlighter({
  themes: THEMES,
  langs: [...new Set(langs.flatMap((l) => [l, ...(EMBEDS[l] ?? [])]))],
});
const themes = new Map<string, Theme>();
const norm = (c: string) => {
  c = c.toLowerCase();
  return c.length === 9 && c.endsWith("ff") ? c.slice(0, 7) : c;
};
for (const t of THEMES) themes.set(t, new Theme(await loadTheme(t)));

function texts(lang: string): string[] {
  const out: string[] = [];
  let size = 0;
  for (const f of corpus(CORPUS[lang] ?? lang)) {
    let t: string;
    try {
      t = fs.readFileSync(f, "utf8");
    } catch {
      continue;
    }
    t = t.replace(/\r\n?/g, "\n");
    if (t.length > 40_000 || !t.trim()) continue;
    out.push(t);
    size += t.length;
    if (size > BUDGET) break;
  }
  return out;
}

/** Rich tokens' Obsidian categories, per char (for the fitted baseline). */
function categories(code: string, stream: any[]): string[] {
  const out: string[] = new Array(code.length).fill("plain");
  let pos = 0;
  const walk = (items: any[], inherited: string) => {
    for (const t of items) {
      if (typeof t === "string") {
        out.fill(inherited, pos, pos + t.length);
        pos += t.length;
        continue;
      }
      const c = category([t.type, ...(t.alias === undefined ? [] : [t.alias].flat())]) ?? inherited;
      if (typeof t.content === "string") {
        out.fill(c, pos, pos + t.content.length);
        pos += t.content.length;
      } else walk(t.content, c);
    }
  };
  walk(stream, "plain");
  return out;
}

const ok: Record<string, Record<string, [number, number]>> = {};
const resolverOk: Record<string, [number, number]> = {};
const fontOk: [number, number] = [0, 0];
const fit: Record<string, Record<string, Map<string, Map<string, number>>>> = {}; // theme -> lang -> cat -> colour -> n
const gaps = new Map<string, number>();
let gapTotal = 0;
const timing: Record<string, any> = {};

for (const lang of langs) {
  const tm = scopeTokenizerFor(lang)!;
  // the Prism mode's tokens, coloured by a fitted mapping: the baseline
  const prism = tokenizerFor(CORPUS[lang] ?? lang)!;
  ok[lang] = {};
  const all = texts(lang);
  for (const code of all) {
    // Shiki's stacks (for gaps and the resolver check) and colours per theme
    const stack: string[] = new Array(code.length).fill("");
    for (const line of hl.codeToTokensBase(code, {
      lang,
      theme: THEMES[0],
      tokenizeTimeLimit: 0,
      includeExplanation: "scopeName",
    }))
      for (const tk of line) {
        let o = tk.offset;
        for (const e of tk.explanation ?? []) {
          stack.fill(e.scopes.map((x: any) => x.scopeName).join(" "), o, o + e.content.length);
          o += e.content.length;
        }
      }
    const mine: string[] = new Array(code.length).fill("");
    let pos = 0;
    for (const t of tm(code)) {
      mine.fill(t.scopes, pos, pos + t.content.length);
      pos += t.content.length;
    }
    if (pos !== code.length)
      throw new Error(`${lang}: scoped text is ${pos} chars, code ${code.length}`);
    const cats = categories(code, prism(code));
    for (const theme of THEMES) {
      const th = themes.get(theme)!;
      const fg = norm((hl.getTheme(theme) as any).fg);
      const sc: string[] = new Array(code.length).fill(fg);
      const fs: number[] = new Array(code.length).fill(0);
      for (const line of hl.codeToTokensBase(code, { lang, theme, tokenizeTimeLimit: 0 }))
        for (const tk of line) {
          sc.fill(norm(tk.color || fg), tk.offset, tk.offset + tk.content.length);
          fs.fill(Math.max(0, tk.fontStyle ?? 0), tk.offset, tk.offset + tk.content.length);
        }
      const r = (ok[lang][theme] ??= [0, 0]);
      const rv = (resolverOk[theme] ??= [0, 0]);
      const fm = ((fit[theme] ??= {})[lang] ??= new Map());
      for (let i = 0; i < code.length; i++) {
        const ch = code.charCodeAt(i);
        if (ch === 32 || ch === 9 || ch === 10) continue;
        const want = sc[i]!;
        const style = th.resolve(mine[i]!);
        const got = style.color;
        if (Math.max(0, style.fontStyle) === fs[i]) fontOk[0]++;
        fontOk[1]++;
        r[1]++;
        if (got === want) r[0]++;
        else {
          const k = `${lang}\t${stack[i]!.split(" ").slice(1).slice(-2).join(" ")}  <-  ${mine[i]!.split(" ").slice(1).slice(-2).join(" ")}`;
          gaps.set(k, (gaps.get(k) ?? 0) + 1);
        }
        gapTotal++;
        rv[1]++;
        if (th.resolve(stack[i]!).color === want) rv[0]++;
        let m = fm.get(cats[i]!);
        if (!m) fm.set(cats[i]!, (m = new Map()));
        m.set(want, (m.get(want) ?? 0) + 1);
      }
    }
  }
  const block = all.join("\n");
  const th = themes.get(THEMES[0]!)!;
  // a different text each run (leading line breaks), so that no cache keyed by the text helps
  let run = 0;
  const time = (fn: (text: string) => unknown) => {
    fn("\n" + block);
    const ts: number[] = [];
    for (let k = 0; k < 5; k++) {
      const text = "\n".repeat(2 + run++) + block;
      const t0 = performance.now();
      fn(text);
      ts.push(performance.now() - t0);
    }
    ts.sort((a, b) => a - b);
    return ts[2]!;
  };
  timing[lang] = {
    chars: block.length,
    prism: time((b) => prism(b)),
    scopes: time((b) => tm(b)),
    themed: time((b) => {
      for (const t of tm(b)) th.resolve(t.scopes);
    }),
    shiki: time((b) => hl.codeToTokensBase(b, { lang, theme: THEMES[0], tokenizeTimeLimit: 0 })),
  };
  process.stderr.write(lang + " ");
}
process.stderr.write("\n");

const pct = (x: number) => (x * 100).toFixed(1) + "%";
// fitted baseline: one category -> colour mapping per theme, over these languages
const fitted: Record<string, Record<string, number>> = {};
for (const theme of THEMES) {
  const merged = new Map<string, Map<string, number>>();
  for (const m of Object.values(fit[theme]!))
    for (const [c, r] of m) {
      let x = merged.get(c);
      if (!x) merged.set(c, (x = new Map()));
      for (const [col, n] of r) x.set(col, (x.get(col) ?? 0) + n);
    }
  const best = new Map([...merged].map(([c, r]) => [c, [...r].sort((a, b) => b[1] - a[1])[0]![0]]));
  for (const [lang, m] of Object.entries(fit[theme]!)) {
    let good = 0,
      all = 0;
    for (const [c, r] of m)
      for (const [col, n] of r) {
        all += n;
        if (best.get(c) === col) good += n;
      }
    (fitted[lang] ??= {})[theme] = good / all;
  }
}
console.log(
  `\n## Colour parity with Shiki (non-space characters): Prism mode + fitted → TextMate mode resolved\n`,
);
console.log(`| language | ${THEMES.join(" | ")} |\n|---|${THEMES.map(() => "---").join("|")}|`);
for (const lang of langs)
  console.log(
    `| ${lang} | ${THEMES.map((t) => `${pct(fitted[lang]![t]!)} → **${pct(ok[lang]![t]![0] / ok[lang]![t]![1])}**`).join(" | ")} |`,
  );
console.log(
  `\nFont style (italic/bold) agreement, all languages and themes: ${pct(fontOk[0] / fontOk[1])}`,
);
console.log(
  `\nResolver check (own resolver on Shiki's own scopes vs Shiki's colours): ${THEMES.map((t) => `${t} ${pct(resolverOk[t]![0] / resolverOk[t]![1])}`).join(", ")}`,
);
console.log(
  `\n## Biggest gaps (share of char×theme comparisons): Shiki's scope  <-  ours (last two scopes)\n`,
);
const skip = process.env.SKIP ? new RegExp(process.env.SKIP) : undefined;
for (const [k, n] of [...gaps]
  .filter(([k]) => !skip?.test(k))
  .sort((a, b) => b[1] - a[1])
  .slice(0, GAPS))
  console.log(`${((100 * n) / gapTotal).toFixed(2)}%\t${k}`);
console.log(
  `\n## Speed (ms, warm, median of 5)\n\n| language | chars | prism mode | textmate scopes | + theme | shiki (oniguruma) | ×prism | shiki× |\n|---|---|---|---|---|---|---|---|`,
);
for (const [l, t] of Object.entries(timing))
  console.log(
    `| ${l} | ${t.chars} | ${t.prism.toFixed(1)} | ${t.scopes.toFixed(1)} | ${t.themed.toFixed(1)} | ${t.shiki.toFixed(1)} | ${(t.themed / t.prism).toFixed(2)} | ${(t.shiki / t.themed).toFixed(1)} |`,
  );
