// ASP.NET as Obsidian has it: prism-aspnet.js extends a copy of markup (with `style` and `script`
// from prism-css.js and prism-javascript.js) with `page-directive` and `directive` (`<% … %>`,
// C# inside), replaces the tag's pattern with an older one (escapes in quoted values, no `<%`
// tags), adds `directive` inside attribute values, `asp-comment` first and `asp-script` (C# in a
// `<script runat="server">`) before `script` (JavaScript is loaded, so before `script`, not
// `tag`). The doctype's internal subset is ASP.NET again (the copy refers to itself); the page
// directive's attributes are markup's own tag grammar (taken before the copy). The copy is made
// before css-extras and js-extras load: its `<style>`, `<script>` and `style`/`on…` attributes
// hold CSS and JavaScript as their own files define them (docs/languages/aspnet.md).
import { at, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { csharp } from "./csharp";
import type { LanguageDefinition } from "./definition";
import { css } from "./css";
import { javascript } from "./javascript";
import { doctypeInside, markup } from "./markup";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i < 0 || i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

// ------------------------------------------------------------------------------- asp-comment

/** `<%--[\s\S]*?--%>` */
const aspComment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "<%--", from);
  if (s < 0) return null;
  // a later `<%--` has no `--%>` after it either
  const close = nextOccurrence(text, "--%>", s + 4);
  return close < 0 ? null : { index: s, length: close + 4 - s };
};

// ------------------------------------------------------------------ page-directive, directive

/**
 * The last `%>` that ends at or before the line end `le` and starts on that line (what `.*%>`
 * backs off to), or -1. The same for every start on the line: remembered per line.
 */
function lastClose(text: string, le: number): number {
  const m = memo(text, "aspnet-last-close")();
  const known = m?.get(le);
  if (known !== undefined) return known;
  let found = -1;
  for (let i = le - 2; i >= 0; i--) {
    const c = text.charCodeAt(i);
    if (isLineTerminator(c)) break;
    if (c === 0x25 && text.charCodeAt(i + 1) === 0x3e) {
      found = i;
      break;
    }
  }
  m?.set(le, found);
  return found;
}

/** `<%\s*@.*%>` */
const pageDirective: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<%", from); s >= 0; s = nextOccurrence(text, "<%", s + 1)) {
    const k = skipSpace(text, s + 2);
    if (text.charCodeAt(k) !== 0x40) continue;
    const close = lastClose(text, nextLineEnd(text, k + 1));
    if (close >= k + 1) return { index: s, length: close + 2 - s };
  }
  return null;
};

/** `<%.*%>` */
const directive: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<%", from); s >= 0;) {
    const le = nextLineEnd(text, s + 2);
    const close = lastClose(text, le);
    if (close >= s + 2) return { index: s, length: close + 2 - s };
    // no `%>` after this one on its line: nor after a later one there
    s = nextOccurrence(text, "<%", le);
  }
  return null;
};

const PAGE_DIRECTIVES = [
  "assembly",
  "control",
  "implements",
  "import",
  // `Master(?:Type)?`
  "mastertype",
  "master",
  "outputcache",
  "page",
  "previouspagetype",
  "reference",
  "register",
];

/**
 * The leftmost `<%` (where `head` gives the end of the first alternative, or -1) or `%>` at
 * `from` or later.
 */
function headOrClose(text: string, from: number, head: (s: number) => number) {
  for (let p = text.indexOf("%", from); p >= 0; p = text.indexOf("%", p + 1)) {
    if (p - 1 >= from && text.charCodeAt(p - 1) === 0x3c) {
      const end = head(p - 1);
      if (end >= 0) return { index: p - 1, length: end - (p - 1) };
    }
    if (text.charCodeAt(p + 1) === 0x3e) return { index: p, length: 2 };
  }
  return null;
}

/**
 * `<%\s*@\s*(?:Assembly|Control|Implements|Import|Master(?:Type)?|OutputCache|Page|
 * PreviousPageType|Reference|Register)?|%>` (i flag): the first name that fits, not the longest.
 */
const pageDirectiveHead: Matcher = (text, from) =>
  headOrClose(text, from, (s) => {
    const k = skipSpace(text, s + 2);
    if (text.charCodeAt(k) !== 0x40) return -1;
    const n = skipSpace(text, k + 1);
    for (const name of PAGE_DIRECTIVES) if (startsWithI(text, name, n)) return n + name.length;
    return n;
  });

/** `[$=%#:]` */
const isDirectiveMark = (c: number) =>
  c === 0x24 || c === 0x3d || c === 0x25 || c === 0x23 || c === 0x3a;

/**
 * `<%\s*?[$=%#:]{0,2}|%>`: the lazy `\s*?` takes no space (`[$=%#:]{0,2}` always fits after
 * none).
 */
const directiveHead: Matcher = (text, from) =>
  headOrClose(text, from, (s) => {
    let k = s + 2;
    if (k < text.length && isDirectiveMark(text.charCodeAt(k))) k++;
    if (k < text.length && isDirectiveMark(text.charCodeAt(k))) k++;
    return k;
  });

// -------------------------------------------------------------------------------- asp-script

/** `runat=['"]?server\b` (i flag) at `i`. */
function runatAt(text: string, i: number): boolean {
  if (!startsWithI(text, "runat=", i)) return false;
  let j = i + 6;
  const q = text.charCodeAt(j);
  // `['"]?` gives its quote back only for a `server` at the quote: never
  if (q === 0x22 || q === 0x27) j++;
  if (!startsWithI(text, "server", j)) return false;
  const after = at(text, j + 6);
  return !(after >= 0 && isWord(after));
}

/**
 * `(<script(?=.*runat=['"]?server\b)[^>]*>)[\s\S]*?(?=<\/script>)` (i flag): the content of a
 * `<script runat="server">`.
 */
const aspScript: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    if (!startsWithI(text, "<script", s)) continue;
    // whether a `runat=server` follows on this line: the same from each position on
    const runat = memoized(memo(text, "aspnet-runat"), s + 7, (k) => {
      if (k >= text.length || isLineTerminator(text.charCodeAt(k))) return { done: -1 };
      return runatAt(text, k) ? { done: k } : k + 1;
    });
    if (runat < 0) continue;
    const gt = nextOccurrence(text, ">", s + 7);
    // a later `<script` has no `>` (and no `</script>`) after it either
    if (gt < 0) return null;
    const first = nextOccurrence(text, "<", gt + 1);
    const close =
      first < 0
        ? -1
        : memoized(memo(text, "aspnet-script-close"), first, (k) => {
            if (startsWithI(text, "</script>", k)) return { done: k };
            const next = nextOccurrence(text, "<", k + 1);
            return next < 0 ? { done: -1 } : next;
          });
    if (close < 0) return null;
    return { index: gt + 1, length: close - gt - 1 };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- tag

/** `[^\s>\/=]` */
const isAttrNameChar = (c: number) => !isSpace(c) && c !== 0x3e && c !== 0x2f && c !== 0x3d;

/** `[^\s'">=]` */
const isBareValueChar = (c: number) =>
  !isSpace(c) && c !== 0x27 && c !== 0x22 && c !== 0x3e && c !== 0x3d;

/**
 * `("|')(?:\\[\s\S]|(?!\1)[^\\])*\1` at `i`: the end, or -1. Without its closing quote, giving
 * back never ends on one.
 */
function quotedEnd(text: string, i: number): number {
  const q = text.charCodeAt(i);
  if (q !== 0x22 && q !== 0x27) return -1;
  return memoized(
    memo(text, q === 0x22 ? "aspnet-double-quoted" : "aspnet-single-quoted"),
    i + 1,
    (k) => {
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (c === 0x5c) return k + 1 < text.length ? k + 2 : { done: -1 };
      return c === q ? { done: k + 1 } : k + 1;
    },
  );
}

/**
 * One attribute, `\s+[^\s>\/=]+(?:=(?:QUOTED|[^\s'">=]+))?`, at `p`: its end, or -1. Names and
 * values are as long as they can be: a shorter one is followed by a character nothing after it
 * accepts.
 */
function attributeEnd(text: string, p: number): number {
  const a = skipSpace(text, p);
  if (a === p) return -1;
  let n = a;
  while (n < text.length && isAttrNameChar(text.charCodeAt(n))) n++;
  if (n === a) return -1;
  if (text.charCodeAt(n) !== 0x3d) return n;
  const v = n + 1;
  const q = quotedEnd(text, v);
  if (q >= 0) return q;
  let e = v;
  while (e < text.length && isBareValueChar(text.charCodeAt(e))) e++;
  return e > v ? e : n;
}

/**
 * `<(?!%)\/?[^\s>\/]+(?:ATTRIBUTE)*\s*\/?>` at `s`: the end, or -1. The name can hold `<`, so
 * where it ends (and where the attributes after it end) is remembered: the same for every start.
 */
function tagEnd(text: string, s: number): number {
  let k = s + 1;
  const c = at(text, k);
  if (c === 0x25) return -1;
  if (c === 0x2f) k++;
  const nameEnd = memoized(memo(text, "aspnet-tag-name"), k, (j) => {
    if (j >= text.length) return { done: j };
    const d = text.charCodeAt(j);
    return isSpace(d) || d === 0x3e || d === 0x2f ? { done: j } : j + 1;
  });
  if (nameEnd === k) return -1;
  const end = memoized(memo(text, "aspnet-attributes"), nameEnd, (a) => {
    const next = attributeEnd(text, a);
    return next < 0 ? { done: a } : next;
  });
  const f = skipSpace(text, end);
  if (text.charCodeAt(f) === 0x2f) return text.charCodeAt(f + 1) === 0x3e ? f + 2 : -1;
  return text.charCodeAt(f) === 0x3e ? f + 1 : -1;
}

const tag: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    const end = tagEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ---------------------------------------------------------- JavaScript and CSS as they were

// prism-aspnet.js copies markup (Prism.languages.extend clones it deeply) when only markup, CSS,
// clike and JavaScript have loaded: its `style`, `script` and `style`/`on…` attributes hold
// copies of CSS and JavaScript as their own files define them, before css-extras, js-extras,
// jsdoc and js-templates change them. Every regex is the one ours has; only the lists differ.

type P = Pattern & { inside?: Grammar };
const pattern = (g: Grammar, type: string, j = 0): P => {
  const v = g[type] as P | P[];
  return Array.isArray(v) ? v[j]! : v;
};
const withoutInside = ({ inside: _, ...p }: P): Pattern => p;

/** JavaScript as prism-javascript.js defines it. */
const plainJavascript: Grammar = {};
{
  const js = javascript;
  const template = pattern(js, "template-string", 5);
  const interpolation = pattern(template.inside!, "interpolation");
  const parameter = (j: number): Pattern => ({
    ...pattern(js, "parameter", j),
    inside: plainJavascript,
  });
  Object.assign(plainJavascript, {
    comment: js.comment,
    hashbang: js.hashbang,
    "template-string": {
      ...template,
      inside: {
        ...template.inside,
        interpolation: {
          ...interpolation,
          inside: { ...interpolation.inside, rest: plainJavascript },
        },
      },
    },
    "string-property": js["string-property"],
    string: js.string,
    "class-name": js["class-name"],
    regex: js.regex,
    "function-variable": withoutInside(pattern(js, "function-variable")),
    parameter: [parameter(0), parameter(1), parameter(2), parameter(3)],
    constant: js.constant,
    keyword: [pattern(js, "keyword", 4), pattern(js, "keyword", 5)],
    boolean: js.boolean,
    function: withoutInside(pattern(js, "function")),
    number: js.number,
    "literal-property": js["literal-property"],
    operator: js.operator,
    punctuation: js.punctuation,
  } satisfies Grammar);
}

/** CSS as prism-css.js defines it. */
const plainCss: Grammar = {};
{
  const atrule = pattern(css, "atrule");
  Object.assign(plainCss, {
    comment: css.comment,
    atrule: {
      ...atrule,
      inside: {
        rule: atrule.inside!.rule,
        "selector-function-argument": withoutInside(
          pattern(atrule.inside!, "selector-function-argument"),
        ),
        keyword: atrule.inside!.keyword,
        rest: plainCss,
      },
    },
    url: css.url,
    selector: withoutInside(pattern(css, "selector")),
    string: css.string,
    property: css.property,
    important: css.important,
    function: css.function,
    punctuation: css.punctuation,
  } satisfies Grammar);
}

/**
 * `(<TAG[^>]*>)(?:<!\[CDATA\[(?:[^\]]|\](?!\]>))*\]\]>|(?!<!\[CDATA\[)[\s\S])*?(?=<\/TAG>)`
 * (i flag), as markup's, but stepping from `<` to `<`: only there can the content end or a CDATA
 * section start (a section runs to its first `]]>`; without one, the content has no end). Where
 * the content from a `<` ends doesn't depend on where it started: memoized on those.
 */
function inlinedContent(tag: string): Matcher {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  const name = `aspnet-inlined-${tag}`;
  return (text, from) => {
    for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
      if (!startsWithI(text, open, s)) continue;
      const gt = nextOccurrence(text, ">", s + open.length);
      if (gt < 0) return null;
      const first = nextOccurrence(text, "<", gt + 1);
      const end =
        first < 0
          ? -1
          : memoized(memo(text, name), first, (k) => {
              if (startsWithI(text, close, k)) return { done: k };
              let next = k + 1;
              if (startsWithI(text, "<![cdata[", k)) {
                const e = nextOccurrence(text, "]]>", k + 9);
                if (e < 0) return { done: -1 };
                next = e + 3;
              }
              const lt = nextOccurrence(text, "<", next);
              return lt < 0 ? { done: -1 } : lt;
            });
      if (end >= 0) return { index: gt + 1, length: end - gt - 1 };
    }
    return null;
  };
}

/** Markup's `<style>` or `<script>` content, with `language` (`css`, `javascript`) as `grammar`. */
function inlined(type: string, language: string, grammar: Grammar): Pattern {
  const p = pattern(markup, type);
  const name = `language-${language}`;
  const cdata = pattern(p.inside!, "included-cdata");
  return {
    ...p,
    match: inlinedContent(type),
    inside: {
      "included-cdata": {
        ...cdata,
        inside: { ...cdata.inside, [name]: { ...pattern(cdata.inside!, name), inside: grammar } },
      },
      [name]: { ...pattern(p.inside!, name), inside: grammar },
    },
  };
}

/** Markup's `style` or `on…` attribute, with `grammar` in its value. */
function specialAttr(p: P, grammar: Grammar): Pattern {
  const value = pattern(p.inside!, "attr-value");
  return {
    ...p,
    inside: {
      ...p.inside,
      "attr-value": {
        ...value,
        inside: { ...value.inside, value: { ...pattern(value.inside!, "value"), inside: grammar } },
      },
    },
  };
}

// ------------------------------------------------------------------------------------ grammar

type MarkupTagInside = Grammar & {
  "attr-value": Pattern & { inside: Grammar };
};
const markupTagInside = (markup.tag as Pattern & { inside: MarkupTagInside }).inside;

const directivePattern: Pattern = {
  match: directive,
  alias: "tag",
  inside: { directive: { match: directiveHead, alias: "tag" }, rest: csharp },
};

export const aspnet: Grammar = {
  "asp-comment": { match: aspComment, alias: ["asp", "comment"] },
  comment: markup.comment,
  prolog: markup.prolog,
  doctype: { ...(markup.doctype as Pattern) },
  style: inlined("style", "css", plainCss),
  "asp-script": { match: aspScript, alias: ["asp", "script"], inside: csharp },
  script: inlined("script", "javascript", plainJavascript),
  cdata: markup.cdata,
  tag: {
    match: tag,
    greedy: true,
    inside: {
      ...markupTagInside,
      "special-attr": [
        specialAttr(pattern(markupTagInside, "special-attr", 0), plainCss),
        specialAttr(pattern(markupTagInside, "special-attr", 1), plainJavascript),
      ],
      "attr-value": {
        ...markupTagInside["attr-value"],
        inside: { directive: directivePattern, ...markupTagInside["attr-value"].inside },
      },
    },
  },
  entity: markup.entity,
  "page-directive": {
    match: pageDirective,
    alias: "tag",
    inside: {
      "page-directive": { match: pageDirectiveHead, alias: "tag" },
      rest: markupTagInside,
    },
  },
  directive: directivePattern,
};
(aspnet.doctype as Pattern).inside = doctypeInside(aspnet);

export const definition: LanguageDefinition = { prism: "aspnet", grammar: aspnet };
