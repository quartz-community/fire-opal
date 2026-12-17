// Liquid as Obsidian has it: prism-liquid.js (no other component changes it). Prism has no alias
// for it. Its hooks are markup-templating's: each `{% … %}`, `{{ … }}` or `{% comment %}…{%
// endcomment %}` becomes a placeholder, the code is tokenized as markup, and each tag is put back
// as a `liquid` token tokenized with this grammar (see markup-templating.ts). Between
// `{% raw %}` and `{% endraw %}` tags are left in the markup (the filter below). Token types in
// Prism's order; only `string` is greedy.
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";

const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const PERCENT = 0x25;
const HYPHEN = 0x2d;
const DOT = 0x2e;
const BAR = 0x7c;

/** `\{%\s*<word>\s*%\}` at `i`: the end, or -1. */
function tagEnd(text: string, i: number, word: string): number {
  if (text.charCodeAt(i) !== OPEN_BRACE || at(text, i + 1) !== PERCENT) return -1;
  // giving spaces back leaves a space next, never the word's first letter or `%`
  let k = skipSpace(text, i + 2);
  if (!text.startsWith(word, k)) return -1;
  k = skipSpace(text, k + word.length);
  return at(text, k) === PERCENT && at(text, k + 1) === CLOSE_BRACE ? k + 2 : -1;
}

/**
 * `(^\{%\s*comment\s*%\})[\s\S]+(?=\{%\s*endcomment\s*%\}$)` (lookbehind, no `m`): only from the
 * start of the text. The text must end with `{%\s*endcomment\s*%}`, and the `{%` of it is right
 * before the run of spaces before `endcomment` (it isn't a space): one place, which the greedy
 * body gives back to. The body takes at least one character.
 */
const comment: Matcher = (text, from) => {
  if (from !== 0) return null;
  const open = tagEnd(text, 0, "comment");
  if (open < 0) return null;
  const n = text.length;
  if (n < 2 || text.charCodeAt(n - 1) !== CLOSE_BRACE || text.charCodeAt(n - 2) !== PERCENT)
    return null;
  let k = n - 2;
  while (k > 0 && isSpace(text.charCodeAt(k - 1))) k--;
  k -= "endcomment".length;
  if (k < 0 || !text.startsWith("endcomment", k)) return null;
  while (k > 0 && isSpace(text.charCodeAt(k - 1))) k--;
  k -= 2;
  if (k < open + 1 || text.charCodeAt(k) !== OPEN_BRACE || text.charCodeAt(k + 1) !== PERCENT)
    return null;
  return { index: open, length: k - open };
};

/**
 * `^\{(?:\{\{|[%\{])-?|-?(?:\}\}|[%\}])\}$` (no `m`): `{{{`, `{%` or `{{` (and a `-`) at the start
 * of the text, else the leftmost closing delimiter that ends the text: `-}}}` four characters
 * before the end, `-%}`, `-}}` or `}}}` three before, `%}` or `}}` two before.
 */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && text.charCodeAt(0) === OPEN_BRACE) {
    const c = at(text, 1);
    let e = -1;
    if (c === OPEN_BRACE && at(text, 2) === OPEN_BRACE) e = 3;
    else if (c === PERCENT || c === OPEN_BRACE) e = 2;
    if (e > 0) return { index: 0, length: at(text, e) === HYPHEN ? e + 1 : e };
  }
  for (let i = Math.max(from, n - 4); i <= n - 2; i++) {
    const c = text.charCodeAt(i);
    let k = i;
    if (c === HYPHEN) {
      if (i === n - 4 && text.endsWith("}}}")) return { index: i, length: 4 };
      k = i + 1;
    }
    // `\}\}` or `[%\}]`, then `\}` and the end
    if (k === n - 3 && text.endsWith("}}}")) return { index: i, length: n - i };
    if (k === n - 2) {
      const d = text.charCodeAt(k);
      if ((d === PERCENT || d === CLOSE_BRACE) && text.charCodeAt(k + 1) === CLOSE_BRACE)
        return { index: i, length: n - i };
    }
  }
  return null;
};

/**
 * `"[^"]*"|'[^']*'` (greedy): the first quote with another of its kind after it. A quote with
 * none after it is the last of its kind, so only the other kind can still match.
 */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const close = nextOccurrence(text, '"', d + 1);
      if (close >= 0) return { index: d, length: close + 1 - d };
      d = -1;
    } else {
      const close = nextOccurrence(text, "'", s + 1);
      if (close >= 0) return { index: s, length: close + 1 - s };
      s = -1;
    }
  }
  return null;
};

const KEYWORDS = [
  "as",
  "assign",
  "break",
  ...["", "end"].flatMap((p) =>
    [
      "capture",
      "case",
      "comment",
      "for",
      "form",
      "if",
      "paginate",
      "raw",
      "style",
      "tablerow",
      "unless",
    ].map((w) => p + w),
  ),
  "continue",
  "cycle",
  "decrement",
  "echo",
  "else",
  "elsif",
  "in",
  "include",
  "increment",
  "limit",
  "liquid",
  "offset",
  "range",
  "render",
  "reversed",
  "section",
  "when",
  "with",
];

const OBJECTS = [
  "address",
  "all_country_option_tags",
  "article",
  "block",
  "blog",
  "cart",
  "checkout",
  "collection",
  "color",
  "country",
  "country_option_tags",
  "currency",
  "current_page",
  "current_tags",
  "customer",
  "customer_address",
  "date",
  "discount_allocation",
  "discount_application",
  "external_video",
  "filter",
  "filter_value",
  "font",
  "forloop",
  "fulfillment",
  "generic_file",
  "gift_card",
  "group",
  "handle",
  "image",
  "line_item",
  "link",
  "linklist",
  "localization",
  "location",
  "measurement",
  "media",
  "metafield",
  "model",
  "model_source",
  "order",
  "page",
  "page_description",
  "page_image",
  "page_title",
  "part",
  "policy",
  "product",
  "product_option",
  "recommendations",
  "request",
  "robots",
  "routes",
  "rule",
  "script",
  "search",
  "selling_plan",
  "selling_plan_allocation",
  "selling_plan_group",
  "shipping_method",
  "shop",
  "shop_locale",
  "sitemap",
  "store_availability",
  "tax_line",
  "template",
  "theme",
  "transaction",
  "unit_price_measurement",
  "user_agent",
  "variant",
  "video",
  "video_source",
];

/**
 * `(\|\s*)\w+` (lookbehind): after a `|` and its spaces, a word run. Giving spaces back leaves a
 * space next, never a word character, so a `|` followed by spaces and no word matches nothing.
 */
const filter: Matcher = (text, from) => {
  const n = text.length;
  for (let p = text.indexOf("|", from); p >= 0; p = text.indexOf("|", p + 1)) {
    const s = skipSpace(text, p + 1);
    if (s < n && isWord(text.charCodeAt(s))) {
      let e = s + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      return { index: s, length: e - s };
    }
  }
  return null;
};

/**
 * `(\.\s*)(?:first|last|size)` (lookbehind, no `\b`): after a `.` and its spaces, one of the three
 * words, even as the start of a longer word (`.firstname`).
 */
const arrayFunction: Matcher = (text, from) => {
  for (let p = text.indexOf(".", from); p >= 0; p = text.indexOf(".", p + 1)) {
    const s = skipSpace(text, p + 1);
    for (const w of ["first", "last", "size"]) {
      if (text.startsWith(w, s)) return { index: s, length: w.length };
    }
  }
  return null;
};

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\d+(?:\.\d+)?\b`: a digit at a word start, its digits, then `.` and digits if a non-word
 * character follows them, else the integer if a non-word character follows it (giving digits
 * back leaves a digit next: no `\b`). `1.5a` is `1`; `12ab` is nothing (nor is anything inside
 * the word).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, p - 1))) {
      const e = digitsEnd(text, p);
      if (at(text, e) === DOT && isDigit(at(text, e + 1))) {
        const f = digitsEnd(text, e + 1);
        if (!isWord(at(text, f))) return { index: p, length: f - p };
      }
      if (!isWord(at(text, e))) return { index: p, length: e - p };
    }
    // the rest of the word: no boundary inside it
    while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
  }
  return null;
};

/**
 * `[!=]=|<>|[<>]=?|[|?:=-]|\b(?:and|contains(?=\s)|or)\b`: at each position the alternatives in
 * order. A lone `!` is nothing. The words only at a word start; `contains` needs a space after
 * it (which is a boundary too).
 */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    switch (c) {
      case 0x21: // !
        if (at(text, p + 1) === 0x3d) return { index: p, length: 2 };
        continue;
      case 0x3d: // =
        return { index: p, length: at(text, p + 1) === 0x3d ? 2 : 1 };
      case 0x3c: // <
      case 0x3e: {
        // >
        const d = at(text, p + 1);
        return { index: p, length: (c === 0x3c && d === 0x3e) || d === 0x3d ? 2 : 1 };
      }
      case BAR:
      case 0x3f: // ?
      case 0x3a: // :
      case HYPHEN:
        return { index: p, length: 1 };
    }
    if (!isWord(c)) continue;
    if (!isWord(at(text, p - 1))) {
      if (text.startsWith("and", p) && !isWord(at(text, p + 3))) return { index: p, length: 3 };
      if (text.startsWith("contains", p) && p + 8 < n && isSpace(text.charCodeAt(p + 8)))
        return { index: p, length: 8 };
      if (text.startsWith("or", p) && !isWord(at(text, p + 2))) return { index: p, length: 2 };
    }
    while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
  }
  return null;
};

export const liquid: Grammar = {
  comment: { match: comment },
  delimiter: { match: delimiter, alias: "punctuation" },
  string: { match: string, greedy: true },
  keyword: { match: words(KEYWORDS) },
  object: { match: words(OBJECTS) },
  function: [{ match: filter, alias: "filter" }, { match: arrayFunction }],
  boolean: { match: words(["false", "nil", "true"]) },
  range: { match: literal(".."), alias: "operator" },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(".,[]()") },
  empty: { match: words(["empty"]), alias: "keyword" },
};

/**
 * `\{%\s*endcomment\s*%\}` from `from` on: where the first one starts, or -1. Each `{%` is
 * checked once.
 */
function nextEndComment(code: string, from: number): number {
  for (let p = code.indexOf("{%", from); p >= 0; p = code.indexOf("{%", p + 1)) {
    if (tagEnd(code, p, "endcomment") >= 0) return p;
  }
  return -1;
}

/**
 * `\{%\s*comment\s*%\}[\s\S]*?\{%\s*endcomment\s*%\}|\{(?:%[\s\S]*?%|\{\{[\s\S]*?\}\}|\{[\s\S]*?\})\}`
 * with the `g` flag. At each `{`: a comment tag up to the first endcomment tag after it, else
 * `{%` up to the first `%}` that doesn't reuse its `%`, else `{{{` up to the first `}}}` after it,
 * else `{{` up to the first `}}` after it. The next of each close is kept between calls (the
 * starts only grow; none after one position means none after a later one), so a run of openers
 * without closes stays linear.
 */
export function liquidTags(): Matcher {
  let endComment = -2;
  let percent = -2;
  let triple = -2;
  let double = -2;
  return (code, from) => {
    for (let p = code.indexOf("{", from); p >= 0; p = code.indexOf("{", p + 1)) {
      const c = at(code, p + 1);
      if (c === PERCENT) {
        const open = tagEnd(code, p, "comment");
        if (open >= 0) {
          if (endComment !== -1 && endComment < open) endComment = nextEndComment(code, open);
          if (endComment >= 0) {
            return { index: p, length: tagEnd(code, endComment, "endcomment") - p };
          }
        }
        if (percent !== -1 && percent < p + 2) percent = code.indexOf("%}", p + 2);
        if (percent >= 0) return { index: p, length: percent + 2 - p };
      } else if (c === OPEN_BRACE) {
        if (at(code, p + 2) === OPEN_BRACE) {
          if (triple !== -1 && triple < p + 3) triple = code.indexOf("}}}", p + 3);
          if (triple >= 0) return { index: p, length: triple + 3 - p };
        }
        if (double !== -1 && double < p + 2) double = code.indexOf("}}", p + 2);
        if (double >= 0) return { index: p, length: double + 2 - p };
      }
    }
    return null;
  };
}

/**
 * The hook's filter: `/^\{%-?\s*(\w+)/` names the tag; `raw` (outside raw) opens a raw section
 * and `endraw` closes it, both kept as tags; inside one, every other match is left as text.
 * A new filter for each code (Prism declares `insideRaw` in the hook).
 */
export function rawFilter(): (match: string) => boolean {
  let insideRaw = false;
  return (match) => {
    if (match.charCodeAt(1) === PERCENT) {
      let k = 2;
      if (at(match, k) === HYPHEN) k++;
      // `-?` given back leaves `-` next, no word character: no tag name either way
      k = skipSpace(match, k);
      let e = k;
      while (e < match.length && isWord(match.charCodeAt(e))) e++;
      if (e > k) {
        const tag = match.slice(k, e);
        if (tag === "raw" && !insideRaw) {
          insideRaw = true;
          return true;
        } else if (tag === "endraw") {
          insideRaw = false;
          return true;
        }
      }
    }
    return !insideRaw;
  };
}

export const definition: LanguageDefinition = {
  prism: "liquid",
  grammar: liquid,
  tokenize: (text, name) =>
    tokenizeTemplating(text, name, "liquid", liquid, liquidTags, rawFilter()),
};
