// Rust's TextMate scopes, as VS Code's (and Shiki's) Rust grammar gives them. That grammar is
// lexical: a few regions (`fn name(` … `{`, a call's `name(` … `)`, a generic type's `Type<` … `>`,
// `use` … `;`, attributes, strings, nested block comments) and, inside them, word and operator
// patterns tried in the grammar's order. This scanner reads the code's text as the grammar does:
// at each position, the region's end first, then its patterns in order (the first that matches
// there wins), with a stack of regions. Lookaheads stay on their line, as TextMate's do: linear.
import type { Emitter } from "./emit";
import { wordSet } from "./emit";

const CONTROL = wordSet("await break continue do else for if loop match return try while yield");
const OTHER_STORAGE = wordSet("extern let macro mod");
const OTHER = wordSet(
  "as async become box dyn move final gen impl in override priv ref typeof union unsafe unsized use virtual where",
);
const NUMERIC = wordSet("f16 f32 f64 f128 i128 i16 i32 i64 i8 isize u128 u16 u32 u64 u8 usize");
const DECLARATIONS = wordSet("type enum trait struct");

/** The regions (begin/end rules) the scanner keeps on its stack. */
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

/** Pattern groups (the grammar's repository entries) a region's word patterns try, in order. */
const enum G {
  TopOnly,
  Lvariables,
  Constants,
  Gtypes,
  Functions,
  Types,
  Keywords,
  Macros,
  Namespaces,
  Strings,
  Variables,
}

const WORD_ORDER: Record<R, readonly G[]> = {
  [R.Top]: [
    G.TopOnly,
    G.Lvariables,
    G.Constants,
    G.Gtypes,
    G.Functions,
    G.Types,
    G.Keywords,
    G.Macros,
    G.Namespaces,
    G.Strings,
    G.Variables,
  ],
  [R.FnDef]: [
    G.Keywords,
    G.Lvariables,
    G.Constants,
    G.Gtypes,
    G.Functions,
    G.Macros,
    G.Namespaces,
    G.Strings,
    G.Types,
    G.Variables,
  ],
  [R.Call]: [
    G.Keywords,
    G.Lvariables,
    G.Constants,
    G.Gtypes,
    G.Functions,
    G.Macros,
    G.Namespaces,
    G.Strings,
    G.Types,
    G.Variables,
  ],
  [R.Generic]: [G.Keywords, G.Lvariables, G.Namespaces, G.Types, G.Variables],
  [R.Use]: [G.Keywords, G.Namespaces, G.Types, G.Lvariables],
  [R.Extern]: [G.Keywords],
  [R.AngleSquare]: [G.Gtypes, G.Lvariables, G.Types],
  [R.Attribute]: [G.Keywords, G.Strings, G.Gtypes, G.Types],
};

/** What each region includes, as bits of 1 << G (and the other groups below). */
const KEYWORDS = 1 << G.Keywords;
const STRINGS = 1 << G.Strings;
const CONSTANTS = 1 << G.Constants;
const LIFETIMES = 1 << 20;
const ATTRIBUTES = 1 << 21;
const INCLUDES: Record<R, number> = {} as Record<R, number>;
for (const r of [
  R.Top,
  R.FnDef,
  R.Call,
  R.Generic,
  R.Use,
  R.Extern,
  R.AngleSquare,
  R.Attribute,
] as R[]) {
  let bits = 0;
  for (const g of WORD_ORDER[r]) bits |= 1 << g;
  if (r !== R.Use && r !== R.Extern) bits |= LIFETIMES;
  if (r === R.Top || r === R.Call) bits |= ATTRIBUTES;
  INCLUDES[r] = bits;
}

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

/** The grammar's `keywords` operator patterns, in order, with the characters each can start with. */
const OPERATORS: Array<[string, RegExp, string]> = [
  ["|&!", /(?:\|\||&&|!)(?!=)/y, "keyword.operator.logical.rust"],
  ["<>^|", /(?:<<|>>|\^|\|(?!\|))(?!=)/y, "keyword.operator.bitwise.rust"],
  ["&", /&(?![&=])/y, "keyword.operator.borrow.and.rust"],
  ["-%&*+/^|<>", /(?:[-%&*+/^|]|<<|>>)=/y, "keyword.operator.assignment.rust"],
  ["=", /(?<![<>])=(?![=>])/y, "keyword.operator.assignment.equal.rust"],
  ["=!<>", /=(=)?(?!>)|!=|<=|(?<!=)>=/y, "keyword.operator.comparison.rust"],
  ["%+*-/", /(?:[%+]|\*(?!\w))(?!=)|-(?!>)|\/(?!\/)/y, "keyword.operator.math.rust"],
  [":", /::/y, "keyword.operator.namespace.rust"],
  ["*", /\*(?=\w)/y, "keyword.operator.dereference.rust"],
  ["@", /@/y, "keyword.operator.subpattern.rust"],
  [".", /\.(?!\.)/y, "keyword.operator.access.dot.rust"],
  [".", /\.{2}[.=]?/y, "keyword.operator.range.rust"],
  [":", /:(?!:)/y, "keyword.operator.key-value.rust"],
  ["-<", /->|<-/y, "keyword.operator.arrow.skinny.rust"],
  ["=", /=>/y, "keyword.operator.arrow.fat.rust"],
  ["$", /\$/y, "keyword.operator.macro.dollar.rust"],
  ["?", /\?/y, "keyword.operator.question.rust"],
];
/** The operator patterns that can start with each character (in order). */
const OPERATORS_BY_CHAR = new Map<number, Array<[RegExp, string]>>();
for (const [chars, re, scope] of OPERATORS)
  for (const c of chars) {
    const code = c.charCodeAt(0);
    let list = OPERATORS_BY_CHAR.get(code);
    if (!list) OPERATORS_BY_CHAR.set(code, (list = []));
    list.push([re, scope]);
  }
/** `a < b`: the comparison between spaces, from a word's end or a closing bracket. */
const SPACED_COMPARISON = /[\t ]+([<>])[\t ]+(?:(?=[\p{L}\p{N}\p{M}_])|([([{]))/uy;
const BRACKET_SCOPES: Record<string, string> = {
  "(": "punctuation.brackets.round.rust",
  ")": "punctuation.brackets.round.rust",
  "[": "punctuation.brackets.square.rust",
  "]": "punctuation.brackets.square.rust",
  "{": "punctuation.brackets.curly.rust",
  "}": "punctuation.brackets.curly.rust",
};

const DECIMAL_EXP = /(\d[_\d]*(?:(\.)[_\d]*)?)([Ee])([-+]?)([_\d]+)(f(?:16|32|64|128))?\b/dy;
const DECIMAL_FLOAT =
  /(?=[_\d]*(?:\.[_\d]+|f(?:16|32|64|128)\b))\d[_\d]*(\.?)[_\d]*(f(?:16|32|64|128))?\b/dy;
const INT_SUFFIX = "(i128|i16|i32|i64|i8|isize|u128|u16|u32|u64|u8|usize)?\\b";
const DECIMAL_INT = new RegExp("\\d[_\\d]*" + INT_SUFFIX, "dy");
const RADIX: Array<[RegExp, string]> = [
  [new RegExp("0x[A-F_a-f\\d]+" + INT_SUFFIX, "dy"), "constant.numeric.hex.rust"],
  [new RegExp("0o[0-7_]+" + INT_SUFFIX, "dy"), "constant.numeric.oct.rust"],
  [new RegExp("0b[01_]+" + INT_SUFFIX, "dy"), "constant.numeric.bin.rust"],
];
const METAVARIABLE =
  /\$(?:(crate)|([A-Z][\p{L}\p{N}\p{M}_]*)|([a-z][\p{L}\p{N}\p{M}_]*))(?:([^\S\n]*)(:)([^\S\n]*)(block|expr(?:_2021)?|ident|item|lifetime|literal|meta|pat(?:_param)?|path|stmt|tt|ty|vis)\b)?/uy;
const MACRO_RULES = /macro_rules!([^\S\n]+)(?:([0-9_a-z]+)|([A-Z][0-9_a-z]*))([^\S\n]+)\{/y;
const MOD = /mod([^\S\n]+)((?:r#(?!crate|[Ss]elf|super))?[a-z][0-9A-Z_a-z]*)/y;
const EXTERN_CRATE = /extern([^\S\n]+)crate\b/y;
const CONST_CAPS = /const([^\S\n]+)([A-Z][0-9A-Z_a-z]*)\b/y;
const FN_DEF = /fn([^\S\n]+)((?:r#(?!crate|[Ss]elf|super))?[0-9A-Z_a-z]+)([(<])/y;
const DECLARATION = /[a-z]+([^\S\n]+)(_?[A-Z][0-9A-Z_a-z]*)\b/y;
const LIFETIME = /'([A-Z_a-z][0-9A-Z_a-z]*)(?!['\p{L}\p{N}\p{M}_])/uy;
const RAW_IDENT = /r#(?!crate|[Ss]elf|super)([0-9A-Z_a-z]+)(?![\p{L}\p{N}\p{M}])/uy;

const isAsciiWordCode = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f || (c >= 0x30 && c <= 0x39);
/** A character of a word (Oniguruma's `\w`: letters, digits, marks, `_`; anything non-ASCII but spaces). */
const isWordCode = (c: number) =>
  isAsciiWordCode(c) ||
  (c >= 0x80 && c !== 0xa0 && c !== 0xfeff && c !== 0x3000 && !(c >= 0x2000 && c <= 0x200b));
const isSpaceCode = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
const isLowerWord = (w: string) => /^[0-9_a-z]+$/.test(w);
const isAsciiWord = (w: string) => /^[0-9A-Z_a-z]+$/.test(w);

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

/** Rust's scopes for `code`, written to `out`. */
export function scanRust(code: string, out: Emitter): void {
  const len = code.length;
  const regions: R[] = [];
  const metas: string[] = [];
  let region: R = R.Top;
  let inc = INCLUDES[R.Top];
  // caches: the current line's end, and its last `>(`
  let lineFrom = -1;
  let lineTo = -1;
  let fishLine = -1;
  let fishLast = -1;

  function push(r: R): void {
    regions.push(r);
    const prev = metas.length ? metas[metas.length - 1]! : "";
    const own = REGION_META[r];
    // past a few hundred characters of nesting the stack stops growing (linear in deep nesting)
    metas.push(!own ? prev : !prev ? own : prev.length > 600 ? prev : prev + " " + own);
    region = r;
    inc = INCLUDES[r];
    out.meta = metas[metas.length - 1]!;
  }
  function pop(): void {
    regions.pop();
    metas.pop();
    region = regions.length ? regions[regions.length - 1]! : R.Top;
    inc = INCLUDES[region];
    out.meta = metas.length ? metas[metas.length - 1]! : "";
  }

  let p = 0;
  while (p < len) {
    const c = code.charCodeAt(p);
    if (isSpaceCode(c)) {
      p = space(p);
      continue;
    }
    if (isWordCode(c)) {
      p = c >= 0x30 && c <= 0x39 ? number(p) : word(p);
      continue;
    }
    p = symbol(p, c);
  }
  out.meta = "";

  /** Spaces (a spaced comparison may start at them, after a word). */
  function space(p: number): number {
    if (inc & KEYWORDS && p > 0 && isWordCode(code.charCodeAt(p - 1))) {
      const q = spacedComparison(p);
      if (q >= 0) return q;
    }
    let q = p + 1;
    while (q < len && isSpaceCode(code.charCodeAt(q))) q++;
    out.emit(code.slice(p, q));
    return q;
  }

  /** `[\t ]+([<>])[\t ]+` from `p`, and the bracket after it: the end, or -1. */
  function spacedComparison(p: number): number {
    SPACED_COMPARISON.lastIndex = p;
    const m = SPACED_COMPARISON.exec(code);
    if (!m) return -1;
    const at = p + m[0].indexOf(m[1]!);
    out.emit(code.slice(p, at));
    out.emit(m[1]!, "keyword.operator.comparison.rust");
    const end = p + m[0].length;
    if (m[2]) {
      out.emit(code.slice(at + 1, end - 1));
      out.emit(m[2], BRACKET_SCOPES[m[2]]!);
    } else out.emit(code.slice(at + 1, end));
    return end;
  }

  function wordEnd(p: number): number {
    let q = p;
    while (q < len && isWordCode(code.charCodeAt(q))) q++;
    return q;
  }

  function emitRuns(from: number, to: number, scopes: string[]): void {
    let start = from;
    for (let k = from + 1; k <= to; k++)
      if (k === to || scopes[k - from] !== scopes[start - from]) {
        out.emit(code.slice(start, k), scopes[start - from]);
        start = k;
      }
  }

  function number(p: number): number {
    if (inc & CONSTANTS) {
      let m: RegExpExecArray | null;
      DECIMAL_EXP.lastIndex = p;
      if ((m = DECIMAL_EXP.exec(code))) {
        const base = "constant.numeric.decimal.rust";
        const scopes: string[] = new Array<string>(m[0].length).fill(base);
        const names = [
          "",
          "constant.numeric.decimal.exponent.mantissa.rust",
          "punctuation.separator.dot.decimal.rust",
          "keyword.operator.exponent.rust",
          "keyword.operator.exponent.sign.rust",
          "",
          "storage.type.numeric.rust",
        ];
        for (let g = 1; g <= 6; g++) {
          const r = m.indices![g];
          if (r && names[g])
            for (let k = r[0]; k < r[1]; k++) scopes[k - p] = scopes[k - p] + " " + names[g];
        }
        emitRuns(p, p + m[0].length, scopes);
        return p + m[0].length;
      }
      DECIMAL_FLOAT.lastIndex = p;
      if ((m = DECIMAL_FLOAT.exec(code))) return numberParts(p, m, "constant.numeric.decimal.rust");
      DECIMAL_INT.lastIndex = p;
      if ((m = DECIMAL_INT.exec(code))) return numberParts(p, m, "constant.numeric.decimal.rust");
      for (const [re, scope] of RADIX) {
        re.lastIndex = p;
        if ((m = re.exec(code))) return numberParts(p, m, scope);
      }
    }
    // no number: a word (a variable's pattern takes `[0-9_a-z]+`)
    return word(p);
  }

  /** A number's match: a dot (group 1 of the float pattern) and a type suffix (the last group). */
  function numberParts(p: number, m: RegExpExecArray, base: string): number {
    const end = p + m[0].length;
    const sfx = m.indices![m.length - 1];
    const dot = m.length === 3 ? m.indices![1] : undefined;
    let at = p;
    if (dot && dot[1] > dot[0]) {
      out.emit(code.slice(at, dot[0]), base);
      out.emit(".", base + " punctuation.separator.dot.decimal.rust");
      at = dot[1];
    }
    out.emit(code.slice(at, sfx ? sfx[0] : end), base);
    if (sfx) out.emit(code.slice(sfx[0], sfx[1]), base + " storage.type.numeric.rust");
    return end;
  }

  function emitWord(w: string, p: number, scope: string): number {
    out.emit(w, scope);
    return p + w.length;
  }

  /** A sticky pattern's match at `p`, or null. */
  function at(re: RegExp, p: number): RegExpExecArray | null {
    re.lastIndex = p;
    return re.exec(code);
  }

  function word(p: number): number {
    const q = wordEnd(p);
    const w = code.slice(p, q);
    const after = q < len ? code.charCodeAt(q) : -1;
    for (const g of WORD_ORDER[region]) {
      const r = wordPattern(g, w, p, q, after);
      if (r >= 0) return r;
    }
    out.emit(w);
    return q;
  }

  /** Group `g`'s patterns on the word `w` at `p` (ending at `q`): where the match ends, or -1. */
  function wordPattern(g: G, w: string, p: number, q: number, after: number): number {
    let m: RegExpExecArray | null;
    switch (g) {
      case G.TopOnly:
        if (w === "macro_rules" && (m = at(MACRO_RULES, p))) {
          const save = out.meta;
          out.meta = save ? save + " meta.macro.rules.rust" : "meta.macro.rules.rust";
          out.emit("macro_rules!", "entity.name.function.macro.rules.rust");
          out.emit(m[1]!);
          out.emit(
            m[2] ?? m[3]!,
            m[2] ? "entity.name.function.macro.rust" : "entity.name.type.macro.rust",
          );
          out.emit(m[4]!);
          out.emit("{", "punctuation.brackets.curly.rust");
          out.meta = save;
          return p + m[0].length;
        }
        if (w === "mod" && (m = at(MOD, p))) {
          out.emit("mod", "storage.type.rust");
          out.emit(m[1]!);
          out.emit(m[2]!, "entity.name.module.rust");
          return p + m[0].length;
        }
        if (w === "extern" && (m = at(EXTERN_CRATE, p))) {
          push(R.Extern);
          out.emit("extern", "storage.type.rust");
          out.emit(m[1]!);
          out.emit("crate", "keyword.other.crate.rust");
          return p + m[0].length;
        }
        if (w === "use" && isSpaceCode(after)) {
          push(R.Use);
          out.emit("use", "keyword.other.rust");
          out.emit(code[q]!);
          return q + 1;
        }
        return -1;
      case G.Lvariables:
        if (w === "self" || w === "Self") return emitWord(w, p, "variable.language.self.rust");
        if (w === "super") return emitWord(w, p, "variable.language.super.rust");
        return -1;
      case G.Constants:
        if (/^[A-Z]{2}[0-9A-Z_]*$/.test(w)) return emitWord(w, p, "constant.other.caps.rust");
        if (w === "const" && (m = at(CONST_CAPS, p))) {
          out.emit("const", "storage.type.rust");
          out.emit(m[1]!);
          out.emit(m[2]!, "constant.other.caps.rust");
          return p + m[0].length;
        }
        if (w === "true" || w === "false") return emitWord(w, p, "constant.language.bool.rust");
        return -1;
      case G.Gtypes:
        if (w === "Some" || w === "None") return emitWord(w, p, "entity.name.type.option.rust");
        if (w === "Ok" || w === "Err") return emitWord(w, p, "entity.name.type.result.rust");
        return -1;
      case G.Functions:
        if (w === "pub") return emitWord(w, p, "storage.modifier.visibility.rust");
        if (w === "fn" && (m = at(FN_DEF, p))) {
          push(R.FnDef);
          out.emit("fn", "keyword.other.fn.rust");
          out.emit(m[1]!);
          out.emit(m[2]!, "entity.name.function.rust");
          out.emit(
            m[3]!,
            m[3] === "(" ? "punctuation.brackets.round.rust" : "punctuation.brackets.angle.rust",
          );
          return p + m[0].length;
        }
        if (w === "r" && after === 0x23 /* # */ && (m = at(RAW_IDENT, p))) {
          const e = p + m[0].length;
          if (code.charCodeAt(e) === 0x28 /* ( */) {
            push(R.Call);
            out.emit(m[0], "entity.name.function.rust");
            out.emit("(", "punctuation.brackets.round.rust");
            return e + 1;
          }
          return -1;
        }
        if (!isAsciiWord(w)) return -1;
        if (after === 0x28 /* ( */) {
          push(R.Call);
          out.emit(w, "entity.name.function.rust");
          out.emit("(", "punctuation.brackets.round.rust");
          return q + 1;
        }
        if (after === 0x3a /* : */ && turbofishCall(q)) {
          push(R.Call);
          out.emit(w, "entity.name.function.rust");
          return q;
        }
        return -1;
      case G.Types:
        if (NUMERIC.has(w)) return emitWord(w, p, "storage.type.numeric.rust");
        if (!/^_?[A-Z][0-9A-Z_a-z]*$/.test(w)) {
          if (w === "bool" || w === "char" || w === "str")
            return emitWord(w, p, "storage.type.primitive.rust");
          if (DECLARATIONS.has(w) && (m = at(DECLARATION, p))) {
            out.emit(w, "keyword.declaration." + w + ".rust storage.type.rust");
            out.emit(m[1]!);
            out.emit(m[2]!, "entity.name.type." + (w === "type" ? "declaration" : w) + ".rust");
            return p + m[0].length;
          }
          return -1;
        }
        if (after === 0x3c /* < */) {
          out.emit(w, "entity.name.type.rust");
          out.emit("<", "punctuation.brackets.angle.rust");
          push(R.Generic);
          return q + 1;
        }
        if (after !== 0x21 /* ! */) return emitWord(w, p, "entity.name.type.rust");
        return -1;
      case G.Keywords: {
        const k = keywordScope(w);
        return k ? emitWord(w, p, k) : -1;
      }
      case G.Macros:
        if (after === 0x21 /* ! */ && isAsciiWord(w) && !(w.charCodeAt(0) <= 0x39)) {
          out.emit(
            w + "!",
            "meta.macro.rust " +
              (/^[_a-z]/.test(w)
                ? "entity.name.function.macro.rust"
                : "entity.name.type.macro.rust"),
          );
          return q + 1;
        }
        return -1;
      case G.Namespaces:
        if (
          after === 0x3a /* : */ &&
          code.charCodeAt(q + 1) === 0x3a &&
          isAsciiWord(w) &&
          !w.endsWith("super") &&
          !w.endsWith("self")
        ) {
          out.emit(w, "entity.name.namespace.rust");
          out.emit("::", "keyword.operator.namespace.rust");
          return q + 2;
        }
        return -1;
      case G.Strings:
        return stringStart(w, p, q, after);
      case G.Variables: {
        // `\b(?<!(?<!\.)\.)(?:r#…)?[0-9_a-z]+\b`: not a field after a single dot
        const dot = code.charCodeAt(p - 1) === 0x2e && code.charCodeAt(p - 2) !== 0x2e;
        if (dot) return -1;
        if (w === "r" && after === 0x23 && (m = at(RAW_IDENT, p)) && isLowerWord(m[1]!))
          return emitWord(m[0], p, "variable.other.rust");
        return isLowerWord(w) ? emitWord(w, p, "variable.other.rust") : -1;
      }
    }
    return -1;
  }

  /** A string that starts with the word `w` (its prefix: `b`, `r`, `br`, `c`, `cr`), or -1. */
  function stringStart(w: string, p: number, q: number, after: number): number {
    if (w.length > 2) return -1;
    if (after === 0x22 /* " */) {
      if (w === "c") return cString(p);
      if (w === "b") return quoted(p, 1);
    }
    if ((w === "r" || w === "br" || w === "cr") && (after === 0x22 || after === 0x23)) {
      let h = q;
      while (code.charCodeAt(h) === 0x23) h++;
      if (code.charCodeAt(h) === 0x22) return raw(p, q, h);
    }
    if (w === "b" && after === 0x27 /* ' */) return char(p, 1);
    return -1;
  }

  function symbol(p: number, c: number): number {
    const r = region;
    // the region's end
    if (
      (r === R.Call && c === 0x29) /* ) */ ||
      (r === R.FnDef && (c === 0x7b || c === 0x3b)) /* { ; */ ||
      ((r === R.Generic || r === R.AngleSquare) && c === 0x3e) /* > */ ||
      ((r === R.Use || r === R.Extern) && c === 0x3b) /* ; */ ||
      (r === R.Attribute && c === 0x5d) /* ] */
    ) {
      const ch = code[p]!;
      const scope =
        r === R.Attribute
          ? "punctuation.brackets.attribute.rust"
          : c === 0x3e
            ? "punctuation.brackets.angle.rust"
            : c === 0x3b
              ? "punctuation.semi.rust"
              : BRACKET_SCOPES[ch]!;
      // the end gets the region's own scope (an unnamed region's: none)
      if (r === R.Generic || r === R.AngleSquare) {
        pop();
        out.emit(ch, scope);
      } else {
        out.emit(ch, scope);
        pop();
      }
      return p + 1;
    }
    if (r === R.Top) {
      if (c === 0x3c /* < */ && code.charCodeAt(p + 1) === 0x5b /* [ */) {
        out.emit("<", "punctuation.brackets.angle.rust");
        out.emit("[", "punctuation.brackets.square.rust");
        push(R.AngleSquare);
        return p + 2;
      }
      if (c === 0x24 /* $ */) {
        const m = at(METAVARIABLE, p);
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
    if (c === 0x2f /* / */) {
      const n = code.charCodeAt(p + 1);
      if (n === 0x2a /* * */) return blockComment(p);
      if (n === 0x2f) return lineComment(p);
    }
    if (c === 0x23 /* # */ && inc & ATTRIBUTES) {
      const bang = code.charCodeAt(p + 1) === 0x21;
      if (code.charCodeAt(p + (bang ? 2 : 1)) === 0x5b /* [ */) {
        push(R.Attribute);
        out.emit("#", "punctuation.definition.attribute.rust");
        if (bang) out.emit("!");
        out.emit("[", "punctuation.brackets.attribute.rust");
        return p + (bang ? 3 : 2);
      }
    }
    if (inc & KEYWORDS) {
      if (c === 0x29 || c === 0x5d || c === 0x7d) {
        // `) < (`: a spaced comparison from a closing bracket
        const q = p + 1 < len && (code.charCodeAt(p + 1) === 0x20 || code.charCodeAt(p + 1) === 9);
        if (q) {
          SPACED_COMPARISON.lastIndex = p + 1;
          if (SPACED_COMPARISON.test(code)) {
            out.emit(code[p]!, BRACKET_SCOPES[code[p]!]!);
            return spacedComparison(p + 1);
          }
        }
      }
      const ops = OPERATORS_BY_CHAR.get(c);
      if (ops)
        for (const [re, scope] of ops) {
          const m = at(re, p);
          if (m) {
            out.emit(m[0], scope);
            return p + m[0].length;
          }
        }
    }
    if (inc & LIFETIMES) {
      if (c === 0x27 /* ' */) {
        const m = at(LIFETIME, p);
        if (m) {
          out.emit("'", "punctuation.definition.lifetime.rust");
          out.emit(m[1]!, "entity.name.type.lifetime.rust");
          return p + m[0].length;
        }
      } else if (c === 0x26 /* & */ && code.charCodeAt(p + 1) === 0x27) {
        const m = at(LIFETIME, p + 1);
        if (m) {
          out.emit("&", "keyword.operator.borrow.rust");
          out.emit("'", "punctuation.definition.lifetime.rust");
          out.emit(m[1]!, "entity.name.type.lifetime.rust");
          return p + 1 + m[0].length;
        }
      }
    }
    switch (c) {
      case 0x2c:
        out.emit(",", "punctuation.comma.rust");
        return p + 1;
      case 0x3b:
        out.emit(";", "punctuation.semi.rust");
        return p + 1;
      case 0x28:
      case 0x29:
      case 0x5b:
      case 0x5d:
      case 0x7b:
      case 0x7d:
        out.emit(code[p]!, BRACKET_SCOPES[code[p]!]!);
        return p + 1;
      case 0x3c:
      case 0x3e:
        if (code.charCodeAt(p - 1) !== 0x3d /* = */) {
          out.emit(code[p]!, "punctuation.brackets.angle.rust");
          return p + 1;
        }
    }
    if (inc & STRINGS) {
      if (c === 0x22 /* " */) return quoted(p, 0);
      if (c === 0x27 /* ' */) return char(p, 0);
    }
    out.emit(code[p]!);
    return p + 1;
  }

  // `(?=::<.*>\()`: a `>(` anywhere after the `::<` on its line (the line's last one, found once)
  function turbofishCall(q: number): boolean {
    if (code.charCodeAt(q + 1) !== 0x3a || code.charCodeAt(q + 2) !== 0x3c) return false;
    const e = lineEnd(q);
    if (e !== fishLine) {
      fishLine = e;
      fishLast = -1;
      for (let k = e - 2; k >= q; k--)
        if (code.charCodeAt(k) === 0x3e && code.charCodeAt(k + 1) === 0x28) {
          fishLast = k;
          break;
        }
    }
    return fishLast >= q + 3;
  }

  // the end of the line at `p` (cached: a line's end is searched once)
  function lineEnd(p: number): number {
    if (p >= lineFrom && p <= lineTo) return lineTo;
    const e = code.indexOf("\n", p);
    lineFrom = p;
    return (lineTo = e === -1 ? len : e);
  }

  function lineComment(p: number): number {
    const e = lineEnd(p);
    const doc = code.charCodeAt(p + 2) === 0x2f;
    const kind = doc ? "comment.line.documentation.rust" : "comment.line.double-slash.rust";
    const mark = doc ? 3 : 2;
    out.emit(code.slice(p, p + mark), kind + " punctuation.definition.comment.rust");
    out.emit(code.slice(p + mark, e), kind);
    return e;
  }

  // A block comment, its nested comments included (`/**` begins documentation).
  function blockComment(p: number): number {
    const scopes: string[] = [];
    let scope = "";
    let start = p;
    let q = p;
    const open = (s: string, n: number): void => {
      out.emit(code.slice(start, q), scope);
      scopes.push(scope);
      scope = scope ? (scope.length > 600 ? scope : scope + " " + s) : s;
      out.emit(code.slice(q, q + n), scope);
      q += n;
      start = q;
    };
    // the next `*/` and `/*` (each found once per position: linear)
    let star = -2;
    let slash = -2;
    for (;;) {
      if (scopes.length) {
        if (star !== -1 && star < q) star = code.indexOf("*/", q);
        if (slash !== -1 && slash < q) slash = code.indexOf("/*", q);
        if (star === -1 && slash === -1) {
          out.emit(code.slice(start), scope);
          return len;
        }
        if (star !== -1 && (slash === -1 || star <= slash)) {
          // the end, first (`*/*`: the end, then `*`)
          q = star + 2;
          out.emit(code.slice(start, q), scope);
          scope = scopes.pop()!;
          start = q;
          if (!scopes.length) return q;
          continue;
        }
        q = slash;
      }
      if (code.startsWith("/**/", q)) {
        out.emit(code.slice(start, q), scope);
        out.emit("/**/", scope ? scope + " comment.block.rust" : "comment.block.rust");
        q += 4;
        start = q;
        if (!scopes.length) return q;
      } else if (code.charCodeAt(q + 2) === 0x2a) open("comment.block.documentation.rust", 3);
      else open("comment.block.rust", 2);
    }
  }

  /** `"…"` / `b"…"` (a `b` prefix of `pre` characters): escapes and `{…}` interpolations. */
  function quoted(p: number, pre: number): number {
    const kind = "string.quoted.double.rust";
    const save = out.meta;
    out.meta = save ? save + " " + kind : kind;
    if (pre) out.emit("b", "string.quoted.byte.raw.rust");
    out.emit('"', "punctuation.definition.string.rust");
    const end = stringBody(p + pre + 1, 0x22, ESCAPE, true);
    out.meta = save;
    return end;
  }

  /** `'…'` / `b'…'`: escapes. */
  function char(p: number, pre: number): number {
    const kind = "string.quoted.single.char.rust";
    const save = out.meta;
    out.meta = save ? save + " " + kind : kind;
    if (pre) out.emit("b", "string.quoted.byte.raw.rust");
    out.emit("'", "punctuation.definition.char.rust");
    const end = stringBody(p + pre + 1, 0x27, ESCAPE, false);
    out.meta = save;
    return end;
  }

  /** `c"…"`: C string escapes. */
  function cString(p: number): number {
    const kind = "string.quoted.double.c.rust";
    const save = out.meta;
    out.meta = save ? save + " " + kind : kind;
    out.emit("c", "string.quoted.c.rust");
    out.emit('"', "punctuation.definition.string.rust");
    const end = stringBody(p + 2, 0x22, C_ESCAPE, false);
    out.meta = save;
    return end;
  }

  /** A string's body from `p` to its closing quote (emitted too): where it ends. */
  function stringBody(p: number, quote: number, escape: RegExp, interpolate: boolean): number {
    let start = p;
    let k = p;
    while (k < len) {
      const c = code.charCodeAt(k);
      if (c === quote) {
        out.emit(code.slice(start, k));
        out.emit(
          code[k]!,
          quote === 0x27
            ? "punctuation.definition.char.rust"
            : "punctuation.definition.string.rust",
        );
        return k + 1;
      }
      if (c === 0x5c /* \ */) {
        const m = at(escape, k);
        if (m) {
          out.emit(code.slice(start, k));
          escapeScopes(m);
          k += m[0].length;
          start = k;
          continue;
        }
      } else if (c === 0x7b /* { */ && interpolate) {
        let e = k + 1;
        for (; e < len; e++) {
          const d = code.charCodeAt(e);
          if (d === 0x22 || d === 0x7b || d === 0x7d || d === 0x0a) break;
        }
        if (code.charCodeAt(e) === 0x7d) {
          out.emit(code.slice(start, k));
          const save = out.meta;
          out.meta = save + " meta.interpolation.rust";
          out.emit("{", "punctuation.definition.interpolation.rust");
          out.emit(code.slice(k + 1, e));
          out.emit("}", "punctuation.definition.interpolation.rust");
          out.meta = save;
          k = e + 1;
          start = k;
          continue;
        }
      }
      k++;
    }
    out.emit(code.slice(start));
    return len;
  }

  function escapeScopes(m: RegExpExecArray): void {
    const esc = "constant.character.escape.rust";
    out.emit("\\", esc + " constant.character.escape.backslash.rust");
    if (m[2]) out.emit(m[2], esc + " constant.character.escape.bit.rust");
    else if (m[3]) {
      const uni = esc + " constant.character.escape.unicode.rust";
      const punct = uni + " constant.character.escape.unicode.punctuation.rust";
      out.emit("u", uni);
      out.emit("{", punct);
      out.emit(m[3].slice(2, -1), uni);
      out.emit("}", punct);
    } else out.emit(m[0].slice(1), esc);
  }

  /** `r#"…"#`, `br"…"`, `cr#"…"#` (prefix to `q`, hashes to `h`): no escapes. */
  function raw(p: number, q: number, h: number): number {
    const c = code.charCodeAt(p) === 0x63;
    const kind = c ? "string.quoted.double.c.raw.rust" : "string.quoted.double.rust";
    const save = out.meta;
    out.meta = save ? save + " " + kind : kind;
    out.emit(code.slice(p, q), c ? "string.quoted.c.raw.rust" : "string.quoted.byte.raw.rust");
    out.emit(code.slice(q, h), "punctuation.definition.string.raw.rust");
    out.emit('"', "punctuation.definition.string.rust");
    const close = '"' + code.slice(q, h);
    const e = code.indexOf(close, h + 1);
    if (e === -1) {
      out.emit(code.slice(h + 1));
      out.meta = save;
      return len;
    }
    out.emit(code.slice(h + 1, e));
    out.emit('"', "punctuation.definition.string.rust");
    out.emit(code.slice(e + 1, e + close.length), "punctuation.definition.string.raw.rust");
    out.meta = save;
    return e + close.length;
  }
}

const ESCAPE = /(\\)(?:(x[0-7][A-Fa-f\d])|(u(\{)[A-Fa-f\d]{4,6}(\}))|[^\n])/y;
const C_ESCAPE = /(\\)(?:(x[A-Fa-f\d]{2})|(u(\{)(?:[A-Fa-f\d]_*){1,6}(\}))|[^\n])/y;
