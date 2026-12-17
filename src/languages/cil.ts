// CIL (.NET Common Intermediate Language) as Obsidian has it: prism-cil.js (no other component
// changes it, no hook). Token types in Obsidian's order. Only `string` is greedy.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `\/\/.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "//", from);
  if (s < 0) return null;
  // a short comment by scanning; a long one by the text's table of line ends
  const stop = Math.min(text.length, s + 256);
  let e = s + 2;
  while (e < stop && !isLineTerminator(text.charCodeAt(e))) e++;
  if (e === stop && stop < text.length) e = nextLineEnd(text, e);
  return { index: s, length: e - s };
};

/**
 * The end of `Q(?:\\(?:\r\n|[\s\S])|(?!Q)[^\\\r\n])*Q` at the quote `i`, or -1. The body can't
 * hold the quote, so the first unescaped quote closes it; a `\r` or `\n` (not U+2028 or U+2029)
 * or a backslash at the end of the text ends it unclosed. Memoized per quote kind: where a scan
 * from a position ends doesn't depend on where the string started.
 */
function stringEnd(text: string, i: number, q: number): number {
  return memoized(memo(text, q === 0x22 ? "cil-string-dq" : "cil-string-sq"), i + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x5c) {
      if (k + 1 >= text.length) return { done: -1 };
      // `\r\n` after a backslash is one escape (otherwise the `\n` would end the string)
      return text.charCodeAt(k + 1) === 0x0d && at(text, k + 2) === 0x0a ? k + 3 : k + 2;
    }
    if (c === q) return { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return k + 1;
  });
}

/** `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` (greedy): the leftmost closed string. */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const end = stringEnd(text, d, 0x22);
      if (end >= 0) return { index: d, length: end - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const end = stringEnd(text, s, 0x27);
      if (end >= 0) return { index: s, length: end - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
  return null;
};

/** `[a-z]` (no `i` flag) */
const isLowerLetter = (c: number) => c >= 0x61 && c <= 0x7a;

/**
 * `(^|\W)\.[a-z]+(?=\s)` (lookbehind): a `.` at the start of the text or after a non-word
 * character that lies at `from` or later, lower-case letters, then a space (`[a-z]+` gives back
 * only letters, never a space).
 */
const directive: Matcher = (text, from) => {
  for (let q = text.indexOf(".", from); q >= 0; q = text.indexOf(".", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || isWord(text.charCodeAt(q - 1))) continue;
    let e = q + 1;
    while (e < text.length && isLowerLetter(text.charCodeAt(e))) e++;
    if (e > q + 1 && e < text.length && isSpace(text.charCodeAt(e)))
      return { index: q, length: e - q };
  }
  return null;
};

/** `\[[\w\.]+\]` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("[", from); s >= 0; s = text.indexOf("[", s + 1)) {
    let e = s + 1;
    while (e < text.length) {
      const c = text.charCodeAt(e);
      if (isWord(c) || c === 0x2e) e++;
      else break;
    }
    if (e > s + 1 && at(text, e) === 0x5d) return { index: s, length: e + 1 - s };
  }
  return null;
};

// --- the alternatives of a regex without unbounded loops, in the order it tries them ---

/** One of these, in order. */
const alt = (...xs: Array<string | string[]>): string[] =>
  xs.flatMap((x) => (typeof x === "string" ? [x] : x));
/** `(?:x)?`: with it first (greedy), then without. */
const opt = (...xs: Array<string | string[]>): string[] => [...alt(...xs), ""];
/** `[abc]`: one character (at most one of them matches at a position, so the order is free). */
const cls = (chars: string): string[] => [...chars];
/** A sequence: the first part's choices outermost (a regex exhausts the rest for each). */
const seq = (...parts: Array<string | string[]>): string[] =>
  parts.reduce<string[]>(
    (acc, p) => acc.flatMap((a) => (typeof p === "string" ? [a + p] : p.map((b) => a + b))),
    [""],
  );

/** In a template: `\d+` (always the last element). */
const DIGITS = "#";

const i1248 = opt(cls("1248"));
const iu = seq(cls("iu"), i1248);
const sIf = opt(".s");
const un = opt(".un");

const KEYWORDS = alt(
  "abstract",
  "ansi",
  "assembly",
  "auto",
  "autochar",
  "beforefieldinit",
  "bool",
  "bstr",
  "byvalstr",
  "catch",
  "char",
  "cil",
  "class",
  "currency",
  "date",
  "decimal",
  "default",
  "enum",
  "error",
  "explicit",
  "extends",
  "extern",
  "famandassem",
  "family",
  "famorassem",
  seq("final", opt("ly")),
  "float32",
  "float64",
  "hidebysig",
  seq(opt("u"), "int", opt("8", "16", "32", "64")),
  "iant",
  "idispatch",
  "implements",
  "import",
  "initonly",
  "instance",
  "interface",
  "iunknown",
  "literal",
  "lpstr",
  "lpstruct",
  "lptstr",
  "lpwstr",
  "managed",
  "method",
  seq("native", opt("Type")),
  "nested",
  "newslot",
  seq("object", opt("ref")),
  "pinvokeimpl",
  "private",
  "privatescope",
  "public",
  "reqsecobj",
  "rtspecialname",
  "runtime",
  "sealed",
  "sequential",
  "serializable",
  "specialname",
  "static",
  "string",
  "struct",
  "syschar",
  "tbstr",
  "unicode",
  "unmanagedexp",
  "unsigned",
  seq("value", opt("type")),
  "variant",
  "virtual",
  "void",
);

/**
 * `\b(?:abstract|…|void)\b`: every alternative is all word characters between two `\b`, so the
 * match is a whole word that is one of them (the order of the alternatives doesn't matter).
 */
const keyword = wholeWord(KEYWORDS);

const PREFIXES = ["constrained.", "no.", "readonly.", "tail.", "unaligned.", "volatile."];

/** The opcodes of `function`, every alternative spelled out in the regex's order. */
const OPCODES = alt(
  seq("conv.", alt(iu, seq("ovf.", iu, un), "r.un", "r4", "r8")),
  seq("ldc.", alt(seq("i4", opt("." + DIGITS, seq(".", cls("mM"), "1"), ".s")), "i8", "r4", "r8")),
  seq("ldelem", opt(seq(".", iu), seq(".r", cls("48")), ".ref", "a")),
  seq("ldind.", alt(iu, seq("r", cls("48")), "ref")),
  seq("stelem", opt("."), opt(seq("i", i1248), seq("r", cls("48")), "ref")),
  seq("stind.", opt(seq("i", i1248), seq("r", cls("48")), "ref")),
  seq("end", alt("fault", "filter", "finally")),
  seq("ldarg", opt(seq(".", cls("0123s")), seq("a", sIf))),
  seq("ldloc", opt("." + DIGITS, ".s")),
  seq("sub", opt(seq(".ovf", un))),
  seq("mul", opt(seq(".ovf", un))),
  seq("add", opt(seq(".ovf", un))),
  seq("stloc", opt(seq(".", cls("0123s")))),
  seq("refany", alt("type", "val")),
  seq("blt", un, sIf),
  seq("ble", un, sIf),
  seq("bgt", un, sIf),
  seq("bge", un, sIf),
  seq("unbox", opt(".any")),
  seq("init", alt("blk", "obj")),
  seq("call", opt("i", "virt")),
  seq("brfalse", sIf),
  seq("bne.un", sIf),
  seq("ldloca", sIf),
  seq("brzero", sIf),
  seq("brtrue", sIf),
  seq("brnull", sIf),
  seq("brinst", sIf),
  seq("starg", sIf),
  seq("leave", sIf),
  seq("shr", un),
  seq("rem", un),
  seq("div", un),
  seq("clt", un),
  "alignment",
  "castclass",
  "ldvirtftn",
  seq("beq", sIf),
  "ckfinite",
  "ldsflda",
  "ldtoken",
  "localloc",
  "mkrefany",
  "rethrow",
  "cgt.un",
  "arglist",
  "switch",
  "stsfld",
  "sizeof",
  "newobj",
  "newarr",
  "ldsfld",
  "ldnull",
  "ldflda",
  "isinst",
  "throw",
  "stobj",
  "stfld",
  "ldstr",
  "ldobj",
  "ldlen",
  "ldftn",
  "ldfld",
  "cpobj",
  "cpblk",
  "break",
  "br.s",
  "xor",
  "shl",
  "ret",
  "pop",
  "not",
  "nop",
  "neg",
  "jmp",
  "dup",
  "cgt",
  "ceq",
  "box",
  "and",
  "or",
  "br",
);

// the opcodes by their first word (the text before the first `.`), in order: a word that starts
// none of them (most names) is passed over after one lookup
const OPCODES_BY_HEAD = new Map<string, string[]>();
for (const o of OPCODES) {
  const dot = o.indexOf(".");
  const head = dot < 0 ? o : o.slice(0, dot);
  OPCODES_BY_HEAD.set(head, [...(OPCODES_BY_HEAD.get(head) ?? []), o]);
}
const opcodeHead = wordTable([...OPCODES_BY_HEAD.keys()]);
const prefixHead = wordTable(PREFIXES.map((p) => p.slice(0, -1)));

/**
 * A lookup of whole words without making a string: the word of `list` that `text` has from `i`
 * to `w`, or undefined.
 */
function wordTable(
  list: readonly string[],
): (text: string, i: number, w: number) => string | undefined {
  // by first character (all start with an ASCII letter), then by length
  const table: Array<Array<string[] | undefined> | undefined> = [];
  for (const word of list) ((table[word.charCodeAt(0)] ??= [])[word.length] ??= []).push(word);
  return (text, i, w) => {
    const byLength = table[text.charCodeAt(i)];
    const candidates = byLength && byLength[w - i];
    if (candidates) for (const word of candidates) if (text.startsWith(word, i)) return word;
    return undefined;
  };
}

/** `\w` by table (a code unit outside the text is NaN: not in it). */
const W = new Uint8Array(0x10000);
for (let c = 0; c < 128; c++) if (isWord(c)) W[c] = 1;

/** The end of the run of word characters at `i`. */
function wordEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n && W[text.charCodeAt(i)] === 1) i++;
  return i;
}

/**
 * The end of the first opcode (in the regex's order) at `i` followed by `\b`, or -1. `w` is the
 * end of the word at `i`: an opcode's first word is that whole word (`\b` or a `.` follows it).
 */
function opcodeEnd(text: string, i: number, w: number): number {
  const head = opcodeHead(text, i, w);
  if (head === undefined) return -1;
  for (const o of OPCODES_BY_HEAD.get(head)!) {
    if (o.endsWith(DIGITS)) {
      // `…\.\d+\b`: the digits are greedy, and giving one back leaves a digit (no `\b`)
      const head = o.length - DIGITS.length;
      if (!text.startsWith(o.slice(0, head), i)) continue;
      let e = i + head;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      if (e > i + head && isBoundary(text, e)) return e;
    } else if (text.startsWith(o, i) && isBoundary(text, i + o.length)) return i + o.length;
  }
  return -1;
}

/**
 * `\b(?:(?:constrained|no|readonly|tail|unaligned|volatile)\.)?(?:conv\.…|br)\b`: at a word's
 * start, a prefix and an opcode, else (backtracking) an opcode alone.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  let i = from;
  // inside a word at `from`: no start before its end
  if (i > 0) while (i < n && W[text.charCodeAt(i)] === 1 && W[text.charCodeAt(i - 1)] === 1) i++;
  for (; i < n; i++) {
    if (W[text.charCodeAt(i)] !== 1) continue;
    const w = wordEnd(text, i + 1);
    if (w < n && text.charCodeAt(w) === 0x2e && prefixHead(text, i, w) !== undefined) {
      const e = opcodeEnd(text, w + 1, wordEnd(text, w + 1));
      if (e >= 0) return { index: i, length: e - i };
    }
    const e = opcodeEnd(text, i, w);
    if (e >= 0) return { index: i, length: e - i };
    // past the word (and the character after it): no other start in it
    i = w;
  }
  return null;
};

/** `\b(?:a|b|…)\b` where every alternative is all word characters: a whole word in `set`. */
function wholeWord(list: readonly string[]): Matcher {
  const lookup = wordTable(list);
  return (text, from) => {
    const n = text.length;
    let i = from;
    // inside a word at `from`: no start before its end
    if (i > 0) while (i < n && W[text.charCodeAt(i)] === 1 && W[text.charCodeAt(i - 1)] === 1) i++;
    for (; i < n; i++) {
      if (W[text.charCodeAt(i)] !== 1) continue;
      const w = wordEnd(text, i + 1);
      if (lookup(text, i, w) !== undefined) return { index: i, length: w - i };
      i = w;
    }
    return null;
  };
}

/** `\b(?:false|true)\b` */
const boolean = wholeWord(["false", "true"]);

/** `[0-9a-f]` (i flag, which without `u` folds only ASCII) */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of the run of `ok` characters at `i`. */
function run(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(?:0x[0-9a-f]+|\d+)(?:\.[0-9a-f]+)?\b` (i flag) at `i`: the end, or -1. Each run is taken
 * whole (giving a character back leaves a word character next: no `\b`); the fraction only when
 * a `\b` follows it, else the integer part when one follows that.
 */
function numberEnd(text: string, i: number): number {
  const tail = (e: number): number => {
    if (at(text, e) === 0x2e) {
      const f = run(text, e + 1, isHex);
      if (f > e + 1 && !isWord(at(text, f))) return f;
    }
    return isWord(at(text, e)) ? -1 : e;
  };
  if (at(text, i) === 0x30 && (at(text, i + 1) | 0x20) === 0x78) {
    const h = run(text, i + 2, isHex);
    if (h > i + 2) {
      const e = tail(h);
      if (e >= 0) return e;
    }
  }
  if (!isDigit(at(text, i))) return -1;
  return tail(run(text, i + 1, isDigit));
}

/**
 * `\b-?(?:0x[0-9a-f]+|\d+)(?:\.[0-9a-f]+)?\b` (i flag). A `\b` before a `-` needs a word
 * character before it; before a digit, a non-word character.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (W[c] === 1) {
      if (isDigit(c) && !isWord(at(text, s - 1))) {
        const e = numberEnd(text, s);
        if (e >= 0) return { index: s, length: e - s };
      }
      // the rest of the word: no `\b` before a digit there; a `-` after it is looked at next
      s = wordEnd(text, s + 1) - 1;
    } else if (c === 0x2d && isWord(at(text, s - 1))) {
      const e = numberEnd(text, s + 1);
      if (e >= 0) return { index: s, length: e - s };
    }
  }
  return null;
};

/** `[0-9A-Za-z]` */
const isAlnum = (c: number) => isWord(c) && c !== 0x5f;

// `[{}[\];(),:=]`, and `I` (where `IL_` may start), by table
const PUNCTUATION = new Uint8Array(128);
for (const c of "{}[];(),:=") PUNCTUATION[c.charCodeAt(0)] = 1;
PUNCTUATION[0x49] = 2;

/** `[{}[\];(),:=]|IL_[0-9A-Za-z]+` */
const punctuation: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128) continue;
    const k = PUNCTUATION[c];
    if (k === 1) return { index: s, length: 1 };
    if (k === 2 && text.startsWith("L_", s + 1)) {
      const e = run(text, s + 3, isAlnum);
      if (e > s + 3) return { index: s, length: e - s };
    }
  }
  return null;
};

export const cil: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  directive: { match: directive, alias: "class-name" },
  variable: { match: variable },
  keyword: { match: keyword },
  function: { match: fn },
  boolean: { match: boolean },
  number: { match: number },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "cil", grammar: cil };
