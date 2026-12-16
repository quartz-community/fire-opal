// Markup as Obsidian has it: prism-markup.js, with `style` (CSS) and `script` (JavaScript) added
// by prism-css.js and prism-javascript.js (addInlined), and the `style` and `on…` attributes
// (addAttribute). `html`, `mathml` and `svg` are this grammar; `xml` (and `ssml`, `atom`,
// `rss`) is a copy prism-markup.js makes before those are added: without them.
import { at, isDigit, isSpace, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { css } from "./css";
import { javascript } from "./javascript";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** The next `word` (lower case, ignoring ASCII case) at `from` or later, or -1. */
function nextI(text: string, word: string, from: number): number {
  const first = word[0]!;
  const upper = first.toUpperCase();
  for (let i = from; i < text.length; i++) {
    const a = text.indexOf(first, i);
    const b = upper === first ? -1 : text.indexOf(upper, i);
    const p = a < 0 ? b : b < 0 ? a : Math.min(a, b);
    if (p < 0) return -1;
    if (startsWithI(text, word, p)) return p;
    i = p;
  }
  return -1;
}

/** `"[^"]*"|'[^']*'` at `i` (no escapes): the end, or -1. */
function plainQuotedEnd(text: string, i: number): number {
  const q = text[i];
  if (q !== '"' && q !== "'") return -1;
  const close = nextOccurrence(text, q, i + 1);
  return close < 0 ? -1 : close + 1;
}

// ------------------------------------------------------------------- comment, prolog, cdata

/** `<!--(?:(?!<!--)[\s\S])*?-->`: no `<!--` before its `-->`. */
const comment: Matcher = (text, from) => {
  for (
    let s = nextOccurrence(text, "<!--", from);
    s >= 0;
    s = nextOccurrence(text, "<!--", s + 1)
  ) {
    const close = nextOccurrence(text, "-->", s + 4);
    if (close < 0) return null;
    const open = nextOccurrence(text, "<!--", s + 4);
    if (open < 0 || open > close) return { index: s, length: close + 3 - s };
  }
  return null;
};

/** `<\?[\s\S]+?\?>` */
const prolog: Matcher = (text, from) => {
  const s = text.indexOf("<?", from);
  if (s < 0) return null;
  // a later `<?` has no `?>` after it either
  const close = nextOccurrence(text, "?>", s + 3);
  return close < 0 ? null : { index: s, length: close + 2 - s };
};

/** `<!\[CDATA\[[\s\S]*?\]\]>` (i flag) */
const cdata: Matcher = (text, from) => {
  const s = nextI(text, "<![cdata[", from);
  if (s < 0) return null;
  const close = nextOccurrence(text, "]]>", s + 9);
  return close < 0 ? null : { index: s, length: close + 3 - s };
};

// ------------------------------------------------------------------------------------- doctype

/**
 * `<!DOCTYPE(?:[^>"'[\]]|"[^"]*"|'[^']*')+(?:\[(?:[^<"'\]]|"[^"]*"|'[^']*'|<(?!!--)|<!--(?:[^-]
 * |-(?!->))*-->)*\]\s*)?>` (i flag)
 */
const doctype: Matcher = (text, from) => {
  for (let s = nextI(text, "<!doctype", from); s >= 0; s = nextI(text, "<!doctype", s + 1)) {
    // where the body and the internal subset end doesn't depend on which doctype they belong
    // to: without a `>`, every `<!DOCTYPE` would scan the rest of the text
    const k = memoized(memo(text, "doctype-body"), s + 9, (k) => {
      if (k >= text.length) return { done: k };
      const c = text[k]!;
      if (c === '"' || c === "'") {
        const e = plainQuotedEnd(text, k);
        return e < 0 ? { done: k } : e;
      }
      return c === ">" || c === "[" || c === "]" ? { done: k } : k + 1;
    });
    if (k === s + 9) continue;
    if (is(text, k, "[")) {
      // the internal subset, then spaces
      const closed = memoized(memo(text, "doctype-subset"), k + 1, (j) => {
        if (j >= text.length) return { done: -1 };
        const c = text[j]!;
        if (c === "]") return { done: j + 1 };
        if (c === '"' || c === "'") {
          const e = plainQuotedEnd(text, j);
          return e < 0 ? { done: -1 } : e;
        }
        if (c === "<" && text.startsWith("<!--", j)) {
          const close = nextOccurrence(text, "-->", j + 4);
          return close < 0 ? { done: -1 } : close + 3;
        }
        return j + 1;
      });
      if (closed >= 0) {
        const g = skipSpace(text, closed);
        if (is(text, g, ">")) return { index: s, length: g + 1 - s };
      }
    }
    if (is(text, k, ">")) return { index: s, length: k + 1 - s };
  }
  return null;
};

export function doctypeInside(language: Grammar): Grammar {
  return {
    // `(^[^\[]*\[)[\s\S]+(?=\]>$)`
    "internal-subset": {
      match: (text, from) => {
        if (from !== 0) return null;
        const b = text.indexOf("[");
        if (b < 0 || !text.endsWith("]>") || text.length - 2 < b + 2) return null;
        return { index: b + 1, length: text.length - 2 - (b + 1) };
      },
      greedy: true,
      inside: language,
    },
    // `"[^"]*"|'[^']*'`
    string: {
      match: (text, from) => {
        for (let i = from; i < text.length; i++) {
          const e = plainQuotedEnd(text, i);
          if (e >= 0) return { index: i, length: e - i };
        }
        return null;
      },
      greedy: true,
    },
    // `^<!|>$|[[\]]`
    punctuation: {
      match: (text, from) => {
        for (let s = from; s < text.length; s++) {
          if (s === 0 && text.startsWith("<!")) return { index: 0, length: 2 };
          if (s === text.length - 1 && text[s] === ">") return { index: s, length: 1 };
          if (text[s] === "[" || text[s] === "]") return { index: s, length: 1 };
        }
        return null;
      },
    },
    // `^DOCTYPE` (i flag)
    "doctype-tag": {
      match: (text, from) =>
        from === 0 && startsWithI(text, "doctype", 0) ? { index: 0, length: 7 } : null,
    },
    // `[^\s<>'"]+`
    name: {
      match: (text, from) => {
        const ok = (c: number) =>
          !isSpace(c) && c !== 0x3c && c !== 0x3e && c !== 0x27 && c !== 0x22;
        for (let s = from; s < text.length; s++) {
          if (!ok(text.charCodeAt(s))) continue;
          let e = s + 1;
          while (e < text.length && ok(text.charCodeAt(e))) e++;
          return { index: s, length: e - s };
        }
        return null;
      },
    },
  };
}

// ------------------------------------------------------------------------------- style, script

/**
 * `(<TAG[^>]*>)(?:<!\[CDATA\[(?:[^\]]|\](?!\]>))*\]\]>|(?!<!\[CDATA\[)[\s\S])*?(?=<\/TAG>)`
 * (i flag): the content of a `<style>` or `<script>` element.
 */
function inlined(tag: string): Matcher {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  return (text, from) => {
    const m = memo(text, `inlined-${tag}`);
    for (let s = nextI(text, open, from); s >= 0; s = nextI(text, open, s + 1)) {
      const gt = text.indexOf(">", s + open.length);
      if (gt < 0) return null;
      const b = gt + 1;
      // the end from a position of the content doesn't depend on where it started
      const end = memoized(m, b, (k) => {
        if (k > text.length) return { done: -1 };
        if (startsWithI(text, close, k)) return { done: k };
        if (k === text.length) return { done: -1 };
        if (startsWithI(text, "<![cdata[", k)) {
          const e = text.indexOf("]]>", k + 9);
          return e < 0 ? { done: -1 } : e + 3;
        }
        return k + 1;
      });
      if (end >= 0) return { index: b, length: end - b };
    }
    return null;
  };
}

function inlinedInside(language: string, grammar: Grammar): Grammar {
  const name = `language-${language}`;
  return {
    "included-cdata": {
      // `<!\[CDATA\[[\s\S]*?\]\]>` (i flag)
      match: (text, from) => {
        const s = nextI(text, "<![cdata[", from);
        if (s < 0) return null;
        const e = text.indexOf("]]>", s + 9);
        return e < 0 ? null : { index: s, length: e + 3 - s };
      },
      inside: {
        // `(^<!\[CDATA\[)[\s\S]+?(?=\]\]>$)` (i flag)
        [name]: {
          match: (text, from) =>
            from === 0 &&
            startsWithI(text, "<![cdata[", 0) &&
            text.endsWith("]]>") &&
            text.length - 3 >= 10
              ? { index: 9, length: text.length - 3 - 9 }
              : null,
          inside: grammar,
        },
        // `^<!\[CDATA\[|\]\]>$` (i flag)
        cdata: {
          match: (text, from) => {
            if (from === 0 && startsWithI(text, "<![cdata[", 0)) return { index: 0, length: 9 };
            const s = text.length - 3;
            return s >= from && text.endsWith("]]>") ? { index: s, length: 3 } : null;
          },
        },
      },
    },
    // `[\s\S]+`
    [name]: {
      match: (text, from) =>
        from < text.length ? { index: from, length: text.length - from } : null,
      inside: grammar,
    },
  };
}

// ----------------------------------------------------------------------------------------- tag

/** `[^\s>\/=]` */
const isAttrNameChar = (c: number) => !isSpace(c) && c !== 0x3e && c !== 0x2f && c !== 0x3d;

/** `"[^"]*"|'[^']*'|[^\s'">=]+(?=[\s>])` at `i`: an attribute's value. The end, or -1. */
function attrValueEnd(text: string, i: number): number {
  const q = plainQuotedEnd(text, i);
  if (q >= 0) return q;
  const c = at(text, i);
  if (c === 0x22 || c === 0x27) return -1;
  let e = i;
  while (e < text.length) {
    const d = text.charCodeAt(e);
    if (isSpace(d) || d === 0x27 || d === 0x22 || d === 0x3e || d === 0x3d) break;
    e++;
  }
  if (e === i || e >= text.length) return -1;
  const next = text.charCodeAt(e);
  return isSpace(next) || next === 0x3e ? e : -1;
}

/**
 * `<\/?(?!\d)[^\s>\/=$<%]+(?:\s(?:\s*[^\s>\/=]+(?:\s*=\s*VALUE|(?=[\s/>])))+)?\s*\/?>` at `s`:
 * the end, or -1. Attribute names and values are as long as they can be; a shorter one is
 * followed by a character neither path accepts.
 */
function tagEnd(text: string, s: number): number {
  let k = s + 1;
  if (is(text, k, "/")) k++;
  if (isDigit(at(text, k))) return -1;
  const nameStart = k;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (
      isSpace(c) ||
      c === 0x3e ||
      c === 0x2f ||
      c === 0x3d ||
      c === 0x24 ||
      c === 0x3c ||
      c === 0x25
    )
      break;
    k++;
  }
  if (k === nameStart) return -1;
  if (k < text.length && isSpace(text.charCodeAt(k))) {
    // where the attributes from here end doesn't depend on which tag they belong to: an
    // attribute name can hold almost anything (`<` too), so without a `>` every `<` would scan
    // the rest of the text
    const p = k + 1;
    const end = memoized(memo(text, "attributes"), p, (a) => {
      const next = attributeEnd(text, a);
      return next < 0 ? { done: a } : next;
    });
    if (end > p) k = end;
  }
  const f = skipSpace(text, k);
  if (is(text, f, "/") && is(text, f + 1, ">")) return f + 2;
  return is(text, f, ">") ? f + 1 : -1;
}

/** One attribute (`\s*NAME(?:\s*=\s*VALUE|(?=[\s/>]))`) at `p`: its end, or -1. */
function attributeEnd(text: string, p: number): number {
  const a = skipSpace(text, p);
  let n = a;
  while (n < text.length && isAttrNameChar(text.charCodeAt(n))) n++;
  if (n === a) return -1;
  const eq = skipSpace(text, n);
  if (is(text, eq, "=")) {
    const end = attrValueEnd(text, skipSpace(text, eq + 1));
    if (end >= 0) return end;
  }
  const c = at(text, n);
  return c >= 0 && (isSpace(c) || c === 0x2f || c === 0x3e) ? n : -1;
}

const tag: Matcher = (text, from) => {
  for (let s = text.indexOf("<", from); s >= 0; s = text.indexOf("<", s + 1)) {
    const end = tagEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `^[^\s>\/:]+:` */
const namespace: Matcher = (text, from) => {
  if (from !== 0) return null;
  let k = 0;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (isSpace(c) || c === 0x3e || c === 0x2f || c === 0x3a) break;
    k++;
  }
  return k > 0 && is(text, k, ":") ? { index: 0, length: k + 1 } : null;
};

const namespaceInside: Grammar = { namespace: { match: namespace } };

/** `^=`, aliased `attr-equals` */
const attrEquals = {
  match: ((text, from) =>
    from === 0 && is(text, 0, "=") ? { index: 0, length: 1 } : null) as Matcher,
  alias: "attr-equals",
};

const EVENTS = [
  "abort",
  "blur",
  "change",
  "click",
  "compositionend",
  "compositionstart",
  "compositionupdate",
  "dblclick",
  "error",
  "focusin",
  "focusout",
  "focus",
  "keydown",
  "keyup",
  "load",
  "mousedown",
  "mouseenter",
  "mouseleave",
  "mousemove",
  "mouseout",
  "mouseover",
  "mouseup",
  "reset",
  "resize",
  "scroll",
  "select",
  "slotchange",
  "submit",
  "unload",
  "wheel",
].map((e) => `on${e}`);

/**
 * `(^|["'\s])(?:NAMES)\s*=\s*VALUE` (i flag): an attribute whose value is in another language.
 * A name has to be followed by `\s*=`, so at most one of them fits.
 */
function specialAttribute(names: readonly string[]): Matcher {
  // the names' first letters (lower case): most positions start none of them
  const firsts = new Set(names.map((n) => n.charCodeAt(0)));
  const core = (text: string, q: number): number => {
    if (!firsts.has(lower(at(text, q)))) return -1;
    for (const name of names) {
      if (!startsWithI(text, name, q)) continue;
      const eq = skipSpace(text, q + name.length);
      if (!is(text, eq, "=")) continue;
      return attrValueEnd(text, skipSpace(text, eq + 1));
    }
    return -1;
  };
  return (text, from) => {
    for (let s = from; s <= text.length; s++) {
      if (s === 0) {
        const end = core(text, 0);
        if (end >= 0) return { index: 0, length: end };
      }
      if (s >= text.length) break;
      const c = text.charCodeAt(s);
      if (c === 0x22 || c === 0x27 || isSpace(c)) {
        const end = core(text, s + 1);
        if (end >= 0) return { index: s + 1, length: end - s - 1 };
      }
    }
    return null;
  };
}

function specialAttributeInside(language: string, grammar: Grammar): Grammar {
  return {
    // `^[^\s=]+`
    "attr-name": {
      match: (text, from) => {
        if (from !== 0) return null;
        let k = 0;
        while (k < text.length && !isSpace(text.charCodeAt(k)) && text.charCodeAt(k) !== 0x3d) k++;
        return k > 0 ? { index: 0, length: k } : null;
      },
    },
    // `=[\s\S]+`
    "attr-value": {
      match: (text, from) => {
        const s = text.indexOf("=", from);
        return s < 0 || s + 1 >= text.length ? null : { index: s, length: text.length - s };
      },
      inside: {
        // `(^=\s*(["']|(?!["'])))\S[\s\S]*(?=\2$)`
        value: {
          match: (text, from) => {
            if (from !== 0 || !is(text, 0, "=")) return null;
            const k = skipSpace(text, 1);
            const c = text[k];
            const quote = c === '"' || c === "'" ? c : "";
            const start = k + quote.length;
            if (start >= text.length || isSpace(text.charCodeAt(start))) return null;
            if (!quote) return { index: start, length: text.length - start };
            const end = text.length - 1;
            return end > start && text[end] === quote
              ? { index: start, length: end - start }
              : null;
          },
          alias: [language, `language-${language}`],
          inside: grammar,
        },
        punctuation: [attrEquals, { match: oneOfQuotes }],
      },
    },
  };
}

/** `"|'` */
function oneOfQuotes(text: string, from: number): Match | null {
  for (let i = from; i < text.length; i++) {
    if (text[i] === '"' || text[i] === "'") return { index: i, length: 1 };
  }
  return null;
}

// ------------------------------------------------------------------------------------- entities

const isAlnum = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x7a);
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `&[\da-z]{1,8};` (i flag) */
const namedEntity: Matcher = (text, from) => {
  for (let s = text.indexOf("&", from); s >= 0; s = text.indexOf("&", s + 1)) {
    let e = s + 1;
    while (e < text.length && isAlnum(text.charCodeAt(e))) e++;
    const n = e - s - 1;
    if (n >= 1 && n <= 8 && is(text, e, ";")) return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `&#x?[\da-f]{1,8};` (i flag) */
const numericEntity: Matcher = (text, from) => {
  for (let s = text.indexOf("&#", from); s >= 0; s = text.indexOf("&#", s + 1)) {
    const tryAt = (d: number): number => {
      let e = d;
      while (e < text.length && isHex(text.charCodeAt(e))) e++;
      const n = e - d;
      return n >= 1 && n <= 8 && is(text, e, ";") ? e + 1 : -1;
    };
    const x = lower(at(text, s + 2)) === 0x78 ? tryAt(s + 3) : -1;
    const end = x >= 0 ? x : tryAt(s + 2);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

const entity = [{ match: namedEntity, alias: "named-entity" }, { match: numericEntity }];

// -------------------------------------------------------------------------------------- grammar

function tagInside(special: boolean): Grammar {
  return {
    tag: {
      // `^<\/?[^\s>\/]+`
      match: (text, from) => {
        if (from !== 0 || !is(text, 0, "<")) return null;
        let k = is(text, 1, "/") ? 2 : 1;
        const start = k;
        while (k < text.length) {
          const c = text.charCodeAt(k);
          if (isSpace(c) || c === 0x3e || c === 0x2f) break;
          k++;
        }
        return k > start ? { index: 0, length: k } : null;
      },
      inside: {
        // `^<\/?`
        punctuation: {
          match: (text, from) =>
            from === 0 && is(text, 0, "<") ? { index: 0, length: is(text, 1, "/") ? 2 : 1 } : null,
        },
        namespace: { match: namespace },
      },
    },
    ...(special
      ? {
          "special-attr": [
            { match: specialAttribute(["style"]), inside: specialAttributeInside("css", css) },
            {
              match: specialAttribute(EVENTS),
              inside: specialAttributeInside("javascript", javascript),
            },
          ],
        }
      : {}),
    "attr-value": {
      // `=\s*(?:"[^"]*"|'[^']*'|[^\s'">=]+)`
      match: (text, from) => {
        for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
          const k = skipSpace(text, s + 1);
          const q = plainQuotedEnd(text, k);
          if (q >= 0) return { index: s, length: q - s };
          let e = k;
          while (e < text.length) {
            const d = text.charCodeAt(e);
            if (isSpace(d) || d === 0x27 || d === 0x22 || d === 0x3e || d === 0x3d) break;
            e++;
          }
          if (e > k) return { index: s, length: e - s };
        }
        return null;
      },
      inside: {
        punctuation: [
          attrEquals,
          {
            // `^(\s*)["']|["']$`
            match: (text, from) => {
              if (from === 0) {
                const k = skipSpace(text, 0);
                if (text[k] === '"' || text[k] === "'") return { index: k, length: 1 };
              }
              const last = text.length - 1;
              return last >= from && (text[last] === '"' || text[last] === "'")
                ? { index: last, length: 1 }
                : null;
            },
          },
        ],
        entity,
      },
    },
    // `\/?>`
    punctuation: {
      match: (text, from) => {
        for (let s = from; s < text.length; s++) {
          if (text[s] === "/" && text[s + 1] === ">") return { index: s, length: 2 };
          if (text[s] === ">") return { index: s, length: 1 };
        }
        return null;
      },
    },
    // `[^\s>\/]+`
    "attr-name": {
      match: (text, from) => {
        const ok = (c: number) => !isSpace(c) && c !== 0x3e && c !== 0x2f;
        for (let s = from; s < text.length; s++) {
          if (!ok(text.charCodeAt(s))) continue;
          let e = s + 1;
          while (e < text.length && ok(text.charCodeAt(e))) e++;
          return { index: s, length: e - s };
        }
        return null;
      },
      inside: namespaceInside,
    },
  };
}

function createMarkup(full: boolean): Grammar {
  const grammar: Grammar = {};
  Object.assign(grammar, {
    comment: { match: comment, greedy: true },
    prolog: { match: prolog, greedy: true },
    doctype: { match: doctype, greedy: true, inside: doctypeInside(grammar) },
    ...(full
      ? {
          style: { match: inlined("style"), greedy: true, inside: inlinedInside("css", css) },
          script: {
            match: inlined("script"),
            greedy: true,
            inside: inlinedInside("javascript", javascript),
          },
        }
      : {}),
    cdata: { match: cdata, greedy: true },
    tag: { match: tag, greedy: true, inside: tagInside(full) },
    entity,
  } satisfies Grammar);
  return grammar;
}

/** markup, html, mathml, svg */
export const markup = createMarkup(true);
/** xml, ssml, atom, rss */
export const xml = createMarkup(false);
