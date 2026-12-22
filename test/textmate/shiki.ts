// Shiki's scopes for a snippet (the pinned devDependency, Oniguruma), to test the TextMate mode against.
import { shiki } from "../../scripts/textmate/shiki";
import { loadLanguages, scopeTokenizerFor } from "../../src/index";

/** Each non-space character's scope stack (root first) as Shiki gives it, with `langs` loaded. */
export async function shikiScopes(
  lang: string,
  code: string,
  langs: string[] = [],
): Promise<string[]> {
  const hl = await shiki.createHighlighter({ themes: ["github-dark"], langs: [lang, ...langs] });
  const at: string[] = new Array(code.length).fill("");
  for (const line of hl.codeToTokensBase(code, {
    lang,
    theme: "github-dark",
    tokenizeTimeLimit: 0,
    includeExplanation: "scopeName",
  }))
    for (const tk of line) {
      let o = tk.offset;
      for (const e of tk.explanation ?? []) {
        at.fill(e.scopes.map((x: any) => x.scopeName).join(" "), o, o + e.content.length);
        o += e.content.length;
      }
    }
  hl.dispose();
  return blankSpaces(code, at);
}

/** Each non-space character's scope stack (root first) as the TextMate mode gives it, `langs` loaded. */
export async function opalScopes(
  lang: string,
  code: string,
  langs: string[] = [],
): Promise<string[]> {
  await loadLanguages([lang, ...langs]);
  const at: string[] = new Array(code.length).fill("");
  let p = 0;
  for (const t of scopeTokenizerFor(lang)!(code)) {
    at.fill(t.scopes, p, p + t.content.length);
    p += t.content.length;
  }
  return blankSpaces(code, at);
}

const blankSpaces = (code: string, at: string[]) =>
  at.map((s, k) => (/\s/.test(code[k]!) ? "" : s));
