// Latte as Obsidian has it: prism-latte.js (no other component changes it). The grammar runs on a
// Latte tag (`{…}`): a comment, the tag's name, its delimiters and PHP. Under its id the
// markup-templating hooks apply: each tag the hook's `lattePattern` finds becomes a placeholder,
// the code is tokenized as markup (prism-latte.js's own copy of it, with `n-attr` in tags: see
// `markupLatte`), and each tag is put back as a `latte` token of its own (see
// markup-templating.ts). Prism knows Latte by its id only. Token types in Prism's order
// (`scripts/dump-grammar.ts latte 3`); none is greedy.
import { at, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { memoized, nextOccurrence, type MemoHandle } from "../core/textindex";
import { tokenize } from "../core/tokenize";
import type { LanguageDefinition } from "./definition";
import { buildPlaceholders, tokenizePlaceholders } from "./markup-templating";
import { doctypeInside, markup } from "./markup";
import { php } from "./php";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const STAR = 0x2a;
const MINUS = 0x2d;
const SLASH = 0x2f;
const EQUALS = 0x3d;
const BACKSLASH = 0x5c;
const UNDERSCORE = 0x5f;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/** `[a-z]` with the `i` flag (no `u`: ASCII letters only, `ſ` and the Kelvin sign aren't). */
function isLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** `^\{\*[\s\S]*`: a tag that starts with `{*`, whole. */
const comment: Matcher = (text, from) =>
  from === 0 && text.startsWith("{*") ? { index: 0, length: text.length } : null;

/**
 * `(^\{(?:\/(?=[a-z]))?)(?:[=_]|[a-z]\w*\b(?!\())` (`i`, lookbehind): after `{`, or `{/` when a
 * letter follows, a `=` or `_`, else the whole name unless a `(` follows it (a shorter name has
 * a word character next: no `\b`). Without the `/` (the optional group given back) a `/` is
 * next, which neither alternative takes.
 */
const latteTag: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== OPEN_BRACE) return null;
  const k = at(text, 1) === SLASH && isLetter(at(text, 2)) ? 2 : 1;
  const c = at(text, k);
  if (c === EQUALS || c === UNDERSCORE) return { index: k, length: 1 };
  if (!isLetter(c)) return null;
  let e = k + 1;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return at(text, e) === 0x28 ? null : { index: k, length: e - k };
};

/** `^\{\/?|\}$` (no `m`): `{` or `{/` at the start of the text, else `}` as its last character. */
const delimiter: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === OPEN_BRACE) {
    return { index: 0, length: at(text, 1) === SLASH ? 2 : 1 };
  }
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE_BRACE ? { index: last, length: 1 } : null;
};

/**
 * `\S(?:[\s\S]*\S)?`: from the first non-space at `from` or later to the last non-space of the
 * text (the group takes everything and gives back the trailing spaces).
 */
const trimmed: Matcher = (text, from) => {
  let p = from;
  while (p < text.length && isSpace(text.charCodeAt(p))) p++;
  if (p >= text.length) return null;
  let e = text.length;
  while (isSpace(text.charCodeAt(e - 1))) e--;
  return { index: p, length: e - p };
};

export const latte: Grammar = {
  comment: { match: comment },
  "latte-tag": { match: latteTag, alias: "important" },
  delimiter: { match: delimiter, alias: "punctuation" },
  php: { match: trimmed, alias: "language-php", inside: php },
};

// ------------------------------------------------------------------------------------- markup

/**
 * `Prism.languages.php` as prism-latte.js found it: before prism-php-extras.js (loaded after
 * Latte) put `this`, `global` and `scope` into a new PHP grammar. Its patterns are PHP's (the
 * extras' insertBefore copies them; its references to PHP were updated to the new grammar).
 */
const phpBeforeExtras: Grammar = Object.fromEntries(
  Object.entries(php).filter(([type]) => type !== "this" && type !== "global" && type !== "scope"),
);

/** `[\w-]` */
const isNameChar = (c: number) => isWord(c) || c === MINUS;

/** The end of the `"[^"]*"` or `'[^']*'` that starts at `i`, or -1. */
function quotedEnd(text: string, i: number): number {
  const q = at(text, i);
  if (q !== QUOTE && q !== APOSTROPHE) return -1;
  const close = nextOccurrence(text, q === QUOTE ? '"' : "'", i + 1);
  return close < 0 ? -1 : close + 1;
}

/** `\s*` from `i`: its end. */
function spacesEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `n:[\w-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s'">=]+))?`: the first `n:` with a name after it,
 * the value if one follows. Giving name characters or spaces back leaves a name character or a
 * space next, which neither `=` nor a value takes: the value is there in full or not at all.
 */
const nAttr: Matcher = (text, from) => {
  for (let p = text.indexOf("n:", from); p >= 0; p = text.indexOf("n:", p + 1)) {
    let e = p + 2;
    while (e < text.length && isNameChar(text.charCodeAt(e))) e++;
    if (e === p + 2) continue;
    const s = spacesEnd(text, e);
    if (at(text, s) !== EQUALS) return { index: p, length: e - p };
    const k = spacesEnd(text, s + 1);
    let v = quotedEnd(text, k);
    if (v < 0) {
      v = k;
      for (; v < text.length; v++) {
        const c = text.charCodeAt(v);
        if (isSpace(c) || c === QUOTE || c === APOSTROPHE || c === 0x3e || c === EQUALS) break;
      }
      if (v === k) v = e;
    }
    return { index: p, length: v - p };
  }
  return null;
};

/** `^[^\s=]+` */
const nAttrName: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (e < text.length) {
    const c = text.charCodeAt(e);
    if (isSpace(c) || c === EQUALS) break;
    e++;
  }
  return e > 0 ? { index: 0, length: e } : null;
};

/** `=[\s\S]+`: the first `=` with a character after it, to the end. */
const nAttrValue: Matcher = (text, from) => {
  const p = text.indexOf("=", from);
  return p >= 0 && p + 1 < text.length ? { index: p, length: text.length - p } : null;
};

const markupTag = markup.tag as Pattern;
const markupTagInside = markupTag.inside!;
const markupAttrValue = markupTagInside["attr-value"] as Pattern;
const markupPunctuation = markupAttrValue.inside!.punctuation as Pattern[];

/**
 * prism-latte.js's markup: `Prism.languages.extend('markup', {})` (a copy of markup as it was
 * when Latte loaded: the same as markup's today), with `n-attr` inserted before `attr-value` in
 * the copy's tag. The copy's doctype has the copy inside it (`internal-subset`), so `n-attr`
 * applies there too.
 */
export const markupLatte: Grammar = {};
Object.assign(markupLatte, {
  ...markup,
  doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(markupLatte) },
  tag: {
    ...markupTag,
    inside: {
      tag: markupTagInside.tag,
      "special-attr": markupTagInside["special-attr"],
      "n-attr": {
        match: nAttr,
        inside: {
          "attr-name": { match: nAttrName, alias: "important" },
          "attr-value": {
            match: nAttrValue,
            inside: {
              // `^=` (markup's, without its `attr-equals` alias), `^(\s*)["']|["']$`
              // (lookbehind, markup's)
              punctuation: [{ match: markupPunctuation[0]!.match }, markupPunctuation[1]!],
              php: { match: trimmed, inside: phpBeforeExtras },
            },
          },
        },
      },
      "attr-value": markupAttrValue,
      punctuation: markupTagInside.punctuation,
      "attr-name": markupTagInside["attr-name"],
    },
  },
} satisfies Grammar);

// ---------------------------------------------------------------------------------- placeholders

/**
 * prism-latte.js's placeholder pattern, with `g` (see test/parity/latte.test.ts): a comment
 * `\{\*[\s\S]*?\*\}`, or `\{[^'"\s{}*]` and parts up to `\}`, each part a character but a
 * quote, `/` or brace, a `/` not before `*` or `/`, a quoted string (a backslash takes any
 * character, the same quote closes it) or a block comment.
 *
 * At each `{`: a comment to the first `*}` from two characters on (`{*}` is none, `{**}` is);
 * without one, `{*` has no match (`*` can't start a tag). Otherwise a character that isn't a
 * quote, a space or a brace, then parts up to a `}`. Each part is fixed by its first character
 * (a `/` before `*` opens a comment, before another `/` nothing takes it), a string or comment
 * has one end, and giving a part back leaves a part's first character next, never `}`: the
 * first way through is the only one. A `{`, `//`, an unclosed string or comment, or the end
 * means no tag at this `{`, and the search goes on from the next one.
 *
 * Where the parts from a position end doesn't depend on where the tag started, so long scans
 * are remembered (one matcher per code: the code is the same for every call).
 */
export function latteTags(): Matcher {
  const memos = new Map<string, Map<number, number>>();
  const handle =
    (name: string): MemoHandle =>
    () => {
      let m = memos.get(name);
      if (!m) memos.set(name, (m = new Map()));
      return m;
    };
  const partsHandle = handle("parts");
  const stringHandles: Record<number, MemoHandle> = {
    [QUOTE]: handle("double"),
    [APOSTROPHE]: handle("single"),
  };
  // the last search for each closing sequence: searches mostly move forward
  const searches = new Map<string, { from: number; at: number }>();
  const next = (code: string, needle: string, from: number) => {
    const last = searches.get(needle);
    if (last && from >= last.from && (last.at < 0 || from <= last.at)) return last.at;
    const found = code.indexOf(needle, from);
    searches.set(needle, { from, at: found });
    return found;
  };
  /** `(?:\\[\s\S]|(?!\1)[^\\])*\1` from `k`: after the closing quote, or -1. */
  const stringEnd = (code: string, k: number, quote: number) =>
    memoized(stringHandles[quote]!, k, (i) => {
      if (i >= code.length) return { done: -1 };
      const c = code.charCodeAt(i);
      if (c === quote) return { done: i + 1 };
      if (c === BACKSLASH) return i + 1 >= code.length ? { done: -1 } : i + 2;
      return i + 1;
    });
  /** The parts from `k` and the closing `}`: after it, or -1. */
  const partsEnd = (code: string, k: number) =>
    memoized(partsHandle, k, (i) => {
      if (i >= code.length) return { done: -1 };
      const c = code.charCodeAt(i);
      switch (c) {
        case CLOSE_BRACE:
          return { done: i + 1 };
        case OPEN_BRACE:
          return { done: -1 };
        case QUOTE:
        case APOSTROPHE: {
          const e = stringEnd(code, i + 1, c);
          return e < 0 ? { done: -1 } : e;
        }
        case SLASH: {
          const d = at(code, i + 1);
          if (d === SLASH) return { done: -1 };
          if (d !== STAR) return i + 1;
          const close = next(code, "*/", i + 2);
          return close < 0 ? { done: -1 } : close + 2;
        }
        default:
          return i + 1;
      }
    });
  return (code, from): Match | null => {
    for (let p = code.indexOf("{", from); p >= 0; p = code.indexOf("{", p + 1)) {
      const c = at(code, p + 1);
      if (c === STAR) {
        const close = next(code, "*}", p + 2);
        if (close >= 0) return { index: p, length: close + 2 - p };
        continue;
      }
      if (c < 0 || c === QUOTE || c === APOSTROPHE || c === OPEN_BRACE || c === CLOSE_BRACE)
        continue;
      if (isSpace(c)) continue;
      const e = partsEnd(code, p + 2);
      if (e >= 0) return { index: p, length: e - p };
    }
    return null;
  };
}

/**
 * Latte's tokens for a fence named `name`: under the id, prism-latte.js's hooks (placeholders,
 * its markup, placeholders back); otherwise the grammar on the whole code.
 */
function tokenizeLatte(text: string, name: string) {
  if (name !== "latte") return tokenize(text, latte);
  const { code, stack } = buildPlaceholders(text, "latte", latteTags());
  const tokens = tokenize(code, markupLatte);
  tokenizePlaceholders(tokens, "latte", stack, latte);
  return tokens;
}

export const definition: LanguageDefinition = {
  prism: "latte",
  grammar: latte,
  tokenize: tokenizeLatte,
};
