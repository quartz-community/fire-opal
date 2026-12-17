// Cooklang as Obsidian has it: prism-cooklang.js (no other component changes it, no hook). Token
// types in Obsidian's order. Only `comment` is greedy, and it is the first type, so no greedy
// match ever swallows an earlier type's token: there are no rematch cascades.
//
// None of the groups backtracks into a different result: each run of a negated class stops at
// the first character it excludes, and the character after it has to be the one the regex needs
// next (`{` after `[^{}@#]+`, `}` after `[^}#@]*`), which giving characters back can't supply.
// `^` has no `m` flag anywhere: it holds only at the start of the text (a fragment, for the
// patterns that aren't greedy), so those matchers match only with `from` 0.
import { isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const OPEN = 0x7b; // {
const CLOSE = 0x7d; // }
const AT = 0x40;
const HASH = 0x23;
const TILDE = 0x7e;
const COLON = 0x3a;
const PIPE = 0x7c;
const STAR = 0x2a;
const PERCENT = 0x25;

/** The first position at or after `i` whose character `stop` accepts, or the text's length. */
function runEnd(text: string, i: number, stop: (c: number) => boolean): number {
  while (i < text.length && !stop(text.charCodeAt(i))) i++;
  return i;
}

/** `{}@#`: what `[^{}@#]` excludes. */
const isBraceOrSigil = (c: number) => c === OPEN || c === CLOSE || c === AT || c === HASH;
/** `}#@`: what `[^}#@]` excludes. */
const isCloseOrSigil = (c: number) => c === CLOSE || c === HASH || c === AT;
/** `@#~{}`: what `[^@#~{}]` excludes. */
const isTimerStop = (c: number) => isBraceOrSigil(c) || c === TILDE;
/** `{}`: what `[^{}]` excludes. */
const isBrace = (c: number) => c === OPEN || c === CLOSE;

/** `(?!\s)[\d$+<=a-zA-Z\x80-￿]`: a character of a one-word name (no `_`). */
function isNamePart(c: number): boolean {
  if (c >= 0x80) return !isSpace(c);
  return (
    isDigit(c) ||
    c === 0x24 ||
    c === 0x2b ||
    c === 0x3c ||
    c === 0x3d ||
    (c >= 0x61 && c <= 0x7a) ||
    (c >= 0x41 && c <= 0x5a)
  );
}

/**
 * `\[-[\s\S]*?-\]|--.*` (greedy): leftmost, a block comment where its `[-` has a `-]` from two
 * characters on (if the first `[-` has none, no later one has), else a line comment. Both
 * openers and the close by lookup: the pattern is searched again after every match.
 */
const comment: Matcher = (text, from) => {
  const dash = nextOccurrence(text, "--", from);
  const block = nextOccurrence(text, "[-", from);
  if (block >= 0 && (dash < 0 || block < dash)) {
    const close = nextOccurrence(text, "-]", block + 2);
    if (close >= 0) return { index: block, length: close + 2 - block };
  }
  if (dash < 0) return null;
  return { index: dash, length: nextLineEnd(text, dash + 2) - dash };
};

/**
 * `>>.*:.*`: a `>>` with a `:` after it on its line, to the line's end. If the first `>>` of a
 * line has no `:` after it, no later `>>` of that line has: go on from the line's end.
 */
const meta: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, ">>", from); q >= 0;) {
    const end = nextLineEnd(text, q + 2);
    for (let i = q + 2; i < end; i++)
      if (text.charCodeAt(i) === COLON) return { index: q, length: end - q };
    if (end >= text.length) return null;
    q = nextOccurrence(text, ">>", end + 1);
  }
  return null;
};

/**
 * `(>>\s*)[^\s:](?:[^:]*[^\s:])?`: after `>>` and all its spaces (giving one back leaves a space
 * for `[^\s:]`), a character that is neither; then the optional group: `[^:]*` runs to the next
 * `:` (line terminators included) and gives back to the last character that is neither.
 */
const property: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf(">>", from); q >= 0; q = text.indexOf(">>", q + 1)) {
    const k = runEnd(text, q + 2, (c) => !isSpace(c));
    if (k >= n || text.charCodeAt(k) === COLON) continue;
    const stop = runEnd(text, k + 1, (c) => c === COLON);
    let last = stop - 1;
    while (last > k && isSpace(text.charCodeAt(last))) last--;
    return { index: k, length: last + 1 - k };
  }
  return null;
};

/**
 * `S(?:[^{}@#]+\{[^}#@]*\}|(?:(?!\s)[\d$+<=a-zA-Z\x80-￿])+)` for a sigil S (`#`, `@`):
 * at each sigil, a name up to a `{` (at least one character) and a block that closes before
 * any `#` or `@` (it may hold `{`), else a one-word name.
 */
function group(sigil: string): Matcher {
  return (text, from) => {
    for (let q = text.indexOf(sigil, from); q >= 0; q = text.indexOf(sigil, q + 1)) {
      const a = runEnd(text, q + 1, isBraceOrSigil);
      if (a > q + 1 && a < text.length && text.charCodeAt(a) === OPEN) {
        const b = runEnd(text, a + 1, isCloseOrSigil);
        if (b < text.length && text.charCodeAt(b) === CLOSE) return { index: q, length: b + 1 - q };
      }
      const w = runEnd(text, q + 1, (c) => !isNamePart(c));
      if (w > q + 1) return { index: q, length: w - q };
    }
    return null;
  };
}

/** `(^S)(?:[^{}@#]+)` for a sigil S: the name after the sigil at the start. */
function name(sigil: number): Matcher {
  return (text, from) => {
    if (from !== 0 || text.charCodeAt(0) !== sigil) return null;
    const end = runEnd(text, 1, isBraceOrSigil);
    return end > 1 ? { index: 1, length: end - 1 } : null;
  };
}

/** `^S` for a character S. */
function first(c: number): Matcher {
  return (text, from) => (from === 0 && text.charCodeAt(0) === c ? { index: 0, length: 1 } : null);
}

/** `\{[^X]*\}`: a `{` whose run of characters `stop` refuses ends at a `}`. */
function braces(stop: (c: number) => boolean): Matcher {
  return (text, from) => {
    for (let q = text.indexOf("{", from); q >= 0;) {
      const e = runEnd(text, q + 1, stop);
      if (e >= text.length) return null;
      if (text.charCodeAt(e) === CLOSE) return { index: q, length: e + 1 - q };
      // the run stopped at another `{` (or at `@`, `#`: then at the next `{`)
      q = text.charCodeAt(e) === OPEN ? e : text.indexOf("{", e + 1);
    }
    return null;
  };
}

/** `(^\{)[^{}@#]+`: the quantity after the opening brace. */
const quantity: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== OPEN) return null;
  const end = runEnd(text, 1, isBraceOrSigil);
  return end > 1 ? { index: 1, length: end - 1 } : null;
};

/** `[{}|*%]`: what `[^{}|*%]` excludes. */
const isAmountStop = (c: number) =>
  c === OPEN || c === CLOSE || c === PIPE || c === STAR || c === PERCENT;

/** `([\{|])[^{}|*%]+`: after a `{` or `|`, at least one character of the amount. */
const amount: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i + 1 < n; i++) {
    const c = text.charCodeAt(i);
    if ((c === OPEN || c === PIPE) && !isAmountStop(text.charCodeAt(i + 1))) {
      const end = runEnd(text, i + 2, isAmountStop);
      return { index: i + 1, length: end - i - 1 };
    }
  }
  return null;
};

/** `(%)[^}]+`: after a `%`, at least one character up to a `}`. */
const unit: Matcher = (text, from) => {
  for (let q = text.indexOf("%", from); q >= 0; q = text.indexOf("%", q + 1)) {
    const end = runEnd(text, q + 1, (c) => c === CLOSE);
    if (end > q + 1) return { index: q + 1, length: end - q - 1 };
  }
  return null;
};

/**
 * `(?:%|(\*)%)` with lookbehind: at a `*%` the token is its `%`, as at a `%` alone, so this is
 * the first `%`.
 */
const unitSeparator: Matcher = oneOf("%");

/**
 * `~(?!\s)[^@#~{}]*\{[^{}]*\}`: at each `~` not before a space, a name that runs to a `{` and a
 * block without braces inside.
 */
const timerGroup: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("~", from); q >= 0; q = text.indexOf("~", q + 1)) {
    if (q + 1 < n && isSpace(text.charCodeAt(q + 1))) continue;
    const a = runEnd(text, q + 1, isTimerStop);
    if (a >= n || text.charCodeAt(a) !== OPEN) continue;
    const b = runEnd(text, a + 1, isBrace);
    if (b < n && text.charCodeAt(b) === CLOSE) return { index: q, length: b + 1 - q };
  }
  return null;
};

/** `(^~)[^{]+` */
const timer: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== TILDE) return null;
  const end = runEnd(text, 1, (c) => c === OPEN);
  return end > 1 ? { index: 1, length: end - 1 } : null;
};

const TIMER_UNITS = new Set(["h", "hours", "hrs", "m", "min", "minutes"]);

/**
 * `(%\s*)(?:h|hours|hrs|m|min|minutes)\b`: after a `%` and all its spaces (giving one back
 * leaves a space where a letter is needed), a whole word that is one of the units (each ends in
 * a word character, so `\b` needs a non-word character after it).
 */
const timerUnit: Matcher = (text, from) => {
  for (let q = text.indexOf("%", from); q >= 0; q = text.indexOf("%", q + 1)) {
    const k = runEnd(text, q + 1, (c) => !isSpace(c));
    const end = runEnd(text, k, (c) => !isWord(c));
    if (end > k && TIMER_UNITS.has(text.slice(k, end))) return { index: k, length: end - k };
  }
  return null;
};

/** `\d+` */
const duration: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (isDigit(text.charCodeAt(i)))
      return { index: i, length: runEnd(text, i + 1, (c) => !isDigit(c)) - i };
  }
  return null;
};

const punctuation = { match: oneOf("{}") };

export const cooklang: Grammar = {
  comment: { match: comment, greedy: true },
  meta: { match: meta, inside: { property: { match: property } } },
  "cookware-group": {
    match: group("#"),
    inside: {
      cookware: { match: name(HASH), alias: "variable" },
      "cookware-keyword": { match: first(HASH), alias: "keyword" },
      "quantity-group": {
        match: braces(isBraceOrSigil),
        inside: { quantity: { match: quantity, alias: "number" }, punctuation },
      },
    },
  },
  "ingredient-group": {
    match: group("@"),
    inside: {
      ingredient: { match: name(AT), alias: "variable" },
      "ingredient-keyword": { match: first(AT), alias: "keyword" },
      "amount-group": {
        match: braces(isBrace),
        inside: {
          amount: { match: amount, alias: "number" },
          unit: { match: unit, alias: "symbol" },
          "servings-scaler": { match: oneOf("*"), alias: "operator" },
          "servings-alternative-separator": { match: oneOf("|"), alias: "operator" },
          "unit-separator": { match: unitSeparator, alias: "operator" },
          punctuation,
        },
      },
    },
  },
  "timer-group": {
    match: timerGroup,
    inside: {
      timer: { match: timer, alias: "variable" },
      "duration-group": {
        match: braces(isBrace),
        inside: {
          punctuation,
          unit: { match: timerUnit, alias: "symbol" },
          operator: { match: oneOf("%") },
          duration: { match: duration, alias: "number" },
        },
      },
      "timer-keyword": { match: first(TILDE), alias: "keyword" },
    },
  },
};

export const definition: LanguageDefinition = { prism: "cooklang", grammar: cooklang };
