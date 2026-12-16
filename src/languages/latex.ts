// LaTeX as Obsidian has it: prism-latex.js (no other component changes it, no hook). Token types
// in Obsidian's order. No pattern is greedy, so there are no rematches: every matcher runs on the
// text between tokens found so far, from its start. Prism also knows it as `tex` and `context`.
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const DOLLAR = 0x24;
const STAR = 0x2a;
const OPEN_BRACE = 0x7b; // {
const CLOSE_BRACE = 0x7d; // }
const OPEN_BRACKET = 0x5b; // [
const CLOSE_BRACKET = 0x5d; // ]
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;

/** An ASCII letter: what `[a-z]` matches with `i` and no `u` (no other character folds onto one). */
function isLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** `%.*`: the first `%`, to the end of its line (`.` stops at CR, LF, U+2028 and U+2029). */
const comment: Matcher = (text, from) => {
  const q = text.indexOf("%", from);
  if (q < 0) return null;
  return { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * `(\\begin\{((?:N1|N2|…)\*?)\})[\s\S]*?(?=\\end\{\2\})` (lookbehind): the body of the first
 * environment named in `names` (case-sensitive; none is a prefix of another) whose
 * `\end{<name>}` follows, up to the first one. `\*?` takes a `*` when there is one, and giving it
 * back leaves a `*` where the `}` has to be, so the name (with or without `*`) is fixed. The body
 * may be empty; the closer is looked up.
 */
function environment(names: readonly string[]): Matcher {
  return (text, from) => {
    for (let s = text.indexOf("\\begin{", from); s >= 0; s = text.indexOf("\\begin{", s + 1)) {
      const n = s + 7;
      const name = names.find((w) => text.startsWith(w, n));
      if (name === undefined) continue;
      let e = n + name.length;
      const star = text.charCodeAt(e) === STAR;
      if (star) e++;
      if (text.charCodeAt(e) !== CLOSE_BRACE) continue;
      const body = e + 1;
      const end = nextOccurrence(text, `\\end{${name}${star ? "*" : ""}}`, body);
      if (end < 0) continue;
      return { index: body, length: end - body };
    }
    return null;
  };
}

/**
 * `(?:\\[\s\S]|[^\\$])+` from `p`, and what follows it: the position of the `$` the loop stops
 * at, or -1 (the text ends, or a backslash is its last character). The units leave no choice (a
 * backslash always takes the next character, nothing else takes a `$`), so giving some back
 * never puts a `$` next: the `$` the loop reaches is the only possible close. Where the loop
 * from a position stops doesn't depend on where it started (`$\$\$\$…` unclosed starts it at
 * each `$`): memoized on the text this one is a fragment of, as fragments change after each
 * match while their end stays.
 */
function dollarBodyEnd(text: string, p: number): number {
  // the first steps in the fragment itself: most bodies are short, and a fragment's end (a
  // comment after `\$` on every line) stops the loop where the text it is part of goes on
  let k = p;
  for (let steps = 0; steps < 64; steps++) {
    if (k >= text.length) return -1;
    const c = text.charCodeAt(k);
    if (c === DOLLAR) return k;
    if (c === BACKSLASH) {
      if (k + 1 >= text.length) return -1;
      k += 2;
    } else k++;
  }
  const [root, offset] = located(text);
  const e = memoized(memo(root, "latex-dollar"), k + offset, (j) => {
    if (j >= root.length) return { done: -1 };
    const c = root.charCodeAt(j);
    if (c === DOLLAR) return { done: j };
    if (c === BACKSLASH) return j + 1 >= root.length ? { done: -1 } : j + 2;
    return j + 1;
  });
  // past the fragment: in the fragment the loop reaches its end (or a backslash as its last
  // character) first
  return e >= 0 && e < offset + text.length ? e - offset : -1;
}

/**
 * `equation[0]`: `\$\$(?:\\[\s\S]|[^\\$])+\$\$|\$(?:\\[\s\S]|[^\\$])+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]`.
 * At a `$$`, the second alternative can't match either (its body can't start with `$`).
 */
const equation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === DOLLAR) {
      if (text.charCodeAt(s + 1) === DOLLAR) {
        const k = dollarBodyEnd(text, s + 2);
        if (k > s + 2 && text.charCodeAt(k + 1) === DOLLAR) return { index: s, length: k + 2 - s };
        continue;
      }
      const k = dollarBodyEnd(text, s + 1);
      if (k > s + 1) return { index: s, length: k + 1 - s };
    } else if (c === BACKSLASH) {
      const d = text.charCodeAt(s + 1);
      if (d !== OPEN_PAREN && d !== OPEN_BRACKET) continue;
      const close = nextOccurrence(text, d === OPEN_PAREN ? "\\)" : "\\]", s + 2);
      if (close >= 0) return { index: s, length: close + 2 - s };
    }
  }
  return null;
};

/**
 * `(\\(?:W1|W2|…)\*?(?:\[[^\]]+\])?\{)[^}]+(?=\})` (lookbehind; `\*?` only when `star`): the
 * argument of the first command named in `names` (case-sensitive; none is a prefix of another,
 * so at most one matches at a backslash). No quantifier has a choice that helps: `\*?` and the
 * `[…]` option given back leave a `*` or `[` where a `[` or `{` has to be, `[^\]]+` and `[^}]+`
 * stop at the first `]` and `}` (each needs at least one character before it). The closers are
 * looked up.
 */
function argument(names: readonly string[], star: boolean): Matcher {
  return (text, from) => {
    for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
      const name = names.find((w) => text.startsWith(w, s + 1));
      if (name === undefined) continue;
      let e = s + 1 + name.length;
      if (star && text.charCodeAt(e) === STAR) e++;
      if (text.charCodeAt(e) === OPEN_BRACKET) {
        const close = nextOccurrence(text, "]", e + 1);
        if (close <= e + 1) continue;
        e = close + 1;
      }
      if (text.charCodeAt(e) !== OPEN_BRACE) continue;
      const body = e + 1;
      const close = nextOccurrence(text, "}", body);
      if (close <= body) continue;
      return { index: body, length: close - body };
    }
    return null;
  };
}

/** `(\\url\{)[^}]+(?=\})` (lookbehind) */
const url: Matcher = (text, from) => {
  for (let s = text.indexOf("\\url{", from); s >= 0; s = text.indexOf("\\url{", s + 1)) {
    const body = s + 5;
    const close = nextOccurrence(text, "}", body);
    if (close > body) return { index: body, length: close - body };
  }
  return null;
};

/**
 * `\\(?:[^a-z()[\]]|[a-z*]+)` (`i`, ASCII-only folding): a backslash and any one character but
 * a letter or `()[]` (a line break, a `*`, another backslash), or a run of letters and `*`
 * starting with a letter.
 */
const command: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    if (s + 1 >= text.length) return null;
    const c = text.charCodeAt(s + 1);
    if (isLetter(c)) {
      let e = s + 2;
      while (e < text.length) {
        const d = text.charCodeAt(e);
        if (!isLetter(d) && d !== STAR) break;
        e++;
      }
      return { index: s, length: e - s };
    }
    if (c !== OPEN_PAREN && c !== CLOSE_PAREN && c !== OPEN_BRACKET && c !== CLOSE_BRACKET)
      return { index: s, length: 2 };
  }
  return null;
};

const insideEquation: Grammar = {
  "equation-command": { match: command, alias: "regex" },
};

export const latex: Grammar = {
  comment: { match: comment },
  cdata: { match: environment(["lstlisting", "verbatim"]) },
  equation: [
    { match: equation, inside: insideEquation, alias: "string" },
    {
      match: environment(["align", "eqnarray", "equation", "gather", "math", "multline"]),
      inside: insideEquation,
      alias: "string",
    },
  ],
  keyword: {
    match: argument(["begin", "cite", "documentclass", "end", "label", "ref", "usepackage"], false),
  },
  url: { match: url },
  headline: {
    match: argument(
      [
        "chapter",
        "frametitle",
        "paragraph",
        "part",
        "section",
        "subparagraph",
        "subsection",
        "subsubparagraph",
        "subsubsection",
        "subsubsubparagraph",
      ],
      true,
    ),
    alias: "class-name",
  },
  function: { match: command, alias: "selector" },
  punctuation: { match: oneOf("[]{}&") },
};

export const definition: LanguageDefinition = { prism: "latex", grammar: latex };
