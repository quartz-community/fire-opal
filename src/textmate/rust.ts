// Rust's TextMate scopes, as VS Code's (and Shiki's) Rust grammar gives them. That grammar is
// lexical: a few regions (`fn name(` … `{`, a call's `name(` … `)`, a generic type's `Type<` … `>`,
// `use` … `;`, attributes) and, inside them, word and operator patterns tried in order. Opal's
// rich tokens give the comments, strings, characters, lifetimes and attributes; the code between
// them is scanned here, with the region stack and the grammar's patterns in its order.
import type { Emitter, Scoper } from "./emit";
import { wordSet } from "./emit";
import { type Segment } from "./segments";

const CONTROL = wordSet("await break continue do else for if loop match return try while yield");
const OTHER_STORAGE = wordSet("extern let macro mod");
const OTHER = wordSet(
  "as async become box dyn move final gen impl in override priv ref typeof union unsafe unsized use virtual where",
);
const NUMERIC = wordSet("f32 f64 i128 i16 i32 i64 i8 isize u128 u16 u32 u64 u8 usize");
const DECLARATIONS = wordSet("type enum trait struct");

const enum R {
  Top,
  FnDef,
  Call,
  Generic,
  Use,
  Extern,
  AngleSquare,
  Attribute,
}

/** What each region's patterns include (the grammar's `include`s). */
const enum P {
  Constants = 1,
  Gtypes = 2,
  Functions = 4,
  Types = 8,
  Keywords = 16,
  Macros = 32,
  Namespaces = 64,
  Strings = 128,
  Variables = 256,
  Lvariables = 512,
  Lifetimes = 1024,
  TopOnly = 2048,
}
const ALL = 4095 & ~P.TopOnly;
const PATTERNS: Record<R, number> = {
  [R.Top]: ALL | P.TopOnly,
  [R.FnDef]: ALL,
  [R.Call]: ALL,
  [R.Generic]: P.Keywords | P.Lvariables | P.Lifetimes | P.Types | P.Variables,
  [R.Use]: P.Keywords | P.Namespaces | P.Types | P.Lvariables,
  [R.Extern]: P.Keywords,
  [R.AngleSquare]: P.Gtypes | P.Lvariables | P.Lifetimes | P.Types,
  [R.Attribute]: P.Keywords | P.Lifetimes | P.Strings | P.Gtypes | P.Types,
};

const REGION_META: Record<R, string> = {
  [R.Top]: "",
  [R.FnDef]: "meta.function.definition.rust",
  [R.Call]: "meta.function.call.rust",
  [R.Generic]: "",
  [R.Use]: "meta.use.rust",
  [R.Extern]: "meta.import.rust",
  [R.AngleSquare]: "",
  [R.Attribute]: "meta.attribute.rust",
};

/** The grammar's operator patterns (`keywords`, then `punctuation`), in order. */
const OPERATORS: Array<[RegExp, string]> = [
  [/(?:[\^|]|\|\||&&|<<|>>|!)(?!=)/y, "keyword.operator.logical.rust"],
  [/&(?![&=])/y, "keyword.operator.borrow.and.rust"],
  [/(?:[-%&*+/^|]|<<|>>)=/y, "keyword.operator.assignment.rust"],
  [/(?<![<>])=(?![=>])/y, "keyword.operator.assignment.equal.rust"],
  [/=(=)?(?!>)|!=|<=|(?<!=)>=/y, "keyword.operator.comparison.rust"],
  [/(?:[%+]|\*(?!\w))(?!=)|-(?!>)|\/(?!\/)/y, "keyword.operator.math.rust"],
  [/::/y, "keyword.operator.namespace.rust"],
  [/\*(?=\w+)/y, "keyword.operator.dereference.rust"],
  [/@/y, "keyword.operator.subpattern.rust"],
  [/\.(?!\.)/y, "keyword.operator.access.dot.rust"],
  [/\.{2}[.=]?/y, "keyword.operator.range.rust"],
  [/:(?!:)/y, "keyword.operator.key-value.rust"],
  [/->|<-/y, "keyword.operator.arrow.skinny.rust"],
  [/=>/y, "keyword.operator.arrow.fat.rust"],
  [/\$/y, "keyword.operator.macro.dollar.rust"],
  [/\?/y, "keyword.operator.question.rust"],
];
/** The operator patterns that can start with each character (in order). */
const OPERATORS_BY_CHAR = new Map<string, Array<[RegExp, string]>>();
for (const c of "^|&!<>-%*+/=:@.$?") {
  const list: Array<[RegExp, string]> = [];
  for (const op of OPERATORS) {
    op[0].lastIndex = 0;
    // a pattern can start with `c` if it matches `c` followed by some continuation
    if (
      ["", "=", ">", "<", "&", "|", ".", ":", "w", "/"].some((k) =>
        new RegExp(op[0].source, "y").test(c + k),
      )
    )
      list.push(op);
  }
  OPERATORS_BY_CHAR.set(c, list);
}
const PUNCTUATION: Array<[RegExp, string]> = [
  [/,/y, "punctuation.comma.rust"],
  [/[{}]/y, "punctuation.brackets.curly.rust"],
  [/[()]/y, "punctuation.brackets.round.rust"],
  [/;/y, "punctuation.semi.rust"],
  [/[[\]]/y, "punctuation.brackets.square.rust"],
  [/(?<!=)[<>]/y, "punctuation.brackets.angle.rust"],
];
const SPACED_COMPARISON = /[\t ]+([<>])[\t ]+(?:(?=\w)|([([{]))/y;
const DECIMAL =
  /\d[_\d]*(\.?)[_\d]*(?:([Ee])([-+]?)([_\d]+))?(f32|f64|i128|i16|i32|i64|i8|isize|u128|u16|u32|u64|u8|usize)?\b/dy;
const RADIX = /0([xob])([A-F_a-f\d]+)(i128|i16|i32|i64|i8|isize|u128|u16|u32|u64|u8|usize)?\b/dy;
const METAVARIABLE =
  /\$(?:(crate)|([A-Z]\w*)|([a-z]\w*))(?:(\s*)(:)(\s*)(block|expr(?:_2021)?|ident|item|lifetime|literal|meta|pat(?:_param)?|path|stmt|tt|ty|vis)\b)?/y;

function keywordScope(w: string): string {
  if (CONTROL.has(w)) return "keyword.control.rust";
  if (OTHER_STORAGE.has(w)) return "keyword.other.rust storage.type.rust";
  if (w === "const" || w === "abstract" || w === "static") return "storage.modifier.rust";
  if (DECLARATIONS.has(w)) return "keyword.declaration." + w + ".rust storage.type.rust";
  if (OTHER.has(w)) return "keyword.other.rust";
  if (w === "fn") return "keyword.other.fn.rust";
  if (w === "crate") return "keyword.other.crate.rust";
  if (w === "mut") return "storage.modifier.mut.rust";
  return "";
}

const isWordStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
const isWordCode = (c: number) => isWordStart(c) || (c >= 0x30 && c <= 0x39);
const isSpaceCode = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;

export const rust: Scoper = (segs, out) => {
  let code = "";
  for (const s of segs) code += s.text;
  const regions: R[] = [];
  const region = () => (regions.length ? regions[regions.length - 1]! : R.Top);
  const has = (p: P) => (PATTERNS[region()] & p) !== 0;

  /** The meta scopes of the open regions. */
  function setMeta(): void {
    // the regions' meta scopes, kept per depth (so nesting stays linear)
    while (metas.length > regions.length) metas.pop();
    while (metas.length < regions.length) {
      const prev = metas.length ? metas[metas.length - 1]! : "";
      const own = REGION_META[regions[metas.length]!];
      metas.push(!own ? prev : !prev ? own : prev.length > 600 ? prev : prev + " " + own);
    }
    out.meta = metas.length ? metas[metas.length - 1]! : "";
  }
  const metas: string[] = [];
  /** The end of the code being scanned: patterns don't reach past it (into a string, say). */
  let limit = code.length;

  let pos = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const start = pos;
    pos += s.text.length;
    switch (s.type) {
      case "comment":
        comment(s.text, out);
        continue;
      case "string":
        if (has(P.Strings)) stringScopes(s.text, out);
        else scan(start, pos);
        continue;
      case "char":
        if (has(P.Strings)) charScopes(s.text, out);
        else scan(start, pos);
        continue;
      case "lifetime-annotation":
        if (has(P.Lifetimes) && s.text.startsWith("'")) {
          out.emit("'", "punctuation.definition.lifetime.rust");
          out.emit(s.text.slice(1), "entity.name.type.lifetime.rust");
        } else scan(start, pos);
        continue;
    }
    // the code between rich tokens: a run of segments
    let end = pos;
    while (i + 1 < segs.length && !isSpecial(segs[i + 1]!)) {
      i++;
      end += segs[i]!.text.length;
    }
    pos = end;
    scan(start, end);
  }

  function isSpecial(s: Segment): boolean {
    return (
      s.type === "comment" ||
      s.type === "string" ||
      s.type === "char" ||
      s.type === "lifetime-annotation"
    );
  }

  /** Scopes `code[from, to)` (no comments or strings in it). */
  function scan(from: number, to: number): void {
    limit = to;
    let p = from;
    while (p < to) {
      const c = code.charCodeAt(p);
      if (isSpaceCode(c)) {
        // `a < b`: spaced comparisons start at the spaces
        if (has(P.Keywords) && p > 0) {
          const b = code.charCodeAt(p - 1);
          if (isWordCode(b) || b === 0x29 || b === 0x5d || b === 0x7d) {
            SPACED_COMPARISON.lastIndex = p;
            const m = SPACED_COMPARISON.exec(code);
            if (m && p + m[0].length <= to) {
              const at = p + m[0].indexOf(m[1]!);
              out.emit(code.slice(p, at));
              out.emit(m[1]!, "keyword.operator.comparison.rust");
              const sp = m[2] ? m[0].length - 1 : m[0].length;
              out.emit(code.slice(at + 1, p + sp));
              if (m[2]) {
                bracket(m[2]);
              }
              p += m[0].length;
              continue;
            }
          }
        }
        let q = p + 1;
        while (q < to && isSpaceCode(code.charCodeAt(q))) q++;
        out.emit(code.slice(p, q));
        p = q;
        continue;
      }
      if (isWordStart(c)) {
        p = word(p, to);
        continue;
      }
      if (c >= 0x30 && c <= 0x39) {
        p = number(p, to);
        continue;
      }
      p = symbol(p, to);
    }
  }

  /** `{` / `(` / `[` matched by the spaced comparison: punctuation (or a region's end). */
  function bracket(b: string): void {
    const end = b === "{" && region() === R.FnDef;
    out.emit(
      b,
      b === "{"
        ? "punctuation.brackets.curly.rust"
        : b === "("
          ? "punctuation.brackets.round.rust"
          : "punctuation.brackets.square.rust",
    );
    if (end) {
      regions.pop();
      setMeta();
    }
  }

  function number(p: number, to: number): number {
    if (has(P.Constants)) {
      // matched on the text up to the scanned code's end (a number never runs into a string)
      const sub = code.slice(0, Math.min(limit, p + 120));
      DECIMAL.lastIndex = p;
      let m = DECIMAL.exec(sub);
      if (m && (p === 0 || !isWordCode(code.charCodeAt(p - 1)))) {
        const base = "constant.numeric.decimal.rust";
        const scopes: string[] = new Array<string>(m[0].length).fill(base);
        const names = [
          "punctuation.separator.dot.decimal.rust",
          "keyword.operator.exponent.rust",
          "keyword.operator.exponent.sign.rust",
          "constant.numeric.decimal.exponent.mantissa.rust",
          "entity.name.type.numeric.rust",
        ];
        for (let g = 1; g <= 5; g++) {
          const r = m.indices![g];
          if (r) for (let k = r[0]; k < r[1]; k++) scopes[k - p] = base + " " + names[g - 1];
        }
        emitRuns(m[0], scopes);
        return p + m[0].length;
      }
      RADIX.lastIndex = p;
      m = RADIX.exec(sub);
      if (
        m &&
        m[2] !== undefined &&
        (m[1] === "x" || /^[0-7_]+$/.test(m[2]) || (m[1] === "b" && /^[01_]+$/.test(m[2])))
      ) {
        const kind = m[1] === "x" ? "hex" : m[1] === "o" ? "oct" : "bin";
        const base = "constant.numeric." + kind + ".rust";
        const sfx = m.indices![3];
        out.emit(code.slice(p, sfx ? sfx[0] : p + m[0].length), base);
        if (sfx) out.emit(code.slice(sfx[0], sfx[1]), base + " entity.name.type.numeric.rust");
        return p + m[0].length;
      }
    }
    let q = p + 1;
    while (q < to && isWordCode(code.charCodeAt(q))) q++;
    // digits alone: a variable's pattern takes `[0-9_a-z]+`
    const w = code.slice(p, q);
    out.emit(w, has(P.Variables) && /^[0-9_a-z]+$/.test(w) ? "variable.other.rust" : "");
    return q;
  }

  function emitRuns(text: string, scopes: string[]): void {
    let start = 0;
    for (let k = 1; k <= text.length; k++)
      if (k === text.length || scopes[k] !== scopes[start]) {
        out.emit(text.slice(start, k), scopes[start]);
        start = k;
      }
  }

  function wordAt(p: number): number {
    let q = p;
    while (q < code.length && isWordCode(code.charCodeAt(q))) q++;
    return q;
  }

  function word(p: number, to: number): number {
    const q = Math.min(wordAt(p), to);
    const w = code.slice(p, q);
    const after = code.charCodeAt(q);
    const r = region();
    // top-level only: macro_rules!, mod, extern crate, use
    if (has(P.TopOnly)) {
      let m: RegExpExecArray | null;
      if (
        w === "macro_rules" &&
        (m = /^macro_rules!(\s+)(?:([0-9_a-z]+)|([A-Z][0-9_a-z]*))(\s+)\{/.exec(
          code.slice(p, Math.min(limit, p + 200)),
        ))
      ) {
        out.emit("macro_rules!", "entity.name.function.macro.rules.rust");
        out.emit(m[1]!);
        out.emit(
          m[2] ?? m[3]!,
          m[2] ? "entity.name.function.macro.rust" : "entity.name.type.macro.rust",
        );
        out.emit(m[4]!);
        out.emit("{", "punctuation.brackets.curly.rust");
        return p + m[0].length;
      }
      if (
        w === "mod" &&
        (m = /^mod(\s+)((?:r#(?!crate|[Ss]elf|super))?[a-z][0-9A-Z_a-z]*)/.exec(
          code.slice(p, Math.min(limit, p + 200)),
        ))
      ) {
        out.emit("mod", "storage.type.rust");
        out.emit(m[1]!);
        out.emit(m[2]!, "entity.name.module.rust");
        return p + m[0].length;
      }
      if (
        w === "extern" &&
        (m = /^extern(\s+)crate\b/.exec(code.slice(p, Math.min(limit, p + 100))))
      ) {
        regions.push(R.Extern);
        setMeta();
        out.emit("extern", "storage.type.rust");
        out.emit(m[1]!);
        out.emit("crate", "keyword.other.crate.rust");
        return p + m[0].length;
      }
      if (w === "use" && isSpaceCode(after)) {
        regions.push(R.Use);
        setMeta();
        out.emit("use", "keyword.other.rust");
        return q;
      }
    }
    if (r !== R.Top && has(P.Keywords)) {
      const k = keywordScope(w);
      if (k) return emitWord(w, p, k);
    }
    if (has(P.Lvariables) && (w === "self" || w === "Self" || w === "super"))
      return emitWord(
        w,
        p,
        w === "super" ? "variable.language.super.rust" : "variable.language.self.rust",
      );
    if (has(P.Constants)) {
      if (/^[A-Z]{2}[0-9A-Z_]*$/.test(w)) return emitWord(w, p, "constant.other.caps.rust");
      if (w === "const") {
        const m = /^const(\s+)([A-Z][0-9A-Z_a-z]*)\b/.exec(code.slice(p, Math.min(limit, p + 200)));
        if (m) {
          out.emit("const", "storage.type.rust");
          out.emit(m[1]!);
          out.emit(m[2]!, "constant.other.caps.rust");
          return p + m[0].length;
        }
      }
      if (w === "true" || w === "false") return emitWord(w, p, "constant.language.bool.rust");
    }
    if (has(P.Gtypes)) {
      if (w === "Some" || w === "None") return emitWord(w, p, "entity.name.type.option.rust");
      if (w === "Ok" || w === "Err") return emitWord(w, p, "entity.name.type.result.rust");
    }
    if (has(P.Functions)) {
      if (w === "pub") return emitWord(w, p, "storage.modifier.visibility.rust");
      if (w === "fn") {
        const m = /^fn(\s+)((?:r#(?!crate|[Ss]elf|super))?[0-9A-Z_a-z]+)([(<])/.exec(
          code.slice(p, Math.min(limit, p + 200)),
        );
        if (m) {
          regions.push(R.FnDef);
          setMeta();
          out.emit("fn", "keyword.other.fn.rust");
          out.emit(m[1]!);
          out.emit(m[2]!, "entity.name.function.rust");
          out.emit(
            m[3]!,
            m[3] === "(" ? "punctuation.brackets.round.rust" : "punctuation.brackets.angle.rust",
          );
          return p + m[0].length;
        }
      }
      if (after === 0x28 /* ( */) {
        regions.push(R.Call);
        setMeta();
        out.emit(w, "entity.name.function.rust");
        out.emit("(", "punctuation.brackets.round.rust");
        return q + 1;
      }
      if (code.startsWith("::<", q)) {
        const eol = code.indexOf("\n", q);
        if (/::<.*>\(/.test(code.slice(q, Math.min(eol < 0 ? code.length : eol, q + 500)))) {
          regions.push(R.Call);
          setMeta();
          out.emit(w, "entity.name.function.rust");
          return q;
        }
      }
    }
    if (
      r !== R.Top &&
      has(P.Namespaces) &&
      code.startsWith("::", q) &&
      w !== "self" &&
      w !== "super"
    ) {
      out.emit(w, "entity.name.namespace.rust");
      out.emit("::", "keyword.operator.namespace.rust");
      return q + 2;
    }
    if (has(P.Types)) {
      if (NUMERIC.has(w)) return emitWord(w, p, "entity.name.type.numeric.rust");
      if (/^_?[A-Z]/.test(w) && after === 0x3c /* < */) {
        out.emit(w, "entity.name.type.rust");
        out.emit("<", "punctuation.brackets.angle.rust");
        regions.push(R.Generic);
        setMeta();
        return q + 1;
      }
      if (w === "bool" || w === "char" || w === "str")
        return emitWord(w, p, "entity.name.type.primitive.rust");
      if (DECLARATIONS.has(w)) {
        const m = /^\w+(\s+)(_?[A-Z][0-9A-Z_a-z]*)\b/.exec(code.slice(p, Math.min(limit, p + 200)));
        if (m) {
          out.emit(w, "keyword.declaration." + w + ".rust storage.type.rust");
          out.emit(m[1]!);
          out.emit(m[2]!, "entity.name.type." + (w === "type" ? "declaration" : w) + ".rust");
          return p + m[0].length;
        }
      }
      if (/^_?[A-Z]/.test(w) && after !== 0x21 /* ! */)
        return emitWord(w, p, "entity.name.type.rust");
    }
    if (r === R.Top && has(P.Keywords)) {
      const k = keywordScope(w);
      if (k) return emitWord(w, p, k);
    }
    if (has(P.Macros) && after === 0x21 /* ! */) {
      out.emit(
        w + "!",
        "meta.macro.rust " +
          (/^[_a-z]/.test(w) ? "entity.name.function.macro.rust" : "entity.name.type.macro.rust"),
      );
      return q + 1;
    }
    if (has(P.Namespaces) && code.startsWith("::", q) && w !== "self" && w !== "super") {
      out.emit(w, "entity.name.namespace.rust");
      out.emit("::", "keyword.operator.namespace.rust");
      return q + 2;
    }
    if (has(P.Variables) && /^[0-9_a-z]+$/.test(w)) {
      const dot = code.charCodeAt(p - 1) === 0x2e && code.charCodeAt(p - 2) !== 0x2e;
      if (!dot) return emitWord(w, p, "variable.other.rust");
    }
    void to;
    void r;
    return emitWord(w, p, "");
  }

  function emitWord(w: string, p: number, scope: string): number {
    out.emit(w, scope);
    return p + w.length;
  }

  function symbol(p: number, to: number): number {
    const c = code[p]!;
    const r = region();
    // the region's end
    if (
      (r === R.Call && c === ")") ||
      (r === R.FnDef && (c === "{" || c === ";")) ||
      ((r === R.Generic || r === R.AngleSquare) && c === ">") ||
      ((r === R.Use || r === R.Extern) && c === ";")
    ) {
      regions.pop();
      const inner = out.meta;
      setMeta();
      const save = out.meta;
      out.meta = r === R.Generic || r === R.AngleSquare ? save : inner;
      out.emit(
        c,
        c === ")"
          ? "punctuation.brackets.round.rust"
          : c === "{"
            ? "punctuation.brackets.curly.rust"
            : c === ">"
              ? "punctuation.brackets.angle.rust"
              : "punctuation.semi.rust",
      );
      out.meta = save;
      return p + 1;
    }
    if (r === R.Attribute && c === "]") {
      regions.pop();
      out.emit("]", "punctuation.brackets.attribute.rust");
      setMeta();
      return p + 1;
    }
    if ((r === R.Top || r === R.Call) && c === "#") {
      const bang = code[p + 1] === "!";
      if (code[p + (bang ? 2 : 1)] === "[") {
        regions.push(R.Attribute);
        setMeta();
        out.emit("#", "punctuation.definition.attribute.rust");
        if (bang) out.emit("!");
        out.emit("[", "punctuation.brackets.attribute.rust");
        return p + (bang ? 3 : 2);
      }
    }
    if (has(P.TopOnly)) {
      if (c === "<" && code[p + 1] === "[") {
        out.emit("<", "punctuation.brackets.angle.rust");
        out.emit("[", "punctuation.brackets.square.rust");
        regions.push(R.AngleSquare);
        setMeta();
        return p + 2;
      }
      if (c === "$") {
        METAVARIABLE.lastIndex = p;
        const m = METAVARIABLE.exec(code.slice(0, Math.min(limit, p + 200)));
        if (m) {
          const meta = m[3] ? "meta.macro.metavariable.rust" : "meta.macro.metavariable.type.rust";
          const save = out.meta;
          out.meta = save ? save + " " + meta : meta;
          out.emit("$", "keyword.operator.macro.dollar.rust");
          if (m[1]) out.emit(m[1], "keyword.other.crate.rust");
          else if (m[2]) out.emit(m[2], "entity.name.type.metavariable.rust");
          else out.emit(m[3]!, "variable.other.metavariable.name.rust");
          if (m[5]) {
            out.emit(m[4]!);
            out.emit(":", "keyword.operator.key-value.rust");
            out.emit(m[6]!);
            out.emit(m[7]!, "variable.other.metavariable.specifier.rust");
          }
          out.meta = save;
          return p + m[0].length;
        }
      }
    }
    if (has(P.Keywords))
      for (const [re, scope] of OPERATORS_BY_CHAR.get(c) ?? []) {
        re.lastIndex = p;
        const m = re.exec(code);
        if (m) {
          out.emit(m[0], scope);
          return p + m[0].length;
        }
      }
    if (has(P.Lifetimes) && c === "&" && code[p + 1] === "'") {
      out.emit("&", "keyword.operator.borrow.rust");
      return p + 1;
    }
    for (const [re, scope] of PUNCTUATION) {
      re.lastIndex = p;
      const m = re.exec(code);
      if (m) {
        out.emit(m[0], scope);
        return p + 1;
      }
    }
    void to;
    out.emit(c);
    return p + 1;
  }
};

const ESCAPE = /(\\)(?:(x[0-7][A-Fa-f\d])|(u(\{)[A-Fa-f\d]{4,6}(\}))|.)/dy;

/** A string's text from `from`: escapes (and, in `"…"`, `{…}` interpolations). */
function stringBody(text: string, kind: string, out: Emitter, interpolate: boolean): void {
  let start = 0;
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (c === "\\") {
      ESCAPE.lastIndex = k;
      const m = ESCAPE.exec(text);
      if (!m) continue;
      out.emit(text.slice(start, k), kind);
      const esc = kind + " constant.character.escape.rust";
      out.emit("\\", esc + " constant.character.escape.backslash.rust");
      if (m[2]) out.emit(m[2], esc + " constant.character.escape.bit.rust");
      else if (m[3]) {
        const uni = esc + " constant.character.escape.unicode.rust";
        out.emit("u", uni);
        out.emit("{", uni + " constant.character.escape.unicode.punctuation.rust");
        out.emit(m[3].slice(2, -1), uni);
        out.emit("}", uni + " constant.character.escape.unicode.punctuation.rust");
      } else out.emit(m[0].slice(1), esc);
      k += m[0].length - 1;
      start = k + 1;
    } else if (c === "{" && interpolate) {
      let e = k + 1;
      while (e < text.length && text[e] !== '"' && text[e] !== "{" && text[e] !== "}") e++;
      if (text[e] !== "}") continue;
      out.emit(text.slice(start, k), kind);
      const meta = kind + " meta.interpolation.rust";
      out.emit("{", meta + " punctuation.definition.interpolation.rust");
      out.emit(text.slice(k + 1, e), meta);
      out.emit("}", meta + " punctuation.definition.interpolation.rust");
      k = e;
      start = e + 1;
    }
  }
  out.emit(text.slice(start), kind);
}

function stringScopes(text: string, out: Emitter): void {
  const kind = "string.quoted.double.rust";
  const raw = /^(b?r)(#*)"/.exec(text);
  if (raw) {
    out.emit(raw[1]!, kind + " string.quoted.byte.raw.rust");
    out.emit(raw[2]!, kind + " punctuation.definition.string.raw.rust");
    out.emit('"', kind + " punctuation.definition.string.rust");
    const close = '"' + raw[2]!;
    const closed = text.length >= raw[0].length + close.length && text.endsWith(close);
    out.emit(text.slice(raw[0].length, closed ? text.length - close.length : undefined), kind);
    if (closed) {
      out.emit('"', kind + " punctuation.definition.string.rust");
      out.emit(raw[2]!, kind + " punctuation.definition.string.raw.rust");
    }
    return;
  }
  let k = 0;
  if (text[0] === "b") {
    out.emit("b", kind + " string.quoted.byte.raw.rust");
    k = 1;
  }
  out.emit('"', kind + " punctuation.definition.string.rust");
  const closed = text.length > k + 1 && text.endsWith('"');
  stringBody(text.slice(k + 1, closed ? -1 : undefined), kind, out, true);
  if (closed) out.emit('"', kind + " punctuation.definition.string.rust");
}

function charScopes(text: string, out: Emitter): void {
  const kind = "string.quoted.single.char.rust";
  let k = 0;
  if (text[0] === "b") {
    out.emit("b", kind + " string.quoted.byte.raw.rust");
    k = 1;
  }
  out.emit("'", kind + " punctuation.definition.char.rust");
  const closed = text.length > k + 1 && text.endsWith("'");
  stringBody(text.slice(k + 1, closed ? -1 : undefined), kind, out, false);
  if (closed) out.emit("'", kind + " punctuation.definition.char.rust");
}

function comment(t: string, out: Emitter): void {
  if (t.startsWith("///")) {
    out.emit("///", "comment.line.documentation.rust punctuation.definition.comment.rust");
    out.emit(t.slice(3), "comment.line.documentation.rust");
  } else if (t.startsWith("//")) {
    out.emit("//", "comment.line.double-slash.rust punctuation.definition.comment.rust");
    out.emit(t.slice(2), "comment.line.double-slash.rust");
  } else if (t.startsWith("/**") && t !== "/**/") out.emit(t, "comment.block.documentation.rust");
  else out.emit(t, "comment.block.rust");
}
