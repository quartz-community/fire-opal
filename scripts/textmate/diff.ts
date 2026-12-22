// Dev-only: examples of where the TextMate mode's colours differ from Shiki's, with the line, Shiki's
// scopes and ours. tsx scripts/textmate/diff.ts <lang> [filter regex on "shiki <- ours"] [n]
//   CODE='…' to scope a snippet instead (prints every token: ours and Shiki's).
import fs from "node:fs";
import { corpus } from "../../test/inputs/corpus";
import { loadTheme, shiki, THEMES } from "./shiki";
import { scopeTokenizerFor, Theme } from "../../src/textmate/index";

const lang = process.argv[2]!;
const filter = process.argv[3] ? new RegExp(process.argv[3]) : undefined;
const N = Number(process.argv[4] ?? 30);
const BUDGET = Number(process.env.BUDGET ?? 120_000);
const SKIPF = Number(process.env.SKIPF ?? 0);
const hl = await shiki.createHighlighter({ themes: THEMES, langs: [lang] });
const theme = process.env.THEME ?? THEMES[0]!;
const th = new Theme(await loadTheme(theme));
const tm = scopeTokenizerFor(lang)!;
const norm = (c: string) => {
  c = c.toLowerCase();
  return c.length === 9 && c.endsWith("ff") ? c.slice(0, 7) : c;
};
const short = (s: string) => s.split(" ").slice(1).join(" ");

function stacks(code: string): string[] {
  const stack: string[] = new Array(code.length).fill("");
  for (const line of hl.codeToTokensBase(code, {
    lang,
    theme,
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
  return stack;
}
function mine(code: string): string[] {
  const m: string[] = new Array(code.length).fill("");
  let pos = 0;
  for (const t of tm(code)) {
    m.fill(t.scopes, pos, pos + t.content.length);
    pos += t.content.length;
  }
  return m;
}

if (process.env.CODE !== undefined) {
  const code = process.env.CODE.replace(/\\n/g, "\n");
  const a = stacks(code);
  const b = mine(code);
  let i = 0;
  while (i < code.length) {
    let j = i + 1;
    while (j < code.length && a[j] === a[i] && b[j] === b[i]) j++;
    const t = code.slice(i, j);
    if (t.trim()) {
      const same = th.resolve(a[i]!).color === th.resolve(b[i]!).color;
      console.log(
        `${same ? " " : "X"} ${JSON.stringify(t)}\n    S: ${short(a[i]!)}\n    O: ${short(b[i]!)}`,
      );
    }
    i = j;
  }
  process.exit(0);
}

const fg = norm((hl.getTheme(theme) as any).fg);
let size = 0;
let shown = 0;
const files = corpus(lang).slice(SKIPF);
for (const f of files) {
  let code: string;
  try {
    code = fs.readFileSync(f, "utf8").replace(/\r\n?/g, "\n");
  } catch {
    continue;
  }
  if (code.length > 40_000 || !code.trim()) continue;
  size += code.length;
  if (size > BUDGET) break;
  const a = stacks(code);
  const b = mine(code);
  const col: string[] = new Array(code.length).fill(fg);
  for (const line of hl.codeToTokensBase(code, { lang, theme, tokenizeTimeLimit: 0 }))
    for (const tk of line) col.fill(norm(tk.color || fg), tk.offset, tk.offset + tk.content.length);
  let i = 0;
  while (i < code.length && shown < N) {
    const ch = code[i]!;
    if (/\s/.test(ch) || th.resolve(b[i]!).color === col[i]) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < code.length && a[j] === a[i] && b[j] === b[i]) j++;
    const key = `${short(a[i]!).split(" ").slice(-2).join(" ")}  <-  ${short(b[i]!).split(" ").slice(-2).join(" ")}`;
    if (!filter || filter.test(key)) {
      const ls = code.lastIndexOf("\n", i - 1) + 1;
      let le = code.indexOf("\n", j);
      if (le < 0) le = code.length;
      console.log(
        `${f.split("/").slice(-2).join("/")}: ${JSON.stringify(code.slice(i, j))}\n  | ${code.slice(ls, Math.min(le, ls + 160))}\n  S: ${short(a[i]!)}\n  O: ${short(b[i]!)}`,
      );
      shown++;
    }
    i = j;
  }
  if (shown >= N) break;
}
