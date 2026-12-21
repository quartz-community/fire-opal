// HTML's TextMate scopes, as VS Code's (and Shiki's) HTML grammar gives them, with the CSS of
// `<style>` (css.ts) and the JavaScript of `<script>` and event handler attributes (javascript.ts,
// on Opal's own JavaScript tokens) embedded the way the grammar embeds `source.css` / `source.js`.
// Like css.ts this follows the grammar on the stream's text: tags by category (their meta scopes
// name the category and the tag), attributes (known, `data-*`, deprecated, unrecognized), SVG and
// MathML elements (the grammar nests them), comments, doctypes, CDATA and entities. Linear: every
// step moves forward, and an embedded block is scoped once.
import { tokenizerFor } from "../languages";
import { Emitter, type Scoper } from "./emit";
import { scanCss } from "./css";
import { HTML_WORDS as W } from "./html-words";
import { javascript } from "./javascript";
import { segments } from "./segments";

const HTML_ATTRIBUTES = new RegExp(W.htmlAttributes, "y");
const EVENT_HANDLERS = new RegExp(W.eventHandlers, "y");
const SVG_ATTRIBUTES = new RegExp(W.svgAttributes, "y");
const MATH_ATTRIBUTES = new RegExp(W.mathAttributes, "y");
const DATA_ATTRIBUTE = /(data-[-a-z]+)(?![-:\w])/y;
const DEPRECATED_ATTRIBUTE = /(align|bgcolor|border)(?![-:\w])/y;
const STYLE_ATTRIBUTE = /style(?![-:\w])/y;
/** `[^\x00- "'/<=>\x7F-\x9F…]+`: an unrecognized attribute's name. */
const ANY_ATTRIBUTE = /[^\x00- "'/<=>\x7F-\x9F﷐-﷯￾￿]+/y;
const CUSTOM_TAG = /[A-Za-z][-.0-9A-Z_a-z·À-ÖØ-öø-ͽͿ-῿‌‍‿⁀⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\uD800-􏰀-\uDFFF]*/y;
const NAMED_ENTITY = /&([A-Za-z][A-Za-z0-9]*);/y;
const DECIMAL_ENTITY = /&#[0-9]+;/y;
const HEX_ENTITY = /&#[Xx][0-9a-fA-F]+;/y;
const AMBIGUOUS = /&(?=[0-9A-Za-z]+;)/y;
/** A `type` that isn't JavaScript: `<script>`'s content is then not scoped as such. */
const SCRIPT_TYPE_OTHER =
  /type(?=[=\s])(?!\s*=\s*(''|""|(["']?)(text\/(javascript(1\.[0-5])?|x-javascript|jscript|livescript|(x-)?ecmascript|babel)|application\/((?:(x-)?jav|(x-)?ecm)ascript)|module)["'>\s]))/iy;
const SCRIPT_TYPE_HTML =
  /type\s*=\s*(["']?)text\/(x-handlebars|(x-(handlebars-)?|ng-)?template|html)["'>\s]/iy;

/** Tag name (lower case) → category and kind: `void` tags end at `/?>`. */
interface TagKind {
  cat: string;
  void: boolean;
  /** A scope inside `entity.name.tag.html` (deprecated, no longer supported). */
  mark: string;
}
const TAGS = new Map<string, TagKind>();
function tags(names: string, cat: string, isVoid: boolean, mark = ""): void {
  for (const n of names.split("|")) TAGS.set(n, { cat, void: isVoid, mark });
}
tags("base|link|meta", "metadata", true);
tags("noscript|title", "metadata", false);
tags("col|hr|input", "structure", true);
tags(
  "address|article|aside|blockquote|body|button|caption|colgroup|datalist|dd|details|dialog|div|dl|dt|fieldset|figcaption|figure|footer|form|head|header|hgroup|html|h1|h2|h3|h4|h5|h6|label|legend|li|main|map|menu|meter|nav|ol|optgroup|option|output|p|pre|progress|section|select|slot|summary|table|tbody|td|template|textarea|tfoot|th|thead|tr|ul",
  "structure",
  false,
);
tags("area|br|wbr", "inline", true);
tags(
  "a|abbr|b|bdi|bdo|cite|code|data|del|dfn|em|i|ins|kbd|mark|q|rp|rt|ruby|s|samp|small|span|strong|sub|sup|time|u|var",
  "inline",
  false,
);
tags("embed|img|param|source|track", "object", true);
tags("audio|canvas|iframe|object|picture|video", "object", false);
tags("basefont|isindex", "metadata", true, "invalid.deprecated.html");
tags("center|frameset|noembed|noframes", "structure", false, "invalid.deprecated.html");
tags("acronym|big|blink|font|strike|tt|xmp", "inline", false, "invalid.deprecated.html");
tags("frame", "object", true, "invalid.deprecated.html");
tags("applet", "object", false, "invalid.deprecated.html");
tags(
  "dir|keygen|listing|menuitem|plaintext|spacer",
  "other",
  false,
  "invalid.illegal.no-longer-supported.html",
);

/** SVG's and MathML's elements (lower case) → category and a mark for the name. */
const FOREIGN = new Map<string, [string, string]>();
function foreign(family: string, names: string, cat: string, mark = ""): void {
  for (const n of names.split("|")) {
    const k = family + ":" + n.toLowerCase();
    if (!FOREIGN.has(k)) FOREIGN.set(k, [cat, mark]);
  }
}
foreign("svg", "color-profile|desc|metadata|script|style|title", "metadata");
foreign(
  "svg",
  "animateMotion|clipPath|defs|feComponentTransfer|feDiffuseLighting|feMerge|feSpecularLighting|filter|g|hatch|linearGradient|marker|mask|mesh|meshgradient|meshpatch|meshrow|pattern|radialGradient|switch|text|textPath",
  "structure",
);
foreign(
  "svg",
  "a|animate|discard|feBlend|feColorMatrix|feComposite|feConvolveMatrix|feDisplacementMap|feDistantLight|feDropShadow|feFlood|feFuncA|feFuncB|feFuncG|feFuncR|feGaussianBlur|feMergeNode|feMorphology|feOffset|fePointLight|feSpotLight|feTile|feTurbulence|hatchPath|mpath|set|solidcolor|stop|tspan",
  "inline",
);
foreign(
  "svg",
  "circle|ellipse|feImage|foreignObject|image|line|path|polygon|polyline|rect|symbol|use|view",
  "object",
);
foreign(
  "svg",
  "altGlyph|altGlyphDef|altGlyphItem|animateColor|animateTransform|cursor|font|font-face|font-face-format|font-face-name|font-face-src|font-face-uri|glyph|glyphRef|hkern|missing-glyph|tref|vkern",
  "other",
  "invalid.deprecated.html",
);
foreign(
  "math",
  "annotation|annotation-xml|semantics|menclose|merror|mfenced|mfrac|mpadded|mphantom|mroot|mrow|msqrt|mstyle|mmultiscripts|mover|mprescripts|msub|msubsup|msup|munder|munderover|none|mlabeledtr|mtable|mtd|mtr|mlongdiv|mscarries|mscarry|msgroup|msline|msrow|mstack|maction",
  "structure",
);
foreign("math", "mi|mn|mo|ms|mspace|mtext|maligngroup|malignmark", "inline");
foreign("math", "mglyph", "object");

/** The deepest SVG / MathML element nesting that gets its own meta scopes. */
const MAX_DEPTH = 200;

const HTML = 0;
const SVG = 1;
const MATH = 2;

// frames
const TOP = 0;
const TAG = 1; // inside a tag, up to its end
const ELEMENT = 2; // an SVG / MathML element's content

interface Frame {
  kind: number;
  meta: string;
  /** TAG: its end (`>`, `/?>`, ` ?/?>`); ELEMENT: its name (the closing tag's). */
  end: string;
  /** The attribute list (HTML, SVG, MathML). */
  family: number;
  /** ELEMENT: the root (`<svg>`, `<math>`: no end at other closing tags); TAG: what follows. */
  root: boolean;
  /** TAG: the frame's closing `>` scope's meta (the tag's meta, or the start tag's own). */
  tagMeta: string;
  /** TAG: the element to enter after `>` (SVG / MathML start tags). */
  then?: Frame;
}

const isWs = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12;
const isWord = (c: number) =>
  (c >= 0x61 && c <= 0x7a) ||
  (c >= 0x41 && c <= 0x5a) ||
  (c >= 0x30 && c <= 0x39) ||
  c === 0x5f ||
  c >= 0x80;

export const html: Scoper = (segs, out) => {
  let text = "";
  for (const s of segs) text += s.text;
  scanHtml(text, out);
};

let jsRich:
  ((code: string) => ReturnType<NonNullable<ReturnType<typeof tokenizerFor>>>) | undefined;

/** JavaScript `code`, scoped by the JavaScript scoper under the stack `prefix`. */
function embedJs(code: string, prefix: string, out: Emitter): void {
  if (!code) return;
  jsRich ??= tokenizerFor("javascript", { tokens: "rich" })!;
  const em = new Emitter(prefix);
  javascript(segments(jsRich(code)), em);
  for (const t of em.tokens) out.raw(t.content, t.scopes);
}

/** Scopes HTML `text` into `out`. */
export function scanHtml(text: string, out: Emitter): void {
  new Scanner(text, out).run();
}

class Scanner {
  private p = 0;
  private readonly n: number;
  private readonly stack: Frame[];
  private readonly base: string;
  private readonly metas = new Map<string, string>();
  private lower: string | undefined;

  constructor(
    private readonly text: string,
    private readonly out: Emitter,
  ) {
    this.n = text.length;
    this.base = out.meta;
    this.stack = [{ kind: TOP, meta: out.meta, end: "", family: HTML, root: false, tagMeta: "" }];
  }

  run(): void {
    while (this.p < this.n) {
      const f = this.stack[this.stack.length - 1]!;
      this.out.meta = f.meta;
      if (f.kind === TAG) this.tag(f);
      else if (f.kind === ELEMENT) this.element(f);
      else this.content();
    }
    this.out.meta = this.base;
  }

  // ------------------------------------------------------------------------------- helpers

  private code(i: number): number {
    return i < this.n ? this.text.charCodeAt(i) : -1;
  }
  private take(len: number, scope = ""): void {
    this.out.emit(this.text.slice(this.p, this.p + len), scope);
    this.p += len;
  }
  private child(parent: string, meta: string): string {
    if (!meta) return parent;
    const key = parent + "\n" + meta;
    let m = this.metas.get(key);
    if (m === undefined) this.metas.set(key, (m = parent ? parent + " " + meta : meta));
    return m;
  }
  private top(): Frame {
    return this.stack[this.stack.length - 1]!;
  }
  private exec(re: RegExp, i = this.p): RegExpExecArray | null {
    re.lastIndex = i;
    return re.exec(this.text);
  }
  /** The stack's scopes as one string (root included), for embedded scopers. */
  private stackOf(meta: string): string {
    return meta ? this.out.root + " " + meta : this.out.root;
  }
  private whitespace(): void {
    let j = this.p + 1;
    while (j < this.n && isWs(this.text.charCodeAt(j))) j++;
    this.take(j - this.p);
  }

  // ------------------------------------------------------------------------------- content

  /** Text: tags, comments, entities; a `<` nothing takes is invalid. */
  private content(): void {
    const c = this.code(this.p);
    if (c === 0x3c) {
      if (this.markup(HTML)) return;
      this.take(1, "invalid.illegal.bad-angle-bracket.html");
      return;
    }
    if (c === 0x26 && this.entity()) return;
    // text up to the next `<` or `&`
    let j = this.p + 1;
    while (j < this.n) {
      const d = this.text.charCodeAt(j);
      if (d === 0x3c || d === 0x26) break;
      j++;
    }
    this.take(j - this.p);
  }

  private entity(): boolean {
    let m = this.exec(NAMED_ENTITY);
    if (m) {
      const scope = "constant.character.entity.named." + m[1] + ".html";
      this.take(1, scope + " punctuation.definition.entity.html");
      this.take(m[1]!.length, scope);
      this.take(1, scope + " punctuation.definition.entity.html");
      return true;
    }
    for (const [re, kind] of [
      [DECIMAL_ENTITY, "decimal"],
      [HEX_ENTITY, "hexadecimal"],
    ] as const) {
      m = this.exec(re);
      if (m) {
        const scope = "constant.character.entity.numeric." + kind + ".html";
        this.take(1, scope + " punctuation.definition.entity.html");
        this.take(m[0].length - 2, scope);
        // the grammar names its group 3, but the `;` is group 2: no punctuation scope
        this.take(1, scope);
        return true;
      }
    }
    if (this.exec(AMBIGUOUS)) {
      this.take(1, "invalid.illegal.ambiguous-ampersand.html");
      return true;
    }
    return false;
  }

  /** At a `<`: comments, doctypes, CDATA, tags; whether one started. */
  private markup(family: number): boolean {
    const t = this.text;
    const p = this.p;
    if (t.startsWith("<!--", p)) return (this.comment(), true);
    if (t.startsWith("<![CDATA[", p)) return (this.cdata(), true);
    if (family !== HTML) return this.foreignTag(family);
    if (t.startsWith("<?xml", p)) {
      this.push(TAG, "meta.tag.metadata.processing.xml.html", "?>", HTML);
      this.take(2, "punctuation.definition.tag.html");
      this.take(3, "entity.name.tag.html");
      return true;
    }
    if (t.startsWith("<!", p) && /^doctype\s/i.test(t.slice(p + 2, p + 10)))
      return (this.doctype(), true);
    const close = this.code(p + 1) === 0x2f;
    let j = p + (close ? 2 : 1);
    const nameStart = j;
    while (j < this.n && (isWord(t.charCodeAt(j)) || t.charCodeAt(j) === 0x2d)) j++;
    const name = t.slice(nameStart, j);
    const lower = name.toLowerCase();
    const after = this.code(j);
    /** `(?=\s|/?>)` */
    const ends = isWs(after) || after === 0x3e || (after === 0x2f && this.code(j + 1) === 0x3e);
    if (!close && (lower === "style" || lower === "script")) {
      // `<(?i:style)\b(?!-)`
      if (after !== 0x2d && !isWord(after)) {
        if (lower === "style" && ends) return (this.style(name), true);
        if (lower === "script") return (this.script(name), true);
      }
    }
    if (ends && name) {
      const k = TAGS.get(lower);
      if (k && !(close && k.void)) {
        const meta =
          "meta.tag." +
          k.cat +
          "." +
          name +
          "." +
          (k.void ? "void" : close ? "end" : "start") +
          ".html";
        this.push(TAG, meta, k.void ? "/?>" : ">", HTML);
        this.take(close ? 2 : 1, "punctuation.definition.tag.begin.html");
        this.take(name.length, k.mark ? "entity.name.tag.html " + k.mark : "entity.name.tag.html");
        return true;
      }
      if (!close && (lower === "svg" || lower === "math"))
        return this.foreignRoot(name, lower === "svg" ? SVG : MATH);
    }
    // custom elements: a name with a `-`
    const custom = this.exec(CUSTOM_TAG, nameStart);
    if (custom && custom[0].includes("-")) {
      const e = nameStart + custom[0].length;
      const a = this.code(e);
      if (isWs(a) || a === 0x3e || (a === 0x2f && this.code(e + 1) === 0x3e)) {
        this.push(
          TAG,
          close ? "meta.tag.custom.end.html" : "meta.tag.custom.start.html",
          close ? ">" : "/?>",
          HTML,
        );
        this.take(close ? 2 : 1, "punctuation.definition.tag.begin.html");
        this.take(custom[0].length, "entity.name.tag.html");
        return true;
      }
    }
    return this.invalidTag();
  }

  /** `(</?)((\w[^>\s]*))(?<!/)`: any other tag (its name invalid). */
  private invalidTag(): boolean {
    const p = this.p;
    const close = this.code(p + 1) === 0x2f;
    const s = p + (close ? 2 : 1);
    if (!isWord(this.code(s))) return false;
    let e = s + 1;
    while (e < this.n && !isWs(this.text.charCodeAt(e)) && this.text.charCodeAt(e) !== 0x3e) e++;
    while (e > s + 1 && this.text.charCodeAt(e - 1) === 0x2f) e--;
    const name = this.text.slice(s, e);
    this.push(TAG, "meta.tag.other." + name + ".html", " ?/?>", HTML);
    this.take(s - p, "punctuation.definition.tag.begin.html");
    this.take(e - s, "entity.name.tag.html invalid.illegal.unrecognized-tag.html");
    return true;
  }

  private push(kind: number, meta: string, end: string, family: number, root = false): Frame {
    const parent = this.top().meta;
    const m = this.child(parent, meta);
    const f: Frame = { kind, meta: m, end, family, root, tagMeta: m };
    this.stack.push(f);
    this.out.meta = m;
    return f;
  }
  private pop(): void {
    if (this.stack.length > 1) this.stack.pop();
    this.out.meta = this.top().meta;
  }

  private comment(): void {
    const meta = this.out.meta;
    this.out.meta = this.child(meta, "comment.block.html");
    this.take(4, "punctuation.definition.comment.html");
    // `\G-?>`
    if (this.code(this.p) === 0x3e)
      this.take(1, "invalid.illegal.characters-not-allowed-here.html");
    else if (this.code(this.p) === 0x2d && this.code(this.p + 1) === 0x3e)
      this.take(2, "invalid.illegal.characters-not-allowed-here.html");
    const close = this.text.indexOf("-->", this.p);
    const end = close < 0 ? this.n : close;
    // `<!-(?:-(?!>)|(?=-->))` and `--!>` inside are invalid
    const t = this.text;
    let a = -1;
    let b = -1;
    while (this.p < end) {
      if (a < this.p) a = t.indexOf("<!-", this.p);
      if (b < this.p) b = t.indexOf("--!>", this.p);
      if (a < 0 || a >= end) a = end;
      if (b < 0 || b >= end) b = end;
      const at = Math.min(a, b);
      if (at > this.p) this.take(at - this.p);
      if (at >= end) break;
      if (at === b) {
        this.take(4, "invalid.illegal.characters-not-allowed-here.html");
        continue;
      }
      if (t.charCodeAt(at + 3) === 0x2d && t.charCodeAt(at + 4) !== 0x3e)
        this.take(4, "invalid.illegal.characters-not-allowed-here.html");
      else if (t.startsWith("-->", at + 2))
        this.take(3, "invalid.illegal.characters-not-allowed-here.html");
      else this.take(1);
    }
    if (close >= 0) this.take(3, "punctuation.definition.comment.html");
    this.out.meta = meta;
  }

  private cdata(): void {
    const meta = this.out.meta;
    this.out.meta = this.child(meta, "meta.tag.metadata.cdata.html");
    this.take(9, "punctuation.definition.tag.begin.html");
    const close = this.text.indexOf("]]>", this.p);
    const end = close < 0 ? this.n : close;
    if (end > this.p) this.take(end - this.p, "string.other.inline-data.html");
    if (close >= 0) this.take(3, "punctuation.definition.tag.end.html");
    this.out.meta = meta;
  }

  private doctype(): void {
    const meta = this.out.meta;
    this.out.meta = this.child(meta, "meta.tag.metadata.doctype.html");
    this.take(2, "punctuation.definition.tag.begin.html");
    this.take(7, "entity.name.tag.html");
    while (this.p < this.n) {
      const c = this.code(this.p);
      if (c === 0x3e) {
        this.take(1, "punctuation.definition.tag.end.html");
        break;
      }
      if (isWs(c)) {
        this.whitespace();
        continue;
      }
      if (c === 0x22) {
        const q = this.text.indexOf('"', this.p + 1);
        this.take((q < 0 ? this.n : q + 1) - this.p, "string.quoted.double.html");
        continue;
      }
      let j = this.p + 1;
      while (j < this.n && !isWs(this.text.charCodeAt(j)) && this.text.charCodeAt(j) !== 0x3e) j++;
      this.take(j - this.p, "entity.other.attribute-name.html");
    }
    this.out.meta = meta;
  }

  // ------------------------------------------------------------------------------- tags

  /** Inside a tag: its attributes, up to its end. */
  private tag(f: Frame): void {
    const c = this.code(this.p);
    if (isWs(c)) return this.whitespace();
    const slashGt = c === 0x2f && this.code(this.p + 1) === 0x3e;
    switch (f.end) {
      case "?>":
        if (c === 0x3f && this.code(this.p + 1) === 0x3e) {
          this.take(2, "punctuation.definition.tag.html");
          return this.pop();
        }
        break;
      case ">":
        if (c === 0x3e) return this.closeTag(f, 1);
        break;
      case "/?>":
      case " ?/?>":
        if (c === 0x3e) return this.closeTag(f, 1);
        if (slashGt) return this.closeTag(f, 2);
        break;
      case "(?=/>)":
        if (c === 0x3e) return this.closeTag(f, 1);
        if (slashGt) return this.pop();
        break;
    }
    this.attribute(f.family, f.meta);
  }

  private closeTag(f: Frame, len: number): void {
    this.out.meta = f.tagMeta;
    this.take(len, "punctuation.definition.tag.end.html");
    this.pop();
  }

  /** One attribute (name, `=`, value) at the position, in a tag whose meta is `meta`. */
  private attribute(family: number, meta: string): void {
    const t = this.text;
    let name: RegExpExecArray | null = null;
    let kind = ""; // "", "style", "event"
    let ameta = "";
    let nameScope = "entity.other.attribute-name.html";
    const lists =
      family === SVG ? SVG_ATTRIBUTES : family === MATH ? MATH_ATTRIBUTES : HTML_ATTRIBUTES;
    if ((name = this.exec(lists))) ameta = "meta.attribute." + name[1] + ".html";
    else if (family === HTML && (name = this.exec(STYLE_ATTRIBUTE))) {
      ameta = "meta.attribute.style.html";
      kind = "style";
    } else if (family === HTML && (name = this.exec(EVENT_HANDLERS))) {
      ameta = "meta.attribute.event-handler." + name[1] + ".html";
      kind = "event";
    } else if (family === HTML && (name = this.exec(DATA_ATTRIBUTE)))
      ameta = "meta.attribute.data-x." + name[1] + ".html";
    else if (family === HTML && (name = this.exec(DEPRECATED_ATTRIBUTE))) {
      ameta = "meta.attribute." + name[1] + ".html";
      nameScope = "invalid.deprecated.entity.other.attribute-name.html";
    } else if ((name = this.exec(ANY_ATTRIBUTE)))
      ameta = "meta.attribute.unrecognized." + name[0] + ".html";
    if (!name) {
      // `[^>\s]+`
      let j = this.p + 1;
      while (j < this.n && !isWs(t.charCodeAt(j)) && t.charCodeAt(j) !== 0x3e) j++;
      this.take(j - this.p, "invalid.illegal.character-not-allowed-here.html");
      return;
    }
    const am = this.child(meta, ameta);
    this.out.meta = am;
    this.take(name[0].length, nameScope);
    // `(?=\s*+[^=\s])` ends it; `=` starts its value
    let j = this.p;
    while (j < this.n && isWs(t.charCodeAt(j))) j++;
    if (this.code(j) !== 0x3d) return;
    if (j > this.p) this.take(j - this.p);
    this.take(1, "punctuation.separator.key-value.html");
    this.value(am, kind);
  }

  /** An attribute's value after `=` (up to `(?<=[^=\s])(?!\s*=)|(?=/?>)`). */
  private value(meta: string, kind: string): void {
    const t = this.text;
    for (;;) {
      let j = this.p;
      while (j < this.n && isWs(t.charCodeAt(j))) j++;
      const c = this.code(j);
      if (c === -1 || c === 0x3e || (c === 0x2f && this.code(j + 1) === 0x3e)) return;
      if (j > this.p) this.take(j - this.p);
      if (c === 0x3d) {
        this.take(1, "invalid.illegal.unexpected-equals-sign.html");
        continue;
      }
      const embed =
        kind === "style"
          ? "meta.embedded.line.css"
          : kind === "event"
            ? "meta.embedded.line.js"
            : "";
      const vm = this.child(meta, embed);
      this.out.meta = vm;
      if (c === 0x22 || c === 0x27) this.quoted(c, kind, vm);
      else {
        // `([^"'/<=>`\s]|/(?!>))+`
        let k = this.p;
        while (k < this.n) {
          const d = t.charCodeAt(k);
          if (
            d === 0x22 ||
            d === 0x27 ||
            d === 0x3c ||
            d === 0x3d ||
            d === 0x3e ||
            d === 0x60 ||
            isWs(d)
          )
            break;
          if (d === 0x2f && this.code(k + 1) === 0x3e) break;
          k++;
        }
        if (k === this.p) {
          // nothing the value takes (`<`, a backtick): the value ends without one
          this.out.meta = meta;
          return;
        }
        if (kind === "event")
          (embedJs(
            t.slice(this.p, k),
            this.stackOf(vm) + " string.unquoted.html source.js",
            this.out,
          ),
            (this.p = k));
        else
          this.take(
            k - this.p,
            kind === "style" ? "string.unquoted.html source.css" : "string.unquoted.html",
          );
      }
      this.out.meta = meta;
      // `(?!\s*=)`: another `=` continues the value
      let k = this.p;
      while (k < this.n && isWs(t.charCodeAt(k))) k++;
      if (this.code(k) !== 0x3d) return;
    }
  }

  private quoted(q: number, kind: string, meta: string): void {
    const t = this.text;
    const s = q === 0x22 ? "string.quoted.double.html" : "string.quoted.single.html";
    const qc = String.fromCharCode(q);
    const close = t.indexOf(qc, this.p + 1);
    const end = close < 0 ? this.n : close;
    const inner = kind === "style" ? s + " source.css" : kind === "event" ? s + " source.js" : s;
    this.take(1, s + " punctuation.definition.string.begin.html");
    if (kind === "event") this.handler(end, this.child(meta, inner));
    else this.stringBody(end, inner);
    if (close >= 0)
      this.take(
        1,
        kind
          ? s +
              " punctuation.definition.string.end.html " +
              kind.replace("style", "source.css").replace("event", "source.js")
          : s + " punctuation.definition.string.end.html",
      );
  }

  /** A quoted string's text up to `end`, with entities. */
  private stringBody(end: number, scope: string): void {
    while (this.p < end) {
      const a = this.text.indexOf("&", this.p);
      if (a < 0 || a >= end) {
        this.take(end - this.p, scope);
        return;
      }
      if (a > this.p) this.take(a - this.p, scope);
      const meta = this.out.meta;
      this.out.meta = this.child(meta, scope);
      const before = this.p;
      const ok = this.entity() && this.p <= end;
      this.out.meta = meta;
      if (!ok) {
        this.p = before;
        this.take(1, scope);
      }
    }
  }

  /** An event handler's quoted JavaScript: pieces per line, `//` and `/* *\/` comments. */
  private handler(end: number, meta: string): void {
    const t = this.text;
    while (this.p < end) {
      const c = this.code(this.p);
      if (c === 0x2f && this.code(this.p + 1) === 0x2f) {
        // up to the quote or the line's end (the line break included)
        let k = t.indexOf("\n", this.p);
        k = k < 0 || k >= end ? end : k + 1;
        this.out.meta = meta;
        this.take(2, "comment.line.double-slash.js punctuation.definition.comment.js");
        this.take(k - this.p, "comment.line.double-slash.js");
        continue;
      }
      if (c === 0x2f && this.code(this.p + 1) === 0x2a) {
        const k = t.indexOf("*/", this.p + 2);
        this.out.meta = meta;
        this.take(2, "comment.block.js punctuation.definition.comment.begin.js");
        if (k < 0 || k + 2 > end) {
          this.take(end - this.p, "comment.block.js");
          continue;
        }
        this.take(k - this.p, "comment.block.js");
        this.take(2, "comment.block.js punctuation.definition.comment.end.js");
        continue;
      }
      if (c === 10) {
        this.out.meta = meta;
        this.take(1);
        continue;
      }
      // `([^\n"/]|/(?![*/]))+`
      let k = this.p;
      while (k < end) {
        const d = t.charCodeAt(k);
        if (d === 10) break;
        if (d === 0x2f && (this.code(k + 1) === 0x2f || this.code(k + 1) === 0x2a)) break;
        k++;
      }
      embedJs(t.slice(this.p, k), this.stackOf(meta), this.out);
      this.p = k;
    }
  }

  // ------------------------------------------------------------------------------- embedded

  private style(name: string): void {
    const t = this.text;
    const block = this.child(this.out.meta, "meta.embedded.block.html");
    const startMeta = this.child(block, "meta.tag.metadata.style.start.html");
    this.out.meta = startMeta;
    this.take(1, "punctuation.definition.tag.begin.html");
    this.take(name.length, "entity.name.tag.html");
    // attributes up to `>`
    this.attributesUntilClose(startMeta);
    if (this.code(this.p) === 0x3e) this.take(1, "punctuation.definition.tag.end.html");
    // the CSS, up to `</style`
    const end = this.closing("</style");
    const cssMeta = this.child(block, "source.css");
    if (end > this.p) {
      const meta = this.out.meta;
      this.out.meta = cssMeta;
      const lineStart = t.lastIndexOf("\n", this.p - 1) + 1;
      scanCss(t.slice(this.p, end), this.out, t.slice(lineStart, this.p));
      this.out.meta = meta;
      this.p = end;
    }
    this.endTag(block, "style", "source.css-ignored-vscode", false);
  }

  /** The position of `close` (any case) from here, or the text's end. */
  private closing(close: string): number {
    this.lower ??= this.text.toLowerCase();
    const i = this.lower.indexOf(close, this.p);
    return i < 0 ? this.n : i;
  }

  /** `</name\s*>` (style) or `</name>` (script) as an embedded block's end tag. */
  private endTag(block: string, name: string, ignored: string, script: boolean): void {
    if (this.p >= this.n) return;
    const t = this.text;
    const em = this.child(block, "meta.tag.metadata." + name + ".end.html");
    this.out.meta = em;
    let j = this.p + 2 + name.length;
    if (!script) while (j < this.n && isWs(t.charCodeAt(j))) j++;
    if (t.charCodeAt(j) !== 0x3e) {
      // no `>`: the block goes on (to the text's end, as the grammar's end never matches)
      this.out.meta = block;
      this.take(this.n - this.p);
      return;
    }
    this.take(1, "punctuation.definition.tag.begin.html " + ignored);
    this.take(1, "punctuation.definition.tag.begin.html");
    this.take(name.length, "entity.name.tag.html");
    if (j > this.p) this.take(j - this.p);
    this.take(1, "punctuation.definition.tag.end.html");
  }

  /** A start tag's attributes, up to its `>` (not taken). */
  private attributesUntilClose(meta: string): void {
    while (this.p < this.n) {
      const c = this.code(this.p);
      if (c === 0x3e) return;
      this.out.meta = meta;
      if (isWs(c)) {
        this.whitespace();
        continue;
      }
      this.attribute(HTML, meta);
    }
  }

  private script(name: string): void {
    const t = this.text;
    const block = this.child(this.out.meta, "meta.embedded.block.html");
    const startMeta = this.child(block, "meta.tag.metadata.script.start.html");
    this.out.meta = startMeta;
    this.take(1, "punctuation.definition.tag.begin.html");
    this.take(name.length, "entity.name.tag.html");
    // attributes up to `>`, or to a `type` that isn't JavaScript's
    let content = "js";
    while (this.p < this.n) {
      const c = this.code(this.p);
      if (c === 0x3e) break;
      this.out.meta = startMeta;
      if (isWs(c)) {
        this.whitespace();
        continue;
      }
      if ((c === 0x74 || c === 0x54) && this.exec(SCRIPT_TYPE_OTHER)) {
        content = this.exec(SCRIPT_TYPE_HTML) ? "html" : "unknown";
        break;
      }
      this.attribute(HTML, startMeta);
    }
    if (content !== "js") this.attributesUntilClose(startMeta);
    if (this.code(this.p) === 0x3e) {
      this.out.meta = startMeta;
      this.take(1, "punctuation.definition.tag.end.html");
    }
    const end = this.closing("</script");
    if (end > this.p) {
      const code = t.slice(this.p, end);
      if (content === "js") this.scriptJs(code, block);
      else if (content === "html") {
        const meta = this.out.meta;
        this.out.meta = this.child(block, "text.html.basic");
        scanHtml(code, this.out);
        this.out.meta = meta;
      } else {
        this.out.meta = this.child(block, "source.unknown");
        this.out.emit(code);
      }
      this.p = end;
    }
    if (this.p >= this.n) return;
    // `<` ends the content; `/script>` the element
    const em = this.child(block, "meta.tag.metadata.script.end.html");
    this.out.meta = em;
    this.take(
      1,
      content === "js"
        ? "punctuation.definition.tag.begin.html source.js-ignored-vscode"
        : content === "html"
          ? "punctuation.definition.tag.begin.html text.html.basic"
          : "punctuation.definition.tag.begin.html",
    );
    if (this.code(this.p + 1 + name.length) === 0x3e) {
      this.take(1, "punctuation.definition.tag.begin.html");
      this.take(name.length, "entity.name.tag.html");
      this.take(1, "punctuation.definition.tag.end.html");
    }
  }

  /** A `<script>`'s JavaScript: `//` and `/* *\/` comments at its top level are the HTML grammar's. */
  private scriptJs(code: string, block: string): void {
    const prefix = this.stackOf(this.child(block, "source.js"));
    embedJs(code, prefix, this.out);
    this.p += code.length;
  }

  // ------------------------------------------------------------------------------- SVG, MathML

  /** `<svg …` / `<math …`: the element, its start tag (attributes inline when `>` is on its line). */
  private foreignRoot(name: string, family: number): boolean {
    const elementMeta = this.child(this.out.meta, "meta.element.structure." + name + ".html");
    const el: Frame = {
      kind: ELEMENT,
      meta: elementMeta,
      end: name.toLowerCase(),
      family,
      root: true,
      tagMeta: "",
    };
    this.startTag(
      name,
      family,
      el,
      "meta.tag.structure." + name + ".start.html",
      "meta.tag.structure.start.html",
      "",
      false,
    );
    return true;
  }

  /**
   * A start tag of an SVG / MathML element: with its `>` on the line, its attributes have the
   * element's meta only; else the rest of the tag is `fallback`'s. `selfClosing`: `/>` ends it
   * (and the element).
   */
  private startTag(
    name: string,
    family: number,
    el: Frame,
    tagMeta: string,
    fallback: string,
    mark: string,
    child: boolean,
  ): void {
    const t = this.text;
    this.stack.push(el);
    const start = this.p;
    this.p += 1 + name.length;
    const gt = this.inlineEnd();
    this.p = start;
    const selfClosing = gt >= 0 && child && t.charCodeAt(gt - 1) === 0x2f;
    const tm = this.child(
      el.meta,
      selfClosing ? tagMeta.replace(/\.start\.html$/, ".void.html") : tagMeta,
    );
    this.out.meta = tm;
    this.take(1, "punctuation.definition.tag.begin.html");
    this.take(name.length, mark ? "entity.name.tag.html " + mark : "entity.name.tag.html");
    if (gt >= 0) {
      this.inlineAttributes(selfClosing ? gt - 1 : gt, family, el.meta);
      this.out.meta = tm;
      this.take(gt + 1 - this.p, "punctuation.definition.tag.end.html");
      if (selfClosing) this.pop();
      return;
    }
    // the tag goes on over lines
    const f = this.push(TAG, fallback, child ? "(?=/>)" : ">", family);
    f.tagMeta = f.meta;
  }

  /**
   * `(([^"'>]|"[^"]*"|'[^']*')*)(>)` from here on the line: the `>`'s position, or -1. Quotes stay
   * on the line.
   */
  private inlineEnd(): number {
    const t = this.text;
    let i = this.p;
    while (i < this.n) {
      const c = t.charCodeAt(i);
      if (c === 0x3e) return i;
      if (c === 10) return -1;
      if (c === 0x22 || c === 0x27) {
        const q = t.indexOf(c === 0x22 ? '"' : "'", i + 1);
        const nl = t.indexOf("\n", i + 1);
        if (q < 0 || (nl >= 0 && nl < q)) {
          // `[^"'>]` can't take a quote: the group stops here
          return -1;
        }
        i = q + 1;
        continue;
      }
      i++;
    }
    return -1;
  }

  /** Attributes up to `end`, as a capture (its own text: attributes end at its end). */
  private inlineAttributes(end: number, family: number, meta: string): void {
    const sub = new Scanner(this.text.slice(this.p, end), this.out);
    sub.stack[0] = { kind: TAG, meta, end: "\u0000", family, root: false, tagMeta: meta };
    sub.run();
    this.p = end;
    this.out.meta = meta;
  }

  /** Inside an SVG / MathML element: its end tag, child elements, comments, text. */
  private element(f: Frame): void {
    const t = this.text;
    const c = this.code(this.p);
    if (c === 0x3c && this.code(this.p + 1) === 0x2f) {
      // `(</)(\2)\s*(>)`, or (children) any other closing tag ends it
      const s = this.p + 2;
      if (t.slice(s, s + f.end.length).toLowerCase() === f.end) {
        let j = s + f.end.length;
        while (j < this.n && isWs(t.charCodeAt(j))) j++;
        if (t.charCodeAt(j) === 0x3e) {
          const endMeta = this.endMetaOf(f);
          this.out.meta = this.child(f.meta, endMeta);
          this.take(2, "punctuation.definition.tag.begin.html");
          this.take(
            f.end.length,
            f.tagMeta ? "entity.name.tag.html " + f.tagMeta : "entity.name.tag.html",
          );
          if (j > this.p) this.take(j - this.p);
          this.take(1, "punctuation.definition.tag.end.html");
          this.pop();
          return;
        }
      }
      if (!f.root && isWord(this.code(s))) return this.pop();
    }
    if (c === 0x2f && this.code(this.p + 1) === 0x3e && !f.root) {
      // `(/>)`: the end's `$2` (the name) didn't take part
      this.out.meta = this.child(f.meta, (f as Frame & { slashEndMeta: string }).slashEndMeta);
      this.take(2, "punctuation.definition.tag.end.html");
      return this.pop();
    }
    if (c === 0x3c) {
      if (this.markup(f.family)) return;
      this.take(1, "invalid.illegal.bad-angle-bracket.html");
      return;
    }
    let j = this.p + 1;
    while (j < this.n) {
      const d = t.charCodeAt(j);
      if (d === 0x3c || d === 0x2f) break;
      j++;
    }
    this.take(j - this.p);
  }

  /** An element's end tag meta (`meta.tag.structure.svg.g.end.html`). */
  private endMetaOf(f: Frame): string {
    return f.root
      ? "meta.tag.structure." + f.end + ".end.html"
      : (f as Frame & { endMeta: string }).endMeta;
  }

  /** `<name` inside SVG / MathML. */
  private foreignTag(family: number): boolean {
    const t = this.text;
    const p = this.p;
    if (this.code(p + 1) === 0x2f) return this.invalidTag();
    const fam = family === SVG ? "svg" : "math";
    // the element lists ((?i), then `(?=\s|/?>)`)
    let j = p + 1;
    while (
      j < this.n &&
      (isWord(t.charCodeAt(j)) || t.charCodeAt(j) === 0x2d || t.charCodeAt(j) === 0x3a)
    )
      j++;
    const after = this.code(j);
    const ends = isWs(after) || after === 0x3e || (after === 0x2f && this.code(j + 1) === 0x3e);
    // the longest listed name that ends there
    let name = "";
    let kind: [string, string] | undefined;
    for (let e = j; e > p + 1; e--) {
      const a = this.code(e);
      if (!(isWs(a) || a === 0x3e || (a === 0x2f && this.code(e + 1) === 0x3e))) continue;
      const k = FOREIGN.get(fam + ":" + t.slice(p + 1, e).toLowerCase());
      if (k) {
        name = t.slice(p + 1, e);
        kind = k;
        break;
      }
    }
    void ends;
    let cat: string;
    let mark: string;
    let elMeta: string;
    let tagBase: string;
    if (kind) {
      [cat, mark] = kind;
      elMeta = "meta.element." + cat + "." + fam + "." + name + ".html";
      tagBase = "meta.tag." + cat + "." + fam + "." + name;
    } else {
      // `(<)(([:\w]+))(?=\s|/?>)` / `(<)((\w[^>\s]*))(?=\s|/?>)`: invalid
      if (!isWord(this.code(p + 1))) return false;
      let e = p + 2;
      while (e < this.n && !isWs(t.charCodeAt(e)) && t.charCodeAt(e) !== 0x3e) e++;
      // `(?=\s|/?>)` after the name: back off to where it holds
      while (
        e > p + 1 &&
        !(
          isWs(this.code(e)) ||
          this.code(e) === 0x3e ||
          (this.code(e) === 0x2f && this.code(e + 1) === 0x3e)
        )
      )
        e--;
      if (e <= p + 1) return this.invalidTag();
      name = t.slice(p + 1, e);
      cat = "other";
      mark = "invalid.illegal.unrecognized-tag.html";
      elMeta = "meta.element.other.invalid.html";
      tagBase = "meta.tag.other.invalid";
    }
    // past a (pathological) depth, elements add no more meta scopes: the stacks' length would make
    // the time quadratic, and no theme tells such depths apart
    const deep = this.stack.length > MAX_DEPTH;
    const el = {
      kind: ELEMENT,
      meta: deep ? this.top().meta : this.child(this.top().meta, elMeta),
      end: name.toLowerCase(),
      family,
      root: false,
      tagMeta: mark,
      endMeta: tagBase + ".end.html",
      slashEndMeta: kind ? "meta.tag." + cat + "." + fam + "..end.html" : tagBase + ".end.html",
    } as Frame & { endMeta: string; slashEndMeta: string };
    this.startTag(
      name,
      family,
      el,
      tagBase + ".start.html",
      "meta.tag." + (kind ? cat : "other.invalid") + ".start.html",
      mark,
      true,
    );
    return true;
  }
}
