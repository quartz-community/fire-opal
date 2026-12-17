// Razor (cshtml) as Obsidian has it: prism-cshtml.js. CSHTML is a copy of markup (with its
// `style`/`script` and `style`/`on…` attributes) with Razor's patterns inserted before `prolog`,
// its `tag` and tag `attr-value` patterns replaced, and inline C# (`@name.x(…)`) as a `value`
// inside attribute values. The C# in it is "C# + HTML": a copy of C# made when cshtml loads
// (before xml-doc adds `doc-comment` to C#) with an `html` pattern (CSHTML again) before
// `string`. The C# copy's own insides (interpolations, record and attribute arguments) are the
// copy without `html`, as in Prism (insertBefore only updates references in Prism.languages).
//
// Prism builds the Razor patterns from templates: brackets nested to a fixed depth (`(…)` and
// `{…}` four levels, `[…]` and `<…>` two) holding C# strings, chars and comments; inline C#
// (`@a.b(c)[d]`, which gives back segments until its lookahead holds); and HTML regions
// (`<p>…</p>` with nested same-name elements four levels deep, other tags in between). The
// brackets are deterministic scans; inline C# and tags report every end the regex's
// backtracking would try, in its order, and an HTML region is a depth-first search over
// (position, nesting level) states, as the regex's backtracking is.
import {
  at,
  isBoundary,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { csharp } from "./csharp";
import type { LanguageDefinition } from "./definition";
import { doctypeInside, markup } from "./markup";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const LPAREN = 0x28;
const RPAREN = 0x29;
const STAR = 0x2a;
const DOT = 0x2e;
const SLASH = 0x2f;
const LT = 0x3c;
const EQUALS = 0x3d;
const GT = 0x3e;
const QUESTION = 0x3f;
const EXCLAMATION = 0x21;
const AT = 0x40;
const LBRACKET = 0x5b;
const BACKSLASH = 0x5c;
const LBRACE = 0x7b;
const CR = 0x0d;
const LF = 0x0a;

function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `word\b` at `i` (no `\b` before: the regexes have `@` there). */
function wordThen(text: string, i: number, word: string): boolean {
  return text.startsWith(word, i) && isBoundary(text, i + word.length);
}

// ------------------------------------------------------------------------------------ brackets

/** The bracket templates: `(…)` and `{…}` nest four levels, `[…]` and `<…>` two. */
interface Bracket {
  open: number;
  close: number;
  /** Whether C# strings and chars (and `@`) are in it: all but `<…>`. */
  strings: boolean;
  depth: number;
}
const ROUND: Bracket = { open: LPAREN, close: RPAREN, strings: true, depth: 4 };
const SQUARE: Bracket = { open: LBRACKET, close: 0x5d, strings: true, depth: 2 };
const CURLY: Bracket = { open: LBRACE, close: 0x7d, strings: true, depth: 4 };
const ANGLE: Bracket = { open: LT, close: GT, strings: false, depth: 2 };

/**
 * `\/(?![/*])|\/\/.*[\r\n]|\/\*[^*]*(?:\*(?!\/)[^*]*)*\*\/` at `k` (a `/`): the end, or -1. A
 * line comment needs a `\r` or `\n` after it (not U+2028, not the end of the text).
 */
function commentLikeEnd(text: string, k: number): number {
  const c = at(text, k + 1);
  if (c === SLASH) {
    const e = nextLineEnd(text, k + 2);
    const d = at(text, e);
    return d === CR || d === LF ? e + 1 : -1;
  }
  if (c === STAR) {
    const close = nextOccurrence(text, "*/", k + 2);
    return close < 0 ? -1 : close + 2;
  }
  return k + 1;
}

/** `"(?:[^\r\n\\"]|\\.)*"` at `k`: the end, or -1. */
function stringLikeEnd(text: string, k: number): number {
  return memoized(memo(text, "cshtml-string"), k + 1, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === QUOTE) return { done: i + 1 };
    if (c === BACKSLASH) {
      const d = at(text, i + 1);
      return d < 0 || isLineTerminator(d) ? { done: -1 } : i + 2;
    }
    return c === CR || c === LF ? { done: -1 } : i + 1;
  });
}

/** `@"(?:[^\\"]|""|\\[\s\S])*"(?!")` at `k` (the `@`): the end, or -1. */
function verbatimLikeEnd(text: string, k: number): number {
  return memoized(memo(text, "cshtml-verbatim"), k + 2, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === BACKSLASH) return i + 1 < text.length ? i + 2 : { done: -1 };
    if (c === QUOTE) return at(text, i + 1) === QUOTE ? i + 2 : { done: i + 1 };
    return i + 1;
  });
}

const isHex = (c: number) =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

/**
 * `'(?:(?:[^\r\n'\\]|\\.|\\[Uux][\da-fA-F]{1,8})'|(?=[^\\](?!')))` at `k`: a char, or a lone
 * `'` before a character that isn't `\` and isn't followed by `'`. The end, or -1.
 */
function charLikeEnd(text: string, k: number): number {
  const c1 = at(text, k + 1);
  if (c1 < 0) return -1;
  if (c1 === BACKSLASH) {
    const c2 = at(text, k + 2);
    if (c2 >= 0 && !isLineTerminator(c2) && at(text, k + 3) === APOSTROPHE) return k + 4;
    if (c2 === 0x55 || c2 === 0x75 || c2 === 0x78) {
      let h = k + 3;
      while (h < text.length && h < k + 11 && isHex(text.charCodeAt(h))) h++;
      if (h > k + 3 && at(text, h) === APOSTROPHE) return h + 1;
    }
    return -1;
  }
  if (c1 !== CR && c1 !== LF && c1 !== APOSTROPHE && at(text, k + 2) === APOSTROPHE) return k + 3;
  return at(text, k + 2) === APOSTROPHE ? -1 : k + 1;
}

/**
 * A bracket template at `p` (its opening character): `\((?:[^()'"@/]|<str>|<comment>|<self>)*\)`
 * nested `depth` levels (the innermost `<self>` matches nothing). Every element has one way to
 * match and none starts with the closing character, so the end is unique: the end, or -1.
 */
function bracketEnd(text: string, p: number, b: Bracket, depth: number): number {
  let k = p + 1;
  for (;;) {
    if (k >= text.length) return -1;
    const c = text.charCodeAt(k);
    if (c === b.close) return k + 1;
    if (c === b.open) {
      if (depth <= 1) return -1;
      k = bracketEnd(text, k, b, depth - 1);
    } else if (c === SLASH) {
      k = commentLikeEnd(text, k);
    } else if (c === QUOTE || c === APOSTROPHE || c === AT) {
      if (!b.strings) return -1;
      if (c === QUOTE) k = stringLikeEnd(text, k);
      else if (c === APOSTROPHE) k = charLikeEnd(text, k);
      else k = at(text, k + 1) === QUOTE ? verbatimLikeEnd(text, k) : k + 1;
    } else {
      k++;
      continue;
    }
    if (k < 0) return -1;
  }
}

const roundEnd = (text: string, p: number) =>
  at(text, p) === LPAREN ? bracketEnd(text, p, ROUND, ROUND.depth) : -1;
const curlyEnd = (text: string, p: number) =>
  at(text, p) === LBRACE ? bracketEnd(text, p, CURLY, CURLY.depth) : -1;

// ----------------------------------------------------------------------------------- inline C#

/** `(?![?!\.(\[]|<(?!\/))` at `e`. */
function inlineEndOk(text: string, e: number): boolean {
  const c = at(text, e);
  if (c === QUESTION || c === EXCLAMATION || c === DOT || c === LPAREN || c === LBRACKET)
    return false;
  return !(c === LT && at(text, e + 1) !== SLASH);
}

/**
 * `@(?:await\b\s*)?(?:(?!await\b)\w+\b|ROUND)(?:[?!]?\.\w+\b|(?:ANGLE)?ROUND|SQUARE)*
 * (?![?!\.(\[]|<(?!\/))` at `a` (the `@`): its ends in the order the regex tries them (the most
 * segments first, giving back one at a time until the lookahead holds). Every segment after the
 * first starts with a character the lookahead refuses, except a `<…>(…)` that starts with `</`.
 */
function inlineCsEnds(text: string, a: number): number[] {
  let p = a + 1;
  if (wordThen(text, p, "await")) p = skipSpace(text, p + 5);
  const c = at(text, p);
  let e: number;
  if (c >= 0 && isWord(c)) {
    if (wordThen(text, p, "await")) return [];
    e = wordEnd(text, p);
  } else if (c === LPAREN) {
    e = roundEnd(text, p);
    if (e < 0) return [];
  } else return [];
  const ends = [e];
  for (;;) {
    let k = e;
    let d = at(text, k);
    if (d === QUESTION || d === EXCLAMATION) d = at(text, ++k);
    if (d === DOT) {
      if (!isWord(at(text, k + 1))) break;
      e = wordEnd(text, k + 1);
    } else if (k !== e) {
      break;
    } else if (d === LPAREN) {
      e = roundEnd(text, k);
    } else if (d === LBRACKET) {
      e = bracketEnd(text, k, SQUARE, SQUARE.depth);
    } else if (d === LT) {
      const g = bracketEnd(text, k, ANGLE, ANGLE.depth);
      e = g < 0 ? -1 : roundEnd(text, g);
    } else break;
    if (e < 0) break;
    ends.push(e);
  }
  const valid: number[] = [];
  for (let i = ends.length - 1; i >= 0; i--) if (inlineEndOk(text, ends[i]!)) valid.push(ends[i]!);
  return valid;
}

/** The first end of inline C# at `a`, or -1. */
function inlineCsEnd(text: string, a: number): number {
  return inlineCsEnds(text, a)[0] ?? -1;
}

// ------------------------------------------------------------------------------ tag attributes

/** `[^\s>\/=]`: a character of an attribute name. */
function isNameChar(c: number): boolean {
  return c >= 0 && !isSpace(c) && c !== GT && c !== SLASH && c !== EQUALS;
}

/** `[^"'@]*` from `i`: the next quote or `@` (or the end). */
function plainRun(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c === QUOTE || c === APOSTROPHE || c === AT) return i;
    i++;
  }
  return i;
}

/** `@(?![\w()])|INLINE_CS` at `a` (an `@`): its ends in order. */
function tagInlineCsEnds(text: string, a: number): number[] {
  const c = at(text, a + 1);
  if (!(c >= 0 && (isWord(c) || c === LPAREN || c === RPAREN))) return [a + 1];
  return inlineCsEnds(text, a);
}

/**
 * `["'][^"'@]*(?:(?:TAG_INLINE_CS)[^"'@]*)+["']` at `q`: its ends in the order the regex finds
 * them (depth first through the ends of each inline C#), or only the first with `first`. The
 * quotes need not be alike. After each run a quote closes (no further inline C# can start
 * there) or an `@` starts the next inline C#.
 */
function quotedCsEnds(text: string, q: number, first: boolean): number[] {
  const start = plainRun(text, q + 1);
  if (at(text, start) !== AT) return [];
  const out: number[] = [];
  const stack = [start];
  const seen = new Set<number>();
  while (stack.length) {
    const p = stack.pop()!;
    if (seen.has(p)) continue;
    seen.add(p);
    const c = at(text, p);
    if (c === QUOTE || c === APOSTROPHE) {
      out.push(p + 1);
      if (first) return out;
      continue;
    }
    if (c !== AT) continue;
    const ends = tagInlineCsEnds(text, p);
    for (let i = ends.length - 1; i >= 0; i--) stack.push(plainRun(text, ends[i]!));
  }
  return out;
}

/** `"[^"@]*"` (or with `'`) at `q`: the end, or -1. */
function plainQuotedEnd(text: string, q: number): number {
  const quote = text[q]!;
  const close = nextOccurrence(text, quote, q + 1);
  if (close < 0) return -1;
  const atSign = nextOccurrence(text, "@", q + 1);
  return atSign >= 0 && atSign < close ? -1 : close + 1;
}

/**
 * `"[^"@]*"|'[^'@]*'|[^\s'"@>=]+(?=[\s>])|["'][^"'@]*(?:(?:TAG_INLINE_CS)[^"'@]*)+["']` at `v`:
 * its ends in order. A plain quoted value and a value with inline C# exclude each other (the
 * latter needs an `@` before the first quote).
 */
function valueEnds(text: string, v: number, first: boolean): number[] {
  const c = at(text, v);
  if (c === QUOTE || c === APOSTROPHE) {
    const e = plainQuotedEnd(text, v);
    return e >= 0 ? [e] : quotedCsEnds(text, v, first);
  }
  let e = v;
  while (e < text.length) {
    const d = text.charCodeAt(e);
    if (isSpace(d) || d === APOSTROPHE || d === QUOTE || d === AT || d === GT || d === EQUALS)
      break;
    e++;
  }
  if (e === v || e >= text.length) return [];
  const d = text.charCodeAt(e);
  return isSpace(d) || d === GT ? [e] : [];
}

/** The first end of `=\s*VALUE`'s value at `v`, or -1. */
function valueEnd(text: string, v: number): number {
  return valueEnds(text, v, true)[0] ?? -1;
}

/**
 * The next states of the attribute loop `(?:\s*NAME(?:\s*=\s*VALUE|(?=[\s/>])))+` after one
 * attribute from `q`, in order, or null where no attribute starts (the loop can only end there).
 * A name is as long as it can be (a shorter one is followed by a name character, which neither
 * branch accepts). Where `\s*=` follows the name, the second branch leads nowhere: the loop
 * can't go on at `=` and `\s*\/?>` doesn't match there.
 */
function attributeSteps(text: string, q: number, first: boolean): number[] | null {
  const s = skipSpace(text, q);
  let n = s;
  while (n < text.length && isNameChar(text.charCodeAt(n))) n++;
  if (n === s) return null;
  const eq = skipSpace(text, n);
  if (at(text, eq) === EQUALS) return valueEnds(text, skipSpace(text, eq + 1), first);
  const c = at(text, n);
  return c >= 0 && (isSpace(c) || c === SLASH || c === GT) ? [n] : [];
}

/** `\s*\/?>` (self-closing allowed) or `\s*>` at `q`: the end, or -1. */
function tailEnd(text: string, q: number, selfClosing: boolean): number {
  const f = skipSpace(text, q);
  if (selfClosing && at(text, f) === SLASH && at(text, f + 1) === GT) return f + 2;
  return at(text, f) === GT ? f + 1 : -1;
}

/**
 * The first end of `(?:\s(?:\s*NAME(?:\s*=\s*VALUE|(?=[\s/>])))+)?` + the tail at `p` (after a
 * tag's name), or -1. Where the attributes from a state end doesn't depend on the tag they
 * belong to: memoized (an attribute name can hold `<`, so without a `>` each `<` would scan
 * the rest of the text).
 */
function attributesFirstEnd(text: string, p: number, selfClosing: boolean): number {
  if (isSpace(at(text, p)) && attributeSteps(text, p + 1, true) !== null) {
    const e = loopFirstEnd(text, p + 1, selfClosing);
    if (e >= 0) return e;
  }
  return tailEnd(text, p, selfClosing);
}

function loopFirstEnd(text: string, q: number, selfClosing: boolean): number {
  return memoized(memo(text, selfClosing ? "cshtml-attrs" : "cshtml-start-attrs"), q, (k) => {
    const steps = attributeSteps(text, k, false);
    if (steps === null) return { done: tailEnd(text, k, selfClosing) };
    if (steps.length === 1) return steps[0]!;
    for (const s of steps) {
      const e = loopFirstEnd(text, s, selfClosing);
      if (e >= 0) return { done: e };
    }
    return { done: -1 };
  });
}

/** Every end of the attributes + the tail at `p`, in the order the regex tries them. */
function attributesEnds(text: string, p: number, selfClosing: boolean): number[] {
  const out: number[] = [];
  const add = (e: number) => {
    if (e >= 0 && !out.includes(e)) out.push(e);
  };
  // the first end is memoized: without one (no `>` after the attributes, which can hold `<`),
  // there are none, and each `<` of a region would scan the rest of the text
  if (
    isSpace(at(text, p)) &&
    attributeSteps(text, p + 1, false) !== null &&
    loopFirstEnd(text, p + 1, selfClosing) >= 0
  ) {
    // depth first over the loop's states (each reached again gives the same ends)
    const stack = [p + 1];
    const seen = new Set<number>();
    while (stack.length) {
      const k = stack.pop()!;
      if (seen.has(k)) continue;
      seen.add(k);
      const steps = attributeSteps(text, k, false);
      if (steps === null) add(tailEnd(text, k, selfClosing));
      else for (let i = steps.length - 1; i >= 0; i--) stack.push(steps[i]!);
    }
  }
  add(tailEnd(text, p, selfClosing));
  return out;
}

/** `(?!\d)[^\s>\/=$<%]+` at `k`: its end (as long as it can be), or -1. */
function tagNameEnd(text: string, k: number): number {
  const c = at(text, k);
  if (c >= 0x30 && c <= 0x39) return -1;
  let e = k;
  while (e < text.length) {
    const d = text.charCodeAt(e);
    if (
      isSpace(d) ||
      d === GT ||
      d === SLASH ||
      d === EQUALS ||
      d === 0x24 ||
      d === LT ||
      d === 0x25
    )
      break;
    e++;
  }
  return e === k ? -1 : e;
}

/** `TAG_CONTENT` (name, attributes, `\s*\/?>`) at `k`: the first end, or -1. */
function tagContentEnd(text: string, k: number): number {
  const n = tagNameEnd(text, k);
  return n < 0 ? -1 : attributesFirstEnd(text, n, true);
}

/** `<\/?TAG_CONTENT` at `s` (a `<`): the end, or -1. */
function tagEnd(text: string, s: number): number {
  return tagContentEnd(text, at(text, s + 1) === SLASH ? s + 2 : s + 1);
}

// ---------------------------------------------------------------------------------- HTML region

/** The deepest nesting of same-name elements in a region (`nested(…, 2)`). */
const REGION_DEPTH = 4;

/** `<\/NAME\s*>` at `p`: the end, or -1. */
function closingEnd(text: string, p: number, name: string): number {
  if (at(text, p + 1) !== SLASH || !text.startsWith(name, p + 2)) return -1;
  const f = skipSpace(text, p + 2 + name.length);
  return at(text, f) === GT ? f + 1 : -1;
}

/**
 * The states of regions of the element `name` known to fail. Whether a state fails depends on
 * the text, the name and the state only, so they are kept for every region of that name in the
 * text: each `<` starts a region, and without a closing tag each would search the rest of the
 * text (Prism takes exponential time on `<a:>` repeated: `a:\b` doesn't hold before `>`, so
 * each tag is both another tag and a nested element).
 */
function regionFailures(
  text: string,
  name: string,
): { has(k: number): boolean; add(k: number): void } {
  const m = memo(text, `cshtml-region ${name}`)();
  if (!m) return new Set<number>();
  return { has: (k) => m.has(k), add: (k) => void m.set(k, 1) };
}

/**
 * The region after a start tag `<NAME…>` ending at each of `starts`:
 * `(?:[^<]|<\/?(?!NAME\b)TAG_CONTENT|NESTED)*<\/NAME\s*>`, where NESTED is a `<NAME…>` element
 * of the same form (four levels). A depth-first search over (position, level) states in the
 * regex's order: another tag (each of its ends), a nested element, then the closing tag (which
 * ends the region at level 0, a nested element otherwise). A state searched once without
 * success fails every time. The end, or -1.
 */
function regionEnd(text: string, name: string, starts: number[]): number {
  interface Frame {
    p: number;
    level: number;
    /** The next states to try, last first; filled on the frame's first visit. */
    next?: Array<[number, number]>;
  }
  const failed = regionFailures(text, name);
  const key = (p: number, level: number) => p * 8 + level;
  const stack: Frame[] = [];
  for (let i = starts.length - 1; i >= 0; i--) stack.push({ p: starts[i]!, level: 0 });
  const nameEnd = name.length;
  while (stack.length) {
    const f = stack[stack.length - 1]!;
    if (!f.next) {
      // the `[^<]` run: one way through it, and the closing tag needs a `<`
      const lt = nextOccurrence(text, "<", f.p);
      if (lt < 0 || failed.has(key(lt, f.level))) {
        stack.pop();
        failed.add(key(f.p, f.level));
        continue;
      }
      f.p = lt;
      const options: Array<[number, number]> = [];
      // another tag: `<\/?(?!NAME\b)TAG_CONTENT`
      const k = at(text, lt + 1) === SLASH ? lt + 2 : lt + 1;
      if (!(text.startsWith(name, k) && isBoundary(text, k + nameEnd))) {
        const n = tagNameEnd(text, k);
        if (n >= 0) for (const e of attributesEnds(text, n, true)) options.push([e, f.level]);
      }
      // a nested element: `<NAME TAG_ATTRS\s*>`
      if (f.level < REGION_DEPTH && text.startsWith(name, lt + 1)) {
        for (const e of attributesEnds(text, lt + 1 + nameEnd, false))
          options.push([e, f.level + 1]);
      }
      // the closing tag
      const close = closingEnd(text, lt, name);
      if (close >= 0) {
        if (f.level === 0) options.push([close, -1]);
        else options.push([close, f.level - 1]);
      }
      f.next = options.reverse();
    }
    const option = f.next.pop();
    if (!option) {
      stack.pop();
      failed.add(key(f.p, f.level));
      continue;
    }
    const [p, level] = option;
    if (level < 0) return p;
    if (!failed.has(key(p, level))) stack.push({ p, level });
  }
  return -1;
}

/** `[a-zA-Z][\w:]*` at `k`: the end, or -1. */
function regionNameEnd(text: string, k: number): number {
  const c = at(text, k);
  if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a))) return -1;
  let e = k + 1;
  while (e < text.length && (isWord(text.charCodeAt(e)) || text.charCodeAt(e) === 0x3a)) e++;
  return e;
}

/** `<([a-zA-Z][\w:]*)TAG_ATTRS\s*>REGION<\/\1\s*>|<TAG_CONTENT` at `s` (a `<`): the end, or -1. */
function htmlBodyEnd(text: string, s: number): number {
  const n = regionNameEnd(text, s + 1);
  if (n >= 0) {
    const starts = attributesEnds(text, n, false);
    if (starts.length) {
      const e = regionEnd(text, text.slice(s + 1, n), starts);
      if (e >= 0) return e;
    }
  }
  return tagContentEnd(text, s + 1);
}

/** `\B@?(?:REGION|<TAG_CONTENT)` (greedy) */
const html: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
    const end = htmlBodyEnd(text, s);
    if (end < 0) continue;
    const start =
      s - 1 >= from && text.charCodeAt(s - 1) === AT && !(s >= 2 && isWord(text.charCodeAt(s - 2)))
        ? s - 1
        : s;
    return { index: start, length: end - start };
  }
  return null;
};

// ----------------------------------------------------------------------------- Razor patterns

/**
 * `(^|[^@])@` + `core`: an `@` at `from` or later whose lookbehind (the start of the text, or a
 * character other than `@`) starts at `from` or later. `core` gives the end, or -1.
 */
function afterAt(core: (text: string, a: number) => number): Matcher {
  return (text, from) => {
    for (let a = nextOccurrence(text, "@", from); a >= 0; a = nextOccurrence(text, "@", a + 1)) {
      if (a === 0 ? from !== 0 : a - 1 < from || text.charCodeAt(a - 1) === AT) continue;
      const end = core(text, a);
      if (end >= 0) return { index: a, length: end - a };
    }
    return null;
  };
}

/** `@\*[\s\S]*?\*@` (greedy) */
const razorComment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "@*", from);
  if (s < 0) return null;
  // a later `@*` has no `*@` after it either
  const close = nextOccurrence(text, "*@", s + 2);
  return close < 0 ? null : { index: s, length: close + 2 - s };
};

/** `\s*` then `word` at `i`: the end, or -1. */
function spacedWord(text: string, i: number, word: string): number {
  const k = skipSpace(text, i);
  return text.startsWith(word, k) ? k + word.length : -1;
}

/** `\s*` then a bracket at `i`: its end, or -1. */
function spaced(end: (text: string, p: number) => number, text: string, i: number): number {
  return i < 0 ? -1 : end(text, skipSpace(text, i));
}

/**
 * The Razor blocks after the `@` at `a`: `{…}`, `code{…}`/`functions{…}`, `for (…) {…}` (and
 * `foreach`, `lock`, `switch`, `using`, `while`), `do {…} while (…);`, `try {…} catch (…) {…}
 * finally {…}`, `if (…) {…} else if (…) {…} else {…}`, `helper Name(…) {…}`. The end, or -1.
 */
function blockEnd(text: string, a: number): number {
  const p = a + 1;
  const c = at(text, p);
  if (c === LBRACE) return curlyEnd(text, p);
  for (const w of ["code", "functions"])
    if (text.startsWith(w, p)) return spaced(curlyEnd, text, p + w.length);
  for (const w of ["for", "foreach", "lock", "switch", "using", "while"]) {
    if (!text.startsWith(w, p)) continue;
    const e = spaced(curlyEnd, text, spaced(roundEnd, text, p + w.length));
    if (e >= 0) return e;
  }
  if (text.startsWith("do", p)) {
    let e = spaced(curlyEnd, text, p + 2);
    e = e < 0 ? -1 : spacedWord(text, e, "while");
    e = spaced(roundEnd, text, e);
    if (e < 0) return -1;
    const semi = skipSpace(text, e);
    return at(text, semi) === 0x3b ? semi + 1 : e;
  }
  if (text.startsWith("try", p)) {
    let e = spaced(curlyEnd, text, p + 3);
    e = e < 0 ? -1 : spacedWord(text, e, "catch");
    e = spaced(curlyEnd, text, spaced(roundEnd, text, e));
    e = e < 0 ? -1 : spacedWord(text, e, "finally");
    return spaced(curlyEnd, text, e);
  }
  if (text.startsWith("if", p)) {
    let e = spaced(curlyEnd, text, spaced(roundEnd, text, p + 2));
    if (e < 0) return -1;
    // `(?:\s*else(?:\s+if\s*ROUND)?\s*CURLY)*`
    for (;;) {
      const k = spacedWord(text, e, "else");
      if (k < 0) break;
      let next = -1;
      if (isSpace(at(text, k))) {
        const i = skipSpace(text, k);
        if (text.startsWith("if", i)) next = spaced(curlyEnd, text, spaced(roundEnd, text, i + 2));
      }
      if (next < 0) next = spaced(curlyEnd, text, k);
      if (next < 0) break;
      e = next;
    }
    return e;
  }
  if (text.startsWith("helper", p) && isSpace(at(text, p + 6))) {
    const k = skipSpace(text, p + 6);
    if (!isWord(at(text, k))) return -1;
    return spaced(curlyEnd, text, spaced(roundEnd, text, wordEnd(text, k)));
  }
  return -1;
}

const DIRECTIVES = [
  "addTagHelper",
  "attribute",
  "implements",
  "inherits",
  "inject",
  "layout",
  "model",
  "namespace",
  "page",
  "preservewhitespace",
  "removeTagHelper",
  "section",
  "tagHelperPrefix",
  "using",
];

/**
 * `^([ \t]*)@(?:addTagHelper|…|using)(?=\s).*` (m flag, greedy): a directive at the start of a
 * line, after spaces and tabs (the lookbehind, which starts at `from` or later).
 */
const directive: Matcher = (text, from) => {
  for (let a = nextOccurrence(text, "@", from); a >= 0; a = nextOccurrence(text, "@", a + 1)) {
    let b = a;
    while (b > from && (text.charCodeAt(b - 1) === 0x20 || text.charCodeAt(b - 1) === 0x09)) b--;
    if (b < from || !isLineStart(text, b)) continue;
    for (const w of DIRECTIVES) {
      if (text.startsWith(w, a + 1) && isSpace(at(text, a + 1 + w.length))) {
        return { index: a, length: nextLineEnd(text, a + 1 + w.length) - a };
      }
    }
  }
  return null;
};

/** `\S[\s\S]*` */
const rest: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++)
    if (!isSpace(text.charCodeAt(i))) return { index: i, length: text.length - i };
  return null;
};

/** `^@\w*`, `^@\w+`, `^@` */
function leadingAt(minWord: number, word: boolean): Matcher {
  return (text, from) => {
    if (from !== 0 || at(text, 0) !== AT) return null;
    const e = word ? wordEnd(text, 1) : 1;
    return e - 1 >= minWord ? { index: 0, length: e } : null;
  };
}

/** `=\s*VALUE` (in a tag) */
const attrValue: Matcher = (text, from) => {
  for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
    const e = valueEnd(text, skipSpace(text, s + 1));
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `<\/?TAG_CONTENT` (greedy) */
const tag: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    const end = tagEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// -------------------------------------------------------------------------------- the grammars

type Value = Grammar[string];

/** The grammars directly inside `grammar` (its patterns' insides and its `rest`). */
function children(grammar: Grammar): Grammar[] {
  const out: Grammar[] = [];
  for (const [type, value] of Object.entries(grammar)) {
    if (!value) continue;
    if (type === "rest") out.push(value as Grammar);
    else
      for (const p of (Array.isArray(value) ? value : [value]) as Pattern[])
        if (p.inside) out.push(p.inside);
  }
  return out;
}

/**
 * `root` copied as Prism's `extend` copies it, into `target`: every grammar from which `root` can
 * be reached is copied (with `root` itself mapped to `target`); the others are kept (the suite
 * checks Prism's copies of those are alike). As in n4js.ts.
 */
function extend(root: Grammar, target: Grammar): Grammar {
  const parents = new Map<Grammar, Grammar[]>();
  const stack = [root];
  const seen = new Set<Grammar>([root]);
  while (stack.length) {
    const g = stack.pop()!;
    for (const c of children(g)) {
      if (!parents.has(c)) parents.set(c, []);
      parents.get(c)!.push(g);
      if (!seen.has(c)) {
        seen.add(c);
        stack.push(c);
      }
    }
  }
  const copies = new Map<Grammar, Grammar>([[root, target]]);
  const work = [root];
  while (work.length) {
    for (const p of parents.get(work.pop()!) ?? []) {
      if (!copies.has(p)) {
        copies.set(p, {});
        work.push(p);
      }
    }
  }
  const map = (g: Grammar): Grammar => copies.get(g) ?? g;
  const pattern = (p: Pattern): Pattern =>
    p.inside && copies.has(p.inside) ? { ...p, inside: map(p.inside) } : p;
  for (const [original, copy] of copies) {
    for (const [type, value] of Object.entries(original)) {
      let v: Value = value;
      if (value && type === "rest") v = map(value as Grammar);
      else if (Array.isArray(value)) v = value.map(pattern);
      else if (value) v = pattern(value as Pattern);
      copy[type] = v;
    }
  }
  return target;
}

export const cshtml: Grammar = {};

/** C# as it was when cshtml loaded: before xml-doc added `doc-comment`. */
const csharpCopy = extend(csharp, {});
delete csharpCopy["doc-comment"];

/** C# + HTML: the copy with `html` (CSHTML) before `string`. Its insides keep the copy. */
const csharpWithHtml: Grammar = {};
for (const [type, value] of Object.entries(csharpCopy)) {
  if (type === "string") csharpWithHtml.html = { match: html, greedy: true, inside: cshtml };
  csharpWithHtml[type] = value;
}

const cs: Pattern = { match: rest, alias: "language-csharp", inside: csharpWithHtml };

const value: Pattern = {
  match: afterAt(inlineCsEnd),
  greedy: true,
  alias: "variable",
  inside: { keyword: { match: leadingAt(0, false) }, csharp: cs },
};

const markupTag = markup.tag as Pattern;
const markupTagInside = markupTag.inside!;
const markupAttrValue = markupTagInside["attr-value"] as Pattern;

const tagInside: Grammar = {
  tag: markupTagInside.tag,
  "special-attr": markupTagInside["special-attr"],
  "attr-value": {
    match: attrValue,
    inside: {
      value,
      punctuation: markupAttrValue.inside!.punctuation,
      entity: markupAttrValue.inside!.entity,
    },
  },
  punctuation: markupTagInside.punctuation,
  "attr-name": markupTagInside["attr-name"],
};

Object.assign(cshtml, {
  comment: markup.comment,
  "razor-comment": { match: razorComment, greedy: true, alias: "comment" },
  block: {
    match: afterAt(blockEnd),
    greedy: true,
    inside: { keyword: { match: leadingAt(0, true) }, csharp: cs },
  },
  directive: {
    match: directive,
    greedy: true,
    inside: { keyword: { match: leadingAt(1, true) }, csharp: cs },
  },
  value,
  "delegate-operator": {
    match: afterAt((text, a) => (at(text, a + 1) === LT ? a + 1 : -1)),
    alias: "operator",
  },
  prolog: markup.prolog,
  doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(cshtml) },
  style: markup.style,
  script: markup.script,
  cdata: markup.cdata,
  tag: { match: tag, greedy: true, inside: tagInside },
  entity: markup.entity,
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "cshtml", grammar: cshtml };
