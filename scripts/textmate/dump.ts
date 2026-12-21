// Dev-only: Shiki's scopes next to Opal's rich tokens / textmate scopes, for a snippet or files.
// tsx scripts/textmate/dump.ts <lang> <file | -e code | @list> [shiki | opal | tm | diff | cdiff] [grep]
//   cdiff: runs whose colour differs from Shiki's on THEMES (Shiki's scopes vs ours); with @list
//   (a file of paths) over every file, keeping the runs whose scopes match the regex `grep`.
import fs from "node:fs";
import { loadTheme, shiki, THEMES } from "./shiki";
import { tokenizerFor } from "../../src/index";
import { scopeTokenizerFor, Theme } from "../../src/textmate/index";
import { segments } from "../../src/textmate/segments";

const [lang, a, b, c, d] = process.argv.slice(2) as [string, string, string?, string?, string?];
const what = (a === "-e" ? c : b) ?? "shiki";
const grep = a === "-e" ? d : c;
const files = a.startsWith("@")
  ? fs.readFileSync(a.slice(1), "utf8").split("\n").filter(Boolean)
  : [a === "-e" ? "" : a];
const themes = process.env.THEMES?.split(",") ?? THEMES;
const hl = await shiki.createHighlighter({ themes, langs: [lang] });
const compiled = new Map<string, Theme>();
for (const t of themes) compiled.set(t, new Theme(await loadTheme(t)));
const filter = grep ? new RegExp(grep) : undefined;
let shown = 0;
const LIMIT = Number(process.env.LIMIT ?? 400);

for (const file of files) {
  const code = (file ? fs.readFileSync(file, "utf8") : b!.replace(/\\n/g, "\n")).replace(
    /\r\n?/g,
    "\n",
  );
  const shikiTokens: Array<[string, string]> = [];
  const shikiAt: string[] = new Array(code.length).fill("");
  for (const line of hl.codeToTokensBase(code, {
    lang,
    theme: themes[0],
    tokenizeTimeLimit: 0,
    includeExplanation: "scopeName",
  }))
    for (const tk of line) {
      let o = tk.offset;
      for (const e of tk.explanation ?? []) {
        const sc = e.scopes
          .slice(1)
          .map((x: any) => x.scopeName)
          .join(" ");
        shikiTokens.push([e.content, sc]);
        shikiAt.fill(sc, o, o + e.content.length);
        o += e.content.length;
      }
    }
  if (what === "shiki") for (const [t, s] of shikiTokens) console.log(JSON.stringify(t), s);
  if (what === "opal")
    for (const s of segments(tokenizerFor(lang, { tokens: "rich" })!(code)))
      console.log(JSON.stringify(s.text), s.kind, s.cls.trim(), "|", s.outer);
  if (what === "tm")
    for (const t of scopeTokenizerFor(lang)!(code))
      console.log(JSON.stringify(t.content), t.scopes.split(" ").slice(1).join(" "));
  if (what === "diff" || what === "cdiff") {
    const mineAt: string[] = new Array(code.length).fill("");
    let pos = 0;
    for (const t of scopeTokenizerFor(lang)!(code)) {
      mineAt.fill(t.scopes, pos, pos + t.content.length);
      pos += t.content.length;
    }
    const bad: string[] = new Array(code.length).fill("");
    if (what === "diff")
      for (let k = 0; k < code.length; k++)
        bad[k] = shikiAt[k] !== mineAt[k]!.split(" ").slice(1).join(" ") ? "scopes" : "";
    else
      for (const name of themes) {
        const th = compiled.get(name)!;
        const fg = (hl.getTheme(name) as any).fg.toLowerCase();
        const want: string[] = new Array(code.length).fill(fg);
        for (const line of hl.codeToTokensBase(code, { lang, theme: name, tokenizeTimeLimit: 0 }))
          for (const tk of line)
            want.fill(
              (tk.color || fg).toLowerCase().replace(/^(#[0-9a-f]{6})ff$/, "$1"),
              tk.offset,
              tk.offset + tk.content.length,
            );
        for (let k = 0; k < code.length; k++)
          if (!/\s/.test(code[k]!) && th.resolve(mineAt[k]!).color !== want[k])
            bad[k] += name + " ";
      }
    let k = 0;
    while (k < code.length) {
      let j = k + 1;
      while (
        j < code.length &&
        bad[j] === bad[k] &&
        shikiAt[j] === shikiAt[k] &&
        mineAt[j] === mineAt[k]
      )
        j++;
      if (bad[k] && code.slice(k, j).trim() && shown < LIMIT) {
        const line = code.slice(0, k).split("\n").length;
        const mine = mineAt[k]!.split(" ").slice(1).join(" ");
        const text = `${shikiAt[k]}  <-  ${mine}`;
        if (!filter || filter.test(text)) {
          shown++;
          console.log(
            `${file ? file.split("/").slice(-2).join("/") + ":" : ""}${line}: ${JSON.stringify(code.slice(k, j))} [${bad[k]!.trim()}]\n   shiki: ${shikiAt[k]}\n   mine:  ${mine}\n   line:  ${JSON.stringify(code.split("\n")[line - 1]!.slice(0, 160))}`,
          );
        }
      }
      k = j;
    }
  }
}
