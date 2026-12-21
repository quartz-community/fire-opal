// CSS's TextMate scopes, as VS Code's (and Shiki's) CSS grammar gives them. Prism's CSS tokens are
// coarser than the grammar's contexts (a selector is one token, a value plain text), so this scoper
// reads the stream's text and follows the grammar itself: a stack of its begin/end rules (rule
// lists, values, selectors, functions, at-rules), each step trying the rule's patterns in the
// grammar's order at the current position, with the grammar's word lists (css-words.ts). The
// grammar matches line by line: lookaheads stop at the line's end. Linear: the lookaheads that
// scan forward (`[^{]*;` and the like) use positions cached per character, and the scan only moves
// forward.
import type { Emitter, Scoper } from "./emit";
import { CSS_WORDS as W } from "./css-words";

const sticky = (s: string, flags = "iym") => new RegExp(s, flags);

const PROPERTY_NAMES = sticky(W.propertyNames);
const VENDORED_PROPERTY_NAMES = sticky(W.vendoredPropertyNames);
const KEYWORD_LISTS: Array<[RegExp, string]> = [
  [sticky(W.keywords), "support.constant.property-value.css"],
  [sticky(W.listStyleTypes), "support.constant.property-value.list-style-type.css"],
  [sticky(W.vendoredValues), "support.constant.vendored.property-value.css"],
  [sticky(W.fontNames), "support.constant.font-name.css"],
];
const COLOR_LISTS: Array<[RegExp, string]> = [
  [sticky(W.colorStandard), "support.constant.color.w3c-standard-color-name.css"],
  [sticky(W.colorExtended), "support.constant.color.w3c-extended-color-name.css"],
  [sticky(W.colorCurrent), "support.constant.color.current.css"],
  [sticky(W.colorSystem), "invalid.deprecated.color.system.css"],
];
const TAG_NAMES = sticky(W.tagNames);
const PSEUDO_CLASSES = sticky(W.pseudoClasses);
const PSEUDO_ELEMENTS = sticky(W.pseudoElements);
const MEDIA_FEATURES = sticky(W.mediaFeatures);

const ID = "[-A-Z_a-z\\u0080-\\uffff](?:[-0-9A-Z_a-z\\u0080-\\uffff]|\\\\(?:[0-9a-fA-F]{1,6}|.))*";
const VARIABLE = sticky("(?<![-\\w])--" + ID);
const IDENT = sticky(ID);
const NUMBER = sticky(
  "(?<![-\\w])[-+]?(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)(?:(?<=[0-9])E[-+]?[0-9]+)?(?:(%)|(deg|grad|rad|turn|Hz|kHz|ch|cm|em|ex|fr|in|mm|mozmm|pc|pt|px|q|rem|rch|rex|rlh|ic|ric|rcap|vh|vw|vb|vi|svh|svw|svb|svi|dvh|dvw|dvb|dvi|lvh|lvw|lvb|lvi|vmax|vmin|cqw|cqi|cqh|cqb|cqmin|cqmax|dpi|dpcm|dppx|s|ms)\\b)?",
);
const HEX = sticky("#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\\b");
const UNICODE_RANGE = sticky(
  "(?<![-\\w])[Uu]\\+[?0-9a-fA-F]{1,6}(?:(-)[0-9a-fA-F]{1,6})?(?![-\\w])",
);
const IMPORTANT = sticky("!\\s*important(?![-\\w])", "ym");
const CUSTOM_TAG = sticky("(?<![-@\\w])(?=[a-z]\\w*-)(?:(?![A-Z])[-\\w])+(?![-(\\w])", "ym");
const CLASS = sticky(
  "\\.((?:[-0-9A-Z_a-z\\u0080-\\uffff]|\\\\(?:[0-9a-fA-F]{1,6}|.))+)(?=$|[#&)+,.:>\\[{|~\\s]|/\\*)",
);
const IDSEL = sticky(
  "#(-?(?![0-9])(?:[-0-9A-Z_a-z\\u0080-\\uffff]|\\\\(?:[0-9a-fA-F]{1,6}|.))+)(?=$|[#&)+,.:>\\[{|~\\s]|/\\*)",
);
const BAD_ID = sticky(
  "(?<![-@\\w])[#.](?:-?[0-9]|-(?=$|[#&)+,.:>\\[{|~\\s]|/\\*)|(?:[-0-9A-Z_a-z\\u0080-\\uffff]|\\\\(?:[0-9a-fA-F]{1,6}|.))*(?:[\\]!\"%'(*;<?@^`|}]|/(?!\\*)|&(?=[-0-9A-Z_a-z\\u0080-\\uffff]))+)(?:[-0-9A-Z_a-z\\u0080-\\uffff]|\\\\(?:[0-9a-fA-F]{1,6}|.))*",
);
const FUNCTIONAL_PSEUDO = sticky(
  ":(dir|lang|not|has|matches|where|is|nth-(?:last-)?(?:child|of-type))\\(",
);
const NTH = sticky("[-+]?(\\d+n?|n)(\\s*[-+]\\s*\\d+)?");
const PARITY = sticky("even|odd");
const DIRECTION = sticky("(?<![-\\w])(ltr|rtl)(?![-\\w])");
const KEYFRAME_OFFSET = sticky(
  "(?<![-\\w])(from|to)(?![-\\w])|([-+]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)%)",
);
const GRADIENT_WORDS = sticky("(?<![-\\w])(from|to|at|in|hue)(?![-\\w])");
const SHAPE_WORDS = sticky("(?<=\\s|^|\\*/)(at|round)(?=\\s|/\\*|$)");
const STEP_WORDS = sticky("(?<![-\\w])(start|end)(?=\\s*\\)|$)");
const DENSITY = sticky('(?<=[",\\s]|\\*/|^)\\d+x(?=["\'),\\s]|/\\*|$)');
const MEDIA_TYPES = sticky(
  "(?<=^|[,\\s]|\\*/)(?:(all|print|screen|speech)|(aural|braille|embossed|handheld|projection|tty|tv))(?=$|[,;{\\s]|/\\*)",
);
const MEDIA_ONLY_NOT = sticky("(?<=\\s|^|,|\\*/)(only|not)(?=[{\\s]|/\\*|$)");
const MEDIA_AND = sticky("(?<=\\s|^|\\*/|\\))and(?=\\s|/\\*|$)");
const MEDIA_KEYWORDS = sticky(
  "(?<=^|[:\\s]|\\*/)(?:portrait|landscape|progressive|interlace|fullscreen|standalone|minimal-ui|browser|hover)(?=[)\\s]|$)",
);
const RATIO = sticky("(\\d+)(\\s*)(/)(\\s*)(\\d+)");
const FEATURE_OPERATORS = sticky("(?<=[()\\s]|^|\\*/)(and|not|or)(?=[()\\s]|/\\*|$)");
const SHARED_NAMES = sticky(
  "header|image|label|marquee|mask|nav|ruby|shadow|span|style|color-profile|line|text",
);
const SHARED_NAMES_2 = sticky("content|font|mark|cursor|filter");
const SHARED_PSEUDO = sticky(
  "active|any-link|checked|disabled|empty|enabled|first|(?:first|last|only)-(?:child|of-type)|focus|focus-visible|focus-within|fullscreen|host|hover|in-range|indeterminate|invalid|link|out-of-range|playing|paused|read-only|read-write|required|root|scope|target|unresolved|valid|visited",
);

interface Fn {
  re: RegExp;
  name: string;
  meta: string;
  kind: number;
}
const F_PLAIN = 0;
const F_CALC = 1;
const F_GRADIENT = 2;
const F_MISC = 3;
const F_SHAPE = 4;
const F_STEPS = 5;
const F_URL = 6;
const F_VAR = 7;
const F_NEST = 8;
const fn = (words: string, name: string, meta: string, kind: number, flags = "iym"): Fn => ({
  re: sticky("(?<![-\\w])(" + words + ")\\(", flags),
  name,
  meta,
  kind,
});
const FUNCTIONS: Fn[] = [
  fn("calc", "support.function.calc.css", "meta.function.calc.css", F_CALC),
  fn(
    "rgba?|hsla?|hwb|lab|oklab|lch|oklch|color",
    "support.function.misc.css",
    "meta.function.color.css",
    F_PLAIN,
  ),
  fn(
    "(?:-(?:webkit-|moz-|o-))?(?:repeating-)?(?:linear|radial|conic)-gradient",
    "support.function.gradient.css",
    "meta.function.gradient.css",
    F_GRADIENT,
  ),
  fn(
    "-webkit-gradient",
    "invalid.deprecated.gradient.function.css",
    "meta.function.gradient.invalid.deprecated.gradient.css",
    F_PLAIN,
  ),
  fn(
    "annotation|attr|blur|brightness|character-variant|clamp|contrast|counters?|cross-fade|drop-shadow|element|fit-content|format|grayscale|hue-rotate|color-mix|image-set|invert|local|max|min|minmax|opacity|ornaments|repeat|saturate|sepia|styleset|stylistic|swash|symbols|cos|sin|tan|acos|asin|atan2??|hypot|sqrt|pow|log|exp|abs|sign|if|style",
    "support.function.misc.css",
    "meta.function.misc.css",
    F_MISC,
  ),
  fn(
    "circle|ellipse|inset|polygon|rect",
    "support.function.shape.css",
    "meta.function.shape.css",
    F_SHAPE,
  ),
  fn(
    "cubic-bezier|steps",
    "support.function.timing-function.css",
    "meta.function.timing-function.css",
    F_STEPS,
  ),
  fn(
    "(?:translate|scale|rotate)(?:[XYZ]|3D)?|matrix(?:3D)?|skew[XY]?|perspective",
    "support.function.transform.css",
    "",
    F_PLAIN,
  ),
  {
    re: sticky("(?<![-@\\w])(url)\\("),
    name: "support.function.url.css",
    meta: "meta.function.url.css",
    kind: F_URL,
  },
  {
    re: sticky("(?<![-\\w])(--" + ID + ")\\(", "ym"),
    name: "support.function.custom.css",
    meta: "meta.function.custom.css",
    kind: F_PLAIN,
  },
  fn("var", "support.function.misc.css", "meta.function.variable.css", F_VAR),
];

// frames: the grammar's begin/end rules
const TOP = 0; // $self
const RULES = 1; // a rule list (and at-rule bodies with the rule list's innards and $self)
const SELF_BODY = 2; // an at-rule body with $self only
const VALUE = 3;
const SELECTOR = 4;
const ATTRIBUTE = 5;
const FUNCTION = 6;
const GROUP = 7;
const MEDIA_HEADER = 8;
const MEDIA_PARENS = 9;
const SUPPORTS_HEADER = 10;
const FEATURE = 11;
const KEYFRAMES_HEADER = 12;
const KEYFRAMES_BODY = 13;
const LAYER_HEADER = 14;
const AT_HEADER = 15; // a header without patterns, up to `;` or `{`
const WRAPPER = 16; // after an at-rule's header: up to its body's `{`
const IMPORT = 17;
const PSEUDO = 18; // :not( … ), :nth-child( … ), …
const AT_LINE = 19; // `@name …;` on one line
const NAME_HEADER = 20; // @counter-style's header

interface Frame {
  kind: number;
  /** The meta scopes inside it (space-separated, the parent's included). */
  meta: string;
  /** The scope of its closing punctuation. */
  end: string;
  /** Kind-specific: a function's kind, a wrapper's body, a pseudo-class's name. */
  sub: number;
  /** A wrapper's body: the body's meta, begin and end punctuation, frame kind; whether `;` ends it. */
  body?: Body;
}
interface Body {
  meta: string;
  begin: string;
  end: string;
  kind: number;
  /** `;` ends the at-rule (scope of the `;`, "" when the `;` is left to the parent). */
  semi?: string;
}

const MEDIA_BODY: Body = {
  meta: "meta.at-rule.media.body.css",
  begin: "punctuation.section.media.begin.bracket.curly.css",
  end: "punctuation.section.media.end.bracket.curly.css",
  kind: RULES,
};
const SUPPORTS_BODY: Body = {
  meta: "meta.at-rule.supports.body.css",
  begin: "punctuation.section.supports.begin.bracket.curly.css",
  end: "punctuation.section.supports.end.bracket.curly.css",
  kind: SELF_BODY,
  semi: "",
};
const LAYER_BODY: Body = {
  meta: "meta.at-rule.layer.body.css",
  begin: "punctuation.section.layer.begin.bracket.curly.css",
  end: "punctuation.section.layer.end.bracket.curly.css",
  kind: SELF_BODY,
  semi: "punctuation.terminator.rule.css",
};
const KEYFRAMES_BODY_: Body = {
  meta: "meta.at-rule.keyframes.body.css",
  begin: "punctuation.section.keyframes.begin.bracket.curly.css",
  end: "punctuation.section.keyframes.end.bracket.curly.css",
  kind: KEYFRAMES_BODY,
};
const COUNTER_BODY: Body = {
  meta: "meta.at-rule.counter-style.body.css",
  begin: "punctuation.section.property-list.begin.bracket.curly.css",
  end: "punctuation.section.property-list.end.bracket.curly.css",
  kind: RULES,
};
const GENERIC_BODY: Body = {
  meta: "meta.at-rule.body.css",
  begin: "punctuation.section.begin.bracket.curly.css",
  end: "punctuation.section.end.bracket.curly.css",
  kind: RULES,
};
const DOCUMENT_BODY: Body = {
  meta: "meta.at-rule.document.body.css",
  begin: "punctuation.section.document.begin.bracket.curly.css",
  end: "punctuation.section.document.end.bracket.curly.css",
  kind: SELF_BODY,
};

const isSpace = (c: number) => c === 32 || c === 9 || c === 13 || c === 12;
/** `[-\w]` (with Oniguruma's Unicode `\w`: anything from U+0080 counts). */
const isWordDash = (c: number) =>
  (c >= 0x61 && c <= 0x7a) ||
  (c >= 0x41 && c <= 0x5a) ||
  (c >= 0x30 && c <= 0x39) ||
  c === 0x5f ||
  c === 0x2d ||
  c >= 0x80;
const isLetterDash = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x2d;

/** Scopes CSS `text` into `out` (its meta scopes around everything: the caller's). */
export function scanCss(text: string, out: Emitter, before = ""): void {
  // `before`: the line's text before the CSS (in a `<style>`), which lookbehinds see
  new Scanner(before + text, out, before.length).run();
}

export const css: Scoper = (segs, out) => {
  let text = "";
  for (const s of segs) text += s.text;
  scanCss(text, out);
};

class Scanner {
  private p = 0;
  private readonly n: number;
  private readonly stack: Frame[];
  private readonly base: string;
  /** Cached next positions of a character (the scan only moves forward). */
  private readonly nextAt = new Map<number, number>();
  private readonly metas = new Map<string, Map<string, string>>();

  constructor(
    private readonly text: string,
    private readonly out: Emitter,
    start = 0,
  ) {
    this.p = start;
    this.n = text.length;
    this.base = out.meta;
    this.stack = [{ kind: TOP, meta: out.meta, end: "", sub: 0 }];
  }

  run(): void {
    const { stack } = this;
    while (this.p < this.n) {
      const f = stack[stack.length - 1]!;
      this.out.meta = f.meta;
      switch (f.kind) {
        case TOP:
          this.self(f);
          break;
        case RULES:
          this.rules(f);
          break;
        case SELF_BODY:
          if (!this.close(f)) this.self(f);
          break;
        case VALUE:
          this.value(f);
          break;
        case SELECTOR:
          this.selector(f);
          break;
        case ATTRIBUTE:
          this.attribute(f);
          break;
        case FUNCTION:
          this.function(f);
          break;
        case GROUP:
          if (!this.close(f) && !this.propertyValue()) this.plain();
          break;
        case MEDIA_HEADER:
          if (!this.headerEnd()) this.mediaQuery(f);
          break;
        case MEDIA_PARENS:
          this.mediaParens(f);
          break;
        case SUPPORTS_HEADER:
          if (!this.headerEnd()) this.supports(f);
          break;
        case FEATURE:
          if (!this.close(f)) this.supports(f);
          break;
        case KEYFRAMES_HEADER:
        case NAME_HEADER:
          this.nameHeader(f);
          break;
        case KEYFRAMES_BODY:
          this.keyframes(f);
          break;
        case LAYER_HEADER:
          if (!this.headerEnd()) this.layerNames();
          break;
        case AT_HEADER:
          if (!this.headerEnd()) this.plain();
          break;
        case WRAPPER:
          this.wrapper(f);
          break;
        case IMPORT:
          this.import(f);
          break;
        case PSEUDO:
          this.pseudo(f);
          break;
        case AT_LINE:
          if (this.at(0x3b)) {
            this.emit(";", "punctuation.terminator.rule.css");
            this.pop();
          } else this.plain();
          break;
      }
    }
    this.out.meta = this.base;
  }

  // ------------------------------------------------------------------------------- helpers

  private code(i: number): number {
    return i < this.n ? this.text.charCodeAt(i) : -1;
  }
  private at(c: number): boolean {
    return this.code(this.p) === c;
  }
  private emit(t: string, scope = ""): void {
    this.p += t.length;
    this.out.emit(t, scope);
  }
  private take(len: number, scope = ""): void {
    this.emit(this.text.slice(this.p, this.p + len), scope);
  }
  private next(c: number, from: number): number {
    let v = this.nextAt.get(c);
    if (v === undefined || v < from) {
      v = this.text.indexOf(String.fromCharCode(c), from);
      if (v < 0) v = this.n;
      this.nextAt.set(c, v);
    }
    return v;
  }
  private eol(from: number): number {
    return this.next(10, from);
  }
  /** Spaces from `i` on the line (the line's `\n` excluded). */
  private ws(i: number): number {
    while (i < this.n && isSpace(this.text.charCodeAt(i))) i++;
    return i;
  }
  private exec(re: RegExp, i = this.p): RegExpExecArray | null {
    re.lastIndex = i;
    return re.exec(this.text);
  }
  private child(parent: string, meta: string): string {
    if (!meta) return parent;
    let m = this.metas.get(parent);
    if (m === undefined) this.metas.set(parent, (m = new Map()));
    let s = m.get(meta);
    if (s === undefined) m.set(meta, (s = parent ? parent + " " + meta : meta));
    return s;
  }
  private push(kind: number, meta: string, end = "", sub = 0, body?: Body): Frame {
    const top = this.stack[this.stack.length - 1]!;
    const f: Frame = { kind, meta: this.child(top.meta, meta), end, sub, body };
    this.stack.push(f);
    this.out.meta = f.meta;
    return f;
  }
  private pop(): void {
    if (this.stack.length > 1) this.stack.pop();
    this.out.meta = this.stack[this.stack.length - 1]!.meta;
  }
  /** One piece of text nothing matched: a run of `[-\w]`, spaces, or one character. */
  private plain(scope = ""): void {
    const c = this.code(this.p);
    let j = this.p + 1;
    if (isWordDash(c)) while (j < this.n && isWordDash(this.text.charCodeAt(j))) j++;
    else if (isSpace(c) || c === 10)
      while (j < this.n && (isSpace(this.text.charCodeAt(j)) || this.text.charCodeAt(j) === 10))
        j++;
    this.take(j - this.p, scope);
  }
  /** The frame's closing `}` (or `)` / `]`): emits it and pops. */
  private close(f: Frame): boolean {
    const c = this.code(this.p);
    const want = f.kind === FUNCTION || f.kind === FEATURE || f.kind === PSEUDO ? 0x29 : 0x7d;
    if (c !== want) return false;
    this.take(1, f.end);
    this.pop();
    return true;
  }
  /** `(?=\s*[;{])`: an at-rule header's end. */
  private headerEnd(): boolean {
    const c = this.code(this.ws(this.p));
    if (c !== 0x3b && c !== 0x7b) return false;
    this.pop();
    return true;
  }

  // ------------------------------------------------------------------------------- shared patterns

  private comment(): boolean {
    if (!this.at(0x2f) || this.code(this.p + 1) !== 0x2a) return false;
    const close = this.text.indexOf("*/", this.p + 2);
    this.emit("/*", "comment.block.css punctuation.definition.comment.begin.css");
    if (close < 0) {
      this.take(this.n - this.p, "comment.block.css");
      return true;
    }
    this.take(close - this.p, "comment.block.css");
    this.emit("*/", "comment.block.css punctuation.definition.comment.end.css");
    return true;
  }

  private escape(scope = ""): boolean {
    if (!this.at(0x5c)) return false;
    const pre = scope ? scope + " " : "";
    let j = this.p + 1;
    while (j < this.n && j < this.p + 7 && isHex(this.text.charCodeAt(j))) j++;
    if (j > this.p + 1) {
      this.take(j - this.p, pre + "constant.character.escape.codepoint.css");
      return true;
    }
    const c = this.code(this.p + 1);
    if (c === 10 || c === -1) {
      // `\\$\s*` … `^(?<!\G)`: the line's end
      this.take(c === 10 ? 2 : 1, pre + "constant.character.escape.newline.css");
      return true;
    }
    this.take(c >= 0xd800 && c <= 0xdbff ? 3 : 2, pre + "constant.character.escape.css");
    return true;
  }

  /** Text with escapes in it (captures with `#escapes`). */
  private withEscapes(t: string, scope: string): void {
    let i = t.indexOf("\\");
    if (i < 0) return this.emit(t, scope);
    const end = this.p + t.length;
    while (this.p < end) {
      i = this.text.indexOf("\\", this.p);
      if (i < 0 || i >= end) {
        this.take(end - this.p, scope);
        break;
      }
      if (i > this.p) this.take(i - this.p, scope);
      const before = this.p;
      this.escape(scope);
      if (this.p > end) {
        // an escape running past the capture: never with the grammar's own regexes
        this.p = before;
        this.take(end - before, scope);
      }
    }
  }

  private string(scope = ""): boolean {
    const q = this.code(this.p);
    if (q !== 0x22 && q !== 0x27) return false;
    const kind =
      (scope ? scope + " " : "") +
      (q === 0x22 ? "string.quoted.double.css" : "string.quoted.single.css");
    const eol = this.eol(this.p);
    // the closing quote on this line (escapes skipped)
    let j = this.p + 1;
    while (j < eol) {
      const c = this.text.charCodeAt(j);
      if (c === q) break;
      j += c === 0x5c ? 2 : 1;
    }
    this.take(1, kind + " punctuation.definition.string.begin.css");
    if (j < eol) {
      this.stringBody(j, kind);
      this.take(1, kind + " punctuation.definition.string.end.css");
      return true;
    }
    // unclosed: invalid up to the line's end (a backslash before it continues the string)
    const unclosed = this.p < eol ? kind + " invalid.illegal.unclosed.string.css" : kind;
    this.stringBody(Math.min(eol, this.n), unclosed);
    return true;
  }

  private stringBody(end: number, scope: string): void {
    while (this.p < end) {
      const i = this.text.indexOf("\\", this.p);
      if (i < 0 || i >= end) {
        this.take(end - this.p, scope);
        return;
      }
      if (i > this.p) this.take(i - this.p, scope);
      this.escape(scope);
    }
  }

  private regex(re: RegExp, scope: string): boolean {
    const m = this.exec(re);
    if (!m || !m[0]) return false;
    this.emit(m[0], scope);
    return true;
  }

  /** The grammar's `#selector` begin: whether a selector starts here. */
  private selectorStarts(): boolean {
    const { text, p } = this;
    // (?<=^|(^|[^:])\s|[;{}]|\*/|\\(?:\h{1,6}|.))
    if (p > 0) {
      const b = text.charCodeAt(p - 1);
      const ok =
        b === 10 ||
        b === 0x3b ||
        b === 0x7b ||
        b === 0x7d ||
        (isSpace(b) && (p < 2 || text.charCodeAt(p - 2) !== 0x3a)) ||
        (b === 0x2f && p >= 2 && text.charCodeAt(p - 2) === 0x2a);
      if (!ok) return false;
    }
    const c = text.charCodeAt(p);
    const c1 = this.code(p + 1);
    let start = false;
    if (
      c === 0x26 ||
      c === 0x2a ||
      c === 0x2b ||
      c === 0x3e ||
      c === 0x5b ||
      c === 0x7c ||
      c === 0x7e ||
      (c >= 0x41 && c <= 0x5a) ||
      (c >= 0x61 && c <= 0x7a) ||
      c >= 0x80 ||
      c === 0x5c
    )
      start = true;
    else if (c === 0x23 || c === 0x2e) start = isWordDash(c1) || c1 === 0x5c;
    else if (c === 0x3a) {
      const d = c1 === 0x3a ? this.code(p + 2) : c1;
      start = isLetterDash(d);
    }
    if (!start) return false;
    // (?![-\w]*:+\s|[^{]*;|[^{]*}|[^:]+(::):+)
    let i = p;
    while (i < this.n && isWordDash(text.charCodeAt(i))) i++;
    if (text.charCodeAt(i) === 0x3a) {
      while (text.charCodeAt(i) === 0x3a) i++;
      const s = this.code(i);
      if (isSpace(s) || s === 10 || s === -1) return false;
    }
    const eol = this.eol(p);
    const brace = Math.min(this.next(0x7b, p), eol);
    if (this.next(0x3b, p) < brace || this.next(0x7d, p) < brace) return false;
    const colon = this.next(0x3a, p + 1);
    if (
      colon < eol &&
      text.charCodeAt(colon + 1) === 0x3a &&
      text.charCodeAt(colon + 2) === 0x3a &&
      colon > p
    )
      return false;
    return true;
  }

  // ------------------------------------------------------------------------------- $self

  /** `$self`: comments, escapes, invalid combinators, selectors, at-rules, rule lists. */
  private self(_f: Frame): void {
    if (this.comment() || this.escape()) return;
    if (this.invalidCombinator()) return;
    const c = this.code(this.p);
    if (c !== 10 && !isSpace(c) && this.selectorStarts()) {
      this.push(SELECTOR, "meta.selector.css");
      return;
    }
    if (c === 0x40 && this.atRule()) return;
    if (c === 0x7b) {
      this.push(
        RULES,
        "meta.property-list.css",
        "punctuation.section.property-list.end.bracket.curly.css",
      );
      this.out.emit("{", "punctuation.section.property-list.begin.bracket.curly.css");
      this.p++;
      return;
    }
    this.plain();
  }

  private invalidCombinator(): boolean {
    const t = this.text;
    if (t.startsWith("/deep/", this.p)) {
      this.emit("/deep/", "invalid.deprecated.combinator.css");
      return true;
    }
    if (t.startsWith(">>>", this.p)) {
      this.emit(">>>", "invalid.deprecated.combinator.css");
      return true;
    }
    return false;
  }

  private keyword(len: number, name: string): void {
    this.take(1, "keyword.control.at-rule." + name + ".css punctuation.definition.keyword.css");
    this.take(len - 1, "keyword.control.at-rule." + name + ".css");
  }

  /** The at-rules, at an `@`. */
  private atRule(): boolean {
    const { text, p } = this;
    let j = p + 1;
    while (j < this.n && isWordDash(text.charCodeAt(j))) j++;
    const name = text.slice(p + 1, j).toLowerCase();
    const after = this.code(j);
    /** `(?=[X\s]|/\*|$)` after the name, for the characters in `chars`. */
    const ends = (chars: string) =>
      after === -1 ||
      after === 10 ||
      isSpace(after) ||
      chars.includes(String.fromCharCode(after)) ||
      (after === 0x2f && this.code(j + 1) === 0x2a);
    if (name === "charset" && this.ws(0) === p && (isSpace(after) || after === 10)) {
      // only at the start of the text: `@charset "…";`
      this.push(AT_LINE, "meta.at-rule.charset.css");
      this.keyword(j - p, "charset");
      return true;
    }
    if (name === "import" && ends("\"'")) {
      this.push(IMPORT, "meta.at-rule.import.css");
      this.keyword(j - p, "import");
      return true;
    }
    if (name === "font-face") {
      const meta = this.child(
        this.stack[this.stack.length - 1]!.meta,
        "meta.at-rule.font-face.css",
      );
      this.out.meta = meta;
      this.keyword(j - p, "font-face");
      // its rule list only right after the name (`(?!\G)` ends the at-rule anywhere else)
      if (after === 0x7b) {
        this.stack.push({
          kind: RULES,
          meta: this.child(meta, "meta.property-list.css"),
          end: "punctuation.section.property-list.end.bracket.curly.css",
          sub: 0,
        });
        this.out.meta = meta;
        this.take(
          1,
          "meta.property-list.css punctuation.section.property-list.begin.bracket.curly.css",
        );
      }
      return true;
    }
    if (name === "page" && ends(":{")) {
      this.out.meta = this.child(this.stack[this.stack.length - 1]!.meta, "meta.at-rule.page.css");
      this.take(1, "keyword.control.at-rule.page.css punctuation.definition.keyword.css");
      this.take(j - p - 1, "keyword.control.at-rule.page.css");
      return true;
    }
    if (name === "media" && ends("(")) {
      this.push(WRAPPER, "", "", 0, MEDIA_BODY);
      this.push(MEDIA_HEADER, "meta.at-rule.media.header.css");
      this.take(1, "keyword.control.at-rule.media.css punctuation.definition.keyword.css");
      this.take(j - p - 1, "keyword.control.at-rule.media.css");
      return true;
    }
    if (name === "counter-style" && ends("\"';{")) {
      this.push(WRAPPER, "", "", 0, COUNTER_BODY);
      this.push(
        NAME_HEADER,
        "meta.at-rule.counter-style.header.css",
        "variable.parameter.style-name.css",
      );
      this.take(1, "keyword.control.at-rule.counter-style.css punctuation.definition.keyword.css");
      this.take(j - p - 1, "keyword.control.at-rule.counter-style.css");
      return true;
    }
    if (name === "document" && ends("\"';{")) {
      this.push(WRAPPER, "", "", 0, DOCUMENT_BODY);
      this.push(AT_HEADER, "meta.at-rule.document.header.css");
      this.take(1, "keyword.control.at-rule.document.css punctuation.definition.keyword.css");
      this.take(j - p - 1, "keyword.control.at-rule.document.css");
      return true;
    }
    if (/^(?:-(?:webkit|moz|o|ms)-)?keyframes$/.test(name) && ends("\"';{")) {
      this.push(WRAPPER, "", "", 0, KEYFRAMES_BODY_);
      this.push(
        KEYFRAMES_HEADER,
        "meta.at-rule.keyframes.header.css",
        "variable.parameter.keyframe-list.css",
      );
      this.take(1, "keyword.control.at-rule.keyframes.css punctuation.definition.keyword.css");
      this.take(j - p - 1, "keyword.control.at-rule.keyframes.css");
      return true;
    }
    if (name === "supports" && ends("(")) {
      this.push(WRAPPER, "", "", 0, SUPPORTS_BODY);
      this.push(SUPPORTS_HEADER, "meta.at-rule.supports.header.css");
      this.take(1, "keyword.control.at-rule.supports.css punctuation.definition.keyword.css");
      this.take(j - p - 1, "keyword.control.at-rule.supports.css");
      return true;
    }
    if (name === "layer" && ends(";{")) {
      this.push(WRAPPER, "", "", 0, LAYER_BODY);
      this.push(LAYER_HEADER, "meta.at-rule.layer.header.css");
      this.take(1, "keyword.control.at-rule.layer.css punctuation.definition.keyword.css");
      this.take(j - p - 1, "keyword.control.at-rule.layer.css");
      return true;
    }
    if (j === p + 1) return false;
    // `@name …;` alone on its line
    const eol = this.eol(p);
    const semi = this.next(0x3b, p);
    if (semi < eol && semi > j) {
      let k = semi + 1;
      while (k < eol && text.charCodeAt(k) === 0x73) k++;
      if (k === eol || (k === this.n && eol === this.n)) {
        this.push(AT_LINE, "meta.at-rule.header.css");
        this.take(1, "keyword.control.at-rule.css punctuation.definition.keyword.css");
        this.take(j - p - 1, "keyword.control.at-rule.css");
        return true;
      }
    }
    if (ends("({")) {
      this.push(WRAPPER, "", "", 0, GENERIC_BODY);
      this.push(AT_HEADER, "meta.at-rule.header.css");
      this.take(1, "keyword.control.at-rule.css punctuation.definition.keyword.css");
      this.take(j - p - 1, "keyword.control.at-rule.css");
      return true;
    }
    return false;
  }

  /** After an at-rule's header: its body at `{`; `;` ends some (`@layer a;`); nothing else matches. */
  private wrapper(f: Frame): void {
    const body = f.body!;
    const c = this.code(this.p);
    if (c === 0x7b) {
      this.pop();
      this.push(body.kind, body.meta, body.end);
      this.take(1, body.begin);
      return;
    }
    if (c === 0x3b && body.semi !== undefined) {
      if (body.semi) {
        this.take(1, body.semi);
        this.pop();
      } else this.pop();
      return;
    }
    this.plain();
  }

  // ------------------------------------------------------------------------------- rule lists

  private rules(f: Frame): void {
    if (this.close(f)) return;
    if (this.comment() || this.escape()) return;
    const c = this.code(this.p);
    if (c === 10 || isSpace(c)) return this.plain();
    if (c === 0x2d && this.regex(VARIABLE, "variable.css")) return;
    if (isWordDash(c)) {
      if (this.sharedName()) {
        this.push(SELECTOR, "meta.selector.css");
        return;
      }
      if (this.regex(PROPERTY_NAMES, "meta.property-name.css support.type.property-name.css"))
        return;
      if (
        this.regex(
          VENDORED_PROPERTY_NAMES,
          "meta.property-name.css support.type.vendored.property-name.css",
        )
      )
        return;
    }
    if (this.selectorStarts()) {
      this.push(SELECTOR, "meta.selector.css");
      return;
    }
    if (isLetterDash(c) && !isLetterDash(this.code(this.p - 1))) {
      let j = this.p + 1;
      while (j < this.n && isLetterDash(this.text.charCodeAt(j))) j++;
      this.take(j - this.p, "meta.property-name.css");
      return;
    }
    if (c === 0x3a) {
      this.take(1, "punctuation.separator.key-value.css");
      this.push(VALUE, "");
      const j = this.ws(this.p);
      if (j > this.p) this.take(j - this.p);
      this.stack[this.stack.length - 1]!.meta = this.child(f.meta, "meta.property-value.css");
      this.out.meta = this.stack[this.stack.length - 1]!.meta;
      return;
    }
    if (c === 0x3b) return this.take(1, "punctuation.terminator.rule.css");
    // $self
    if (this.invalidCombinator()) return;
    if (c === 0x40 && this.atRule()) return;
    if (c === 0x7b) {
      this.push(
        RULES,
        "meta.property-list.css",
        "punctuation.section.property-list.end.bracket.curly.css",
      );
      this.out.emit("{", "punctuation.section.property-list.begin.bracket.curly.css");
      this.p++;
      return;
    }
    if (isLetterDash(c)) return this.take(1);
    if (isWordDash(c)) {
      // up to a letter (where a property name can start)
      let j = this.p + 1;
      while (
        j < this.n &&
        isWordDash(this.text.charCodeAt(j)) &&
        !isLetterDash(this.text.charCodeAt(j))
      )
        j++;
      return this.take(j - this.p);
    }
    this.take(1);
  }

  /** `#shared-names`: a nested selector starting with a word that is also a property's name. */
  private sharedName(): boolean {
    const { p, text } = this;
    if (p > 0) {
      const b = text.charCodeAt(p - 1);
      const ok =
        b === 10 ||
        b === 0x7b ||
        b === 0x7d ||
        (isSpace(b) && (p < 2 || text.charCodeAt(p - 2) !== 0x3a)) ||
        (b === 0x2f && p >= 2 && text.charCodeAt(p - 2) === 0x2a);
      if (!ok) return false;
    }
    const c = text.charCodeAt(p) | 0x20;
    if (!"hilmnrstcfp".includes(String.fromCharCode(c))) return false;
    const first = this.exec(SHARED_NAMES);
    const m = first ?? this.exec(SHARED_NAMES_2);
    if (!m) return false;
    // (?!.*;|[^{]*}|-|:\s+), and for the second list `:` only before `{` or a pseudo-class
    const end = p + m[0].length;
    const eol = this.eol(end);
    if (this.next(0x3b, end) < eol) return false;
    if (this.next(0x7d, end) < Math.min(this.next(0x7b, end), eol)) return false;
    const a = this.code(end);
    if (a === 0x2d) return false;
    if (a === 0x3a) {
      const b = this.code(end + 1);
      if (isSpace(b) || b === 10) return false;
      if (!first) {
        const brace = this.next(0x7b, end + 1) < Math.min(this.next(0x7d, end + 1), eol);
        if (!brace && !this.exec(SHARED_PSEUDO, end + 1)) return false;
      }
    }
    return true;
  }

  private value(f: Frame): void {
    // end: `\s*(;)` or `\s*(?=[)}])`
    const j = this.ws(this.p);
    const c = this.code(j);
    if (c === 0x3b) {
      if (j > this.p) this.take(j - this.p);
      this.pop();
      this.take(1, "punctuation.terminator.rule.css");
      return;
    }
    if (c === 0x29 || c === 0x7d) {
      if (j > this.p) this.take(j - this.p);
      this.pop();
      return;
    }
    if (j > this.p) return this.take(j - this.p);
    void f;
    if (this.comment() || this.propertyValue()) return;
    this.plain();
  }

  /** `#property-values` at the position: whether one matched. */
  private propertyValue(): boolean {
    const c = this.code(this.p);
    if (c === 10 || isSpace(c)) return false;
    if (c === 0x7b) {
      this.push(GROUP, "", "punctuation.section.group.end.bracket.curly.css");
      this.take(1, "punctuation.section.group.begin.bracket.curly.css");
      return true;
    }
    if (c === 0x2c) {
      this.take(1, "punctuation.separator.list.comma.css");
      return true;
    }
    if (this.comment() || this.escape()) return true;
    if (isWordDash(c)) {
      for (const f of FUNCTIONS) {
        const m = this.exec(f.re);
        if (!m) continue;
        this.push(FUNCTION, f.meta, "punctuation.section.function.end.bracket.round.css", f.kind);
        this.take(m[1]!.length, f.name);
        this.take(1, "punctuation.section.function.begin.bracket.round.css");
        return true;
      }
      if (isLetterDash(c) || c >= 0x80)
        for (const [re, scope] of KEYWORD_LISTS) if (this.regex(re, scope)) return true;
      if ((c === 0x55 || c === 0x75) && this.unicodeRange()) return true;
    }
    if (this.numeric()) return true;
    if (isLetterDash(c))
      for (const [re, scope] of COLOR_LISTS) if (this.regex(re, scope)) return true;
    if (this.string()) return true;
    if (c === 0x21 && this.regex(IMPORTANT, "keyword.other.important.css")) return true;
    return false;
  }

  private unicodeRange(): boolean {
    const m = this.exec(UNICODE_RANGE);
    if (!m) return false;
    if (m[1] === undefined) {
      this.emit(m[0], "constant.other.unicode-range.css");
      return true;
    }
    const dash = m[0].indexOf("-", 2);
    this.take(dash, "constant.other.unicode-range.css");
    this.take(1, "constant.other.unicode-range.css punctuation.separator.dash.unicode-range.css");
    this.take(m[0].length - dash - 1, "constant.other.unicode-range.css");
    return true;
  }

  /** `#numeric-values`: hex colours and numbers with units. */
  private numeric(): boolean {
    const c = this.code(this.p);
    if (c === 0x23) {
      const m = this.exec(HEX);
      if (!m) return false;
      this.take(1, "constant.other.color.rgb-value.hex.css punctuation.definition.constant.css");
      this.take(m[0].length - 1, "constant.other.color.rgb-value.hex.css");
      return true;
    }
    if (!((c >= 0x30 && c <= 0x39) || c === 0x2e || c === 0x2d || c === 0x2b)) return false;
    const m = this.exec(NUMBER);
    if (!m) return false;
    const unit = m[1] ?? m[2];
    if (!unit) {
      this.emit(m[0], "constant.numeric.css");
      return true;
    }
    this.take(m[0].length - unit.length, "constant.numeric.css");
    this.take(
      unit.length,
      "constant.numeric.css keyword.other.unit." +
        (m[1] ? "percentage" : unit.toLowerCase()) +
        ".css",
    );
    return true;
  }

  private function(f: Frame): void {
    if (this.close(f)) return;
    const c = this.code(this.p);
    switch (f.sub) {
      case F_URL:
        if (this.string() || this.comment() || this.escape()) return;
        if (c !== 0x22 && c !== 0x27 && c !== 0x29 && c !== 10 && !isSpace(c)) {
          let j = this.p + 1;
          for (; j < this.n; j++) {
            const d = this.text.charCodeAt(j);
            if (d === 0x22 || d === 0x27 || d === 0x29 || d === 10 || isSpace(d)) break;
          }
          return this.take(j - this.p, "variable.parameter.url.css");
        }
        return this.plain();
      case F_VAR:
        if (c === 0x2d && this.text.startsWith("--", this.p)) {
          const m = this.exec(IDENT, this.p + 2);
          if (m) return this.take(2 + m[0].length, "variable.argument.css");
        }
        break;
      case F_GRADIENT:
        if (isLetterDash(c) && this.regex(GRADIENT_WORDS, "keyword.operator.gradient.css")) return;
        break;
      case F_SHAPE:
        if (isLetterDash(c) && this.regex(SHAPE_WORDS, "keyword.operator.shape.css")) return;
        break;
      case F_STEPS:
        if (isLetterDash(c) && this.regex(STEP_WORDS, "support.constant.step-direction.css"))
          return;
        break;
      case F_MISC:
        if (c >= 0x30 && c <= 0x39 && this.regex(DENSITY, "constant.numeric.other.density.css"))
          return;
        break;
    }
    if ((f.sub === F_CALC || f.sub === F_MISC || f.sub === F_NEST) && this.arithmetic()) return;
    if (this.propertyValue()) return;
    if ((f.sub === F_CALC || f.sub === F_NEST) && c === 0x28) {
      this.push(FUNCTION, "", "punctuation.definition.function.end.bracket.round.css", F_NEST);
      this.take(1, "punctuation.definition.function.begin.bracket.round.css");
      return;
    }
    if (
      f.sub === F_MISC &&
      c !== 0x22 &&
      c !== 0x27 &&
      c !== 0x29 &&
      c !== 0x2c &&
      c !== 10 &&
      !isSpace(c)
    ) {
      let j = this.p + 1;
      for (; j < this.n; j++) {
        const d = this.text.charCodeAt(j);
        if (d === 0x22 || d === 0x27 || d === 0x29 || d === 0x2c || d === 10 || isSpace(d)) break;
      }
      return this.take(j - this.p, "variable.parameter.misc.css");
    }
    this.plain();
  }

  /** `[*\/]|(?<=\s|^)[-+](?=\s|$)` */
  private arithmetic(): boolean {
    const c = this.code(this.p);
    if (c === 0x2a || c === 0x2f) {
      this.take(1, "keyword.operator.arithmetic.css");
      return true;
    }
    if (c !== 0x2d && c !== 0x2b) return false;
    const b = this.code(this.p - 1);
    const a = this.code(this.p + 1);
    if ((b === -1 || b === 10 || isSpace(b)) && (a === -1 || a === 10 || isSpace(a))) {
      this.take(1, "keyword.operator.arithmetic.css");
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------------------- selectors

  private selector(f: Frame): void {
    // end: (?=\s*(?:[)/@{]|$))
    const j = this.ws(this.p);
    const e = this.code(j);
    if (e === -1 || e === 10 || e === 0x29 || e === 0x2f || e === 0x40 || e === 0x7b) {
      this.pop();
      return;
    }
    void f;
    if (j > this.p) return this.take(j - this.p);
    if (!this.selectorPart()) this.plain();
  }

  /** `#selector-innards` at the position: whether one matched. */
  private selectorPart(): boolean {
    const c = this.code(this.p);
    if (this.comment()) return true;
    if (c === 0x2c) {
      this.take(1, "punctuation.separator.list.comma.css");
      return true;
    }
    if (this.escape()) return true;
    if (this.invalidCombinator()) return true;
    if (c === 0x3e && this.code(this.p + 1) === 0x3e) {
      this.take(2, "keyword.operator.combinator.css");
      return true;
    }
    if (c === 0x2b || c === 0x3e || c === 0x7e) {
      this.take(1, "keyword.operator.combinator.css");
      return true;
    }
    if (c === 0x7c) {
      const b = this.code(this.p - 1);
      if (
        b === -1 ||
        b === 10 ||
        isSpace(b) ||
        b === 0x28 ||
        b === 0x2c ||
        b === 0x3b ||
        b === 0x7d
      ) {
        this.take(1, "punctuation.separator.css");
        return true;
      }
    }
    if (isWordDash(c) && this.regex(TAG_NAMES, "entity.name.tag.css")) return true;
    if (c === 0x26) {
      this.take(1, "entity.name.tag.nesting.css");
      return true;
    }
    if (c === 0x2a) {
      this.take(1, "entity.name.tag.wildcard.css");
      return true;
    }
    if (c === 0x2e || c === 0x23) {
      const bad = this.exec(BAD_ID);
      if (bad) {
        this.take(1, "invalid.illegal.bad-identifier.css punctuation.definition.entity.css");
        this.withEscapes(bad[0].slice(1), "invalid.illegal.bad-identifier.css");
        return true;
      }
      const m = this.exec(c === 0x2e ? CLASS : IDSEL);
      if (m) {
        const scope =
          c === 0x2e
            ? "entity.other.attribute-name.class.css"
            : "entity.other.attribute-name.id.css";
        this.take(1, scope + " punctuation.definition.entity.css");
        this.withEscapes(m[1]!, scope);
        return true;
      }
    }
    if (c === 0x5b) {
      this.push(
        ATTRIBUTE,
        "meta.attribute-selector.css",
        "punctuation.definition.entity.end.bracket.square.css",
      );
      this.take(1, "punctuation.definition.entity.begin.bracket.square.css");
      return true;
    }
    if (c === 0x3a) {
      let m = this.exec(PSEUDO_CLASSES);
      if (m) {
        this.take(
          1,
          "entity.other.attribute-name.pseudo-class.css punctuation.definition.entity.css",
        );
        if (m[2])
          this.take(
            m[2].length,
            "entity.other.attribute-name.pseudo-class.css invalid.illegal.colon.css",
          );
        this.take(
          m[0].length - 1 - (m[2]?.length ?? 0),
          "entity.other.attribute-name.pseudo-class.css",
        );
        return true;
      }
      m = this.exec(PSEUDO_ELEMENTS);
      if (m) {
        const colons = (m[1] ?? m[2])!.length;
        this.take(
          colons,
          "entity.other.attribute-name.pseudo-element.css punctuation.definition.entity.css",
        );
        this.take(m[0].length - colons, "entity.other.attribute-name.pseudo-element.css");
        return true;
      }
      m = this.exec(FUNCTIONAL_PSEUDO);
      if (m) {
        const name = m[1]!.toLowerCase();
        const sub = name.startsWith("nth") ? 1 : name === "dir" ? 2 : name === "lang" ? 3 : 0;
        this.take(
          1,
          "entity.other.attribute-name.pseudo-class.css punctuation.definition.entity.css",
        );
        this.take(m[1]!.length, "entity.other.attribute-name.pseudo-class.css");
        this.push(PSEUDO, "", "punctuation.section.function.end.bracket.round.css", sub);
        this.take(1, "punctuation.section.function.begin.bracket.round.css");
        return true;
      }
    }
    if (c >= 0x61 && c <= 0x7a && this.regex(CUSTOM_TAG, "entity.name.tag.custom.css")) return true;
    return false;
  }

  private pseudo(f: Frame): void {
    if (this.close(f)) return;
    const c = this.code(this.p);
    switch (f.sub) {
      case 0: // :not( … ): selector innards
        if (!this.selectorPart()) this.plain();
        return;
      case 1: // :nth-child( … )
        if (
          this.regex(NTH, "constant.numeric.css") ||
          this.regex(PARITY, "support.constant.parity.css")
        )
          return;
        return this.take(1);
      case 2: // :dir( … )
        if (this.comment() || this.escape()) return;
        if (isLetterDash(c) && this.regex(DIRECTION, "support.constant.text-direction.css")) return;
        if (!this.propertyValue()) this.plain();
        return;
      default: // :lang( … )
        if (this.string()) return;
        if (c === 0x2c) return this.take(1, "punctuation.separator.list.comma.css");
        if (isLetterDash(c)) {
          const b = this.code(this.p - 1);
          let j = this.p;
          while (j < this.n && isWordDash(this.text.charCodeAt(j))) j++;
          const a = this.code(j);
          if ((b === 0x28 || b === 0x2c || isSpace(b)) && (a === 0x29 || a === 0x2c || isSpace(a)))
            return this.take(j - this.p, "support.constant.language-range.css");
        }
        this.plain();
    }
  }

  private attribute(f: Frame): void {
    if (this.code(this.p) === 0x5d) {
      this.take(1, f.end);
      this.pop();
      return;
    }
    if (this.comment() || this.string()) return;
    const { text, p } = this;
    const c = this.code(p);
    const b = this.code(p - 1);
    // ignore-case modifier: (?<=["'\s]|^|\*/)\s*([Ii])\s*(?=[]\s]|/\*|$)
    if (
      b === 0x22 ||
      b === 0x27 ||
      isSpace(b) ||
      b === -1 ||
      b === 10 ||
      (b === 0x2f && this.code(p - 2) === 0x2a)
    ) {
      const i = this.ws(p);
      const ch = this.code(i);
      if (ch === 0x49 || ch === 0x69) {
        const k = this.ws(i + 1);
        const a = this.code(k);
        if (
          a === 0x5d ||
          a === 10 ||
          a === -1 ||
          (a === 0x2f && this.code(k + 1) === 0x2a) ||
          k > i + 1
        ) {
          if (i > p) this.take(i - p);
          this.take(1, "storage.modifier.ignore-case.css");
          return;
        }
      }
    }
    // unquoted value: (?<==)\s*((?!/\*)(?:[^]"'\\\s]|\\.)+)
    if (b === 0x3d) {
      const i = this.ws(p);
      if (!(text.charCodeAt(i) === 0x2f && text.charCodeAt(i + 1) === 0x2a)) {
        let k = i;
        while (k < this.n) {
          const d = text.charCodeAt(k);
          if (d === 0x5c && k + 1 < this.n) {
            k += 2;
            continue;
          }
          if (d === 0x5d || d === 0x22 || d === 0x27 || d === 0x5c || d === 10 || isSpace(d)) break;
          k++;
        }
        if (k > i) {
          if (i > p) this.take(i - p);
          this.withEscapes(text.slice(i, k), "string.unquoted.attribute-value.css");
          return;
        }
      }
    }
    if (this.escape()) return;
    if (
      c === 0x3d ||
      ((c === 0x24 || c === 0x2a || c === 0x5e || c === 0x7c || c === 0x7e) &&
        this.code(p + 1) === 0x3d)
    ) {
      this.take(c === 0x3d ? 1 : 2, "keyword.operator.pattern.css");
      return;
    }
    if (c === 0x7c) return this.take(1, "punctuation.separator.css");
    // attribute name: (-?(?!\d)(?>[-\w[^\x00-\x7F]]|\\(?:\h{1,6}|.))+)\s*(?=[]$*=^|~]|/\*)
    let k = p;
    if (text.charCodeAt(k) === 0x2d) k++;
    const d0 = this.code(k);
    if (!(d0 >= 0x30 && d0 <= 0x39)) {
      while (k < this.n) {
        const d = text.charCodeAt(k);
        if (isWordDash(d)) k++;
        else if (d === 0x5c && k + 1 < this.n) k += 2;
        else break;
      }
      if (k > p && !(k === p + 1 && c === 0x2d)) {
        const i = this.ws(k);
        const a = this.code(i);
        if (
          a === 0x5d ||
          a === 0x24 ||
          a === 0x2a ||
          a === 0x3d ||
          a === 0x5e ||
          a === 0x7c ||
          a === 0x7e ||
          (a === 0x2f && this.code(i + 1) === 0x2a)
        ) {
          this.withEscapes(text.slice(p, k), "entity.other.attribute-name.css");
          return;
        }
      }
    }
    this.plain();
  }

  // ------------------------------------------------------------------------------- at-rules

  private mediaQuery(f: Frame): void {
    void f;
    if (this.comment() || this.escape()) return;
    const c = this.code(this.p);
    if (isLetterDash(c)) {
      const m = this.exec(MEDIA_TYPES);
      if (m) {
        this.emit(
          m[0],
          m[1] ? "support.constant.media.css" : "invalid.deprecated.constant.media.css",
        );
        return;
      }
      const o = this.exec(MEDIA_ONLY_NOT);
      if (o) {
        this.emit(o[0], "keyword.operator.logical." + o[1] + ".media.css");
        return;
      }
      if (this.regex(MEDIA_AND, "keyword.operator.logical.and.media.css")) return;
    }
    if (c === 0x2c) {
      // `,(?:(?:\s*,)+|(?=\s*[);{]))`: invalid
      let i = this.ws(this.p + 1);
      let k = this.p + 1;
      while (this.code(i) === 0x2c) {
        k = i + 1;
        i = this.ws(k);
      }
      const a = this.code(i);
      if (k > this.p + 1) return this.take(k - this.p, "invalid.illegal.comma.css");
      if (a === 0x29 || a === 0x3b || a === 0x7b) return this.take(1, "invalid.illegal.comma.css");
      return this.take(1, "punctuation.separator.list.comma.css");
    }
    if (c === 0x28) {
      this.push(MEDIA_PARENS, "", "punctuation.definition.parameters.end.bracket.round.css");
      this.take(1, "punctuation.definition.parameters.begin.bracket.round.css");
      return;
    }
    this.plain();
  }

  private mediaParens(f: Frame): void {
    const c = this.code(this.p);
    if (c === 0x29) {
      this.take(1, f.end);
      this.pop();
      return;
    }
    if (isLetterDash(c)) {
      const m = this.exec(MEDIA_FEATURES);
      if (m) {
        this.emit(
          m[0],
          m[3]
            ? "support.type.vendored.property-name.media.css"
            : "support.type.property-name.media.css",
        );
        return;
      }
      if (this.regex(MEDIA_KEYWORDS, "support.constant.property-value.css")) return;
    }
    if (c === 0x3a) return this.take(1, "punctuation.separator.key-value.css");
    if (c === 0x3c || c === 0x3e || c === 0x3d) {
      return this.take(
        (c === 0x3c || c === 0x3e) && this.code(this.p + 1) === 0x3d ? 2 : 1,
        "keyword.operator.comparison.css",
      );
    }
    if (c >= 0x30 && c <= 0x39) {
      const r = this.exec(RATIO);
      if (r) {
        const meta = this.out.meta;
        this.out.meta = this.child(meta, "meta.ratio.css");
        this.take(r[1]!.length, "constant.numeric.css");
        if (r[2]) this.take(r[2].length);
        this.take(1, "keyword.operator.arithmetic.css");
        if (r[4]) this.take(r[4].length);
        this.take(r[5]!.length, "constant.numeric.css");
        this.out.meta = meta;
        return;
      }
    }
    if (this.numeric() || this.comment()) return;
    if (isWordDash(c)) {
      for (const fn of FUNCTIONS) {
        const m = this.exec(fn.re);
        if (!m) continue;
        this.push(FUNCTION, fn.meta, "punctuation.section.function.end.bracket.round.css", fn.kind);
        this.take(m[1]!.length, fn.name);
        this.take(1, "punctuation.section.function.begin.bracket.round.css");
        return;
      }
    }
    this.plain();
  }

  private supports(f: Frame): void {
    const c = this.code(this.p);
    if (isLetterDash(c)) {
      const m = this.exec(FEATURE_OPERATORS);
      if (m) {
        this.emit(m[0], "keyword.operator.logical.feature." + m[1]!.toLowerCase() + ".css");
        return;
      }
    }
    if (c === 0x28) {
      this.push(
        FEATURE,
        "meta.feature-query.css",
        "punctuation.definition.condition.end.bracket.round.css",
      );
      this.take(1, "punctuation.definition.condition.begin.bracket.round.css");
      return;
    }
    // the rule list's innards (a property and its value)
    void f;
    this.innards();
  }

  /** `#rule-list-innards` alone (no `$self`, no `}`). */
  private innards(): void {
    if (this.comment() || this.escape()) return;
    const c = this.code(this.p);
    if (c === 10 || isSpace(c)) return this.plain();
    if (c === 0x2d && this.regex(VARIABLE, "variable.css")) return;
    if (isWordDash(c)) {
      if (this.regex(PROPERTY_NAMES, "meta.property-name.css support.type.property-name.css"))
        return;
      if (
        this.regex(
          VENDORED_PROPERTY_NAMES,
          "meta.property-name.css support.type.vendored.property-name.css",
        )
      )
        return;
    }
    if (this.selectorStarts()) {
      this.push(SELECTOR, "meta.selector.css");
      return;
    }
    if (isLetterDash(c) && !isLetterDash(this.code(this.p - 1))) {
      let j = this.p + 1;
      while (j < this.n && isLetterDash(this.text.charCodeAt(j))) j++;
      this.take(j - this.p, "meta.property-name.css");
      return;
    }
    if (c === 0x3a) {
      const meta = this.out.meta;
      this.take(1, "punctuation.separator.key-value.css");
      const f = this.push(VALUE, "");
      const j = this.ws(this.p);
      if (j > this.p) this.take(j - this.p);
      f.meta = this.child(meta, "meta.property-value.css");
      this.out.meta = f.meta;
      return;
    }
    if (c === 0x3b) return this.take(1, "punctuation.terminator.rule.css");
    this.take(1);
  }

  /** @keyframes' and @counter-style's headers: names, up to `{`. */
  private nameHeader(f: Frame): void {
    const c = this.code(this.ws(this.p));
    if (c === 0x7b || (f.kind === NAME_HEADER && c === -1)) {
      this.pop();
      return;
    }
    if (this.comment() || this.escape()) return;
    const m = this.exec(IDENT);
    if (m) return this.withEscapes(m[0], f.end);
    this.plain();
  }

  private keyframes(f: Frame): void {
    if (this.close(f)) return;
    if (this.comment() || this.escape()) return;
    const m = this.exec(KEYFRAME_OFFSET);
    if (m) {
      this.emit(
        m[0],
        m[1] ? "entity.other.keyframe-offset.css" : "entity.other.keyframe-offset.percentage.css",
      );
      return;
    }
    if (this.at(0x7b)) {
      this.push(
        RULES,
        "meta.property-list.css",
        "punctuation.section.property-list.end.bracket.curly.css",
      );
      this.take(1, "punctuation.section.property-list.begin.bracket.curly.css");
      return;
    }
    this.plain();
  }

  private layerNames(): void {
    if (this.comment()) return;
    const c = this.code(this.p);
    if (c === 0x2c) return this.take(1, "punctuation.separator.list.comma.css");
    if (c === 0x2e) return this.take(1, "punctuation.accessor.layer.css");
    const m = this.exec(IDENT);
    if (m) return this.withEscapes(m[0], "variable.parameter.layer-name.css");
    if (this.escape()) return;
    this.plain();
  }

  private import(f: Frame): void {
    void f;
    if (this.at(0x3b)) {
      this.take(1, "punctuation.terminator.rule.css");
      this.pop();
      return;
    }
    if (this.comment() || this.string()) return;
    const c = this.code(this.p);
    if (c === 0x75 || c === 0x55) {
      const u = FUNCTIONS[8]!;
      const m = this.exec(u.re);
      if (m) {
        this.push(FUNCTION, u.meta, "punctuation.section.function.end.bracket.round.css", u.kind);
        this.take(3, u.name);
        this.take(1, "punctuation.section.function.begin.bracket.round.css");
        return;
      }
    }
    if (
      (c === 0x6c || c === 0x4c) &&
      /^layer(?![-\w])/i.test(this.text.slice(this.p, this.p + 6))
    ) {
      if (this.code(this.p + 5) === 0x28) {
        this.push(
          FUNCTION,
          "meta.function.layer.css",
          "punctuation.section.function.end.bracket.round.css",
          F_PLAIN,
        );
        this.take(5, "support.function.layer.css");
        this.take(1, "punctuation.section.function.begin.bracket.round.css");
        return;
      }
      return this.take(5, "keyword.other.layer.css");
    }
    this.mediaQuery(f);
  }
}

function isHex(c: number): boolean {
  return (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
}
