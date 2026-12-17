// PureBasic as Obsidian has it: prism-purebasic.js (`extend('clike', …)`, then `tag` and `asm`
// inserted before `keyword`, `class-name` and `boolean` deleted; `pbfasm` is an alias). No hook.
// Token types in Obsidian's order (`scripts/dump-grammar.ts purebasic 3`). Only `string` is
// greedy at the top level (clike's regex), so a rematch reruns `comment` alone. `asm` (a `!`
// line, inline FASM) has its own grammar inside, whose `string` is greedy too.
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers, quotedEnd } from "./clike";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const BANG = 0x21;
const DOLLAR = 0x24;
const DOT = 0x2e;
const MINUS = 0x2d;

/** ASCII lower case of `c` (the `i` flag without `u` folds ASCII letters only). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);

/** `[\da-z]` with the `i` flag. */
const isAlnum = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x7a);

/** `[A-Za-z]` (and `[a-z]` with the `i` flag). */
const isLetter = (c: number) => lower(c) >= 0x61 && lower(c) <= 0x7a;

/** `[\da-f]` with the `i` flag. */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `[\t ]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** The end of the run of characters `ok` accepts from `i`. */
function run(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\w*` run from `i`. */
const wordEnd = (text: string, i: number) => run(text, i, isWord);

/** Whether `text[i]`, folded to lower case, is one of `chars` (lower case). */
function isAnyI(text: string, i: number, chars: string): boolean {
  const c = at(text, i);
  return c >= 0 && chars.includes(String.fromCharCode(lower(c)));
}

// -------------------------------------------------------------------------------------- comment

/**
 * `;.*`: a `;` to the end of its line. Found by lookup: it is the pattern before the greedy
 * `string`, so every string's rematch runs it again on the rest of the fragment.
 */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, ";", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

// --------------------------------------------------------------------------------------- string

/**
 * clike's `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` (greedy): the first quote that starts
 * a closed string. Quotes are found by lookup (a greedy pattern is searched again after every
 * match; without a quote, each search would scan to the end).
 */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const i = dq < 0 ? sq : sq < 0 ? dq : Math.min(dq, sq);
    const end = quotedEnd(text, i);
    if (end >= 0) return { index: i, length: end - i };
    if (i === dq) dq = nextOccurrence(text, '"', i + 1);
    else sq = nextOccurrence(text, "'", i + 1);
  }
  return null;
};

// ------------------------------------------------------------------------------------------ tag

/** `#\w+\$?` */
const tag: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    let e = wordEnd(text, s + 1);
    if (e === s + 1) continue;
    if (at(text, e) === DOLLAR) e++;
    return { index: s, length: e - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------------ asm

/**
 * `^[\t ]*` (`m` flag) before `q`: only tabs and spaces between `q` and a line start at `from` or
 * later. A line start is the text's start or the position after a line terminator; tabs and
 * spaces are none, so there is at most one such start.
 */
function blankLineStart(text: string, q: number, from: number): boolean {
  let j = q;
  while (j > from && isBlank(text.charCodeAt(j - 1))) j--;
  return isLineStart(text, j) && j >= from;
}

/**
 * `(^[\t ]*)!.*` (`m`, lookbehind): a `!` that only tabs and spaces separate from its line's
 * start, to the end of the line. A `!` that isn't one leaves no other on its line.
 */
const asm: Matcher = (text, from) => {
  for (let q = text.indexOf("!", from); q >= 0;) {
    if (blankLineStart(text, q, from)) return { index: q, length: nextLineEnd(text, q + 1) - q };
    const end = nextLineEnd(text, q + 1);
    if (end >= text.length) return null;
    q = text.indexOf("!", end + 1);
  }
  return null;
};

// ------------------------------------------------------------------------------- asm: strings

const ASM_QUOTE_MEMOS: Record<number, string> = {
  0x22: "pbfasm-string-dq",
  0x27: "pbfasm-string-sq",
  0x60: "pbfasm-string-bt",
};

/**
 * `(["'`])(?:\\.|(?!\1)[^\\\r\n])*\1` at the quote `i`: the end, or -1. A backslash takes the
 * next character unless it's a line terminator (`.`: U+2028 and U+2029 too); otherwise CR and LF
 * end the string unclosed, U+2028 and U+2029 don't. The first unescaped quote closes it (the loop
 * never takes one, and giving back an escape leaves a backslash next). Memoized per quote kind:
 * where the body from a position ends doesn't depend on where the string started.
 */
function asmQuotedEnd(text: string, i: number): number {
  const q = text.charCodeAt(i);
  return memoized(memo(text, ASM_QUOTE_MEMOS[q]!), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) {
      return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))
        ? k + 2
        : { done: -1 };
    }
    if (c === q) return { done: k + 1 };
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
}

/** The asm string pattern (greedy): the first quote that starts a closed string. */
const asmString: Matcher = (text, from) => {
  const quotes = ['"', "'", "`"];
  const next = quotes.map((c) => nextOccurrence(text, c, from));
  for (;;) {
    let best = -1;
    let which = -1;
    for (let j = 0; j < 3; j++) {
      const p = next[j]!;
      if (p >= 0 && (best < 0 || p < best)) {
        best = p;
        which = j;
      }
    }
    if (best < 0) return null;
    const end = asmQuotedEnd(text, best);
    if (end >= 0) return { index: best, length: end - best };
    next[which] = nextOccurrence(text, quotes[which]!, best + 1);
  }
};

// ---------------------------------------------------------------------- asm: label references

/**
 * `(!\s*j[a-z]+\s+)` (`i`, lookbehind) from the `!` at `q`: where what follows it starts, or -1.
 * Letters and whitespace don't overlap, so each quantifier's longest run is the only choice.
 */
function afterJump(text: string, q: number): number {
  let k = run(text, q + 1, isSpace);
  if (lower(at(text, k)) !== 0x6a) return -1;
  const l = run(text, k + 1, isLetter);
  if (l === k + 1) return -1;
  k = run(text, l, isSpace);
  return k === l ? -1 : k;
}

/** A jump's target: `(!\s*j[a-z]+\s+)` + what `target(text, at)` (its end, or -1) accepts. */
function jumpTarget(target: (text: string, i: number) => number): Matcher {
  return (text, from) => {
    for (let q = text.indexOf("!", from); q >= 0; q = text.indexOf("!", q + 1)) {
      const k = afterJump(text, q);
      if (k < 0) continue;
      const e = target(text, k);
      if (e >= 0) return { index: k, length: e - k };
    }
    return null;
  };
}

/** `[\w.?$@~#]` */
const isLabelPart = (c: number) =>
  isWord(c) || c === DOT || c === 0x3f || c === DOLLAR || c === 0x40 || c === 0x7e || c === 0x23;

/** `[A-Z._?$@]` (with or without `i`: both its uses accept both cases). */
const isLabelStart = (c: number) =>
  isLetter(c) || c === DOT || c === 0x5f || c === 0x3f || c === DOLLAR || c === 0x40;

/** `[A-Z._?$@][\w.?$@~#]*` at `i`: its end, or -1. */
function labelEnd(text: string, i: number): number {
  return isLabelStart(at(text, i)) ? run(text, i + 1, isLabelPart) : -1;
}

/** `@[fb]` (`i`) */
const anonymousLabel = jumpTarget((text, i) =>
  at(text, i) === 0x40 && isAnyI(text, i + 1, "fb") ? i + 2 : -1,
);

const addressedLabel = jumpTarget(labelEnd);

// ---------------------------------------------------------------------------- asm: keywords

/**
 * `\b(?:a|b|…)\b` + `rest(text, end)`: a whole word (every alternative is word characters, and
 * `\b` follows) that `isKeyword` accepts, then the rest's end.
 */
function wholeWord(
  isKeyword: (text: string, s: number, e: number) => boolean,
  rest: (text: string, e: number) => number,
): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s + 1);
      if ((s === 0 || !isWord(text.charCodeAt(s - 1))) && isKeyword(text, s, e)) {
        const end = rest(text, e);
        return { index: s, length: end - s };
      }
      s = e;
    }
    return null;
  };
}

/** Whether `text[s, e)` is one of `list`, case-sensitive or (`fold`) ignoring ASCII case. */
function oneOfWords(list: readonly string[], fold: boolean) {
  const set = new Set(list);
  const longest = Math.max(...list.map((w) => w.length));
  return (text: string, s: number, e: number): boolean => {
    if (e - s > longest) return false;
    const w = text.slice(s, e);
    return set.has(fold ? w.toLowerCase() : w);
  };
}

/** `\b(?:extern|global)\b[^;\r\n]*` (`i`) */
const asmKeywordExtern = wholeWord(oneOfWords(["extern", "global"], true), (text, e) =>
  run(text, e, (c) => c !== 0x3b && c !== 0x0d && c !== 0x0a),
);

/** `\b(?:CPU|DEFAULT|FLOAT)\b.*` */
const asmKeywordCpu = wholeWord(oneOfWords(["CPU", "DEFAULT", "FLOAT"], false), (text, e) =>
  nextLineEnd(text, e),
);

// --------------------------------------------------------------------------- asm: functions

/**
 * `^([\t ]*!\s*)` (`m`, lookbehind) + `body(text, at)` (its end, or -1): a `!` after a line
 * start (at `from` or later) and tabs or spaces only. Whitespace and the bodies' first
 * characters don't overlap, so `\s*` takes all of it.
 */
function afterBangAtLineStart(body: (text: string, i: number) => number): Matcher {
  return (text, from) => {
    for (let q = text.indexOf("!", from); q >= 0; q = text.indexOf("!", q + 1)) {
      if (!blankLineStart(text, q, from)) continue;
      const k = run(text, q + 1, isSpace);
      const e = body(text, k);
      if (e >= 0) return { index: k, length: e - k };
    }
    return null;
  };
}

/**
 * `[\da-z]+(?=\s|$)` (`im`): the whole run (giving back leaves a letter or digit next), then
 * whitespace or the end (`$` before a line terminator, which is whitespace too).
 */
const asmFunction = afterBangAtLineStart((text, i) => {
  const e = run(text, i, isAlnum);
  return e > i && (e === text.length || isSpace(text.charCodeAt(e))) ? e : -1;
});

/** `(:\s*)[\da-z]+(?=\s)` (`i`, lookbehind) */
const asmFunctionInline: Matcher = (text, from) => {
  for (let q = text.indexOf(":", from); q >= 0; q = text.indexOf(":", q + 1)) {
    const k = run(text, q + 1, isSpace);
    const e = run(text, k, isAlnum);
    if (e > k && isSpace(at(text, e))) return { index: k, length: e - k };
  }
  return null;
};

/** `^([\t ]*!\s*)[A-Za-z._?$@][\w.?$@~#]*(?=:)` (`m`): the whole run (`:` isn't part of it). */
const asmLabel = afterBangAtLineStart((text, i) => {
  const e = labelEnd(text, i);
  return e >= 0 && at(text, e) === 0x3a ? e : -1;
});

// ---------------------------------------------------------------------------- asm: registers

/** `\d` at `i` */
const digitAt = (w: string, i: number) => i < w.length && isDigit(w.charCodeAt(i));

/** Whether `w` (lower case) is one whole alternative of the register regex. */
function isRegister(w: string): boolean {
  const n = w.length;
  const c0 = w[0]!;
  // st\d
  if (n === 3 && w.startsWith("st") && digitAt(w, 2)) return true;
  // [xyz]mm\d\d?
  if ((n === 4 || n === 5) && "xyz".includes(c0) && w.startsWith("mm", 1)) {
    if (digitAt(w, 3) && (n === 4 || digitAt(w, 4))) return true;
  }
  // [cdt]r\d
  if (n === 3 && "cdt".includes(c0) && w[1] === "r" && digitAt(w, 2)) return true;
  // r\d\d?[bwd]?
  if (c0 === "r" && n >= 2 && n <= 4 && digitAt(w, 1)) {
    let k = 2;
    if (digitAt(w, k)) k++;
    if (k < n && "bwd".includes(w[k]!)) k++;
    if (k === n) return true;
  }
  // [er]?[abcd]x, [abcd][hl], [er]?(?:bp|di|si|sp)
  const base = (c0 === "e" || c0 === "r") && n === 3 ? w.slice(1) : w;
  if (base.length === 2) {
    if ("abcd".includes(base[0]!) && base[1] === "x") return true;
    if (base === "bp" || base === "di" || base === "si" || base === "sp") return true;
  }
  if (n === 2 && "abcd".includes(c0) && (w[1] === "h" || w[1] === "l")) return true;
  // [cdefgs]s
  if (n === 2 && "cdefgs".includes(c0) && w[1] === "s") return true;
  // mm\d+
  if (n >= 3 && w.startsWith("mm")) {
    let k = 2;
    while (digitAt(w, k)) k++;
    if (k === n) return true;
  }
  return false;
}

/**
 * `\b(?:st\d|…|mm\d+)\b` (`i`): every alternative is word characters between two `\b`s, so a
 * match is a whole word that one alternative takes entirely.
 */
const register = wholeWord(
  (text, s, e) => isRegister(text.slice(s, e).toLowerCase()),
  (_text, e) => e,
);

// ------------------------------------------------------------------------------ asm: numbers

/** `(?:p[+-]?\d+)` at `i` (`i` flag): its end, or -1. */
function binaryExponentEnd(text: string, i: number): number {
  if (!isAnyI(text, i, "p")) return -1;
  let k = i + 1;
  const c = at(text, k);
  if (c === 0x2b || c === MINUS) k++;
  const e = run(text, k, isDigit);
  return e > k ? e : -1;
}

/** `e[+-]?\d+` at `i` (`i` flag): its end, or -1. */
function exponentEnd(text: string, i: number): number {
  if (!isAnyI(text, i, "e")) return -1;
  let k = i + 1;
  const c = at(text, k);
  if (c === 0x2b || c === MINUS) k++;
  const e = run(text, k, isDigit);
  return e > k ? e : -1;
}

/** The first of `a`, `b` (-1: none) followed by `\b`, or -1. */
function firstBounded(text: string, a: number, b = -1): number {
  if (a >= 0 && isBoundary(text, a)) return a;
  return b >= 0 && isBoundary(text, b) ? b : -1;
}

/**
 * `(?:\.?e[+-]?\d+)?[dt]?\b` (`i`) after a decimal's digits ending at `k`: the end, or -1. Each
 * optional part is tried present first; a digit run is only ever taken whole (giving back a digit
 * leaves a digit next, which no later part accepts and which is no `\b`).
 */
function decimalTail(text: string, k: number): number {
  const exps = [at(text, k) === DOT ? exponentEnd(text, k + 1) : -1, exponentEnd(text, k), k];
  for (const x of exps) {
    if (x < 0) continue;
    const e = firstBounded(text, isAnyI(text, x, "dt") ? x + 1 : -1, x);
    if (e >= 0) return e;
  }
  return -1;
}

/**
 * The asm number's alternatives at `i`, in order, each with its final `\b`: the end of the
 * first that matches, or -1. Every run of digits is taken whole where what follows it can't be
 * one of its digits (a shorter run leaves a digit next: no `[hx]`, `[oq]`, `[by]` and no `\b`).
 */
function asmNumberAt(text: string, i: number): number {
  const c = at(text, i);
  const isOct = (d: number) => d >= 0x30 && d <= 0x37;
  const isBin = (d: number) => d === 0x30 || d === 0x31;
  let e: number;
  if (c === 0x30) {
    // 0[hx](?:[\da-f]*\.)?[\da-f]+(?:p[+-]?\d+)?
    if (isAnyI(text, i + 1, "hx")) {
      const r1 = run(text, i + 2, isHex);
      if (at(text, r1) === DOT) {
        const r2 = run(text, r1 + 1, isHex);
        if (r2 > r1 + 1) {
          e = firstBounded(text, binaryExponentEnd(text, r2), r2);
          if (e >= 0) return e;
        }
      }
      if (r1 > i + 2) {
        e = firstBounded(text, binaryExponentEnd(text, r1), r1);
        if (e >= 0) return e;
      }
    }
  }
  // \d[\da-f]+[hx]
  if (isDigit(c)) {
    const r = run(text, i + 1, isHex);
    if (r > i + 1 && isAnyI(text, r, "hx")) {
      e = firstBounded(text, r + 1);
      if (e >= 0) return e;
    }
  }
  // \$\d[\da-f]*
  if (c === DOLLAR && isDigit(at(text, i + 1))) {
    e = firstBounded(text, run(text, i + 2, isHex));
    if (e >= 0) return e;
  }
  // 0[oq][0-7]+
  if (c === 0x30 && isAnyI(text, i + 1, "oq")) {
    const r = run(text, i + 2, isOct);
    if (r > i + 2) {
      e = firstBounded(text, r);
      if (e >= 0) return e;
    }
  }
  // [0-7]+[oq]
  if (isOct(c)) {
    const r = run(text, i, isOct);
    if (isAnyI(text, r, "oq")) {
      e = firstBounded(text, r + 1);
      if (e >= 0) return e;
    }
  }
  // 0[by][01]+
  if (c === 0x30 && isAnyI(text, i + 1, "by")) {
    const r = run(text, i + 2, isBin);
    if (r > i + 2) {
      e = firstBounded(text, r);
      if (e >= 0) return e;
    }
  }
  // [01]+[by]
  if (isBin(c)) {
    const r = run(text, i, isBin);
    if (isAnyI(text, r, "by")) {
      e = firstBounded(text, r + 1);
      if (e >= 0) return e;
    }
  }
  // 0[dt]\d+
  if (c === 0x30 && isAnyI(text, i + 1, "dt")) {
    const r = run(text, i + 2, isDigit);
    if (r > i + 2) {
      e = firstBounded(text, r);
      if (e >= 0) return e;
    }
  }
  // (?:\d+(?:\.\d+)?|\.\d+)(?:\.?e[+-]?\d+)?[dt]?
  if (isDigit(c)) {
    const d = run(text, i + 1, isDigit);
    if (at(text, d) === DOT && isDigit(at(text, d + 1))) {
      e = decimalTail(text, run(text, d + 2, isDigit));
      if (e >= 0) return e;
    }
    return decimalTail(text, d);
  }
  if (c === DOT && isDigit(at(text, i + 1))) return decimalTail(text, run(text, i + 2, isDigit));
  return -1;
}

/**
 * `(?:\b|-|(?=\$))(?:…)\b` (`i`): at each start, `\b` (or a `$` next: the same alternatives
 * from the same place), then a `-` with the alternatives after it.
 */
const asmNumber: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (c === MINUS) {
      // `\b` before a `-` can't help: no alternative starts with one
      const e = asmNumberAt(text, p + 1);
      if (e >= 0) return { index: p, length: e - p };
      continue;
    }
    if (!(isDigit(c) || c === DOT || c === DOLLAR)) continue;
    if (c === DOLLAR || isBoundary(text, p)) {
      const e = asmNumberAt(text, p);
      if (e >= 0) return { index: p, length: e - p };
    }
  }
  return null;
};

// --------------------------------------------------------------------------- keyword (top)

const KEYWORDS = [
  "align",
  "and",
  "as",
  "break",
  "calldebugger",
  "case",
  "compilercase",
  "compilerdefault",
  "compilerelse",
  "compilerelseif",
  "compilerendif",
  "compilerendselect",
  "compilererror",
  "compilerif",
  "compilerselect",
  "continue",
  "data",
  "datasection",
  "debug",
  "debuglevel",
  "declare",
  "declarec",
  "declarecdll",
  "declaredll",
  "declaremodule",
  "default",
  "define",
  "dim",
  "disableasm",
  "disabledebugger",
  "disableexplicit",
  "else",
  "elseif",
  "enableasm",
  "enabledebugger",
  "enableexplicit",
  "end",
  "enddatasection",
  "enddeclaremodule",
  "endenumeration",
  "endif",
  "endimport",
  "endinterface",
  "endmacro",
  "endmodule",
  "endprocedure",
  "endselect",
  "endstructure",
  "endstructureunion",
  "endwith",
  "enumeration",
  "extends",
  "fakereturn",
  "for",
  "foreach",
  "forever",
  "global",
  "gosub",
  "goto",
  "if",
  "import",
  "importc",
  "includebinary",
  "includefile",
  "includepath",
  "interface",
  "macro",
  "module",
  "newlist",
  "newmap",
  "next",
  "not",
  "or",
  "procedure",
  "procedurec",
  "procedurecdll",
  "proceduredll",
  "procedurereturn",
  "protected",
  "prototype",
  "prototypec",
  "read",
  "redim",
  "repeat",
  "restore",
  "return",
  "runtime",
  "select",
  "shared",
  "static",
  "step",
  "structure",
  "structureunion",
  "swap",
  "threaded",
  "to",
  "until",
  "wend",
  "while",
  "with",
  "xincludefile",
  "xor",
];

/**
 * `\b(?:align|…|xor)\b` (`i`): every alternative is letters, between two `\b`s, so a match is a
 * whole word that is one of them (ASCII case folded).
 */
const keyword = wholeWord(oneOfWords(KEYWORDS, true), (_text, e) => e);

// -------------------------------------------------------------------------- function (top)

/**
 * `\b\w+(?:\.\w+)?\s*(?=\()`: a word, maybe `.` and a second word, whitespace, then `(`. Each
 * part is taken whole (a shorter word leaves a word character next, which neither `.`, `\s` nor
 * `(` is), so the only candidate for a `(` is what lies right before it: from one `(` to the next
 * (their candidates start in the same order). The `.` part is tried first: when it fails, the
 * first word alone is followed by `.`, not `(`.
 */
const functionName: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let w = p;
    while (w > from && isSpace(text.charCodeAt(w - 1))) w--;
    let s = w;
    while (s > from && isWord(text.charCodeAt(s - 1))) s--;
    if (s === w) continue;
    // the second word's start is a `\b` only at a word start (`from` may be inside a word)
    if (s === from && s > 0 && isWord(text.charCodeAt(s - 1))) continue;
    // a first word and a `.` before it
    if (s - 1 > from && text.charCodeAt(s - 1) === DOT && isWord(text.charCodeAt(s - 2))) {
      let f = s - 2;
      while (f > from && isWord(text.charCodeAt(f - 1))) f--;
      if (!(f === from && f > 0 && isWord(text.charCodeAt(f - 1)))) {
        return { index: f, length: p - f };
      }
    }
    return { index: s, length: p - s };
  }
  return null;
};

// ---------------------------------------------------------------------------- number (top)

/**
 * `(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?\b` (`i`) at `i`: the end, or -1. Digit runs are taken
 * whole (a shorter one leaves a digit next: no `.`, `e` or `\b`); the optional parts are tried
 * present first.
 */
function decimalAt(text: string, i: number): number {
  const c = at(text, i);
  if (isDigit(c)) {
    const d = run(text, i + 1, isDigit);
    if (at(text, d) === DOT && isDigit(at(text, d + 1))) {
      const e = decimalExponentTail(text, run(text, d + 2, isDigit));
      if (e >= 0) return e;
    }
    return decimalExponentTail(text, d);
  }
  if (c === DOT && isDigit(at(text, i + 1))) {
    return decimalExponentTail(text, run(text, i + 2, isDigit));
  }
  return -1;
}

/** `(?:e[+-]?\d+)?\b` (`i`) after a decimal's digits ending at `k`: the end, or -1. */
function decimalExponentTail(text: string, k: number): number {
  return firstBounded(text, exponentEnd(text, k), k);
}

/**
 * `(?:\$[\da-f]+|\b-?(?:…)(?:e[+-]?\d+)?)\b` (`i`). `$` and a hex run (whole: a shorter one is
 * no `\b`), or at a `\b` an optional `-` (tried present first) and a decimal.
 */
const number: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text.charCodeAt(p);
    let e = -1;
    if (c === DOLLAR) {
      const r = run(text, p + 1, isHex);
      if (r > p + 1) e = firstBounded(text, r);
    } else if (c === MINUS) {
      // `\b` before a `-`: a word character before it
      if (isWord(at(text, p - 1))) e = decimalAt(text, p + 1);
    } else if (isDigit(c) || c === DOT) {
      if (isBoundary(text, p)) e = decimalAt(text, p);
    }
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

// -------------------------------------------------------------------------- operator (top)

/**
 * `(?:@\*?|\?|\*)\w+\$?|-[>-]?|\+\+?|!=?|<<?=?|>>?=?|==?|&&?|\|?\||[~^%?*\/@]` at `i`: the
 * length, or 0. Every one of these characters matches alone if nothing longer does.
 */
/** `\w+\$?` at `k`, as a length from `i`: or 0. */
function namedLength(text: string, i: number, k: number): number {
  const e = wordEnd(text, k);
  if (e === k) return 0;
  return (at(text, e) === DOLLAR ? e + 1 : e) - i;
}

function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const next = at(text, i + 1);
  switch (c) {
    case 0x40: // @
      return (next === 0x2a ? namedLength(text, i, i + 2) : 0) || namedLength(text, i, i + 1) || 1;
    case 0x3f: // ?
    case 0x2a: // *
      return namedLength(text, i, i + 1) || 1;
    case MINUS:
      return next === 0x3e || next === MINUS ? 2 : 1;
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return next === c ? 2 : 1;
    case BANG:
    case 0x3d: // =
      return next === 0x3d ? 2 : 1;
    case 0x3c: // <
    case 0x3e: {
      // >
      let k = i + 1;
      if (at(text, k) === c) k++;
      if (at(text, k) === 0x3d) k++;
      return k - i;
    }
    case 0x7e: // ~
    case 0x5e: // ^
    case 0x25: // %
    case 0x2f: // /
      return 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// ------------------------------------------------------------------------------------ grammar

/** The inline FASM inside an `asm` token. */
const asmGrammar: Grammar = {
  comment: { match: comment },
  string: { match: asmString, greedy: true },
  "label-reference-anonymous": { match: anonymousLabel, alias: "fasm-label" },
  "label-reference-addressed": { match: addressedLabel, alias: "fasm-label" },
  keyword: [{ match: asmKeywordExtern }, { match: asmKeywordCpu }],
  function: { match: asmFunction },
  "function-inline": { match: asmFunctionInline, alias: "function" },
  label: { match: asmLabel, alias: "fasm-label" },
  register: { match: register },
  number: { match: asmNumber },
  operator: { match: oneOf("[]*+-/%<>=&|$!,.:") },
};

export const purebasic: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  tag: { match: tag },
  asm: { match: asm, alias: "tag", inside: asmGrammar },
  keyword: { match: keyword },
  function: { match: functionName },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: clikeMatchers.punctuation },
};

export const definition: LanguageDefinition = { prism: "purebasic", grammar: purebasic };
