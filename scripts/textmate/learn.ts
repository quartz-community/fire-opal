// Dev-only: what Shiki scopes Opal's rich tokens line up with, per character, to write the
// textmate mode's tables. tsx scripts/textmate/learn.ts <lang> [filter]
import fs from "node:fs";
import { corpus } from "../../test/parity/corpus";
import { shiki, THEMES } from "./shiki";

const opal = await import("../../dist/index.js");
const lang = process.argv[2]!;
const filter = process.argv[3];
const BUDGET = Number(process.env.BUDGET ?? 120_000);
const hl = await shiki.createHighlighter({ themes: THEMES, langs: [lang] });
const norm = (c: string | undefined, fg: string) => {
  c = (c || fg).toLowerCase();
  return c.length === 9 && c.endsWith("ff") ? c.slice(0, 7) : c;
};

function segments(stream: any[]): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const walk = (items: any[], path: string) => {
    for (const t of items) {
      if (typeof t === "string") {
        for (const m of t.matchAll(/[A-Za-z_$][\w$]*|\d+|\s+|[^\s\w$]/g))
          out.push([path + (path ? ">" : "") + "plain", m[0]]);
        continue;
      }
      const name = [t.type, ...(t.alias === undefined ? [] : [t.alias].flat())].join(".");
      const p = path ? path.split(">").slice(-1)[0] + ">" + name : name;
      if (typeof t.content === "string") out.push([p, t.content]);
      else walk(t.content, p);
    }
  };
  walk(stream, "");
  return out;
}

const rich = opal.tokenizerFor(lang, { tokens: "rich" });
const texts: string[] = [];
let size = 0;
for (const f of corpus(lang)) {
  let t: string;
  try {
    t = fs.readFileSync(f, "utf8");
  } catch {
    continue;
  }
  t = t.replace(/\r\n?/g, "\n");
  if (t.length > 40_000 || !t.trim()) continue;
  texts.push(t);
  size += t.length;
  if (size > BUDGET) break;
}
// coarse key -> { n, stacks: Map<stack, n>, vec: Map<colourvector, n>, words: Map<word, Map<stack,n>> }
const keys = new Map<string, any>();
let total = 0;
for (const code of texts) {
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
        stack.fill(
          e.scopes
            .slice(1)
            .map((x: any) => x.scopeName)
            .join(" "),
          o,
          o + e.content.length,
        );
        o += e.content.length;
      }
    }
  const cols: string[][] = [];
  for (const theme of THEMES) {
    const fg = (hl.getTheme(theme) as any).fg;
    const c: string[] = new Array(code.length).fill(norm(undefined, fg));
    for (const line of hl.codeToTokensBase(code, { lang, theme, tokenizeTimeLimit: 0 }))
      for (const tk of line) c.fill(norm(tk.color, fg), tk.offset, tk.offset + tk.content.length);
    cols.push(c);
  }
  let pos = 0;
  for (const [path, text] of segments(rich!(code))) {
    const word =
      /^[\w$@.]+$/.test(text) && text.length < 24 && !/string|comment/.test(path) ? text : "";
    for (let i = pos; i < pos + text.length; i++) {
      const ch = code.charCodeAt(i);
      if (ch === 32 || ch === 9 || ch === 10) continue;
      total++;
      let k = keys.get(path);
      if (!k) keys.set(path, (k = { n: 0, stacks: new Map(), vec: new Map(), words: new Map() }));
      k.n++;
      const st = stack[i]!;
      k.stacks.set(st, (k.stacks.get(st) ?? 0) + 1);
      const v = cols.map((c) => c[i]).join(",");
      k.vec.set(v, (k.vec.get(v) ?? 0) + 1);
      if (word) {
        let w = k.words.get(word);
        if (!w) k.words.set(word, (w = new Map()));
        w.set(st, (w.get(st) ?? 0) + 1);
      }
    }
    pos += text.length;
  }
}
const top = (m: Map<string, number>, n: number) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
let bound = 0;
for (const k of keys.values()) bound += top(k.vec, 1)[0]![1];
console.log(
  `${lang}: ${total} chars; upper bound for path->one scope (all themes): ${((100 * bound) / total).toFixed(1)}%`,
);
for (const [path, k] of [...keys].sort((a, b) => b[1].n - a[1].n)) {
  if (filter && !path.includes(filter)) continue;
  const lost = k.n - top(k.vec, 1)[0]![1];
  console.log(
    `\n== ${path}  n=${k.n} (${((100 * k.n) / total).toFixed(2)}%) lost=${((100 * lost) / total).toFixed(2)}%`,
  );
  for (const [s, n] of top(k.stacks, 6)) console.log(`   ${n}\t${s}`);
  if (k.words.size > 1 && (filter || lost / total > 0.002)) {
    for (const [w, m] of [...k.words]
      .sort(
        (a, b) =>
          [...b[1].values()].reduce((x, y) => x + y) - [...a[1].values()].reduce((x, y) => x + y),
      )
      .slice(0, filter ? 60 : 12))
      console.log(
        `      ${w}: ${top(m, 3)
          .map(([s, n]) => `${n} ${s.split(" ").slice(-2).join(" ")}`)
          .join(" | ")}`,
      );
  }
}
