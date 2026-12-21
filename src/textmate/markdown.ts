// Markdown's TextMate scopes, as VS Code's (and Shiki's) Markdown grammar gives them: line by line,
// with the grammar's `while` rules (block quotes, lists, paragraphs, indented code, tables) checked
// at each line's start, its leaf blocks (headings, fences, separators, link definitions), and its
// inline spans (emphasis, code, links, images) within a line. Fenced code is scoped by the
// textmate scoper of its language when Opal has one (as Shiki embeds the language's grammar when
// it is loaded), else left plain; front matter is YAML. Like css.ts this follows the grammar on the
// stream's text. Inline HTML is left plain: the grammar's `text.html.derivative`, which Shiki
// doesn't load with Markdown, is what would scope it. Linear: lookaheads that scan forward are
// memoized per position.
import type { Emitter, ScopedToken, Scoper } from "./emit";
import { FENCES } from "./markdown-fences";
import { scanYaml } from "./yaml";

/** Scopes code of the grammar `scope` (`source.js`, …) under the stack `prefix`; set by index.ts. */
export const embedded: {
  scoper?: (scope: string) => ((code: string, prefix: string) => ScopedToken[]) | undefined;
} = {};

export const markdown: Scoper = (segs, out) => {
  let text = "";
  for (const s of segs) text += s.text;
  scanMarkdown(text, out);
};

const FENCE_RES = FENCES.map(
  ([lang, content, scope]) =>
    [new RegExp("^(" + lang + ")((\\s+|[,:?{])[^`]*)?$", "i"), content, scope] as const,
);

// block frames
const QUOTE = 0;
const LIST = 1;
const PARAGRAPH = 2;
const RAW = 3;
const TABLE = 4;
const FENCE = 5;
const COMMENT = 6;

interface Frame {
  kind: number;
  meta: string;
  /** FENCE: its indentation and fence (the end needs the same fence). */
  indent?: string;
  fence?: string;
  /** FENCE: the embedded scoper, its content scope; its lines so far (start, end, prefix pieces). */
  embed?: (code: string, prefix: string) => ScopedToken[];
  content?: string;
  lines?: Array<{ prefix: Array<[string, string]>; text: string; nl: boolean }>;
}

const SEPARATOR = /^ {0,3}([-*_])( {0,2}\1){2,}[\t ]*$/;
const HEADING = /^( {0,3})(#{1,6})(\s+)(.*?)(?:(\s+)(#+))?(\s*)$/;
const HEADING_OK = /^ {0,3}#{1,6}\s+.*?(\s+#{1,6})?\s*$/;
const LIST_ITEM = /^( {0,3})([-*+]|[0-9]+[).])([\t ])/;
const FENCE_LINE = /^(\s*)(`{3,}|~{3,})(\s*)(.*)$/;
const LINK_DEF =
  /^(\s*)(\[)([^\]]+?)(\])(:)([\t ]*)(?:(<)((?:\\[<>]|[^\n<>])*)(>)|(\S+?))([\t ]*)(?:(\()(.+?)(\))|(")(.+?)(")|(')(.+?)('))?(\s*)$/;
const TABLE_START = /^\|(?=[^|].+\|\s*$)/;

/** Scopes Markdown `text` into `out`. */
export function scanMarkdown(text: string, out: Emitter): void {
  const base = out.meta;
  const stack: Frame[] = [];
  const metas = new Map<string, string>();
  const n = text.length;
  /** The fence whose code is being collected (scoped as one when it ends). */
  let collecting: Frame | undefined;
  let meta = base;

  const child = (parent: string, m: string) => {
    if (!m) return parent;
    const key = parent + "\n" + m;
    let s = metas.get(key);
    if (s === undefined) metas.set(key, (s = parent ? parent + " " + m : m));
    return s;
  };
  const metaOf = () => (stack.length ? stack[stack.length - 1]!.meta : base);
  const emit = (t: string, scope = "") => {
    if (!t) return;
    out.meta = meta;
    out.emit(t, scope);
  };
  /** A piece's whole stack (for output that waits). */
  const stackOf = (scope: string) => {
    let st = out.root;
    if (meta) st += " " + meta;
    if (scope) st += " " + scope;
    return st;
  };
  const push = (kind: number, m: string): Frame => {
    const f: Frame = { kind, meta: child(metaOf(), m) };
    stack.push(f);
    meta = f.meta;
    return f;
  };
  const popTo = (depth: number) => {
    while (stack.length > depth) {
      const f = stack.pop()!;
      if (f.kind === FENCE && f.embed) flushFence(f);
    }
    meta = metaOf();
  };

  // ------------------------------------------------------------------------------- fences

  /** A fence's code: scoped as one, its lines' container prefixes put back between them. */
  function flushFence(f: Frame): void {
    if (collecting === f) collecting = undefined;
    const lines = f.lines!;
    f.lines = [];
    if (!lines.length) return;
    const code = lines.map((l) => l.text).join("\n");
    const tokens = code ? f.embed!(code, out.root + " " + f.meta + " " + f.content!) : [];
    let k = 0; // token
    let used = 0; // characters of tokens[k] used
    const take = (left: number) => {
      while (left > 0 && k < tokens.length) {
        const tok = tokens[k]!;
        const n = Math.min(left, tok.content.length - used);
        out.raw(tok.content.slice(used, used + n), tok.scopes);
        used += n;
        left -= n;
        if (used === tok.content.length) {
          k++;
          used = 0;
        }
      }
    };
    for (let li = 0; li < lines.length; li++) {
      const l = lines[li]!;
      for (const [t, st] of l.prefix) out.raw(t, st);
      take(l.text.length);
      if (!l.nl) continue;
      if (li < lines.length - 1) take(1);
      else out.raw("\n", out.root + " " + f.meta);
    }
  }

  /** At a line's position `i`: a fence's opening line; whether one started. */
  function fenceStart(line: string, i: number): boolean {
    const m = FENCE_LINE.exec(line.slice(i));
    if (!m) return false;
    const [, indent, fence, sp, rest] = m as unknown as [string, string, string, string, string];
    // known languages (their grammar loaded: the scoper's), else the unknown fence
    let lang: RegExpExecArray | null = null;
    let content = "";
    let embed: Frame["embed"];
    if (rest) {
      for (const [re, c, scope] of FENCE_RES) {
        const e = embedded.scoper?.(scope);
        if (!e) continue;
        lang = re.exec(rest);
        if (lang) {
          content = c;
          embed = e;
          break;
        }
      }
    }
    if (!lang && rest.includes("`")) return false;
    const f = push(FENCE, "markup.fenced_code.block.markdown");
    f.indent = indent;
    f.fence = fence;
    emit(indent);
    emit(fence, "punctuation.definition.markdown");
    emit(sp);
    if (lang) {
      emit(lang[1]!, "fenced_code.block.language.markdown");
      emit(rest.slice(lang[1]!.length), "fenced_code.block.language.attributes.markdown");
      f.embed = embed;
      f.content = content;
      f.lines = [];
      collecting = f;
    } else emit(rest, "fenced_code.block.language");
    return true;
  }

  // ------------------------------------------------------------------------------- lines

  let p = 0;
  // front matter: `---` at the very start, up to a `---` / `...` line (YAML between)
  const fm = /^(-{3,})(.*)$/.exec(text.slice(0, text.indexOf("\n") < 0 ? n : text.indexOf("\n")));
  if (fm) p = frontMatter(fm[1]!, fm[2]!);

  while (p < n) {
    let e = text.indexOf("\n", p);
    if (e < 0) e = n;
    const held = line(text.slice(p, e), e < n);
    if (e < n && !held) emit("\n");
    p = e + 1;
  }
  popTo(0);
  out.meta = base;

  function frontMatter(dashes: string, rest: string): number {
    const close = new RegExp("^(?: {0,3}" + dashes + "-*[\\t ]*|[\\t ]*\\.{3})$");
    out.meta = base;
    out.emit(dashes, "punctuation.definition.begin.frontmatter");
    if (rest) out.emit(rest, "comment.frontmatter");
    let i = dashes.length + rest.length;
    // the YAML: lines up to the closing one
    let end = n;
    let closeAt = -1;
    for (let s = i + 1; s < n;) {
      let e = text.indexOf("\n", s);
      if (e < 0) e = n;
      if (close.test(text.slice(s, e))) {
        closeAt = s;
        end = s;
        break;
      }
      s = e + 1;
    }
    if (i < n) {
      out.emit("\n");
      i++;
    }
    const yamlEnd = closeAt >= 0 ? Math.max(i, end - 1) : n;
    if (yamlEnd > i) {
      out.meta = child(base, "meta.embedded.block.frontmatter");
      scanYaml(text.slice(i, yamlEnd), out);
      out.meta = base;
    }
    if (closeAt < 0) return n;
    if (yamlEnd < closeAt) out.emit("\n");
    let e = text.indexOf("\n", closeAt);
    if (e < 0) e = n;
    out.emit(text.slice(closeAt, e), "punctuation.definition.end.frontmatter");
    if (e < n) out.emit("\n");
    return e + 1;
  }

  /** One line: the `while` rules on the stack, then the innermost rule's patterns. Whether its
   * line break was kept (with a fence's code). */
  function line(s: string, nl: boolean): boolean {
    // Shiki skips empty lines: the grammar's state goes on over them unchanged
    if (!s) {
      if (!collecting) return false;
      collecting.lines!.push({ prefix: [], text: "", nl });
      return true;
    }
    let i = 0;
    // the containers' `while`s, outermost first (a collecting fence's lines keep their prefixes)
    const held: Array<[string, string]> | undefined = collecting ? [] : undefined;
    const prefixEmit = (t: string, scope = "") => {
      if (!t) return;
      if (held && collecting) held.push([t, stackOf(scope)]);
      else emit(t, scope);
    };
    for (let d = 0; d < stack.length; d++) {
      const f = stack[d]!;
      meta = f.meta;
      const taken = whileOf(f, s, i, prefixEmit);
      if (taken < 0) {
        popTo(d);
        break;
      }
      i += taken;
    }
    meta = metaOf();
    const top = stack[stack.length - 1];
    if (top && top.kind === FENCE) return fenceLine(top, s, i, held, nl);
    if (held) for (const [t, st] of held) out.raw(t, st);
    if (top && top.kind === COMMENT) return (commentLine(s, i), false);
    if (top && top.kind === RAW) return (emit(s.slice(i)), false);
    if (top && top.kind === TABLE) return (tableRow(s, i), false);
    if (top && top.kind === PARAGRAPH) {
      // a continued paragraph: inline, or a setext underline
      const u = i === 0 ? /^(={3,}|-{3,})(?=[\t ]*$)/.exec(s) : null;
      if (u) {
        emit(
          u[1]!,
          u[1]![0] === "="
            ? "markup.heading.setext.1.markdown"
            : "markup.heading.setext.2.markdown",
        );
        inline(s.slice(u[1]!.length), INLINE);
        return false;
      }
      inline(s.slice(i), INLINE);
      return false;
    }
    block(s, i);
    return false;
  }

  /** A frame's `while` at `i`: the length it takes, or -1. */
  function whileOf(
    f: Frame,
    s: string,
    i: number,
    prefixEmit: (t: string, scope?: string) => void,
  ): number {
    switch (f.kind) {
      case QUOTE: {
        // (^|\G)\s*(>) ?
        let j = i;
        while (j < s.length && (s[j] === " " || s[j] === "\t")) j++;
        if (s[j] !== ">") return -1;
        prefixEmit(s.slice(i, j));
        prefixEmit(">", "punctuation.definition.quote.begin.markdown");
        let k = j + 1;
        if (s[k] === " ") k++;
        prefixEmit(s.slice(j + 1, k));
        return k - i;
      }
      case LIST: {
        // ((^|\G)( {2,4}|\t))|^([\t ]*)$
        if (s[i] === "\t") return (prefixEmit("\t"), 1);
        let j = i;
        while (j < s.length && j < i + 4 && s[j] === " ") j++;
        if (j - i >= 2) return (prefixEmit(s.slice(i, j)), j - i);
        if (i === 0 && /^[\t ]*$/.test(s)) return (prefixEmit(s), s.length);
        return -1;
      }
      case PARAGRAPH: {
        // (^|\G)((?=\s*[-=]{3,}\s*$)| {4,}(?=[^\t\n ]))
        const rest = s.slice(i);
        if (/^\s*[-=]{3,}\s*$/.test(rest)) return 0;
        const m = /^ {4,}(?=[^\t ])/.exec(rest);
        if (m) return (prefixEmit(m[0]), m[0].length);
        return -1;
      }
      case RAW: {
        if (s[i] === "\t") return (prefixEmit("\t"), 1);
        if (s.startsWith("    ", i)) return (prefixEmit("    "), 4);
        return -1;
      }
      case TABLE:
        return s[i] === "|" ? 0 : -1;
      default:
        return 0; // fences and comments end by their own end
    }
  }

  function fenceLine(
    f: Frame,
    s: string,
    i: number,
    held: Array<[string, string]> | undefined,
    nl: boolean,
  ): boolean {
    // the end: (^|\G)(\2|\s{0,3})(\3)\s*$
    const rest = s.slice(i);
    const m = /^(\s*)(`{3,}|~{3,})(\s*)$/.exec(rest);
    const ends = m && m[2] === f.fence && (m[1] === f.indent || /^\s{0,3}$/.test(m[1]!));
    if (f.embed && !m) {
      f.lines!.push({ prefix: held ?? [], text: rest, nl });
      return true;
    }
    if (f.embed) flushFence(f);
    if (held) for (const [t, st] of held) out.raw(t, st);
    if (ends) {
      popTo(stack.indexOf(f));
      meta = f.meta;
      emit(m![1]!);
      emit(m![2]!, "punctuation.definition.markdown");
      emit(m![3]!);
      meta = metaOf();
      return false;
    }
    // plain code; or another fence line, where the code's rule ends (and starts again after it)
    emit(rest);
    if (f.embed) collecting = f;
    return false;
  }

  function commentLine(s: string, i: number): void {
    const close = s.indexOf("-->", i);
    if (close < 0) return emit(s.slice(i));
    emit(s.slice(i, close));
    emit("-->", "punctuation.definition.comment.html");
    popTo(stack.length - 1);
    if (close + 3 < s.length) block(s, close + 3);
  }

  /** The block patterns at `i` (the line's start or after a container's prefix). */
  function block(s: string, i: number): void {
    const mid = false;
    for (;;) {
      const rest = s.slice(i);
      if (!rest) return;
      if (!mid && SEPARATOR.test(rest)) return emit(rest, "meta.separator.markdown");
      if (!mid && HEADING_OK.test(rest)) return heading(rest);
      const lone = /^( {0,3})(#{1,6})([\t ]*)$/.exec(rest);
      if (!mid && lone) {
        const saved = meta;
        meta = child(
          child(meta, "markup.heading.markdown"),
          "heading." + lone[2]!.length + ".markdown",
        );
        emit(lone[1]!);
        emit(lone[2]!, "punctuation.definition.heading.markdown");
        emit(lone[3]!);
        meta = saved;
        return;
      }
      if (!mid) {
        const q = /^( {0,3})(>)( ?)/.exec(rest);
        if (q) {
          push(QUOTE, "markup.quote.markdown");
          emit(q[1]!);
          emit(">", "punctuation.definition.quote.begin.markdown");
          emit(q[3]!);
          i += q[0].length;
          continue;
        }
        const l = LIST_ITEM.exec(rest);
        if (l) {
          push(
            LIST,
            /^\d/.test(l[2]!) ? "markup.list.numbered.markdown" : "markup.list.unnumbered.markdown",
          );
          emit(l[1]!);
          emit(l[2]!, "punctuation.definition.list.begin.markdown");
          emit(l[3]!);
          i += l[0].length;
          continue;
        }
        if (fenceStart(s, i)) return;
        if (rest[0] === "\t" || rest.startsWith("    ")) {
          push(RAW, "markup.raw.block.markdown");
          return emit(rest);
        }
        const d = LINK_DEF.exec(rest);
        if (d) return linkDef(d);
        const c = /^(\s*)<!--/.exec(rest);
        if (c) {
          push(COMMENT, "comment.block.html");
          emit(c[1]!);
          emit("<!--", "punctuation.definition.comment.html");
          return commentLine(s, i + c[0].length);
        }
        if (TABLE_START.test(rest)) {
          push(TABLE, "markup.table.markdown");
          return tableRow(s, i);
        }
      }
      // a paragraph: (^|\G) {0,3}(?=[^\t\n ])
      const m = /^ {0,3}(?=[^\t ])/.exec(rest);
      if (!m) return emit(rest);
      if (!mid) push(PARAGRAPH, "meta.paragraph.markdown");
      emit(m[0]);
      // the setext underline is one of the paragraph's patterns, at the line's very start
      const u = i === 0 && !m[0] ? /^={3,}(?=[\t ]*$)/.exec(rest) : null;
      if (u) {
        emit(u[0], "markup.heading.setext.1.markdown");
        return inline(rest.slice(u[0].length), INLINE);
      }
      return inline(rest.slice(m[0].length), INLINE);
    }
  }

  function heading(rest: string): void {
    const m = HEADING.exec(rest)!;
    const level = m[2]!.length;
    const saved = meta;
    meta = child(child(meta, "markup.heading.markdown"), "heading." + level + ".markdown");
    if (m[1]) {
      const outer = meta;
      meta = child(saved, "markup.heading.markdown");
      emit(m[1]);
      meta = outer;
    }
    emit(m[2]!, "punctuation.definition.heading.markdown");
    emit(m[3]!);
    if (m[4]) {
      const h = meta;
      meta = child(meta, "entity.name.section.markdown");
      inline(m[4], INLINE);
      meta = h;
    }
    if (m[6]) {
      emit(m[5]!);
      emit(m[6], "punctuation.definition.heading.markdown");
    }
    emit(m[7]!);
    meta = saved;
  }

  function linkDef(d: RegExpExecArray): void {
    const saved = meta;
    meta = child(meta, "meta.link.reference.def.markdown");
    emit(d[1]!);
    emit("[", "punctuation.definition.constant.markdown");
    emit(d[3]!, "constant.other.reference.link.markdown");
    emit("]", "punctuation.definition.constant.markdown");
    emit(":", "punctuation.separator.key-value.markdown");
    emit(d[6]!);
    if (d[7]) {
      emit("<", "punctuation.definition.link.markdown");
      emit(d[8]!, "markup.underline.link.markdown");
      emit(">", "punctuation.definition.link.markdown");
    } else emit(d[10]!, "markup.underline.link.markdown");
    emit(d[11]!);
    for (const g of [12, 15, 18]) {
      if (d[g] === undefined) continue;
      const t = "string.other.link.description.title.markdown";
      emit(d[g]!, t + " punctuation.definition.string.begin.markdown");
      emit(d[g + 1]!, t);
      emit(d[g + 2]!, t + " punctuation.definition.string.end.markdown");
    }
    emit(d[21]!);
    meta = saved;
  }

  function tableRow(s: string, i: number): void {
    // `|`; separator cells (?<=\|)\s*(:?-+:?)\s*(?=\|); cells (?<=\|)\s*(?=\S)((\\\||[^|])+)(?<=\S)\s*(?=\|)
    let j = i;
    while (j < s.length) {
      if (s[j] === "|") {
        emit("|", "punctuation.definition.table.markdown");
        j++;
        continue;
      }
      if (s[j - 1] === "|") {
        const sep = /^(\s*)(:?-+:?)(\s*)(?=\|)/.exec(s.slice(j));
        if (sep) {
          emit(sep[1]!);
          emit(sep[2]!, "punctuation.separator.table.markdown");
          emit(sep[3]!);
          j += sep[0].length;
          continue;
        }
        const cell = /^(\s*)(?=\S)((?:\\\||[^|])+)(?<=\S)(\s*)(?=\|)/.exec(s.slice(j));
        if (cell) {
          emit(cell[1]!);
          inline(cell[2]!, INLINE);
          emit(cell[3]!);
          j += cell[0].length;
          continue;
        }
      }
      // up to the next `|`
      let k = s.indexOf("|", j + 1);
      if (k < 0) k = s.length;
      emit(s.slice(j, k));
      j = k;
    }
  }

  // ------------------------------------------------------------------------------- inline

  /** Inline spans of `s` (a line, or a capture of one: its end is the line's end). */
  function inline(s: string, set: number): void {
    new Inline(
      s,
      set,
      emit,
      (m) => (meta = m),
      () => meta,
      child,
    ).run();
  }
}

// inline pattern sets (bits)
const INLINE = 0; // #inline
const IN_BOLD = 1;
const IN_ITALIC = 2;
const IN_LINK = 3; // a link's text: raw, bold, italic, strikethrough, image-inline
const IN_STRIKE = 4;

/** Characters an inline span can start or end at. */
const SPECIAL = new Uint8Array(128);
for (const c of "&<*_`~\\![") SPECIAL[c.charCodeAt(0)] = 1;
const ESCAPABLE = "-]!#()*+.>[\\_`{}";
const isSpaceCh = (c: string | undefined) =>
  c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v";
const isWordCh = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);
const EMAIL = /<((?:mailto:)?[!#-'*+\--9=?A-Z^-~]+@[-0-9A-Za-z]+(?:\.[-0-9A-Za-z]+)*)>/y;
const INET = /<((?:https?|ftp):\/\/.*?)>/y;

interface Span {
  kind: number; // IN_BOLD / IN_ITALIC
  open: string;
  meta: string;
}

class Inline {
  private i = 0;
  private plainFrom = 0;
  private readonly spans: Span[] = [];
  /** Where the emphasis lookahead stops from a position, per delimiter (memo; -2: unknown). */
  private readonly stops = new Map<string, Int32Array>();

  constructor(
    private readonly s: string,
    private readonly set: number,
    private readonly emitRaw: (t: string, scope?: string) => void,
    private readonly setMeta: (m: string) => void,
    private readonly getMeta: () => string,
    private readonly child: (parent: string, m: string) => string,
  ) {}

  run(): void {
    const { s } = this;
    const base = this.getMeta();
    this.baseMetaValue = base;
    while (this.i < s.length) {
      // characters no span starts or ends at
      const code = s.charCodeAt(this.i);
      if (code < 128 && !SPECIAL[code]) {
        this.i++;
        continue;
      }
      const top = this.spans[this.spans.length - 1];
      if (top && this.closes(top)) continue;
      if (!this.pattern(top ? top.kind : this.set)) this.i++;
    }
    this.flush();
    this.changeMeta(base);
  }

  /** A new meta scope: the plain text so far goes out first, under the old one. */
  private changeMeta(m: string): void {
    this.flush();
    this.setMeta(m);
  }

  private flush(): void {
    if (this.i > this.plainFrom) this.emitRaw(this.s.slice(this.plainFrom, this.i));
    this.plainFrom = this.i;
  }
  private emit(len: number, scope = ""): void {
    this.flush();
    this.emitRaw(this.s.slice(this.i, this.i + len), scope);
    this.i += len;
    this.plainFrom = this.i;
  }

  /** The innermost span's end at the position: emits it. */
  private closes(top: Span): boolean {
    const { s, i } = this;
    if (i === 0 || isSpaceCh(s[i - 1]) || !s.startsWith(top.open, i)) return false;
    if (top.kind === IN_ITALIC) {
      // (?<=\S)(\1)((?!\1)|(?=\1\1))
      const after = i + top.open.length;
      if (s.startsWith(top.open, after) && !s.startsWith(top.open + top.open, after)) return false;
    }
    this.emit(
      top.open.length,
      top.kind === IN_BOLD
        ? "punctuation.definition.bold.markdown"
        : "punctuation.definition.italic.markdown",
    );
    this.spans.pop();
    this.changeMeta(this.spans.length ? this.spans[this.spans.length - 1]!.meta : this.baseMeta);
    return true;
  }

  private baseMetaValue: string | undefined;
  private get baseMeta(): string {
    return this.baseMetaValue ?? "";
  }

  /** The set's patterns at the position: whether one matched (and moved on). */
  private pattern(set: number): boolean {
    const { s, i } = this;
    const c = s[i]!;
    const full = set === INLINE || set === IN_BOLD || set === IN_ITALIC || set === IN_STRIKE;
    switch (c) {
      case "&":
        if (full && !/^&(?:[0-9A-Za-z]+|#[0-9]+|#x[0-9a-fA-F]+);/.test(s.slice(i, i + 40))) {
          this.emit(1, "meta.other.valid-ampersand.markdown");
          return true;
        }
        return false;
      case "<": {
        if (!full) return false;
        if (!/[!$/?A-Za-z]/.test(s[i + 1] ?? "")) {
          this.emit(1, "meta.other.valid-bracket.markdown");
          return true;
        }
        let m: RegExpExecArray | null;
        if (this.nextGt(i + 1) < 0) return false;
        EMAIL.lastIndex = i;
        if ((m = EMAIL.exec(s))) return this.angleLink(m, "meta.link.email.lt-gt.markdown", "");
        INET.lastIndex = i;
        if ((m = INET.exec(s)))
          return this.angleLink(
            m,
            "meta.link.inet.markdown",
            "punctuation.definition.link.markdown",
          );
        return false;
      }
      case "*":
      case "_":
        return this.emphasis();
      case "`":
        return this.raw();
      case "~":
        if (set === IN_STRIKE) return false;
        return this.strike();
      case "\\":
        if (full && i + 1 < s.length && ESCAPABLE.includes(s[i + 1]!)) {
          this.emit(2, "constant.character.escape.markdown");
          return true;
        }
        return false;
      case "!":
        return s[i + 1] === "[" && (this.imageInline() || (set !== IN_LINK && this.imageRef()));
      case "[":
        if (set === IN_LINK) return false;
        return this.link();
    }
    return false;
  }

  /** `<url>` / `<email>` (the email's `>` has no scope: the grammar names a group it hasn't). */
  private angleLink(m: RegExpExecArray, name: string, close: string): boolean {
    const meta = this.getMeta();
    this.changeMeta(this.child(meta, name));
    this.emit(1, "punctuation.definition.link.markdown");
    this.emit(m[1]!.length, "markup.underline.link.markdown");
    this.emit(1, close);
    this.changeMeta(meta);
    return true;
  }

  // ------------------------------------------------------------------------------- emphasis

  private emphasis(): boolean {
    const { s, i } = this;
    const c = s[i]!;
    const prevWord = i > 0 && isWordCh(s[i - 1]);
    // bold: (\*\*(?=\w)|(?<!\w)\*\*|(?<!\w)\b__)(?=\S)
    if (s[i + 1] === c) {
      const ok = c === "*" ? isWordCh(s[i + 2]) || !prevWord : !prevWord;
      if (ok && i + 2 < s.length && !isSpaceCh(s[i + 2]) && this.emphasisCloses(c + c, i + 2)) {
        this.open(IN_BOLD, c + c);
        return true;
      }
    }
    const inItalic = this.spans.some((x) => x.kind === IN_ITALIC);
    if (inItalic && this.spans[this.spans.length - 1]!.kind === IN_ITALIC) return false;
    // italic: (\*(?=\w)|(?<!\w)\*|(?<!\w)\b_)(?=\S)
    const ok = c === "*" ? isWordCh(s[i + 1]) || !prevWord : !prevWord;
    if (ok && i + 1 < s.length && !isSpaceCh(s[i + 1]) && this.emphasisCloses(c, i + 1)) {
      this.open(IN_ITALIC, c);
      return true;
    }
    return false;
  }

  private open(kind: number, open: string): void {
    const meta = this.child(
      this.getMeta(),
      kind === IN_BOLD ? "markup.bold.markdown" : "markup.italic.markdown",
    );
    this.changeMeta(meta);
    this.emit(
      open.length,
      kind === IN_BOLD
        ? "punctuation.definition.bold.markdown"
        : "punctuation.definition.italic.markdown",
    );
    this.spans.push({ kind, open, meta });
  }

  /**
   * The emphasis lookahead from `j` (after the opening delimiter): its items (HTML tags, code
   * spans, escapes, links, any character but a closing delimiter) up to where none matches,
   * which must be a closing delimiter.
   */
  private emphasisCloses(open: string, j: number): boolean {
    const stop = this.stopFrom(open, j);
    if (stop <= j || stop >= this.s.length) return false;
    const { s } = this;
    if (!s.startsWith(open, stop) || isSpaceCh(s[stop - 1])) return false;
    // (?=__\b|\*\*) / (?=_\b|\*)
    if (open[0] === "_") return !isWordCh(s[stop + open.length]);
    return true;
  }

  /** Where the lookahead's items stop, from `j` (memoized per delimiter: each item's end is fixed). */
  private stopFrom(open: string, j: number): number {
    const { s } = this;
    let memo = this.stops.get(open);
    if (!memo) this.stops.set(open, (memo = new Int32Array(s.length + 1).fill(-2)));
    const visited: number[] = [];
    let k = j;
    let result = -1;
    for (;;) {
      if (memo[k] !== -2) {
        result = memo[k]!;
        break;
      }
      visited.push(k);
      if (k >= s.length) {
        result = k;
        break;
      }
      const next = this.item(open, k);
      if (next < 0) {
        result = k;
        break;
      }
      k = next;
    }
    for (const v of visited) memo[v] = result;
    return result;
  }

  /** One lookahead item at `k`: its end, or -1. */
  private item(open: string, k: number): number {
    const { s } = this;
    const c = s[k]!;
    if (c === "<") {
      const g = this.nextGt(k + 1);
      if (g >= 0) return g + 1;
    }
    if (c === "`") {
      const e = this.rawEnd(k);
      if (e >= 0) return e;
    }
    if (c === "\\") return k + 1 < s.length && ESCAPABLE.includes(s[k + 1]!) ? k + 2 : k + 1;
    if (c === "[") {
      const e = this.squareEnd(k + 1);
      if (e >= 0) {
        // ( ?\[[^]]*+]) or (\([\t ]*+<?(.*?)>?[\t ]*+((["'])(.*?)\k<title>)?\))
        let f = e + 1;
        if (s[f] === " " && s[f + 1] === "[") f++;
        if (s[f] === "[") {
          const r = s.indexOf("]", f + 1);
          if (r >= 0) return r + 1;
        } else if (s[e + 1] === "(") {
          const r = s.indexOf(")", e + 2);
          if (r >= 0) return r + 1;
        }
      }
    }
    if (open.length === 1 && s.startsWith(open + open, k)) return k + 2;
    // (?!(?<=\S)\k<open>).
    if (k > 0 && !isSpaceCh(s[k - 1]) && s.startsWith(open, k)) return -1;
    return k + 1;
  }

  /** `(?<square>[^]\[\\]|\\.|\[\g<square>*+])*+]` from `j`: the `]`'s position, or -1. */
  private squareEnd(j: number): number {
    if (!this.brackets) {
      // each `[`'s matching `]` (escapes skipped), in one pass
      const { s } = this;
      const m = new Int32Array(s.length).fill(-1);
      const open: number[] = [];
      for (let k = 0; k < s.length; k++) {
        const c = s.charCodeAt(k);
        if (c === 0x5c) k++;
        else if (c === 0x5b) open.push(k);
        else if (c === 0x5d && open.length) m[open.pop()!] = k;
      }
      this.brackets = m;
    }
    return this.brackets[j - 1] ?? -1;
  }
  private brackets: Int32Array | undefined;

  /** Runs of a character: for each length, their starts in order (the run must qualify). */
  private runsOf(ch: string, ok: (start: number) => boolean): Map<number, number[]> {
    const { s } = this;
    const runs = new Map<number, number[]>();
    for (let j = s.indexOf(ch); j >= 0;) {
      let e = j;
      while (s[e] === ch) e++;
      if (ok(j)) {
        let l = runs.get(e - j);
        if (!l) runs.set(e - j, (l = []));
        l.push(j);
      }
      j = s.indexOf(ch, e);
    }
    return runs;
  }

  /** The first start in `starts` (sorted) at or after `from`, or -1. */
  private static after(starts: number[] | undefined, from: number): number {
    if (!starts) return -1;
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid]! < from) lo = mid + 1;
      else hi = mid;
    }
    return lo < starts.length ? starts[lo]! : -1;
  }
  private backticks: Map<number, number[]> | undefined;
  private tildes: Map<number, number[]> | undefined;
  private gt: Int32Array | undefined;

  /** The next `>` from `k`, or -1. */
  private nextGt(k: number): number {
    if (!this.gt) {
      const { s } = this;
      const g = new Int32Array(s.length + 1).fill(-1);
      for (let x = s.length - 1; x >= 0; x--) g[x] = s.charCodeAt(x) === 0x3e ? x : g[x + 1]!;
      this.gt = g;
    }
    return k < this.gt.length ? this.gt[k]! : -1;
  }

  // ------------------------------------------------------------------------------- code, strike

  /** A code span from `k` (a run of backticks): its end, or -1. */
  private rawEnd(k: number): number {
    const r = this.rawAt(k);
    return r ? k + r[0] + r[1] + r[2] : -1;
  }

  /** A code span at `k`: [opening length, content length, closing length], or undefined. */
  private rawAt(k: number): [number, number, number] | undefined {
    const { s } = this;
    let run = k;
    while (s[run] === "`") run++;
    this.backticks ??= this.runsOf("`", () => true);
    // the next run of exactly n backticks after the opening run (n from the run's length down)
    for (let n = run - k; n >= 1; n--) {
      const j = Inline.after(this.backticks.get(n), run);
      if (j >= 0) return [n, j - (k + n), n];
    }
    return undefined;
  }

  private raw(): boolean {
    const r = this.rawAt(this.i);
    if (!r) {
      // no span from any of the run's backticks
      let e = this.i;
      while (this.s[e] === "`") e++;
      this.i = e;
      return true;
    }
    const meta = this.getMeta();
    this.changeMeta(this.child(meta, "markup.inline.raw.string.markdown"));
    this.emit(r[0], "punctuation.definition.raw.markdown");
    this.emit(r[1]);
    this.emit(r[2], "punctuation.definition.raw.markdown");
    this.changeMeta(meta);
    return true;
  }

  /** `(?<!\\)(~{2,})(?!(?<=\w~~)_)((?:[^~]|(?!(?<![\\~])\1(?!~))~)*+)(\1)(?!(?<=_\1)\w)` */
  private strike(): boolean {
    const { s, i } = this;
    if (s[i - 1] === "\\" || s[i + 1] !== "~") return false;
    let run = i;
    while (s[run] === "~") run++;
    for (let n = run - i; n >= 2; n--) {
      if (n === 2 && isWordCh(s[i - 1]) && s[i + 2] === "_") continue;
      // the closing run: exactly n tildes, not after `\`
      this.tildes ??= this.runsOf("~", (j) => s[j - 1] !== "\\");
      const close = Inline.after(this.tildes.get(n), run);
      if (close < 0) continue;
      if (s[close - 1] === "_" && isWordCh(s[close + n])) continue;
      const meta = this.getMeta();
      this.changeMeta(this.child(meta, "markup.strikethrough.markdown"));
      this.emit(n, "punctuation.definition.strikethrough.markdown");
      const inner = s.slice(this.i, close);
      this.flush();
      new Inline(inner, IN_STRIKE, this.emitRaw, this.setMeta, this.getMeta, this.child).run();
      this.i = close;
      this.plainFrom = close;
      this.emit(n, "punctuation.definition.strikethrough.markdown");
      this.changeMeta(meta);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------------------- links

  /** `[text](url "title")` (or `![…](…)` from `i + 1`): the parts' positions, or undefined. */
  private inlineLink(at: number, image: boolean): number[] | undefined {
    const { s } = this;
    const close = this.squareEnd(at + 1);
    if (close < 0 || s[close + 1] !== "(") return undefined;
    let k = close + 2;
    while (s[k] === " " || s[k] === "\t") k++;
    const urlStart = k;
    let angle = false;
    let urlEnd: number;
    if (s[k] === "<") {
      // (<)((?:\\[<>]|[^\n<>])*)(>)
      let e = k + 1;
      while (e < s.length && s[e] !== ">" && s[e] !== "<")
        e += s[e] === "\\" && (s[e + 1] === "<" || s[e + 1] === ">") ? 2 : 1;
      if (s[e] === ">") {
        angle = true;
        urlEnd = e + 1;
      } else urlEnd = this.urlEnd(k);
    } else urlEnd = this.urlEnd(k);
    let t = urlEnd;
    while (s[t] === " " || s[t] === "\t") t++;
    let titleStart = -1;
    let titleEnd = -1;
    const q = s[t];
    if (q === "(" || q === '"' || q === "'") {
      const qc = q === "(" ? ")" : q;
      let e = -1;
      if (image) {
        // .+? up to the first closing quote after which `\s*\)` follows
        for (let x = s.indexOf(qc, t + 2); x >= 0; x = s.indexOf(qc, x + 1)) {
          let y = x + 1;
          while (isSpaceCh(s[y])) y++;
          if (s[y] === ")") {
            e = x;
            break;
          }
        }
      } else {
        const x = s.indexOf(qc, t + 1);
        const bad = q === "(" ? s.slice(t + 1, x).includes("(") : false;
        if (x >= 0 && !bad) e = x;
      }
      if (e >= 0) {
        let y = e + 1;
        while (isSpaceCh(s[y])) y++;
        if (s[y] === ")") {
          titleStart = t;
          titleEnd = e + 1;
          t = y;
        }
      }
    }
    if (titleStart < 0) {
      t = urlEnd;
      while (isSpaceCh(s[t])) t++;
    }
    if (s[t] !== ")") return undefined;
    return [close, urlStart, urlEnd, angle ? 1 : 0, titleStart, titleEnd, t];
  }

  /** `(?<url>(?>[^()\s]+)|\(\g<url>*\))*` from `k`: its end. */
  private urlEnd(k: number): number {
    const { s } = this;
    let depth = 0;
    let e = k;
    let lastOk = k;
    for (; e < s.length; e++) {
      const c = s[e]!;
      if (isSpaceCh(c)) break;
      if (c === "(") depth++;
      else if (c === ")") {
        if (depth === 0) break;
        depth--;
      }
      if (depth === 0) lastOk = e + 1;
    }
    return depth === 0 ? e : lastOk;
  }

  private linkParts(at: number, parts: number[], image: boolean): void {
    const { s } = this;
    const [close, urlStart, urlEnd, angle, titleStart, titleEnd, end] = parts as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const meta = this.getMeta();
    this.changeMeta(
      this.child(meta, image ? "meta.image.inline.markdown" : "meta.link.inline.markdown"),
    );
    this.emit(
      image ? 2 : 1,
      image
        ? "punctuation.definition.link.description.begin.markdown"
        : "punctuation.definition.link.title.begin.markdown",
    );
    this.text(close - this.i, image);
    this.emit(
      1,
      image
        ? "punctuation.definition.link.description.end.markdown"
        : "punctuation.definition.link.title.end.markdown",
    );
    this.emit(1, "punctuation.definition.metadata.markdown");
    this.emit(urlStart - this.i);
    const u = image ? "markup.underline.link.image.markdown" : "markup.underline.link.markdown";
    if (angle) {
      this.emit(1, "punctuation.definition.link.markdown");
      this.emit(urlEnd - 1 - this.i, u);
      this.emit(1, "punctuation.definition.link.markdown");
    } else this.emit(urlEnd - this.i, u);
    if (titleStart >= 0) {
      this.emit(titleStart - this.i);
      const t = "string.other.link.description.title.markdown";
      this.emit(1, t + " punctuation.definition.string.begin.markdown");
      this.emit(titleEnd - 1 - this.i, t);
      this.emit(1, t + " punctuation.definition.string.end.markdown");
    }
    this.emit(end - this.i);
    this.emit(1, "punctuation.definition.metadata.markdown");
    this.changeMeta(meta);
    void s;
  }

  /** A link's text (`string.other.link.title.markdown`, with its own spans) or an image's. */
  private text(len: number, image: boolean): void {
    const meta = this.getMeta();
    const t = image ? "string.other.link.description.markdown" : "string.other.link.title.markdown";
    if (image) {
      this.emit(len, t);
      return;
    }
    this.flush();
    this.changeMeta(this.child(meta, t));
    new Inline(
      this.s.slice(this.i, this.i + len),
      IN_LINK,
      this.emitRaw,
      this.setMeta,
      this.getMeta,
      this.child,
    ).run();
    this.i += len;
    this.plainFrom = this.i;
    this.changeMeta(meta);
  }

  private imageInline(): boolean {
    const parts = this.inlineLink(this.i + 1, true);
    if (!parts) return false;
    this.linkParts(this.i, parts, true);
    return true;
  }

  /** `(!\[)(square*)(]) ?(\[)(.*?)(])` */
  private imageRef(): boolean {
    const { s, i } = this;
    const close = this.squareEnd(i + 2);
    if (close < 0) return false;
    let k = close + 1;
    if (s[k] === " ") k++;
    if (s[k] !== "[") return false;
    const r = s.indexOf("]", k + 1);
    if (r < 0) return false;
    const meta = this.getMeta();
    this.changeMeta(this.child(meta, "meta.image.reference.markdown"));
    this.emit(2, "punctuation.definition.link.description.begin.markdown");
    this.emit(close - this.i, "string.other.link.description.markdown");
    this.emit(1, "punctuation.definition.link.description.end.markdown");
    this.emit(k - this.i);
    this.emit(1, "punctuation.definition.constant.markdown");
    this.emit(r - this.i, "constant.other.reference.link.markdown");
    this.emit(1, "punctuation.definition.constant.markdown");
    this.changeMeta(meta);
    return true;
  }

  private link(): boolean {
    const { s, i } = this;
    const parts = this.inlineLink(i, false);
    if (parts) {
      this.linkParts(i, parts, false);
      return true;
    }
    if (s[i - 1] === "]" || s[i - 1] === "\\") return false;
    const close = this.squareEnd(i + 1);
    const inBold = this.spans.length > 0;
    if (close >= 0) {
      // reference `[a][b]`, literal `[a][]` / `[a] []`
      const literal = () => {
        let k = close + 1;
        if (s[k] === " ") k++;
        return s[k] === "[" && s[k + 1] === "]" ? k : -1;
      };
      const ref = () => (s[close + 1] === "[" ? s.indexOf("]", close + 2) : -1);
      const order = inBold ? [literal, ref] : [ref, literal];
      for (const f of order) {
        const k = f();
        if (k < 0) continue;
        if (f === literal) {
          const meta = this.getMeta();
          this.changeMeta(this.child(meta, "meta.link.reference.literal.markdown"));
          this.emit(1, "punctuation.definition.link.title.begin.markdown");
          this.emit(close - this.i, "string.other.link.title.markdown");
          this.emit(1, "punctuation.definition.link.title.end.markdown");
          this.emit(k - this.i);
          this.emit(1, "punctuation.definition.constant.begin.markdown");
          this.emit(1, "punctuation.definition.constant.end.markdown");
          this.changeMeta(meta);
          return true;
        }
        const meta = this.getMeta();
        this.changeMeta(this.child(meta, "meta.link.reference.markdown"));
        this.emit(1, "punctuation.definition.link.title.begin.markdown");
        this.text(close - this.i, false);
        this.emit(1, "punctuation.definition.link.title.end.markdown");
        this.emit(1, "punctuation.definition.constant.begin.markdown");
        this.emit(k - this.i, "constant.other.reference.link.markdown");
        this.emit(1, "punctuation.definition.constant.end.markdown");
        this.changeMeta(meta);
        return true;
      }
    }
    // shortcut: (\[)((?:[^]\[\\\s]|\\[]\[])+?)((?<!\\)])
    let k = i + 1;
    while (k < s.length) {
      const c = s[k]!;
      if (c === "\\" && (s[k + 1] === "[" || s[k + 1] === "]")) {
        k += 2;
        continue;
      }
      if (c === "]" || c === "[" || c === "\\" || isSpaceCh(c)) break;
      k++;
    }
    if (k > i + 1 && s[k] === "]") {
      const meta = this.getMeta();
      this.changeMeta(this.child(meta, "meta.link.reference.markdown"));
      this.emit(1, "punctuation.definition.link.title.begin.markdown");
      this.emit(k - this.i, "string.other.link.title.markdown");
      this.emit(1, "punctuation.definition.link.title.end.markdown");
      this.changeMeta(meta);
      return true;
    }
    return false;
  }
}
