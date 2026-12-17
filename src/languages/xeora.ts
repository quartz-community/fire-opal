// Xeora (alias xeoracube) as Obsidian has it: prism-xeora.js, which extends markup (a deep copy,
// made after css and javascript added `style`, `script` and the `style`/`on…` attributes) with
// its own token types, none of them greedy: `constant`, `variable`, `function-inline`,
// `function-block`, `directive-inline`, `directive-block-open`, `directive-block-separator`,
// `directive-block-close` (`scripts/dump-grammar.ts xeora 3`). `function-block`'s inside gets
// `function-inline`'s very `variable` pattern inserted before its `punctuation`.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { literal, oneOf, search } from "../core/match";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { doctypeInside, markup } from "./markup";

const DOLLAR = 0x24;
const EQUALS = 0x3d;
const HASH = 0x23;
const AT = 0x40;
const DOT = 0x2e;
const PLUS = 0x2b;
const COLON = 0x3a;
const BAR = 0x7c;
const COMMA = 0x2c;
const QUESTION = 0x3f;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;
const LBRACE = 0x7b;
const BANG = 0x21;
const MINUS = 0x2d;
const SLASH = 0x2f;

/** `[\w.]` */
const isWordDot = (c: number) => c === DOT || isWord(c);
/** `[-\w.]` */
const isName = (c: number) => c === MINUS || c === DOT || isWord(c);
/** `[-\/\w.]` */
const isPath = (c: number) => c === SLASH || isName(c);
/** `[\w+]` */
const isWordPlus = (c: number) => c === PLUS || isWord(c);
/** `[-+*~=^]` */
const isOperatorChar = (c: number) =>
  c === MINUS || c === PLUS || c === 0x2a || c === 0x7e || c === EQUALS || c === 0x5e;
/** `[-#*~^]` */
const isMarkStart = (c: number) =>
  c === MINUS || c === HASH || c === 0x2a || c === 0x7e || c === 0x5e;
/** `[-#*.~^]` */
const isMark = (c: number) => c === DOT || isMarkStart(c);
/** `[A-Z]` */
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;

/** The end of the run of characters `ok` accepts that starts at `i` (`i` itself if none). */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/**
 * The end of a scan memoized on the text `text` is a fragment of, mapped back: an end inside the
 * fragment stands, an end after it (or none) is none there.
 */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e < offset + length ? e - offset : -1;
}

// ------------------------------------------------------------------------- constant, variable

const CONSTANTS = ["DomainContents", "PageRenderDuration"] as const;

/** `\$(?:DomainContents|PageRenderDuration)\$` */
const constant: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$", from); s >= 0; s = nextOccurrence(text, "$", s + 1)) {
    for (const name of CONSTANTS) {
      if (text.startsWith(name, s + 1) && at(text, s + 1 + name.length) === DOLLAR)
        return { index: s, length: name.length + 2 };
    }
  }
  return null;
};

/**
 * `@?(?:#+|[-+*~=^])?[\w.]+` at `i`: the end, or -1. No choice is ever given back: `@`, `#` and
 * the operators are no `[\w.]`, so without them the run can't start either.
 */
function variableBodyEnd(text: string, i: number): number {
  let k = i;
  if (at(text, k) === AT) k++;
  const c = at(text, k);
  if (c === HASH) k = runEnd(text, k, (d) => d === HASH);
  else if (isOperatorChar(c)) k++;
  const e = runEnd(text, k, isWordDot);
  return e > k ? e : -1;
}

/** `\$@?(?:#+|[-+*~=^])?[\w.]+\$` */
const variable: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$", from); s >= 0; s = nextOccurrence(text, "$", s + 1)) {
    const e = variableBodyEnd(text, s + 1);
    if (e >= 0 && at(text, e) === DOLLAR) return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `#+|[-+*~=^@]` */
const operator: Matcher = (text, from) =>
  search(text, from, (i) => {
    const c = at(text, i);
    if (c === HASH) return { index: i, length: runEnd(text, i, (d) => d === HASH) - i };
    return isOperatorChar(c) || c === AT ? { index: i, length: 1 } : null;
  });

// ------------------------------------------------------------------- function-inline and -block

/**
 * The first `$` at `from` or later not right after an `=` (in the text `text` is a fragment of,
 * memoized there: `function-inline` isn't greedy, so fragments keep changing), or -1.
 */
function freeDollar(text: string, from: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "xeora-free-dollar"), from + offset, (k) => {
    const p = nextOccurrence(root, "$", k);
    if (p < 0) return { done: -1 };
    return root.charCodeAt(p - 1) !== EQUALS ? { done: p } : p + 1;
  });
  return inFragment(e, offset, text.length);
}

/** The last `$` in `text` (memoized by where the fragment ends in the text it is part of). */
function lastDollar(text: string): number {
  const [root, offset] = located(text);
  const end = offset + text.length;
  const m = memo(root, "xeora-last-dollar")();
  let p = m?.get(end);
  if (p === undefined) {
    p = root.lastIndexOf("$", end - 1);
    m?.set(end, p);
  }
  return p < offset ? -1 : p - offset;
}

/**
 * `(?:[^$=]|=+[^=])*=*` and then the close (`\$`, or `\}:XF\$` for a block) from `j`: the end of
 * the match, or -1.
 *
 * The loop runs to the first `$` it can't take: one at `j`, or one not after an `=` (an `=` run
 * takes the character after it, `$` too). Backtracking then gives back whole steps: a step is a
 * character or an `=` run with the character after it, so `=*` + close only fits at a step's
 * start. For `\$`: at that first `$`, or, without one, the last `$` (each after an `=` run whose
 * start is a step). For `\}:XF\$`, whose `$` is never after an `=`: only right before it.
 */
function bodyEnd(text: string, j: number, block: boolean): number {
  const e = at(text, j) === DOLLAR ? j : freeDollar(text, j + 1);
  if (block) return e - 4 >= j && text.startsWith("}:XF", e - 4) ? e + 1 : -1;
  if (e >= 0) return e + 1;
  const last = lastDollar(text);
  return last >= j ? last + 1 : -1;
}

/**
 * The head of the arguments' value at `i` (`[\w+]|[-#*.~^]+[\w+]|=\S`, or with `dotFirst` false, in
 * `(?:@…)+(…)?`, `[\w+]|[-#*~^][-#*.~^]*[\w+]|=\S`): its end, or -1. The alternatives start with
 * different characters, and a run of marks given back would leave a mark where `[\w+]` is.
 */
function headEnd(text: string, i: number, dotFirst: boolean): number {
  const c = at(text, i);
  if (c < 0) return -1;
  if (isWordPlus(c)) return i + 1;
  if (c === EQUALS) return i + 1 < text.length && !isSpace(text.charCodeAt(i + 1)) ? i + 2 : -1;
  if (dotFirst ? isMark(c) : isMarkStart(c)) {
    const k = runEnd(text, i + 1, isMark);
    return isWordPlus(at(text, k)) ? k + 1 : -1;
  }
  return -1;
}

/**
 * `@[-#]*\w+\.[\w+.]\.*` at `i`: the end, or -1. Every part is as long as it can be: what one
 * gives back is no start of the next (`@`, `|`, a value's head or the close, never `.`).
 */
function itemEnd(text: string, i: number): number {
  if (at(text, i) !== AT) return -1;
  const w = runEnd(text, i + 1, (c) => c === MINUS || c === HASH);
  const d = runEnd(text, w, isWord);
  if (d === w || at(text, d) !== DOT) return -1;
  const c = at(text, d + 1);
  if (c < 0 || !(c === DOT || isWordPlus(c))) return -1;
  return runEnd(text, d + 2, (x) => x === DOT);
}

/** `(?:@[-#]*\w+\.[\w+.]\.*)+` at `i` (as many as there are): the end, or -1. */
function itemsEnd(text: string, i: number): number {
  let k = itemEnd(text, i);
  if (k < 0) return -1;
  for (let n = itemEnd(text, k); n >= 0; n = itemEnd(text, k)) k = n;
  return k;
}

/**
 * The arguments after the `,` at `q`, then the close:
 * `(?:(?:ITEM)*\|)*(?:HEAD BODY|(?:ITEM)+(?:HEAD' BODY)?)?` + close. The end, or -1.
 *
 * The groups `ITEM…|` are taken as long as there are any; giving one back leaves an `@` or a `|`,
 * where only `(?:ITEM)+` could start, and its items would end at that group's `|` again.
 */
function argumentsEnd(text: string, q: number, block: boolean): number {
  let m = q;
  for (;;) {
    let k = m;
    for (let n = itemEnd(text, k); n >= 0; n = itemEnd(text, k)) k = n;
    if (at(text, k) !== BAR) break;
    m = k + 1;
  }
  // HEAD BODY
  const h = headEnd(text, m, true);
  if (h >= 0) {
    const e = bodyEnd(text, h, block);
    if (e >= 0) return e;
  }
  // (?:ITEM)+(?:HEAD' BODY)?
  const items = itemsEnd(text, m);
  if (items >= 0) {
    const h2 = headEnd(text, items, false);
    if (h2 >= 0) {
      const e = bodyEnd(text, h2, block);
      if (e >= 0) return e;
    }
    const c = closeEnd(text, items, block);
    if (c >= 0) return c;
  }
  return closeEnd(text, m, block);
}

/** `\$` or `\}:XF\$` at `i`: the end, or -1. */
function closeEnd(text: string, i: number, block: boolean): number {
  if (block) return text.startsWith("}:XF$", i) ? i + 5 : -1;
  return at(text, i) === DOLLAR ? i + 1 : -1;
}

/**
 * `[-\w.]+\?[-\w.]+(?:,ARGUMENTS)?` + close at `i`: the end, or -1. The names can't give a
 * character back (it would be where `?`, `,` or the close is).
 */
function callEnd(text: string, i: number, block: boolean): number {
  const a = runEnd(text, i, isName);
  if (a === i || at(text, a) !== QUESTION) return -1;
  const b = runEnd(text, a + 1, isName);
  if (b === a + 1) return -1;
  if (at(text, b) === COMMA) {
    const e = argumentsEnd(text, b + 1, block);
    if (e >= 0) return e;
  }
  return closeEnd(text, b, block);
}

/** `\$F:` + call + `\$` */
const functionInline: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$F:", from); s >= 0; s = nextOccurrence(text, "$F:", s + 1)) {
    const e = callEnd(text, s + 3, false);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `\$XF:\{` + call + `\}:XF\$` */
const functionBlock: Matcher = (text, from) => {
  for (
    let s = nextOccurrence(text, "$XF:{", from);
    s >= 0;
    s = nextOccurrence(text, "$XF:{", s + 1)
  ) {
    const e = callEnd(text, s + 5, true);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `(?:[,|])@?(?:#+|[-+*~=^])?[\w.]+` */
const argumentVariable: Matcher = (text, from) =>
  search(text, from, (i) => {
    const c = at(text, i);
    if (c !== COMMA && c !== BAR) return null;
    const e = variableBodyEnd(text, i + 1);
    return e >= 0 ? { index: i, length: e - i } : null;
  });

/** `\$\w:|[$:?.,|]` */
const inlinePunctuation: Matcher = (text, from) =>
  search(text, from, (i) => {
    const c = at(text, i);
    if (c === DOLLAR) {
      return isWord(at(text, i + 1)) && at(text, i + 2) === COLON
        ? { index: i, length: 3 }
        : { index: i, length: 1 };
    }
    return c === COLON || c === QUESTION || c === DOT || c === COMMA || c === BAR
      ? { index: i, length: 1 }
      : null;
  });

// -------------------------------------------------------------------------------- directives

/**
 * `\w(?:#\d+\+?)?(?:\[[-\w.]+\])?:` at `i` (after a `$`): the end, or -1. Nothing is given back:
 * each optional part starts with a character the next part can't start with.
 */
function directiveHeadEnd(text: string, i: number): number {
  if (!isWord(at(text, i))) return -1;
  let k = i + 1;
  if (at(text, k) === HASH) {
    const d = runEnd(text, k + 1, isDigit);
    if (d === k + 1) return -1;
    k = at(text, d) === PLUS ? d + 1 : d;
  }
  if (at(text, k) === LBRACKET) {
    const n = runEnd(text, k + 1, isName);
    if (n === k + 1 || at(text, n) !== RBRACKET) return -1;
    k = n + 1;
  }
  return at(text, k) === COLON ? k + 1 : -1;
}

/** `\$\w(?:#\d+\+?)?(?:\[[-\w.]+\])?:[-\/\w.]+\$` */
const directiveInline: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$", from); s >= 0; s = nextOccurrence(text, "$", s + 1)) {
    const h = directiveHeadEnd(text, s + 1);
    if (h < 0) continue;
    const e = runEnd(text, h, isPath);
    if (e > h && at(text, e) === DOLLAR) return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `\$\w+:\{|\$\w(?:#\d+\+?)?(?:\[[-\w.]+\])?:[-\w.]+:\{(?:![A-Z]+)?` */
const directiveBlockOpen: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "$", from); s >= 0; s = nextOccurrence(text, "$", s + 1)) {
    const w = runEnd(text, s + 1, isWord);
    if (w > s + 1 && at(text, w) === COLON && at(text, w + 1) === LBRACE)
      return { index: s, length: w + 2 - s };
    const h = directiveHeadEnd(text, s + 1);
    if (h < 0) continue;
    const n = runEnd(text, h, isName);
    if (n === h || at(text, n) !== COLON || at(text, n + 1) !== LBRACE) continue;
    let e = n + 2;
    if (at(text, e) === BANG) {
      const u = runEnd(text, e + 1, isUpper);
      if (u > e + 1) e = u;
    }
    return { index: s, length: e - s };
  }
  return null;
};

/** `\$(?:\w:|C(?:\[|#\d))?|[:{[\]]` */
const directivePunctuation: Matcher = (text, from) =>
  search(text, from, (i) => {
    const c = at(text, i);
    if (c === DOLLAR) {
      const d = at(text, i + 1);
      if (isWord(d) && at(text, i + 2) === COLON) return { index: i, length: 3 };
      if (d === 0x43) {
        if (at(text, i + 2) === LBRACKET) return { index: i, length: 3 };
        if (at(text, i + 2) === HASH && isDigit(at(text, i + 3))) return { index: i, length: 4 };
      }
      return { index: i, length: 1 };
    }
    return c === COLON || c === LBRACE || c === LBRACKET || c === RBRACKET
      ? { index: i, length: 1 }
      : null;
  });

/** `#\d` */
const hashDigit: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    if (isDigit(at(text, s + 1))) return { index: s, length: 2 };
  }
  return null;
};

/** `![A-Z]+$` (no `m`: the end of the token) */
const blockAttribute: Matcher = (text, from) => {
  let k = text.length;
  while (k > 0 && isUpper(text.charCodeAt(k - 1))) k--;
  return k < text.length && k - 1 >= from && text.charCodeAt(k - 1) === BANG
    ? { index: k - 1, length: text.length - k + 1 }
    : null;
};

/** `\}:[-\w.]+` + `:\{` (separator) or `\$` (close) */
function blockEnd(close: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf("}:", from); s >= 0; s = text.indexOf("}:", s + 1)) {
      const n = runEnd(text, s + 2, isName);
      if (n > s + 2 && text.startsWith(close, n)) return { index: s, length: n + close.length - s };
    }
    return null;
  };
}

// -------------------------------------------------------------------------------------- grammar

const directivePunctuationPattern: Pattern = {
  match: directivePunctuation,
  inside: { tag: { match: hashDigit } },
};

/** `function-inline`'s `variable`, which `function-block` has too (the same object). */
const argumentVariablePattern: Pattern = {
  match: argumentVariable,
  inside: {
    punctuation: { match: oneOf(",.|") },
    operator: { match: operator },
  },
};

export const xeora: Grammar = {};

Object.assign(xeora, {
  comment: markup.comment,
  prolog: markup.prolog,
  // markup's, but its internal subset is xeora here (Prism's copy refers to the copy)
  doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(xeora) },
  style: markup.style,
  script: markup.script,
  cdata: markup.cdata,
  tag: markup.tag,
  entity: markup.entity,
  constant: { match: constant, inside: { punctuation: { match: literal("$") } } },
  variable: {
    match: variable,
    inside: {
      punctuation: { match: oneOf("$.") },
      operator: { match: operator },
    },
  },
  "function-inline": {
    match: functionInline,
    inside: {
      variable: argumentVariablePattern,
      punctuation: { match: inlinePunctuation },
    },
    alias: "function",
  },
  "function-block": {
    match: functionBlock,
    inside: {
      variable: argumentVariablePattern,
      punctuation: { match: oneOf("$:{}?.,|") },
    },
    alias: "function",
  },
  "directive-inline": {
    match: directiveInline,
    inside: { punctuation: directivePunctuationPattern },
    alias: "function",
  },
  "directive-block-open": {
    match: directiveBlockOpen,
    inside: {
      punctuation: directivePunctuationPattern,
      attribute: {
        match: blockAttribute,
        inside: { punctuation: { match: literal("!") } },
        alias: "keyword",
      },
    },
    alias: "function",
  },
  "directive-block-separator": {
    match: blockEnd(":{"),
    inside: { punctuation: { match: oneOf(":{}") } },
    alias: "function",
  },
  "directive-block-close": {
    match: blockEnd("$"),
    inside: { punctuation: { match: oneOf(":{}$") } },
    alias: "function",
  },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "xeora", grammar: xeora };
