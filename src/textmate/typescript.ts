// TypeScript's, TSX's and JSX's TextMate scopes, as Shiki's grammars give them (VS Code's
// TypeScript grammar, which its JavaScript grammar is made from), on top of the JavaScript scoper.
//
// One pass over the segments finds what JavaScript doesn't have: types (annotations, return
// types, type parameters and arguments, `as` / `satisfies`, `interface`, `type`, `enum`,
// `namespace`, access modifiers, decorators' `@`) and JSX (tags, attributes, text between tags,
// the braces of embedded expressions). It scopes those pieces itself and takes them out of the
// stream; the JavaScript scoper scopes the rest, which reads as plain JavaScript (`(a: T): R =>`
// is `(a) =>` to it), and its output is spliced back together with the removed pieces in order.
// The scopes are written with JavaScript's `.js` suffix and renamed to the dialect's at the end.
//
// Every lookahead is bounded: a speculative parse (is this `<` a type argument list?) stops after
// SPECULATE segments, so the pass is linear.
import { Emitter, has, isSym, nextSignificant, type Scoper, wordSet } from "./emit";
import { javascript } from "./javascript";
import { CHAR, isIdChar, type Segment, SPACE, TOKEN, WORD } from "./segments";

export interface Dialect {
  /** TypeScript's types. */
  types: boolean;
  /** JSX's tags. */
  jsx: boolean;
  /** The grammar's scope suffix: `.ts`, `.tsx`, `.js.jsx` (`.js` keeps JavaScript's). */
  suffix: string;
}

const PRIMITIVES = wordSet("string number bigint boolean symbol any void never unknown");
const BUILTIN_LITERALS = wordSet("this true false undefined null object");
const ACCESS = wordSet("public private protected readonly override accessor declare");
const DECLARE_NEXT = wordSet(
  "const let var function class module namespace enum type interface global abstract async",
);

/** The most segments a speculative parse reads before giving up. */
const SPECULATE = 400;
/** The longest JSX meta scopes a frame adds to. */
const CTX_MAX = 600;
/** The most nested types a parse follows (a speculative one: SPECULATE_DEPTH). */
const DEPTH = 48;
const SPECULATE_DEPTH = 12;

const COND = 1;
const PRED = 2;

const STR = 1;
const JSX_TEXT = 2;

const enum K {
  Block,
  Class,
  Object,
  Params,
  Paren,
  Square,
  Template,
  JsxTag,
  JsxChildren,
  JsxExpr,
}

interface Frame {
  kind: K;
  /** Open `?`s of conditional expressions. */
  ternary: number;
  /** Class / object: at a member's key. Params: at a parameter's start. */
  key: boolean;
  /** Class: in a field's initializer. Params: in a default value. */
  value: boolean;
  /** JSX's meta scopes around what is inside. */
  ctx: string;
  /** JsxTag: a closing tag; JsxExpr: an attribute's expression. */
  flag: boolean;
  /** JsxTag: the open quote of an attribute value ("" outside one). */
  quote: string;
  /** A parameter's binding pattern: 1 an object's, 2 an array's (0: none). */
  binding: number;
}

const isComment = (s: Segment) =>
  s.type === "comment" ||
  s.type === "doc-comment" ||
  s.type === "hashbang" ||
  s.outer.startsWith("doc-comment");

function isNameSeg(s: Segment | undefined): boolean {
  if (s === undefined) return false;
  if (s.kind === WORD) return true;
  if (s.kind !== TOKEN || s.type === "string" || s.type === "number" || isComment(s)) return false;
  const t = s.text;
  const c = t.charCodeAt(0);
  if (!(
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x61 && c <= 0x7a) ||
    c === 0x5f ||
    c === 0x24 ||
    c >= 0x80
  ))
    return false;
  for (let k = 1; k < t.length; k++) if (!isIdChar(t.charCodeAt(k))) return false;
  return true;
}

const isStringSeg = (s: Segment | undefined) =>
  s !== undefined &&
  s.kind === TOKEN &&
  (s.type === "string" || has(s, "string")) &&
  /^["']/.test(s.text);

/** The innermost of a segment's JSX tokens: "tag", "script", "spread", "plain-text" or "". */
function jsxPart(s: Segment): string {
  if (s.type === "plain-text") return "plain-text";
  const own = s.type;
  if (own === "script" || own === "spread" || own === "tag") return own;
  const o = s.outer;
  if (!o.includes("tag")) return "";
  let k = o.length;
  while (k > 0) {
    const sp = o.lastIndexOf(" ", k - 1);
    const w = o.slice(sp + 1, k);
    if (w === "tag" || w === "script" || w === "spread") return w;
    k = sp;
  }
  return "";
}

interface Plan {
  removed: Uint8Array;
  scope: Array<string | undefined>;
  special: Uint8Array;
  /** Where JSX's meta scopes for the kept segments change: segment indices (increasing) … */
  ctxAt: number[];
  /** … and the scopes from there on, … */
  ctx: string[];
  /** … of which these are outside JavaScript's (`export default …`): the removed pieces get them. */
  outer: string[];
  /** Removed segments JavaScript reads as `(` after (1) or `)` before (2): a JSX expression's
   * braces, so that it reads the expression as one (`{a: 1}` as an object, `{f}{g}` as two). */
  synth: Uint8Array;
}

function plan(segs: Segment[], d: Dialect): Plan {
  const n = segs.length;
  const next = nextSignificant(segs, isComment);
  const removed = new Uint8Array(n);
  // filled by push: `new Array(n)` of a large `n` is a slow dictionary
  const scope: Array<string | undefined> = [];
  for (let k = 0; k < n; k++) scope.push(undefined);
  const special = new Uint8Array(n);
  const synth = new Uint8Array(n);
  const ctxAt: number[] = [];
  const ctx: string[] = [];
  const outer: string[] = [];
  // the partner of each opening bracket
  const partner = new Int32Array(n).fill(-1);
  {
    const open: number[] = [];
    for (let i = 0; i < n; i++) {
      const s = segs[i]!;
      if (s.kind === SPACE || s.text.length !== 1 || isComment(s) || has(s, "string")) continue;
      if (s.outer.includes("template-string") && s.type !== "interpolation-punctuation") continue;
      const t = s.text;
      if (t === "(" || t === "[" || t === "{") open.push(i);
      else if ((t === ")" || t === "]" || t === "}") && open.length) partner[open.pop()!] = i;
    }
  }
  const after = (i: number) => next[Math.min(i + 1, n)]!;
  const sym = (i: number, t: string) => i < n && isSym(segs[i], t);
  const isName = (i: number) => i < n && isNameSeg(segs[i]);
  const wordIs = (i: number, w: string) => i < n && segs[i]!.text === w && isNameSeg(segs[i]);
  // line breaks before each segment
  const lines = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) {
    const t = segs[k]!.text;
    let c = 0;
    for (let at = t.indexOf("\n"); at !== -1; at = t.indexOf("\n", at + 1)) c++;
    lines[k + 1] = lines[k]! + c;
  }
  /** Whether a line break lies between two segments. */
  const newline = (a: number, b: number) => a + 1 < b && lines[b]! > lines[a + 1]!;
  const set = (i: number, sc: string) => {
    scope[i] = sc.charCodeAt(0) === 32 ? sc.slice(1) : sc;
  };
  const setStr = (i: number, m: string) => {
    scope[i] = m.charCodeAt(0) === 32 ? m.slice(1) : m;
    special[i] = STR;
  };
  /** Takes the significant segments of `[a, b)` out of JavaScript's stream. */
  const commit = (a: number, b: number) => {
    for (let k = a; k < b; k++) {
      const s = segs[k]!;
      if (s.kind !== SPACE && !isComment(s)) removed[k] = 1;
    }
  };
  const remove = (i: number, sc: string) => {
    set(i, sc);
    removed[i] = 1;
  };

  // ---- types ----
  let budget = 0;
  let depth = 0;
  let maxDepth = DEPTH;
  /** `>`s still to close, after a `>>` closed an inner list. */
  let pendingGt = 0;
  const begin = (speculative: boolean) => {
    budget = speculative ? SPECULATE : 1 << 30;
    maxDepth = speculative ? SPECULATE_DEPTH : DEPTH;
    depth = 0;
    pendingGt = 0;
  };
  /** A whole parse's end, or -1 (an unclosed `>>` fails it). */
  const done = (e: number) => (e < 0 || pendingGt !== 0 ? -1 : e);

  function typeExpr(i: number, m: string, flags: number): number {
    if (++depth > maxDepth) return -1;
    const r = typeExprIn(i, m, flags);
    depth--;
    return r;
  }

  function typeExprIn(i: number, m: string, flags: number): number {
    let j = i;
    if (sym(j, "|") || sym(j, "&")) {
      set(j, m + " keyword.operator.type.js");
      j = after(j);
    }
    let e = member(j, m, flags);
    if (e < 0) return -1;
    for (;;) {
      if (pendingGt) return e;
      const k = next[e]!;
      if (sym(k, "|") || sym(k, "&")) {
        const e2 = member(after(k), m, flags & ~PRED);
        if (e2 < 0) return e;
        set(k, m + " keyword.operator.type.js");
        e = e2;
        continue;
      }
      if (flags & COND && wordIs(k, "extends")) {
        const e2 = typeExpr(after(k), m, 0);
        if (e2 < 0 || pendingGt) return e;
        const q = next[e2]!;
        if (!sym(q, "?")) return e;
        const e3 = typeExpr(after(q), m, COND);
        if (e3 < 0 || pendingGt) return -1;
        const c = next[e3]!;
        if (!sym(c, ":")) return -1;
        const e4 = typeExpr(after(c), m, COND);
        if (e4 < 0) return -1;
        set(k, m + " storage.modifier.js");
        set(q, m + " keyword.operator.ternary.js");
        set(c, m + " keyword.operator.ternary.js");
        return e4;
      }
      return e;
    }
  }

  /** One operand of `|` / `&`: prefix operators, a primary type, `[]` / `[K]` after it. */
  function member(i: number, m: string, flags: number): number {
    const s = segs[i];
    if (s === undefined || --budget < 0) return -1;
    if (isNameSeg(s)) {
      const t = s.text;
      const nx = after(i);
      switch (t) {
        case "keyof":
          set(i, m + " keyword.operator.expression.keyof.js");
          return member(nx, m, 0);
        case "readonly":
        case "unique":
          if (!isName(nx) && !sym(nx, "[") && !sym(nx, "(") && !sym(nx, "{")) break;
          set(i, m + " storage.modifier.js");
          return member(nx, m, 0);
        case "typeof": {
          set(i, m + " keyword.operator.expression.typeof.js");
          let j = nx;
          if (!isName(j)) return -1;
          while (sym(after(j), ".") && isName(after(after(j)))) {
            set(j, m + " variable.other.object.js");
            set(after(j), m + " punctuation.accessor.js");
            j = after(after(j));
          }
          set(j, m + (j === nx ? " variable.other.readwrite.js" : " variable.other.property.js"));
          let e = j + 1;
          if (sym(next[e]!, "<")) {
            e = typeArgs(next[e]!, m);
            if (e < 0) return -1;
          }
          return postfix(e, m);
        }
        case "infer": {
          if (!isName(nx)) break;
          set(i, m + " meta.type.infer.js keyword.operator.expression.infer.js");
          set(nx, m + " meta.type.infer.js entity.name.type.js");
          return nx + 1;
        }
        case "asserts":
          if (!(flags & PRED) || !isName(nx)) break;
          set(i, m + " keyword.operator.type.asserts.js");
          set(
            nx,
            m +
              (segs[nx]!.text === "this"
                ? " variable.parameter.js variable.language.this.js"
                : " variable.parameter.js"),
          );
          if (wordIs(after(nx), "is")) {
            set(after(nx), m + " keyword.operator.expression.is.js");
            return typeExpr(after(after(nx)), m, 0);
          }
          return nx + 1;
        case "new":
        case "abstract": {
          let j = i;
          if (t === "abstract") {
            if (!wordIs(nx, "new")) break;
            set(i, m + " storage.modifier.js");
            j = nx;
          }
          set(j, m + " meta.type.constructor.js keyword.control.new.js");
          return fnType(after(j), m + " meta.type.constructor.js");
        }
        case "import":
          if (!sym(nx, "(")) break;
          {
            set(i, m + " keyword.operator.expression.import.js");
            set(nx, m + " meta.brace.round.js");
            const str = after(nx);
            if (!isStringSeg(segs[str])) return -1;
            setStr(str, m);
            const close = after(str);
            if (!sym(close, ")")) return -1;
            set(close, m + " meta.brace.round.js");
            let e = close + 1;
            while (sym(next[e]!, ".") && isName(after(next[e]!))) {
              set(next[e]!, m + " punctuation.accessor.js");
              const nm = after(next[e]!);
              set(nm, m + " entity.name.type.js");
              e = nm + 1;
            }
            if (sym(next[e]!, "<")) e = typeArgs(next[e]!, m);
            return e < 0 ? -1 : postfix(e, m);
          }
      }
      if (PRIMITIVES.has(t)) {
        set(i, m + " support.type.primitive.js");
        return postfix(i + 1, m);
      }
      if (BUILTIN_LITERALS.has(t) && !(flags & PRED && wordIs(nx, "is"))) {
        set(i, m + " support.type.builtin.js");
        return postfix(i + 1, m);
      }
      if (s.type === "keyword" && t !== "this" && t !== "asserts" && t !== "is") return -1;
      // a type predicate: `x is T`
      if (flags & PRED && wordIs(nx, "is") && !newline(i, nx)) {
        set(
          i,
          m +
            (t === "this"
              ? " variable.parameter.js variable.language.this.js"
              : " variable.parameter.js"),
        );
        set(nx, m + " keyword.operator.expression.is.js");
        return typeExpr(after(nx), m, 0);
      }
      // a name, qualified or not: `A.B.C`
      let j = i;
      while (sym(after(j), ".") && isName(after(after(j)))) {
        set(j, m + " entity.name.type.module.js");
        set(after(j), m + " punctuation.accessor.js");
        j = after(after(j));
      }
      set(j, m + " entity.name.type.js");
      let e = j + 1;
      if (sym(next[e]!, "<") && !newline(j, next[e]!)) {
        e = typeArgs(next[e]!, m);
        if (e < 0) return -1;
      }
      return postfix(e, m);
    }
    if (isStringSeg(s)) {
      setStr(i, m);
      return postfix(i + 1, m);
    }
    if (s.type === "number") {
      set(i, m + " constant.numeric.decimal.js");
      return postfix(i + 1, m);
    }
    if (isSym(s, "-") && segs[after(i)]?.type === "number") {
      set(i, m + " keyword.operator.arithmetic.js");
      set(after(i), m + " constant.numeric.decimal.js");
      return after(i) + 1;
    }
    if (s.type === "template-punctuation") return templateType(i, m);
    switch (s.text) {
      case "{": {
        const e = objectType(i, m);
        return e < 0 ? -1 : postfix(e, m);
      }
      case "[": {
        const e = tuple(i, m);
        return e < 0 ? -1 : postfix(e, m);
      }
      case "(": {
        const p = partner[i]!;
        if (p < 0) return -1;
        if (sym(after(p), "=>")) return fnType(i, m + " meta.type.function.js");
        set(i, m + " meta.type.paren.cohesion.js meta.brace.round.js");
        const e = typeExpr(after(i), m + " meta.type.paren.cohesion.js", COND);
        if (e < 0 || pendingGt) return -1;
        const c = next[e]!;
        if (!sym(c, ")")) return -1;
        set(c, m + " meta.type.paren.cohesion.js meta.brace.round.js");
        return postfix(c + 1, m);
      }
      case "<":
        return fnType(i, m + " meta.type.function.js");
    }
    return -1;
  }

  /** `` `a${T}b` `` in a type. */
  function templateType(i: number, m: string): number {
    const tm = m + " string.template.js";
    set(i, tm + " punctuation.definition.string.template.begin.js");
    let j = i + 1;
    for (; j < n && budget-- > 0; j++) {
      const s = segs[j]!;
      if (s.type === "template-punctuation") {
        set(j, tm + " punctuation.definition.string.template.end.js");
        return j + 1;
      }
      if (s.type === "interpolation-punctuation") {
        if (s.text !== "${") return -1;
        set(
          j,
          tm + " meta.template.expression.js punctuation.definition.template-expression.begin.js",
        );
        const e = typeExpr(after(j), tm + " meta.template.expression.js", COND);
        if (e < 0 || pendingGt) return -1;
        const c = next[e]!;
        if (!(sym(c, "}") && segs[c]!.type === "interpolation-punctuation")) return -1;
        set(
          c,
          tm + " meta.template.expression.js punctuation.definition.template-expression.end.js",
        );
        j = c;
        continue;
      }
      if (s.kind === SPACE) continue;
      set(j, tm);
    }
    return -1;
  }

  /** `T[]`, `T[K]` (no line break before the `[`). */
  function postfix(e: number, m: string): number {
    for (;;) {
      if (pendingGt) return e;
      const k = next[e]!;
      if (!sym(k, "[") || newline(e - 1, k)) return e;
      const tm = m + " meta.type.tuple.js";
      const c = after(k);
      set(k, tm + " meta.brace.square.js");
      if (sym(c, "]")) {
        set(c, tm + " meta.brace.square.js");
        e = c + 1;
        continue;
      }
      const e2 = typeExpr(c, tm, COND);
      if (e2 < 0 || pendingGt) return -1;
      const close = next[e2]!;
      if (!sym(close, "]")) return -1;
      set(close, tm + " meta.brace.square.js");
      e = close + 1;
    }
  }

  /** `(a: T) => R`, `<T>(a: T) => R`. */
  function fnType(i: number, m: string): number {
    let j = i;
    if (sym(j, "<")) {
      const e = typeParams(j, m);
      if (e < 0) return -1;
      j = next[e]!;
    }
    if (!sym(j, "(")) return -1;
    const e = params(j, m);
    if (e < 0) return -1;
    const arrow = next[e]!;
    if (!sym(arrow, "=>")) return -1;
    set(arrow, m + " meta.type.function.return.js storage.type.function.arrow.js");
    return typeExpr(after(arrow), m + " meta.type.function.return.js", COND | PRED);
  }

  /** A signature's parameters, all of them types' (`(a: T, b?: U, ...c: V[])`). */
  function params(i: number, m: string): number {
    if (partner[i]! < 0) return -1;
    const pm = m + " meta.parameters.js";
    set(i, pm + " punctuation.definition.parameters.begin.js");
    let j = after(i);
    for (;;) {
      if (j >= n || --budget < 0) return -1;
      if (sym(j, ")")) {
        set(j, pm + " punctuation.definition.parameters.end.js");
        return j + 1;
      }
      const s = segs[j]!;
      if (isNameSeg(s) && ACCESS.has(s.text) && (isName(after(j)) || sym(after(j), "{"))) {
        set(j, pm + " storage.modifier.js");
        j = after(j);
        continue;
      }
      if (sym(j, "...")) {
        set(j, pm + " keyword.operator.rest.js");
        j = after(j);
      }
      if (isName(j)) {
        set(
          j,
          pm +
            (segs[j]!.text === "this"
              ? " variable.parameter.js variable.language.this.js"
              : " variable.parameter.js"),
        );
        j = after(j);
      } else if (sym(j, "{") || sym(j, "[")) {
        const p = partner[j]!;
        if (p < 0) return -1;
        for (let k = j; k <= p; k++) {
          const t = segs[k]!;
          if (t.kind === SPACE || isComment(t)) continue;
          set(k, isNameSeg(t) ? pm + " variable.parameter.js" : pm);
        }
        j = after(p);
      } else return -1;
      if (sym(j, "?")) {
        set(j, pm + " keyword.operator.optional.js");
        j = after(j);
      }
      if (sym(j, ":")) {
        const am = pm + " meta.type.annotation.js";
        set(j, am + " keyword.operator.type.annotation.js");
        const e = typeExpr(after(j), am, COND);
        if (e < 0 || pendingGt) return -1;
        j = next[e]!;
      }
      if (sym(j, ",")) {
        set(j, pm + " punctuation.separator.parameter.js");
        j = after(j);
      } else if (!sym(j, ")")) return -1;
    }
  }

  /** `<A, B<C>>`: type arguments. */
  function typeArgs(i: number, m: string): number {
    const tm = m + " meta.type.parameters.js";
    set(i, tm + " punctuation.definition.typeparameters.begin.js");
    let j = after(i);
    if (sym(j, ">")) {
      set(j, tm + " punctuation.definition.typeparameters.end.js");
      return j + 1;
    }
    for (;;) {
      const e = typeExpr(j, tm, COND);
      if (e < 0) return -1;
      if (pendingGt) {
        pendingGt--;
        return e;
      }
      const k = next[e]!;
      if (sym(k, ",")) {
        set(k, tm + " punctuation.separator.comma.js");
        j = after(k);
        continue;
      }
      return closeAngle(k, tm);
    }
  }

  /** A `>` closing a list (or `>>`, `>>>` closing more than one); -1 if `k` isn't one. */
  function closeAngle(k: number, tm: string): number {
    const s = segs[k];
    if (s === undefined || s.kind === SPACE) return -1;
    if (s.text === ">" || s.text === ">>" || s.text === ">>>") {
      set(k, tm + " punctuation.definition.typeparameters.end.js");
      pendingGt = s.text.length - 1;
      return k + 1;
    }
    return -1;
  }

  /** `<T extends U = V, const W>`: type parameters. */
  function typeParams(i: number, m: string): number {
    const tm = m + " meta.type.parameters.js";
    set(i, tm + " punctuation.definition.typeparameters.begin.js");
    let j = after(i);
    for (;;) {
      if (j >= n || --budget < 0) return -1;
      if (sym(j, ">")) {
        set(j, tm + " punctuation.definition.typeparameters.end.js");
        return j + 1;
      }
      const t = segs[j]!.text;
      if ((t === "const" || t === "in" || t === "out") && isName(after(j))) {
        set(j, tm + " storage.modifier.js");
        j = after(j);
        continue;
      }
      if (!isName(j)) return -1;
      set(j, tm + " entity.name.type.js");
      j = after(j);
      if (wordIs(j, "extends")) {
        set(j, tm + " storage.modifier.js");
        const e = typeExpr(after(j), tm, COND);
        if (e < 0) return -1;
        if (pendingGt) {
          pendingGt--;
          return e;
        }
        j = next[e]!;
      }
      if (sym(j, "=")) {
        set(j, tm + " keyword.operator.assignment.js");
        const e = typeExpr(after(j), tm, COND);
        if (e < 0) return -1;
        if (pendingGt) {
          pendingGt--;
          return e;
        }
        j = next[e]!;
      }
      if (sym(j, ",")) {
        set(j, tm + " punctuation.separator.comma.js");
        j = after(j);
      } else if (!sym(j, ">")) return closeAngle(j, tm);
    }
  }

  /** `[A, b?: B, ...C[]]`. */
  function tuple(i: number, m: string): number {
    if (partner[i]! < 0) return -1;
    const tm = m + " meta.type.tuple.js";
    set(i, tm + " meta.brace.square.js");
    let j = after(i);
    for (;;) {
      if (j >= n || --budget < 0) return -1;
      if (sym(j, "]")) {
        set(j, tm + " meta.brace.square.js");
        return j + 1;
      }
      if (sym(j, "...")) {
        set(j, tm + " keyword.operator.rest.js");
        j = after(j);
      }
      // a label: `name:` / `name?:`
      if (isName(j) && (sym(after(j), ":") || (sym(after(j), "?") && sym(after(after(j)), ":")))) {
        set(j, tm + " entity.name.label.js");
        j = after(j);
        if (sym(j, "?")) {
          set(j, tm + " keyword.operator.optional.js");
          j = after(j);
        }
        set(j, tm + " punctuation.separator.label.js");
        j = after(j);
      }
      const e = typeExpr(j, tm, COND);
      if (e < 0 || pendingGt) return -1;
      j = next[e]!;
      if (sym(j, "?")) {
        set(j, tm + " keyword.operator.optional.js");
        j = after(j);
      }
      if (sym(j, ",")) {
        set(j, tm + " punctuation.separator.comma.js");
        j = after(j);
      } else if (!sym(j, "]")) return -1;
    }
  }

  /** `{ a: T; b?(): U; [k: string]: V; readonly [K in X]: Y }`. */
  function objectType(i: number, m: string, own = " meta.object.type.js"): number {
    if (partner[i]! < 0) return -1;
    const om = m + own;
    set(i, om + " punctuation.definition.block.js");
    let j = after(i);
    for (;;) {
      if (j >= n || --budget < 0) return -1;
      const s = segs[j]!;
      if (sym(j, "}")) {
        set(j, om + " punctuation.definition.block.js");
        return j + 1;
      }
      if (sym(j, ";")) {
        set(j, om + " punctuation.terminator.statement.js");
        j = after(j);
        continue;
      }
      if (sym(j, ",")) {
        set(j, om + " punctuation.separator.comma.js");
        j = after(j);
        continue;
      }
      if ((sym(j, "+") || sym(j, "-")) && wordIs(after(j), "readonly")) {
        set(j, om + " keyword.operator.type.modifier.js");
        j = after(j);
        continue;
      }
      if (
        isNameSeg(s) &&
        s.text === "readonly" &&
        !sym(after(j), ":") &&
        !sym(after(j), "?") &&
        !sym(after(j), "(")
      ) {
        set(j, om + " storage.modifier.js");
        j = after(j);
        continue;
      }
      if (sym(j, "[")) {
        const e = indexer(j, om);
        if (e < 0) return -1;
        j = next[e]!;
        continue;
      }
      if (sym(j, "(") || sym(j, "<")) {
        const e = signature(j, om + " meta.method.declaration.js");
        if (e < 0) return -1;
        j = next[e]!;
        continue;
      }
      if (isNameSeg(s) && s.text === "new" && (sym(after(j), "(") || sym(after(j), "<"))) {
        set(j, om + " meta.method.declaration.js keyword.operator.new.js");
        const e = signature(after(j), om + " meta.method.declaration.js");
        if (e < 0) return -1;
        j = next[e]!;
        continue;
      }
      if (isNameSeg(s) && (s.text === "get" || s.text === "set") && isName(after(j))) {
        set(j, om + " meta.method.declaration.js storage.type.property.js");
        j = after(j);
        continue;
      }
      // a key: a name, a string or a number
      if (!(isNameSeg(s) || isStringSeg(s) || s.type === "number")) return -1;
      let k = after(j);
      const opt = sym(k, "?");
      const q = k;
      if (opt) k = after(k);
      if (sym(k, "(") || sym(k, "<")) {
        const mm = om + " meta.method.declaration.js";
        if (isStringSeg(s)) setStr(j, mm);
        else set(j, mm + " meta.definition.method.js entity.name.function.js");
        if (opt) set(q, mm + " keyword.operator.optional.js");
        const e = signature(k, mm);
        if (e < 0) return -1;
        j = next[e]!;
        continue;
      }
      const fm = om + " meta.field.declaration.js";
      if (isStringSeg(s)) setStr(j, fm);
      else if (s.type === "number") set(j, fm + " constant.numeric.decimal.js");
      else set(j, fm + " meta.definition.property.js variable.object.property.js");
      if (opt) set(q, fm + " keyword.operator.optional.js");
      if (sym(k, ":")) {
        // a property whose type is a function's: a function's name
        const v = after(k);
        if (
          isNameSeg(s) &&
          ((sym(v, "(") && partner[v]! >= 0 && sym(after(partner[v]!), "=>")) || sym(v, "<"))
        )
          set(j, fm + " meta.definition.property.js entity.name.function.js");
        const am = fm + " meta.type.annotation.js";
        set(k, am + " keyword.operator.type.annotation.js");
        const e = typeExpr(after(k), am, COND);
        if (e < 0 || pendingGt) return -1;
        j = next[e]!;
        continue;
      }
      j = k;
    }
  }

  /** `[k: string]: T`, `[K in keyof T]?: U` (in an object type or a class). */
  function indexer(i: number, m: string): number {
    const name = after(i);
    if (!isName(name)) return -1;
    const op = after(name);
    let e: number;
    if (wordIs(op, "in")) {
      const im = m + " meta.indexer.mappedtype.declaration.js";
      set(i, im + " meta.brace.square.js");
      set(name, im + " entity.name.type.js");
      set(op, im + " keyword.operator.expression.in.js");
      e = typeExpr(after(op), im, COND);
      if (e < 0 || pendingGt) return -1;
      if (wordIs(next[e]!, "as")) {
        set(next[e]!, im + " keyword.control.as.js");
        e = typeExpr(after(next[e]!), im, COND);
        if (e < 0 || pendingGt) return -1;
      }
      const close = next[e]!;
      if (!sym(close, "]")) return -1;
      set(close, im + " meta.brace.square.js");
      e = close + 1;
      let k = next[e]!;
      if ((sym(k, "+") || sym(k, "-")) && sym(after(k), "?")) {
        set(k, im + " keyword.operator.type.modifier.js");
        k = after(k);
      }
      if (sym(k, "?")) {
        set(k, im + " keyword.operator.optional.js");
        e = k + 1;
      }
    } else if (sym(op, ":")) {
      const im = m + " meta.indexer.declaration.js";
      set(i, im + " meta.brace.square.js");
      set(name, im + " variable.parameter.js");
      set(op, im + " meta.type.annotation.js keyword.operator.type.annotation.js");
      e = typeExpr(after(op), im + " meta.type.annotation.js", COND);
      if (e < 0 || pendingGt) return -1;
      const close = next[e]!;
      if (!sym(close, "]")) return -1;
      set(close, im + " meta.brace.square.js");
      e = close + 1;
      if (sym(next[e]!, "?")) {
        set(next[e]!, im + " keyword.operator.optional.js");
        e = next[e]! + 1;
      }
    } else return -1;
    const c = next[e]!;
    if (!sym(c, ":")) return e;
    const am = m + " meta.type.annotation.js";
    set(c, am + " keyword.operator.type.annotation.js");
    return typeExpr(after(c), am, COND);
  }

  /** A method's signature in a type: `<T>(a: T): R`. */
  function signature(i: number, m: string): number {
    let j = i;
    if (sym(j, "<")) {
      const e = typeParams(j, m);
      if (e < 0) return -1;
      j = next[e]!;
    }
    if (!sym(j, "(")) return -1;
    const e = params(j, m);
    if (e < 0) return -1;
    const c = next[e]!;
    if (!sym(c, ":")) return e;
    const rm = m + " meta.return.type.js";
    set(c, rm + " keyword.operator.type.annotation.js");
    return typeExpr(after(c), rm, COND | PRED);
  }

  /** `A, B.C<D>` after `implements` / an interface's `extends`. */
  function heritage(i: number, m: string): number {
    let j = i;
    for (;;) {
      if (!isName(j)) return -1;
      while (sym(after(j), ".") && isName(after(after(j)))) {
        set(j, m + " entity.name.type.module.js");
        set(after(j), m + " punctuation.accessor.js");
        j = after(after(j));
      }
      set(j, m + " entity.other.inherited-class.js");
      let e = j + 1;
      if (sym(next[e]!, "<")) {
        e = done(typeArgs(next[e]!, m));
        if (e < 0) return -1;
      }
      if (!sym(next[e]!, ",")) return e;
      set(next[e]!, m + " punctuation.separator.comma.js");
      j = after(next[e]!);
    }
  }

  /** Parses a type at `i` (committed: no budget), takes it out on success; its end or -1. */
  function commitType(from: number, at: number, m: string, flags: number): number {
    begin(false);
    const e = done(typeExpr(at, m, flags));
    if (e < 0) return -1;
    commit(from, e);
    return e;
  }

  // ---- the pass ----
  const frames: Frame[] = [];
  const top = () => frames[frames.length - 1];
  const push = (kind: K, ctxAdd = "", flag = false) => {
    const parent = top();
    open[kind]++;
    frames.push({
      kind,
      ternary: 0,
      key: kind === K.Class || kind === K.Object || kind === K.Params,
      value: false,
      // (deep JSX keeps its outer scopes: a stack's length grows with the nesting otherwise)
      ctx:
        parent === undefined
          ? ctxAdd
          : parent.ctx.length > CTX_MAX
            ? parent.ctx
            : parent.ctx + ctxAdd,
      flag,
      quote: "",
      binding: 0,
    });
  };
  /** The open frames of each kind. */
  const open = new Int32Array(K.JsxExpr + 1);
  const pop = (): Frame | undefined => {
    const f = frames.pop();
    if (f !== undefined) open[f.kind]--;
    return f;
  };
  /** Pops frames up to and including the innermost of this kind (if there is one). */
  const popTo = (kind: K) => {
    if (open[kind] === 0) return;
    while (pop()!.kind !== kind);
  };
  const pushJsx = push;

  let lastCtx = "";
  let exportDepth = -1;
  let exportCtx = "";
  let prev = -1;
  let paramsNext = false;
  let typeParamsAt = -1;
  let classHead = false;
  let importStmt = false;
  let importDepth = -1;
  let declDepth = -1;
  let declValue = false;
  /** The last name was a class member's (its `?` / `!` / `:` follow). */
  let memberName = false;
  /** The last parameter's, class field's and declared variable's names (-1: none). */
  let paramName = -1;
  let fieldName = -1;
  let declName = -1;
  let declKind = "";
  let importKind = "";
  /** `= function …`, `= (…) =>`, `= a =>`, `= async …`, `= <T>(…) =>` at an `=`. */
  const fnValue = (eq: number) => {
    const v = after(eq);
    const s = segs[v];
    if (s === undefined) return false;
    if (s.text === "function" && s.type === "keyword") return true;
    if (s.text === "async" && isNameSeg(s)) {
      const w = after(v);
      return (
        wordIs(w, "function") ||
        (sym(w, "(") && arrowParams(w)) ||
        (isName(w) && sym(after(w), "=>")) ||
        sym(w, "<")
      );
    }
    if (sym(v, "(")) return arrowParams(v);
    if (isNameSeg(s) && sym(after(v), "=>")) return true;
    if (d.types && sym(v, "<")) {
      begin(true);
      const e = done(typeParams(v, ""));
      return e >= 0 && sym(next[e]!, "(") && arrowParams(next[e]!);
    }
    return false;
  };
  const exprEnd = (p: number) => {
    if (p < 0) return false;
    const s = segs[p]!;
    if (s.type === "number" || isStringSeg(s) || s.type === "regex" || s.outer.includes("regex"))
      return true;
    if (s.type === "template-punctuation") return true;
    if (isNameSeg(s))
      return (
        s.type !== "keyword" ||
        s.text === "this" ||
        s.text === "super" ||
        s.text === "null" ||
        s.text === "undefined" ||
        s.text === "true" ||
        s.text === "false"
      );
    return s.text === ")" || s.text === "]" || s.text === "}" || s.text === "!";
  };
  const continues = (p: number) => {
    if (p < 0) return true;
    const s = segs[p]!;
    const t = s.text;
    return (
      (s.type === "operator" && t !== "!" && t !== "++" && t !== "--") ||
      t === "," ||
      t === "=" ||
      t === "(" ||
      t === "[" ||
      t === "{" ||
      t === "." ||
      t === "=>" ||
      t === "?" ||
      t === ":" ||
      t === "|" ||
      t === "&"
    );
  };
  /** `(…) =>` or `(…): T =>` from a `(`: the `=>`, or -1. */
  const arrowAt = (i: number) => {
    const p = partner[i]!;
    if (p < 0) return -1;
    const q = after(p);
    if (sym(q, "=>")) return q;
    if (!d.types || !sym(q, ":")) return -1;
    begin(true);
    const e = done(typeExpr(after(q), "", COND | PRED));
    return e >= 0 && sym(next[e]!, "=>") ? next[e]! : -1;
  };
  const arrowParams = (i: number) => arrowAt(i) >= 0;

  let i = next[0]!;
  while (i < n) {
    const s = segs[i]!;
    const t = s.text;
    let f = top();
    const nl = prev >= 0 && newline(prev, i);
    if (nl && !continues(prev)) {
      if (f?.kind === K.Class) {
        f.key = true;
        f.value = false;
        f.ternary = 0;
      }
      if (declDepth === frames.length) declDepth = -1;
      if (importStmt && frames.length === importDepth && segs[prev]!.text !== "{")
        importStmt = false;
    }
    const afterDot = prev >= 0 && (isSym(segs[prev], ".") || isSym(segs[prev], "?."));
    let end = -1; // set: the segments up to here are handled (and the next is significant)

    // ---- JSX ----
    const part = d.jsx ? jsxPart(s) : "";
    if (part === "tag") {
      end = jsxTag(i);
    } else if (part === "plain-text") {
      remove(i, f?.ctx ?? "");
      special[i] = JSX_TEXT;
      end = i + 1;
    } else if (d.jsx && f?.kind === K.JsxChildren && sym(i, "{") && part === "") {
      remove(i, f.ctx + " punctuation.section.embedded.begin.js");
      synth[i] = 1;
      pushJsx(K.JsxExpr, " meta.embedded.expression.js");
      end = i + 1;
    } else if (d.jsx && s.type === "script-punctuation") {
      // an attribute's `=` before `{`
      remove(i, (f?.ctx ?? "") + " meta.tag.attributes.js keyword.operator.assignment.js");
      const b = after(i);
      if (sym(b, "{")) {
        remove(b, (f?.ctx ?? "") + " meta.tag.attributes.js punctuation.section.embedded.begin.js");
        synth[b] = 1;
        pushJsx(K.JsxExpr, " meta.tag.attributes.js meta.embedded.expression.js", true);
        end = b + 1;
      } else end = i + 1;
    } else if (part === "spread" && sym(i, "{") && f?.kind === K.JsxTag) {
      remove(i, f.ctx + " meta.tag.attributes.js punctuation.section.embedded.begin.js");
      synth[i] = 1;
      pushJsx(K.JsxExpr, " meta.tag.attributes.js meta.embedded.expression.js", true);
      end = i + 1;
    } else if (d.jsx && f?.kind === K.JsxExpr && sym(i, "}")) {
      pop();
      const pc = top()?.ctx ?? "";
      remove(
        i,
        pc + (f.flag ? " meta.tag.attributes.js" : "") + " punctuation.section.embedded.end.js",
      );
      synth[i] = 2;
      end = i + 1;
    }
    if (end >= 0) {
      prev = end - 1;
      i = next[end]!;
      continue;
    }

    // `export default …` (or `export = …`): to the end of the line it ends on, or a `;`
    if (
      exportDepth >= 0 &&
      (frames.length < exportDepth || (frames.length === exportDepth && (t === ";" || nl)))
    ) {
      exportDepth = -1;
      exportCtx = "";
    }
    if (
      t === "export" &&
      s.type === "keyword" &&
      (wordIs(after(i), "default") || sym(after(i), "="))
    ) {
      exportDepth = frames.length;
      exportCtx = " meta.export.default.js";
    }
    // what JavaScript keeps: its meta scopes (JSX's, `export default`)
    const here = exportCtx ? exportCtx + (f?.ctx ?? "") : (f?.ctx ?? "");
    if (here !== lastCtx) {
      lastCtx = here;
      ctxAt.push(i);
      ctx.push(here);
      outer.push(exportCtx);
    }

    // ---- decorators ----
    if (
      d.types &&
      t === "@" &&
      (s.type === "at" || has(s, "at") || s.outer.includes("decorator"))
    ) {
      remove(i, "meta.decorator.js punctuation.decorator.js");
      let j = after(i);
      let last = i;
      while (isName(j) && !newline(last, j)) {
        const nx = after(j);
        if (sym(nx, ".") && isName(after(nx))) {
          remove(j, "meta.decorator.js variable.other.object.js");
          remove(nx, "meta.decorator.js punctuation.accessor.js");
          last = nx;
          j = after(nx);
          continue;
        }
        remove(
          j,
          sym(nx, "(")
            ? "meta.decorator.js meta.function-call.js entity.name.function.js"
            : "meta.decorator.js variable.other.readwrite.js",
        );
        last = j;
        break;
      }
      prev = last;
      i = next[last + 1]!;
      continue;
    }

    // ---- names ----
    if (isNameSeg(s) && !afterDot) {
      const nx = after(i);
      // `import type`, `export type { … }`, `import { type A }`
      if (
        d.types &&
        t === "type" &&
        (isName(nx) || sym(nx, "{") || sym(nx, "*")) &&
        (importStmt ||
          (prev >= 0 && (segs[prev]!.text === "import" || segs[prev]!.text === "export"))) &&
        !(isName(nx) && (sym(after(nx), "=") || sym(after(nx), "<")))
      ) {
        remove(i, "keyword.control.type.js");
        end = i + 1;
      } else if (
        d.types &&
        t === "type" &&
        isName(nx) &&
        (sym(after(nx), "=") || sym(after(nx), "<"))
      ) {
        end = typeAlias(i);
      } else if (d.types && t === "interface" && isName(nx)) {
        end = interfaceDecl(i);
      } else if (
        d.types &&
        (t === "enum" || (t === "const" && wordIs(nx, "enum"))) &&
        (t === "const" || isName(nx))
      ) {
        end = enumDecl(i);
      } else if (d.types && t === "declare" && isName(nx) && DECLARE_NEXT.has(segs[nx]!.text)) {
        remove(i, "storage.modifier.js");
        end = i + 1;
      } else if (
        d.types &&
        t === "abstract" &&
        (wordIs(nx, "class") || (f?.kind === K.Class && f.key && isName(nx)))
      ) {
        remove(i, "storage.modifier.js");
        end = i + 1;
      } else if (
        d.types &&
        (t === "namespace" || t === "module") &&
        (isName(nx) || isStringSeg(segs[nx])) &&
        (prev < 0 || !isSym(segs[prev], ".")) &&
        !newline(i, nx)
      ) {
        end = namespaceDecl(i);
      } else if (
        d.types &&
        ACCESS.has(t) &&
        ((f?.kind === K.Class && f.key) || (f?.kind === K.Params && f.key)) &&
        (isName(nx) || sym(nx, "[") || sym(nx, "*") || segs[nx]?.text.startsWith("#") === true)
      ) {
        remove(i, "storage.modifier.js");
        end = i + 1;
      } else if (d.types && t === "implements" && classHead) {
        remove(i, "meta.class.js storage.modifier.js");
        begin(false);
        const e = heritage(nx, "meta.class.js");
        if (e >= 0) {
          commit(nx, e);
          end = e;
        } else end = i + 1;
      } else if (
        d.types &&
        (t === "as" || t === "satisfies") &&
        !importStmt &&
        exprEnd(prev) &&
        !newline(prev, i)
      ) {
        remove(i, t === "as" ? "keyword.control.as.js" : "keyword.control.satisfies.js");
        if (t === "as" && wordIs(nx, "const")) {
          remove(nx, "storage.modifier.js");
          end = nx + 1;
        } else {
          const e = commitType(nx, nx, "", 0);
          end = e >= 0 ? e : i + 1;
        }
      } else if (f !== undefined && f.binding > 0 && !f.value && s.type !== "keyword") {
        // a parameter's binding pattern: `{ a, b: c, ...d }`, `[e, f]`
        const pm =
          f.binding === 1
            ? "meta.parameter.object-binding-pattern.js"
            : "meta.paramter.array-binding-pattern.js";
        if (f.binding === 1 && sym(nx, ":")) {
          remove(i, pm + " variable.object.property.js");
          remove(nx, pm + " punctuation.destructuring.js");
          end = nx + 1;
        } else {
          remove(i, pm + " variable.parameter.js");
          end = i + 1;
        }
      } else if (
        importStmt &&
        s.type !== "keyword" &&
        !wordIs(nx, "as") &&
        ((f?.flag && f.kind === K.Block) ||
          (prev >= 0 && segs[prev]!.text === "as") ||
          (frames.length === importDepth &&
            importKind === "import" &&
            (sym(nx, ",") || wordIs(nx, "from"))))
      ) {
        // the names an import or export makes
        remove(i, "meta." + importKind + ".js variable.other.readwrite.alias.js");
        end = i + 1;
      }
      if (end >= 0) {
        prev = end - 1;
        i = next[end]!;
        continue;
      }
      // what the JavaScript scoper scopes, followed here for the context
      if (
        (t === "import" || t === "export") &&
        s.type === "keyword" &&
        !sym(nx, "(") &&
        !sym(nx, ".")
      ) {
        importStmt = true;
        importDepth = frames.length;
        importKind = t;
      } else if (
        importStmt &&
        (t === "from" ||
          t === "default" ||
          t === "function" ||
          t === "class" ||
          t === "const" ||
          t === "let" ||
          t === "var" ||
          t === "async" ||
          t === "abstract" ||
          t === "declare" ||
          t === "interface" ||
          t === "enum" ||
          t === "namespace")
      ) {
        importStmt = false;
      }
      if (t === "function" && s.type === "keyword") {
        let j = nx;
        if (sym(j, "*")) j = after(j);
        if (isName(j)) j = after(j);
        if (sym(j, "<")) typeParamsAt = j;
        paramsNext = true;
      } else if (t === "class" && s.type === "keyword") {
        classHead = true;
        if (isName(nx) && sym(after(nx), "<")) typeParamsAt = after(nx);
      } else if (t === "extends" && classHead && s.type === "keyword") {
        // `extends A.B`: the module names before the base
        let j = nx;
        while (isName(j) && sym(after(j), ".") && isName(after(after(j)))) {
          remove(j, "meta.class.js entity.name.type.module.js");
          remove(after(j), "meta.class.js punctuation.accessor.js");
          j = after(after(j));
        }
      } else if ((t === "const" || t === "let" || t === "var") && s.type === "keyword") {
        declDepth = frames.length;
        declValue = false;
        declKind = t;
        declName = -1;
      } else if (t === "catch" && s.type === "keyword") {
        paramsNext = true;
      } else if (f && (f.kind === K.Class || f.kind === K.Object) && f.key) {
        // a member's name (modifiers before it keep the key position)
        const modifier =
          (t === "static" || t === "async" || t === "get" || t === "set" || t === "accessor") &&
          (isName(nx) ||
            sym(nx, "[") ||
            sym(nx, "*") ||
            isStringSeg(segs[nx]) ||
            segs[nx]?.text.startsWith("#") === true);
        if (!modifier) {
          let k = nx;
          if (d.types && sym(k, "?") && (sym(after(k), "(") || sym(after(k), "<"))) {
            remove(k, "meta.method.declaration.js keyword.operator.optional.js");
            k = after(k);
          }
          if (sym(k, "(") || sym(k, "<")) {
            paramsNext = true;
            if (sym(k, "<")) typeParamsAt = k;
          }
          f.key = false;
          memberName = f.kind === K.Class;
          fieldName = memberName && k === nx && !sym(k, "(") && !sym(k, "<") ? i : -1;
          prev = i;
          i = nx;
          continue;
        }
      } else if (f?.kind === K.Params && f.key) {
        f.key = false;
        paramName = i;
      } else if (declDepth === frames.length && !declValue) {
        declName = i;
      }
      memberName = false;
      prev = i;
      i = nx;
      continue;
    }

    // ---- symbols ----
    const nx = after(i);
    switch (t) {
      case "(": {
        let kind = paramsNext ? K.Params : K.Paren;
        // Shiki's grammar sees an arrow function's parameters as such when its head is on one
        // line, or when the `(` ends its line (and no `{` / `[` follows): else as an expression
        let patterns = paramsNext;
        if (!paramsNext) {
          const q = arrowAt(i);
          if (q >= 0) {
            kind = K.Params;
            patterns = !newline(i, q) || (newline(i, nx) && !sym(nx, "{") && !sym(nx, "["));
          }
        }
        paramsNext = false;
        push(kind);
        if (!patterns) top()!.binding = -1;
        break;
      }
      case ")": {
        const kind = f?.kind;
        if (f && f.kind !== K.JsxExpr && f.kind !== K.JsxTag && f.kind !== K.JsxChildren) pop();
        if (kind === K.Params && d.types && sym(nx, ":")) {
          // a return type
          remove(nx, "meta.return.type.js keyword.operator.type.annotation.js");
          const e = commitType(nx, after(nx), "meta.return.type.js", COND | PRED);
          end = e >= 0 ? e : nx + 1;
        }
        break;
      }
      case "{": {
        // a class's body; an object (where an expression starts); else a block
        let kind: K;
        if (classHead) {
          classHead = false;
          kind = K.Class;
        } else if (
          prev < 0 ||
          (!exprEnd(prev) && !isSym(segs[prev], "=>") && segs[prev]!.type !== "keyword") ||
          segs[prev]!.text === "return" ||
          segs[prev]!.text === "yield" ||
          segs[prev]!.text === "await" ||
          segs[prev]!.text === "default" ||
          (declDepth === frames.length && !declValue)
        )
          kind =
            prev >= 0 &&
            (isSym(segs[prev], ";") ||
              isSym(segs[prev], "{") ||
              isSym(segs[prev], "}") ||
              (isSym(segs[prev], ":") && f?.kind === K.Block))
              ? K.Block
              : K.Object;
        else kind = K.Block;
        if (prev >= 0 && isSym(segs[prev], ")")) kind = K.Block;
        const binding =
          (f?.kind === K.Params && f.key && !f.value && f.binding === 0) ||
          (f !== undefined && f.binding > 0 && !f.value);
        if (binding) kind = K.Object;
        push(kind);
        if (binding) top()!.binding = 1;
        else if (importStmt && frames.length === importDepth + 1) top()!.flag = true;
        break;
      }
      case "}":
        if (s.type === "interpolation-punctuation") {
          if (f?.kind === K.Template) pop();
          break;
        }
        if (f && f.kind < K.JsxTag) pop();
        if (declDepth > frames.length) declDepth = -1;
        f = top();
        if (f?.kind === K.Class) {
          f.key = true;
          f.value = false;
        }
        break;
      case "${":
        push(K.Template);
        break;
      case "[":
        if (d.types && f?.kind === K.Class && f.key && isName(nx) && sym(after(nx), ":")) {
          begin(false);
          const e = done(indexer(i, ""));
          if (e >= 0) {
            commit(i, e);
            end = e;
            break;
          }
        }
        if (
          (f?.kind === K.Params && f.key && !f.value && f.binding === 0) ||
          (f !== undefined && f.binding > 0 && !f.value)
        ) {
          remove(
            i,
            "meta.paramter.array-binding-pattern.js punctuation.definition.binding-pattern.array.js",
          );
          push(K.Square);
          top()!.binding = 2;
          break;
        }
        push(K.Square);
        break;
      case "]":
        if (f?.binding === 2)
          remove(
            i,
            "meta.paramter.array-binding-pattern.js punctuation.definition.binding-pattern.array.js",
          );
        if (f && f.kind < K.JsxTag) pop();
        break;
      case "*":
        if (
          importStmt &&
          prev >= 0 &&
          (segs[prev]!.text === "import" ||
            segs[prev]!.text === "export" ||
            segs[prev]!.text === "type")
        )
          remove(i, "constant.language.import-export-all.js");
        break;
      case "<":
        if (!d.types) break;
        if (i === typeParamsAt) {
          begin(false);
          const e = done(typeParams(i, ""));
          if (e >= 0) {
            commit(i, e);
            end = e;
          }
          typeParamsAt = -1;
        } else if (exprEnd(prev) && !newline(prev, i)) {
          // type arguments: `f<T>(…)`, `new A<T>()`, `class A extends B<T>`
          begin(true);
          const e = done(typeArgs(i, ""));
          if (e >= 0) {
            const k = next[e]!;
            if (
              sym(k, "(") ||
              classHead ||
              segs[k]?.type === "template-punctuation" ||
              (prev >= 1 && segs[next[Math.max(0, prev - 1)]!]?.text === "new")
            ) {
              commit(i, e);
              end = e;
            }
          }
        } else if (!exprEnd(prev)) {
          // a generic arrow function: `<T>(a: T) =>`
          begin(true);
          const e = done(typeParams(i, ""));
          if (e >= 0 && sym(next[e]!, "(") && arrowParams(next[e]!)) {
            commit(i, e);
            end = e;
            paramsNext = true;
          }
        }
        break;
      case "?":
        if (d.types) {
          if (
            f?.kind === K.Params &&
            !f.value &&
            prev >= 0 &&
            (isNameSeg(segs[prev]) || isSym(segs[prev], "}") || isSym(segs[prev], "]")) &&
            (sym(nx, ":") || sym(nx, ",") || sym(nx, ")") || sym(nx, "="))
          ) {
            remove(i, "keyword.operator.optional.js");
            break;
          }
          if (
            memberName &&
            (sym(nx, ":") || sym(nx, ";") || sym(nx, "=") || newline(i, nx) || sym(nx, "}"))
          ) {
            remove(i, "meta.field.declaration.js keyword.operator.optional.js");
            break;
          }
        }
        if (f) f.ternary++;
        break;
      case "!":
        if (d.types && sym(nx, ":") && (memberName || declDepth === frames.length)) {
          remove(i, "keyword.operator.definiteassignment.js");
          break;
        }
        break;
      case ":": {
        if (!d.types) break;
        const annotation =
          (f?.kind === K.Params && f.ternary === 0 && !f.value) ||
          (f?.kind === K.Class && f.ternary === 0 && !f.value) ||
          (declDepth === frames.length && !declValue && (f?.ternary ?? 0) === 0);
        if (annotation) {
          // a name whose type is a function's: a function's name
          const p = partner[nx]!;
          if ((sym(nx, "(") && p >= 0 && sym(after(p), "=>")) || sym(nx, "<")) {
            const named = (k: number) =>
              k >= 0 && (prev === k || (prev === after(k) && removed[prev] === 1));
            if (f?.kind === K.Params && named(paramName))
              remove(paramName, "entity.name.function.js");
            else if (f?.kind === K.Class && named(fieldName))
              remove(
                fieldName,
                "meta.field.declaration.js meta.definition.property.js entity.name.function.js",
              );
            else if (
              declDepth === frames.length &&
              named(declName) &&
              !has(segs[declName], "function")
            )
              remove(
                declName,
                "meta.definition.variable.js " +
                  (declKind === "const"
                    ? "variable.other.constant.js"
                    : "variable.other.readwrite.js") +
                  " entity.name.function.js",
              );
          }
          const m =
            f?.kind === K.Class
              ? "meta.field.declaration.js meta.type.annotation.js"
              : "meta.type.annotation.js";
          remove(i, m + " keyword.operator.type.annotation.js");
          const e = commitType(i, nx, m, COND);
          end = e >= 0 ? e : i + 1;
        } else if (f && f.ternary > 0) f.ternary--;
        break;
      }
      case "=":
        if (f?.kind === K.Params && !f.value && paramName >= 0 && fnValue(i))
          remove(paramName, "entity.name.function.js");
        else if (f?.kind === K.Class && !f.value && fieldName >= 0 && fnValue(i))
          remove(
            fieldName,
            "meta.field.declaration.js meta.definition.property.js entity.name.function.js",
          );
        else if (
          declDepth === frames.length &&
          !declValue &&
          declName >= 0 &&
          !has(segs[declName], "function") &&
          fnValue(i)
        )
          remove(
            declName,
            "meta.definition.variable.js " +
              (declKind === "const"
                ? "variable.other.constant.js"
                : "variable.other.readwrite.js") +
              " entity.name.function.js",
          );
        if (f?.kind === K.Params || f?.kind === K.Class) f.value = true;
        if (f?.binding) f.value = true;
        if (declDepth === frames.length) declValue = true;
        paramName = fieldName = declName = -1;
        break;
      case ",":
        if (f?.kind === K.Params) {
          f.value = false;
          f.key = true;
        } else if (f?.kind === K.Object) f.key = true;
        if (f?.binding) f.value = false;
        if (declDepth === frames.length) declValue = false;
        break;
      case ";":
        if (declDepth === frames.length) declDepth = -1;
        if (importStmt && frames.length === importDepth) importStmt = false;
        if (f?.kind === K.Class) {
          f.key = true;
          f.value = false;
          f.ternary = 0;
        }
        break;
    }
    memberName = memberName && (t === "?" || t === "!");
    if (end >= 0) {
      prev = end - 1;
      i = next[end]!;
    } else {
      prev = i;
      i = nx;
    }
  }

  /** `type A<T> = …`. */
  function typeAlias(i: number): number {
    const m = "meta.type.declaration.js";
    begin(false);
    set(i, m + " storage.type.type.js");
    const name = after(i);
    set(name, m + " entity.name.type.alias.js");
    let j = after(name);
    if (sym(j, "<")) {
      const e = typeParams(j, m);
      if (e < 0) return fail(i);
      j = next[e]!;
    }
    if (!sym(j, "=")) return fail(i);
    set(j, m + " keyword.operator.assignment.js");
    const e = done(typeExpr(after(j), m, COND));
    if (e < 0) return fail(i, j + 1);
    commit(i, e);
    return e;
  }

  /** On a failed declaration: its head (`type A =`) is still taken out. */
  function fail(i: number, e = after(i) + 1): number {
    commit(i, e);
    return e;
  }

  /** `interface A<T> extends B, C { … }`. */
  function interfaceDecl(i: number): number {
    const m = "meta.interface.js";
    begin(false);
    set(i, m + " storage.type.interface.js");
    const name = after(i);
    set(name, m + " entity.name.type.interface.js");
    let j = after(name);
    if (sym(j, "<")) {
      const e = done(typeParams(j, m));
      if (e < 0) return fail(i);
      j = next[e]!;
    }
    if (wordIs(j, "extends")) {
      set(j, m + " storage.modifier.js");
      const e = heritage(after(j), m);
      if (e < 0) return fail(i);
      j = next[e]!;
    }
    if (!sym(j, "{")) return fail(i);
    const e = done(objectType(j, m, ""));
    if (e < 0) return fail(i);
    commit(i, e);
    return e;
  }

  /** `const enum A { B = 1, C }`: the values are JavaScript's. */
  function enumDecl(i: number): number {
    const m = "meta.enum.declaration.js";
    let j = i;
    if (segs[j]!.text === "const") {
      remove(j, m + " storage.modifier.js");
      j = after(j);
    }
    remove(j, m + " storage.type.enum.js");
    const name = after(j);
    if (!isName(name)) return j + 1;
    remove(name, m + " entity.name.type.enum.js");
    const open = after(name);
    if (!sym(open, "{") || partner[open]! < 0) return name + 1;
    const close = partner[open]!;
    remove(open, m + " punctuation.definition.block.js");
    let k = after(open);
    while (k < close) {
      const s = segs[k]!;
      if (isNameSeg(s)) remove(k, m + " variable.other.enummember.js");
      else if (isStringSeg(s)) {
        removed[k] = 1;
        setStr(k, m);
      } else if (sym(k, ",")) remove(k, m + " punctuation.separator.comma.js");
      else return k; // the JavaScript scoper takes it from here
      k = after(k);
      if (sym(k, "=")) {
        remove(k, m + " keyword.operator.assignment.js");
        // the value, to the next `,` at this level: JavaScript's
        let depth = 0;
        k = after(k);
        while (k < close) {
          const v = segs[k]!.text;
          if (depth === 0 && v === "," && isSym(segs[k], ",")) break;
          if (v === "(" || v === "[" || v === "{") depth++;
          else if (v === ")" || v === "]" || v === "}") depth--;
          k = after(k);
        }
      }
    }
    remove(close, m + " punctuation.definition.block.js");
    return close + 1;
  }

  /** `namespace A.B`, `module "m"` (the block is JavaScript's). */
  function namespaceDecl(i: number): number {
    const m = "meta.namespace.declaration.js";
    remove(i, m + " storage.type.namespace.js");
    let j = after(i);
    if (isStringSeg(segs[j])) {
      removed[j] = 1;
      setStr(j, m);
      return j + 1;
    }
    for (;;) {
      remove(j, m + " entity.name.type.module.js");
      const dot = after(j);
      if (!sym(dot, ".") || !isName(after(dot))) return j + 1;
      remove(dot, m + " punctuation.accessor.js");
      j = after(dot);
    }
  }

  /** A JSX tag's piece (the tag starts with `<` / `</`); the end of what it handled. */
  function jsxTag(i: number): number {
    const s = segs[i]!;
    const t = s.text;
    let f = top();
    if ((t === "<" || t === "</") && s.type === "punctuation" && s.outer.endsWith("tag tag")) {
      const closing = t === "</";
      if (closing) popTo(K.JsxChildren);
      const bare = sym(i + 1, ">");
      pushJsx(K.JsxTag, bare ? " meta.tag.without-attributes.js" : " meta.tag.js", closing);
      f = top()!;
      remove(i, f.ctx + " punctuation.definition.tag.begin.js");
      // the tag's name: what touches the `<`
      let j = i + 1;
      while (j < n) {
        const p = segs[j]!;
        if (p.kind === SPACE || jsxPart(p) !== "tag" || p.type === "punctuation" || isComment(p))
          break;
        const c = p.text.charCodeAt(0);
        const component =
          (c >= 0x41 && c <= 0x5a) || p.text.includes(".") || p.type === "class-name";
        remove(
          j,
          f.ctx +
            (isNameSeg(p) || p.type === "class-name" || p.type === "tag"
              ? component
                ? " entity.name.tag.js support.class.component.js"
                : " entity.name.tag.js"
              : " entity.name.tag.js"),
        );
        j++;
      }
      return j;
    }
    if (f?.kind !== K.JsxTag) {
      // a piece of a tag whose start we didn't see
      remove(i, (f?.ctx ?? "") + " meta.tag.js");
      return i + 1;
    }
    if ((t === ">" || t === "/>") && s.type === "punctuation" && !s.outer.includes("attr-value")) {
      remove(i, f.ctx + " punctuation.definition.tag.end.js");
      const closing = f.flag;
      const tagCtx = f.ctx;
      popTo(K.JsxTag);
      if (t === ">" && !closing)
        pushJsx(K.JsxChildren, tagCtx.slice((top()?.ctx ?? "").length) + " meta.jsx.children.js");
      return i + 1;
    }
    const am = f.ctx + " meta.tag.attributes.js";
    if (s.outer.endsWith("attr-value") || s.type === "attr-value") {
      if (has(s, "attr-equals")) {
        remove(i, am + " keyword.operator.assignment.js");
        return i + 1;
      }
      const str = am + (f.quote === "'" ? " string.quoted.single.js" : " string.quoted.double.js");
      if (s.type === "punctuation" && (t === '"' || t === "'")) {
        if (f.quote === "") {
          f.quote = t;
          remove(
            i,
            am +
              (t === "'" ? " string.quoted.single.js" : " string.quoted.double.js") +
              " punctuation.definition.string.begin.js",
          );
        } else {
          remove(i, str + " punctuation.definition.string.end.js");
          f.quote = "";
        }
        return i + 1;
      }
      remove(i, str);
      return i + 1;
    }
    if (has(s, "attr-name")) {
      remove(i, am + " entity.other.attribute-name.js");
      return i + 1;
    }
    remove(i, am);
    return i + 1;
  }

  return { removed, scope, special, ctxAt, ctx, outer, synth };
}

type Put = (text: string, tail: string) => void;

/** A string literal's pieces, as JavaScript's grammar has them. */
function stringPieces(text: string, put: Put): void {
  const q = text[0]!;
  const single = q === "'";
  put(
    q,
    single
      ? SQ + " punctuation.definition.string.begin.js"
      : DQ + " punctuation.definition.string.begin.js",
  );
  const k = single ? SQ : DQ;
  const closed = text.length > 1 && text[text.length - 1] === q;
  const body = text.slice(1, closed ? -1 : undefined);
  let start = 0;
  for (let i = body.indexOf("\\"); i !== -1; i = body.indexOf("\\", i + 2)) {
    put(body.slice(start, i), k);
    put(
      body.slice(i, i + 2),
      single ? SQ + " constant.character.escape.js" : DQ + " constant.character.escape.js",
    );
    start = i + 2;
  }
  put(body.slice(start), k);
  if (closed)
    put(
      q,
      single
        ? SQ + " punctuation.definition.string.end.js"
        : DQ + " punctuation.definition.string.end.js",
    );
}
const SQ = "string.quoted.single.js";
const DQ = "string.quoted.double.js";

/** JSX text: `&amp;` and the like are entities. */
function jsxText(text: string, put: Put): void {
  let start = 0;
  for (let i = text.indexOf("&"); i !== -1; i = text.indexOf("&", i + 1)) {
    let j = i + 1;
    if (text[j] === "#") j++;
    while (j < text.length && j - i < 40 && isIdChar(text.charCodeAt(j))) j++;
    if (text[j] !== ";" || j === i + 1) continue;
    put(text.slice(start, i), "");
    put("&", "constant.character.entity.js punctuation.definition.entity.js");
    put(text.slice(i + 1, j), "constant.character.entity.js");
    put(";", "constant.character.entity.js punctuation.definition.entity.js");
    start = j + 1;
    i = j;
  }
  put(text.slice(start), "");
}

/** A dialect's stacks, kept from one text to the next (and dropped now and then). */
interface Caches {
  plain: Map<string, string>;
  byCtx: Map<string, Map<string, string>>;
  byParts: Map<string, Map<string, Map<string, Map<string, string>>>>;
  /** Stacks added since the last clear. */
  size: number;
}
const CACHE_MAX = 50_000;
/** Stacks longer than this aren't cached. */
const LONG = 2048;

/**
 * Splices the removed pieces into the JavaScript scoper's output, in order, renaming the scopes'
 * `.js` suffix to the dialect's. Stacks are cached by their parts (strings that are reused, so
 * their hashes are too).
 */
class Splicer extends Emitter {
  /** JavaScript's text written so far. */
  private pos = 0;
  private ev = 0;
  private sk = 0;
  private ctx = "";
  private outer = "";
  private readonly caches: Caches;
  private readonly plain: Map<string, string>;
  private readonly byCtx: Map<string, Map<string, string>>;
  private readonly byParts: Map<string, Map<string, Map<string, Map<string, string>>>>;
  private own = "";
  constructor(
    root: string,
    private readonly sink: Emitter,
    private readonly suffix: string,
    /** Events in order: at JavaScript's offset `at[k]`, segment `seg[k]` is removed (or, if
     * `isCtx[k]`, its JSX scopes start). */
    private readonly at: Int32Array,
    private readonly seg: Int32Array,
    private readonly isCtx: Uint8Array,
    private readonly count: number,
    private readonly segs: Segment[],
    private readonly p: Plan,
    caches: Caches,
    /** JavaScript's offsets of the parentheses it was given in place of JSX's braces. */
    private readonly skip: number[],
  ) {
    super(root);
    if (caches.size > CACHE_MAX) {
      caches.plain.clear();
      caches.byCtx.clear();
      caches.byParts.clear();
      caches.size = 0;
    }
    this.caches = caches;
    this.plain = caches.plain;
    this.byCtx = caches.byCtx;
    this.byParts = caches.byParts;
  }

  private rename(stack: string): string {
    return this.suffix === ".js" ? stack : stack.replace(/\.js(?= |$)/g, this.suffix);
  }

  override raw(text: string, stack: string): void {
    for (;;) {
      if (this.ev < this.count && this.at[this.ev]! <= this.pos) this.fire(this.pos);
      if (this.sk < this.skip.length && this.skip[this.sk] === this.pos) {
        // a parenthesis that isn't in the code
        this.sk++;
        this.pos++;
        if (text.length === 1) return;
        text = text.slice(1);
        continue;
      }
      const len = text.length;
      let cut =
        this.ev < this.count && this.at[this.ev]! < this.pos + len
          ? this.at[this.ev]! - this.pos
          : len;
      if (this.sk < this.skip.length && this.skip[this.sk]! < this.pos + cut)
        cut = this.skip[this.sk]! - this.pos;
      let full: string | undefined;
      if (stack.length > LONG) {
        // a deep stack (absurd nesting): not kept
        full = this.rename(this.ctx ? this.root + this.ctx + stack.slice(this.root.length) : stack);
      } else if (this.ctx === "") {
        full = this.plain.get(stack);
        if (full === undefined) {
          this.plain.set(stack, (full = this.rename(stack)));
          this.caches.size++;
        }
      } else {
        let m = this.byCtx.get(this.ctx);
        if (m === undefined) this.byCtx.set(this.ctx, (m = new Map()));
        full = m.get(stack);
        if (full === undefined) {
          full = this.rename(this.root + this.ctx + stack.slice(this.root.length));
          m.set(stack, full);
          this.caches.size++;
        }
      }
      this.pos += cut;
      if (cut === len) {
        this.sink.raw(text, full);
        return;
      }
      this.sink.raw(text.slice(0, cut), full);
      text = text.slice(cut);
    }
  }

  /** Writes the removed pieces (and takes the JSX scopes) due at JavaScript's offset `at`. */
  private fire(at: number): void {
    for (; this.ev < this.count && this.at[this.ev]! <= at; this.ev++) {
      const i = this.seg[this.ev]!;
      if (this.isCtx[this.ev]) {
        this.ctx = this.p.ctx[i]!;
        this.outer = this.p.outer[i]!;
      } else this.piece(i);
    }
  }

  /** A removed piece's text with JavaScript's meta scopes, its own and `tail`. */
  private readonly put: Put = (text, tail) => {
    if (!text) return;
    if (this.meta.length + this.own.length > LONG) {
      let full = this.root + this.outer;
      if (this.meta) full += " " + this.meta;
      if (this.own) full += " " + this.own;
      if (tail) full += " " + tail;
      this.sink.raw(text, this.rename(full));
      return;
    }
    let o = this.byParts.get(this.outer);
    if (o === undefined) this.byParts.set(this.outer, (o = new Map()));
    let a = o.get(this.meta);
    if (a === undefined) o.set(this.meta, (a = new Map()));
    let b = a.get(this.own);
    if (b === undefined) a.set(this.own, (b = new Map()));
    let full = b.get(tail);
    if (full === undefined) {
      full = this.root + this.outer;
      if (this.meta) full += " " + this.meta;
      if (this.own) full += " " + this.own;
      if (tail) full += " " + tail;
      full = this.rename(full);
      b.set(tail, full);
      this.caches.size++;
    }
    this.sink.raw(text, full);
  };

  private piece(i: number): void {
    const s = this.segs[i]!;
    this.own = this.p.scope[i] ?? "";
    switch (this.p.special[i]) {
      case STR:
        return stringPieces(s.text, this.put);
      case JSX_TEXT:
        return jsxText(s.text, this.put);
    }
    this.put(s.text, "");
  }

  /** The pieces after JavaScript's last. */
  finish(): void {
    this.fire(0x7fffffff);
  }
}

const OPEN: Segment = { kind: CHAR, text: "(", type: "", cls: "", outer: "" };
const CLOSE: Segment = { kind: CHAR, text: ")", type: "", cls: "", outer: "" };

/** A scoper for JavaScript's dialects: TypeScript, TSX, JSX. */
export function dialectScoper(d: Dialect): Scoper {
  const byRoot = new Map<string, Caches>();
  return (segs, out) => {
    let caches = byRoot.get(out.root);
    if (caches === undefined)
      byRoot.set(
        out.root,
        (caches = { plain: new Map(), byCtx: new Map(), byParts: new Map(), size: 0 }),
      );
    const p = plan(segs, d);
    const kept: Segment[] = [];
    const n = segs.length;
    let count = 0;
    for (let i = 0; i < n; i++) count += p.removed[i]!;
    count += p.ctxAt.length;
    const at = new Int32Array(count);
    const seg = new Int32Array(count);
    const isCtx = new Uint8Array(count);
    let k = 0;
    let c = 0;
    let pos = 0;
    const skip: number[] = [];
    for (let i = 0; i < n; i++) {
      if (c < p.ctxAt.length && p.ctxAt[c] === i) {
        at[k] = pos;
        seg[k] = c++;
        isCtx[k++] = 1;
      }
      if (p.removed[i]) {
        const sy = p.synth[i];
        if (sy === 2) {
          kept.push(CLOSE);
          skip.push(pos++);
        }
        at[k] = pos;
        seg[k++] = i;
        if (sy === 1) {
          kept.push(OPEN);
          skip.push(pos++);
        }
        continue;
      }
      kept.push(segs[i]!);
      pos += segs[i]!.text.length;
    }
    const splice = new Splicer(
      out.root,
      out,
      d.suffix,
      at,
      seg,
      isCtx,
      count,
      segs,
      p,
      caches,
      skip,
    );
    javascript(kept, splice);
    splice.finish();
  };
}

export const typescript = dialectScoper({ types: true, jsx: false, suffix: ".ts" });
export const tsx = dialectScoper({ types: true, jsx: true, suffix: ".tsx" });
export const jsx = dialectScoper({ types: false, jsx: true, suffix: ".js.jsx" });
