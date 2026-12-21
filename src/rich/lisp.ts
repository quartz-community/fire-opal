// Rich tokens for the Lisp family: Common Lisp (and Emacs Lisp: Prism's `lisp`), Clojure, Scheme
// and Racket. What Prism's grammars leave as plain text:
//
//   (foo x), (loop …)                       foo, loop: function (Common Lisp: Prism's `car` token,
//                                           uncoloured, is wrapped; the others colour heads)
//   (defn name [a b] …), (defmethod m …)    name, m: function (a function's name)
//   (define (f a . rest) …), (fn [x] …)     a, rest, x: parameter (a lambda list's names)
//   (lambda (x) (* x x))                    x: parameter (a parameter's use: see below)
//   (defmethod m ((x shape) y) …)           x, y: parameter
//   ^String s, (instance? Date d)           String, Date: class-name (Clojure: a type hint, a
//                                           capitalised class name, `java.util.Date`)
//
// Prism already colours keywords (`let`, `if`, `define`, Clojure's core macros and functions),
// Scheme's and Clojure's heads (`(f`: `function`), `:keywords`, strings, numbers, quoted symbols
// (`'a`, `#'f`), Common Lisp's `defun` names and lambda lists: those stay as they are. Prism's
// colour for a name it took for a head stays too, even where the name binds (Scheme's
// `(let ((x 1))`: `x` is Prism's `function`).
//
// The forms decide what a name is: a list's head is a call (or a special form), and the special
// forms each dialect has say what their arguments are (lambda lists, bindings, clauses, data).
// Quoted data (`'(a b)`, a quasiquote's template outside its `,` / `~` unquotes, Scheme's `#(…)`)
// has no calls and no uses; neither have `syntax-rules` and other macros' patterns and templates.
// Unknown macros are calls whose arguments are code.
//
// One pass over the units with a stack of frames, one per open bracket, each knowing what it is
// (a form, a lambda list, bindings, a clause, data, …) and how many elements it has seen. Every
// lookahead is the next unit: linear.
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  ID,
  identifier,
  type Lexicon,
  OTHER,
  refiner,
  RefinedToken,
  TOKEN,
  TokenKind,
  uncoloured,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

/** A Lisp symbol's characters (beyond letters, digits and `_`). */
function symbols(start: string, part: string): Uint8Array {
  const t = asciiIdentifiers(start);
  for (let k = 0; k < part.length; k++) t[part.charCodeAt(k)] = 2;
  // (digits start a symbol too: `1+`, `-1`, `42` are one unit each, never a name)
  for (let c = 0x30; c <= 0x39; c++) t[c] = 3;
  return t;
}

const LISP_LEXICON: Lexicon = {
  ascii: symbols("-+*/!?<>=%$&^~._", ":@"),
  hash: false,
  // (comments are units: `#\;` starts one, see `swallowed`)
  tokens: {},
};
const CLOJURE_LEXICON: Lexicon = {
  ascii: symbols("-+*/!?<>=%$&._:", "'#"),
  hash: false,
  tokens: {},
};
const SCHEME_LEXICON: Lexicon = {
  ascii: symbols("-+*/!?<>=%$&^~._:", "@#"),
  hash: false,
  // (`#| … |#` and `#;` datum comments too)
  tokens: { comment: TokenKind.Space },
};

/** How a form treats its arguments (a head none names is a call: arguments are code). */
const enum Shape {
  Call,
  /** quote, declare, defclass, struct: data */
  Data,
  /** syntax-rules and other macros' patterns and templates: nothing known */
  Opaque,
  /** the first argument is data (`the`, `block`), the rest code */
  Skip1,
  /** the first argument is code, the rest data (`check-type`) */
  Code1,
  /** the first argument is a list of expressions, no call (`print-unreadable-object`) */
  Exprs1,
  /** `defvar x …`, `(def x …)`: a global's name, then code */
  Global,
  /** after Prism's `defun`, `lambda`, `defvar` tokens (their names are inside): code */
  Body,
  /** name, lambda list, body (Common Lisp without Prism's `defun` token) */
  Defun,
  Defmacro,
  /** name, qualifiers, a specialized lambda list, body */
  Defmethod,
  /** name, lambda list, options (data) */
  Defgeneric,
  /** a lambda list (or a rest symbol), body */
  Lambda,
  /** bindings visible in the body (Scheme's named `let` too) */
  Let,
  /** bindings visible from the next on */
  LetStar,
  /** bindings visible in all of them */
  Letrec,
  /** function bindings `((f (x) …) …)`, body */
  Flet,
  /** `((var init step) …)`, a clause, body */
  Do,
  /** clauses: code, no call at their head */
  Cond,
  /** a key, clauses whose first element is data */
  Case,
  /** clauses `(type handler)` (`handler-bind`) */
  HandlerBind,
  /** an expression, clauses `(type (var) body…)` */
  HandlerCase,
  /** `(var init…)`, body (`dolist`, `with-open-file`) */
  Spec,
  /** names, an expression, body (`multiple-value-bind`, `destructuring-bind`) */
  BindList,
  Loop,
  /** Scheme's `define` */
  Define,
  DefineValues,
  CaseLambda,
  Receive,
  Guard,
  /** Racket's `for` clauses (`For`: visible in the body; `ForStar`: from the next clause on) */
  For,
  ForStar,
  ForFold,
  Match,
  MatchLambda,
  MatchLet,
  MatchDefine,
  /** Clojure: `defn`, `defmacro` */
  Defn,
  Fn,
  /** `let`, `loop`, `for`, … `[pattern value …]` */
  LetVec,
  Letfn,
  Defmulti,
  CljDefmethod,
  Defprotocol,
  Defrecord,
  /** `reify`, `extend-type`, `proxy`: lists are methods */
  Methods,
  Catch,
  CljCase,
}

/** What a frame (an open bracket) is. */
const enum Role {
  /** the stream: forms */
  Root,
  /** `( … )` in code: a head and its arguments */
  Form,
  /** code without a head: Clojure's vectors, maps and sets, a `cond` clause */
  Seq,
  /** quoted */
  Data,
  /** a macro's patterns and templates */
  Opaque,
  /** a lambda list: its names are parameters (`head`: its first is a function's name) */
  Params,
  /** `(var default …)` in a lambda list */
  ParamItem,
  /** `((:key var) default)`: the key's variable */
  KeyVar,
  /** a `defmethod`'s lambda list */
  SpecParams,
  /** `(x class)` in it */
  SpecItem,
  /** names that bind (a let's, a destructuring's), or Clojure's parameters (`param`) */
  Pattern,
  /** Clojure's `{:keys [a] :as m}` */
  MapPattern,
  /** `((x init) y …)` */
  Bindings,
  /** `(x init …)` */
  Binding,
  /** `((f (x) body…) …)` */
  FnBindings,
  FnBinding,
  /** a clause whose first elements (`skip`) are data */
  Clause,
  /** `(type (var) body…)` */
  HClause,
  /** `handler-bind`'s clauses */
  ClauseList,
  /** `(var init …)` */
  Spec,
  /** a `case-lambda` clause, a Clojure arity `([params] body…)` */
  Arity,
  /** Racket's `for` clauses */
  ForClauses,
  /** `[pattern body…]` */
  MatchClause,
  /** Clojure's `[pattern value …]` */
  LetVec,
  /** Clojure: `(name [params] body…)` in `reify`, `defrecord`, `letfn` */
  Method,
  /** Clojure: a protocol's `(name [params]… "doc")` */
  Sig,
  /** `(guard (e clause…) body)`'s head */
  GuardSpec,
}

interface Frame {
  role: Role;
  shape: Shape;
  /** Elements seen (a form's head is element 0). */
  n: number;
  /** Where its scope starts (unwound at its end; -1: none, its names last to a frame's that has one). */
  mark: number;
  /** In a quasiquote's template: `,x` / `~x` are code. */
  quasi: boolean;
  /** Free per role (Defn's state, Params' `&optional` seen, MapPattern's next value, …). */
  flag: number;
  /** Pattern: its names are parameters (else they hide). */
  param: boolean;
  /** Pattern: the frame whose `pending` collects its names (null: they hide at once). */
  sink: Frame | null;
  /** Names that hide from this frame's end on (or, LetVec, from its next pattern on). */
  pending: string[] | null;
  /** Names that hide after this form, in the code after it (an internal `define`'s). */
  after: string[] | null;
  /** How many of its first elements are data (Clause). */
  skip: number;
  /** Data in a pattern (Racket's `` `(a ,x) ``): its unquoted names bind. */
  pat: boolean;
  /** No parameter's uses in it (`do`'s bindings: their steps see variables declared after them). */
  blind: boolean;
}

interface Dialect {
  forms: Map<string, Shape>;
  cl: boolean;
  clojure: boolean;
}

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

function frame(role: Role, mark: number, quasi: boolean): Frame {
  return {
    role,
    shape: Shape.Call,
    n: 0,
    mark,
    quasi,
    flag: 0,
    param: false,
    sink: null,
    pending: null,
    after: null,
    skip: 0,
    pat: false,
    blind: false,
  };
}

// ---- characters

const isSpaceCode = (c: number): boolean =>
  c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c || c === 0xa0;

/** A character that ends a symbol (a bracket, a quote, a string's, a space). */
function delimiter(c: number, clojure: boolean): boolean {
  if (isSpaceCode(c)) return true;
  switch (c) {
    case 0x28: // (
    case 0x29:
    case 0x5b:
    case 0x5d:
    case 0x7b:
    case 0x7d:
    case 0x22: // "
    case 0x27: // '
    case 0x60: // `
    case 0x2c: // ,
    case 0x3b: // ;
    case 0x23: // #
    case 0x5c: // \
    case 0x7c: // |
      return true;
    case 0x5e: // ^ @ ~: Clojure's reader macros
    case 0x40:
    case 0x7e:
      return clojure;
    default:
      return false;
  }
}

/** The last character of a host item (-1: none). */
function lastChar(item: string | Token | undefined): number {
  if (item === undefined) return -1;
  let content = typeof item === "string" ? item : item.content;
  while (typeof content !== "string") {
    if (!content.length) return -1;
    const x = content[content.length - 1]!;
    content = typeof x === "string" ? x : x.content;
  }
  return content.length ? content.charCodeAt(content.length - 1) : -1;
}

/** The first character of a host item (-1: none). */
function firstChar(item: string | Token | undefined): number {
  if (item === undefined) return -1;
  let content = typeof item === "string" ? item : item.content;
  while (typeof content !== "string") {
    if (!content.length) return -1;
    const x = content[0]!;
    content = typeof x === "string" ? x : x.content;
  }
  return content.length ? content.charCodeAt(0) : -1;
}

/**
 * Whether a name is one a lambda list or a binding can have: not a lambda-list keyword (`&key`,
 * Clojure's `&`), a keyword (`:k`, Racket's `#:k`), a number (`1+`, `-1`), `.`, `...` or `_`.
 */
function nameLike(s: string): boolean {
  const c = s.charCodeAt(0);
  if (c === 0x26 || c === 0x3a || c === 0x23 || (c >= 0x30 && c <= 0x39)) return false; // & : # digit
  if ((c === 0x2d || c === 0x2b || c === 0x2e) && s.length > 1) {
    const d = s.charCodeAt(1);
    if (d >= 0x30 && d <= 0x39) return false; // -1, +2, .5
  }
  if (s === "_" || s === "%") return false;
  for (let k = 0; k < s.length; k++) if (s.charCodeAt(k) !== 0x2e) return true;
  return false; // ., ...
}

/** A number (`1`, `-2.5`, `1/2`, `1e3`): not a head's name (`1+` is). */
function numberLike(s: string): boolean {
  let k = 0;
  const c = s.charCodeAt(0);
  if ((c === 0x2d || c === 0x2b) && s.length > 1) k = 1;
  let digits = false;
  for (; k < s.length; k++) {
    const d = s.charCodeAt(k);
    if (d >= 0x30 && d <= 0x39) digits = true;
    else if (d !== 0x2e && d !== 0x2f && d !== 0x65 && d !== 0x45) return false; // . / e E
  }
  return digits;
}

/**
 * A Clojure class name: capitalised (`String`), or `a.b.C` (no namespace's `/`): `s` from `from`
 * to `to`.
 */
function typeLike(s: string, from: number, to: number): boolean {
  let dot = from - 1;
  for (let k = from; k < to; k++) {
    const c = s.charCodeAt(k);
    if (c === 0x2f) return false; // /
    if (c === 0x2e && k < to - 1) dot = k;
  }
  const c = s.charCodeAt(dot + 1);
  return c >= 0x41 && c <= 0x5a;
}

/** Common Lisp's loop words that bind the next element. */
const LOOP_BINDS = new Set(["for", "as", "with", "and", "into", "named", "using"]);
/** Common Lisp's other loop words: never a parameter's use. */
const LOOP_WORDS = new Set(
  (
    "in on from to below above downto upto by across being the each of hash-key hash-keys " +
    "hash-value hash-values symbol symbols present-symbol present-symbols external-symbol " +
    "external-symbols collect collecting append appending nconc nconcing sum summing count " +
    "counting maximize maximizing minimize minimizing do doing while until repeat always never " +
    "thereis when if unless else end return finally initially then it = downfrom upfrom"
  ).split(" "),
);

/** Token types whose text is a symbol (a head's, a binding's name). */
function symbolToken(type: string): boolean {
  switch (type) {
    case "car":
    case "function":
    case "keyword":
    case "builtin":
    case "operator":
    case "declare":
    case "interactive":
    case "boolean":
      return true;
    default:
      return false;
  }
}

/** What prefix (a reader macro) the next element has. */
const enum Prefix {
  None,
  Quote,
  Quasi,
  Unquote,
  /** `#` */
  Hash,
  /** Common Lisp's `#'(lambda …)`: code */
  FnQuote,
  /** `#\x`, `\x`: a character */
  Char,
  /** Clojure's `^meta`: not an element of the list */
  Meta,
  /** Clojure's `#_form`: not an element */
  Discard,
  /** `#+(or a b)`'s feature expression: not an element */
  Feature,
  /** Clojure's `#?(…)`: code without a head */
  ReaderCond,
  /** Clojure's `@x` */
  Deref,
}

function classifier(d: Dialect) {
  const forms = d.forms;
  const cl = d.cl;
  const clojure = d.clojure;

  // (`partner`: Clojure's brackets are all single punctuation tokens, paired by the engine)
  return (units: Unit[], partner: Int32Array, host: TokenStream): void => {
    scope.clear();
    const n = units.length;
    const stack: Frame[] = [frame(Role.Root, -1, false)];
    let opaque = 0;
    let prefix = Prefix.None;

    /** Whether unit `i` continues the symbol before it (no space between: `pkg:name`). */
    const attached = (i: number): boolean => {
      const u = units[i];
      if (u === undefined || i === 0 || u.kind === OTHER) return false;
      if (u.kind === TOKEN && u.type === "punctuation") return false;
      if (u.kind === TOKEN && (u.type === "string" || u.type === "comment")) return false;
      let c: number;
      if (u.kind === ID && u.offset > 0) c = (host[u.at] as string).charCodeAt(u.offset - 1);
      else {
        const before = host[u.at - 1];
        if (before === undefined || (typeof before !== "string" && before.type === "punctuation"))
          return false;
        c = lastChar(before);
      }
      if (c < 0 || delimiter(c, clojure)) return false;
      // (a token that starts with a delimiter is no piece of the symbol before: `x'y`, `a"s"`)
      if (u.kind === TOKEN) {
        const f = firstChar(host[u.at]);
        if (f < 0 || (delimiter(f, clojure) && f !== 0x23)) return false;
      }
      return true;
    };

    /** The name of a single-unit element at `i` (undefined: no name, or more than one unit). */
    const nameAt = (i: number): string | undefined => {
      const u = units[i]!;
      if (u.flag || attached(i + 1)) return undefined;
      if (u.kind === ID) return identifier(u, host);
      if (u.kind === TOKEN && symbolToken(u.type) && u.text) return u.text;
      return undefined;
    };

    const hide = (name: string): void => {
      if (scope.size > 0 && scope.get(name) !== undefined) scope.bind(name, false, 0);
    };
    const flush = (names: string[] | null): void => {
      if (names !== null) for (const name of names) hide(name);
    };
    /** A name that binds in a pattern: hides at once, or when its sink's names do. */
    const binds = (f: Frame, name: string): void => {
      if (!nameLike(name)) return;
      if (f.param) scope.bind(name, true, 0);
      else if (f.sink === null) hide(name);
      else (f.sink.pending ??= []).push(name);
    };
    const parameter = (u: Unit, i: number): void => {
      const name = nameAt(i);
      if (name === undefined || !nameLike(name)) return;
      scope.bind(name, true, 0);
      if (u.kind === ID) u.cls = "parameter";
      else if (u.type === "car" || u.type === "lambda-parameter") u.cls = "parameter";
    };
    /** A parameter's use (a name in code). */
    const use = (u: Unit, i: number): void => {
      if (u.flag) return;
      if (u.kind === ID) {
        if (opaque === 0 && scope.size > 0 && !attached(i + 1)) {
          const b = scope.lookup(u, host);
          if (b !== undefined) {
            if (b.param) u.cls = "parameter";
            return;
          }
        }
        if (clojure && typeLike(host[u.at] as string, u.offset, u.end) && !attached(i + 1))
          u.cls = "class-name";
      } else if (u.kind === TOKEN && u.type === "car" && opaque === 0 && scope.size > 0) {
        // (Common Lisp: a clause's `(x …)`, which Prism took for a head)
        const b = scope.get(u.text);
        if (b !== undefined && b.param && !attached(i + 1)) u.cls = "parameter";
      }
    };
    /** The parameters in Prism's `defun` and `lambda` tokens' lambda lists (and Scheme's). */
    const tokenParameters = (t: Token): void => {
      const content = t.content;
      if (typeof content === "string") return;
      for (let k = 0; k < content.length; k++) {
        const x = content[k]!;
        if (typeof x === "string") continue;
        if (x.type === "argument") {
          if (typeof x.content === "string" && nameLike(x.content)) scope.bind(x.content, true, 0);
        } else if (x.type === "varform") {
          // `(b 1)`: its first name (Prism's `car`, uncoloured) is the parameter
          const inner = x.content;
          if (typeof inner === "string") continue;
          for (let j = 0; j < inner.length; j++) {
            const y = inner[j]!;
            if (typeof y === "string" || y.type === "punctuation") continue;
            if (y.type === "car" && typeof y.content === "string" && nameLike(y.content)) {
              // (its default sees the parameters before it)
              defaults(inner, j + 1);
              scope.bind(y.content, true, 0);
              inner[j] = new RefinedToken("parameter", [y], undefined, " ".repeat(y.length));
            }
            break;
          }
        } else if (x.type !== "keyword" && x.type !== "function") tokenParameters(x);
      }
    };
    /**
     * A default's code in Prism's `varform` (`(len (length list))`), from item `from` on: its
     * calls (Prism's `car`) and the parameters' uses in its plain text. Quoted lists are left
     * alone. In place, as `nameAll` does.
     */
    const defaults = (inner: TokenStream, from: number): void => {
      let depth = 0;
      let quoted = -1;
      const out: TokenStream = [];
      let changed = false;
      for (let j = 0; j < inner.length; j++) {
        const y = inner[j]!;
        if (j < from) {
          out.push(y);
          continue;
        }
        if (typeof y === "string") {
          if (quoted < 0 && scope.size > 0) changed = uses(y, out) || changed;
          else out.push(y);
          continue;
        }
        if (y.type === "punctuation" && typeof y.content === "string") {
          const t = y.content;
          if (t.endsWith("(")) {
            depth++;
            if (quoted < 0 && (t === "'(" || t === "`(")) quoted = depth;
          } else if (t === ")") {
            if (depth === quoted) quoted = -1;
            depth--;
          }
        } else if (y.type === "car" && quoted < 0 && typeof y.content === "string") {
          out.push(new RefinedToken("function", [y], undefined, " ".repeat(y.length)));
          changed = true;
          continue;
        }
        out.push(y);
      }
      if (!changed) return;
      inner.length = 0;
      for (const y of out) inner.push(y);
    };
    /** The parameters' uses in a plain text of Prism's (pushed to `out`); whether there are any. */
    const uses = (text: string, out: TokenStream): boolean => {
      const ascii = LISP_LEXICON.ascii;
      let from = 0;
      let k = 0;
      let found = false;
      while (k < text.length) {
        const c = text.charCodeAt(k);
        if (c >= 0x80 || (ascii[c]! & 1) === 0) {
          k++;
          continue;
        }
        const start = k;
        while (k < text.length) {
          const d = text.charCodeAt(k);
          if (d < 0x80 && (ascii[d]! & 2) !== 0) k++;
          else break;
        }
        // (`'x`, `#'x`, `:x`, `#\x`: no use)
        const before = start > 0 ? text.charCodeAt(start - 1) : 0x20;
        if (before !== 0x20 && before !== 0x09 && before !== 0x0a && before !== 0x0d) continue;
        if (k < text.length && !isSpaceCode(text.charCodeAt(k))) continue;
        const name = text.slice(start, k);
        const b = scope.get(name);
        if (b === undefined || !b.param) continue;
        if (start > from) out.push(text.slice(from, start));
        out.push(new RefinedToken("parameter", name, undefined, name));
        from = k;
        found = true;
      }
      if (!found) out.push(text);
      else if (from < text.length) out.push(text.slice(from));
      return found;
    };
    /** Scheme's `lambda-parameter` token (`(lambda (a b) …)`: "a b"): its names. */
    const lambdaParameters = (u: Unit, i: number): void => {
      const text = u.text;
      let plain = text.length > 0;
      for (let k = 0; k < text.length; k++) {
        const c = text.charCodeAt(k);
        if (c === 0x3b || c === 0x7c || c === 0x22) return; // ; | "
      }
      let k = 0;
      while (k < text.length) {
        while (k < text.length && isSpaceCode(text.charCodeAt(k))) k++;
        const start = k;
        while (k < text.length && !isSpaceCode(text.charCodeAt(k))) k++;
        if (k > start) {
          const name = text.slice(start, k);
          if (nameLike(name)) scope.bind(name, true, 0);
          else if (name !== ".") plain = false; // (`(a . rest)`: its `.` takes the colour too)
        }
      }
      if (plain && uncoloured(host[u.at] as Token) && !attached(i + 1)) u.cls = "parameter";
    };

    const push = (role: Role, mark: boolean, quasi: boolean): Frame => {
      const f = frame(role, mark ? scope.mark : -1, quasi);
      if (role === Role.Opaque) opaque++;
      stack.push(f);
      return f;
    };
    const pop = (): void => {
      const f = stack.pop()!;
      if (f.role === Role.Opaque || f.blind) opaque--;
      if (f.mark >= 0) scope.unwind(f.mark);
      flush(f.pending);
      flush(f.after);
    };

    /** A form's head: its shape (and a call's colour). */
    const head = (f: Frame, u: Unit, i: number): void => {
      if (u.kind === TOKEN) {
        const t = u.type;
        if (t === "defun" || t === "lambda") {
          tokenParameters(host[u.at] as Token);
          f.shape = Shape.Body;
          return;
        }
        if (t === "defvar") {
          f.shape = Shape.Body;
          return;
        }
        if (t === "declare") {
          f.shape = Shape.Data;
          return;
        }
      }
      let name = nameAt(i);
      if (name === undefined && cl && u.kind !== OTHER) {
        // `(pkg:name …)`: Prism's `car` and `lisp-property`
        const next = units[i + 1];
        if (
          next !== undefined &&
          next.kind === TOKEN &&
          next.type === "lisp-property" &&
          attached(i + 1) &&
          !attached(i + 2)
        )
          name = next.text.slice(1);
        if (name !== undefined) {
          f.shape = forms.get(name.toLowerCase()) ?? Shape.Call;
          return;
        }
      }
      if (name === undefined) return;
      let shape = forms.get(name);
      if (shape === undefined && cl) {
        const lower = name.toLowerCase();
        if (lower !== name) shape = forms.get(lower);
        if (shape === undefined) shape = guess(lower);
      }
      if (shape === undefined && clojure) {
        // (`clojure.core/let`, `core/defn`: a core form)
        const slash = name.indexOf("/");
        if (slash > 0 && slash < name.length - 1) shape = forms.get(name.slice(slash + 1));
        shape ??= guessClojure(name);
      }
      f.shape = shape ?? Shape.Call;
      if (u.kind === ID) {
        if (!numberLike(name)) u.cls = "function";
      } else if (u.type === "car" && cl) u.cls = "function";
    };

    /** An element of frame `f` at unit `i` (an opener, a name, a token). */
    const element = (f: Frame, u: Unit, i: number, open: boolean): void => {
      const k = f.n;
      switch (f.role) {
        case Role.Root:
          return code(f, u, i, open);
        case Role.Data:
          if (open) push(Role.Data, false, f.quasi);
          return;
        case Role.Opaque:
          if (open) push(Role.Opaque, false, false);
          return;
        case Role.Seq:
          // (`letfn`'s vector: its lists are functions; `#?@(:cljs [(m [this] …)])` in `deftype`)
          if (f.flag === 1 && open) {
            if (u.text === "(") push(Role.Method, true, false);
            else push(Role.Seq, false, false).flag = 1;
            return;
          }
          return code(f, u, i, open);
        case Role.Form:
          if (k === 0) {
            if (open) code(f, u, i, open);
            else head(f, u, i);
            return;
          }
          return argument(f, u, i, open, k - 1);
        case Role.Params:
          if (k === 0 && f.flag === 2) {
            // `(define (f a) …)`: the function's name (or a curried head's list)
            if (open) {
              const g = push(Role.Params, false, false);
              g.flag = 2;
            } else if (u.kind === ID) {
              const name = nameAt(i);
              if (name !== undefined && nameLike(name)) u.cls = "function";
            }
            return;
          }
          if (open) {
            if (u.text === "{" && clojure) {
              const g = push(Role.MapPattern, false, false);
              g.param = true;
            } else if (cl && f.shape === Shape.Defmacro && f.flag === 0) {
              const g = push(Role.Params, false, false);
              g.shape = Shape.Defmacro;
            } else push(Role.ParamItem, false, false);
            return;
          }
          if (u.kind === ID || u.kind === TOKEN) {
            if (u.type === "lambda-parameter") return lambdaParameters(u, i);
            const name = nameAt(i);
            if (name === undefined) return;
            if (
              name.charCodeAt(0) === 0x26 &&
              name !== "&rest" &&
              name !== "&body" &&
              name !== "&whole"
            )
              f.flag = 1; // &optional, &key, &aux
            if (u.kind === ID || u.type === "car" || u.type === "function" || u.type === "builtin")
              parameter(u, i);
          }
          return;
        case Role.ParamItem:
          if (k === 0) {
            if (open) push(Role.KeyVar, false, false);
            else parameter(u, i);
            return;
          }
          if (k === 2 && cl && !open && u.kind === ID) return parameter(u, i); // supplied-p
          return code(f, u, i, open);
        case Role.KeyVar:
          if (k === 1 && !open) parameter(u, i);
          else if (open) push(Role.Data, false, false);
          return;
        case Role.SpecParams:
          if (open) {
            if (f.flag === 0) push(Role.SpecItem, false, false);
            else push(Role.ParamItem, false, false);
            return;
          }
          {
            const name = nameAt(i);
            if (name === undefined) return;
            if (name.charCodeAt(0) === 0x26) f.flag = 1;
            if (u.kind === ID) parameter(u, i);
          }
          return;
        case Role.SpecItem:
          if (k === 0 && !open) parameter(u, i);
          else if (open) push(Role.Data, false, false);
          return;
        case Role.Pattern:
          return pattern(f, u, i, open);
        case Role.MapPattern: {
          // key, value, key, value …: `flag` is what the next value is (0: data, 1: a pattern)
          if (k % 2 === 0) {
            if (u.kind === TOKEN && u.type === "symbol") {
              const t = u.text;
              f.flag =
                t.endsWith("keys") || t.endsWith("strs") || t.endsWith("syms") || t === ":as"
                  ? 1
                  : 0;
              return;
            }
            f.flag = 0;
            return pattern(f, u, i, open);
          }
          if (f.flag === 1) return pattern(f, u, i, open);
          if (open) push(Role.Data, false, false);
          return;
        }
        case Role.Bindings:
          if (open) {
            const g = push(Role.Binding, false, false);
            g.shape = f.shape;
            return;
          }
          if (u.kind === ID || u.kind === TOKEN) {
            const name = nameAt(i);
            if (name !== undefined) bindName(name, f.shape === Shape.Let ? f : null);
          }
          return;
        case Role.Binding: {
          if (k === 0) {
            // the name (a pattern): `Let`'s hide at the bindings' end, `LetStar`'s at this one's
            // end, `Do`'s at its step (its init sees the names around)
            const sink =
              f.shape === Shape.Let || f.shape === Shape.For
                ? stack[stack.length - 2]!
                : f.shape === Shape.LetStar || f.shape === Shape.Do
                  ? f
                  : null;
            if (open) {
              const g = push(Role.Pattern, false, false);
              g.sink = sink;
              return;
            }
            const name = nameAt(i);
            if (name !== undefined) bindName(name, sink);
            return;
          }
          if (k === 2 && f.shape === Shape.Do && !f.blind) {
            // a `do` variable's step sees the variables, those declared after it too
            flush(f.pending);
            f.pending = null;
            f.blind = true;
            opaque++;
          }
          return code(f, u, i, open);
        }
        case Role.FnBindings:
          if (open) push(Role.FnBinding, true, false);
          return;
        case Role.FnBinding:
          if (k === 0) {
            if (open) push(Role.Data, false, false);
            else fnName(u, i);
            return;
          }
          if (k === 1) {
            if (open) {
              const g = push(Role.Params, false, false);
              if (f.shape === Shape.Defmacro) g.shape = Shape.Defmacro;
            }
            return;
          }
          return code(f, u, i, open);
        case Role.Clause:
          if (k < f.skip) {
            if (open) push(Role.Data, false, false);
            return;
          }
          return code(f, u, i, open);
        case Role.ClauseList:
          if (open) {
            const g = push(Role.Clause, false, false);
            g.skip = 1;
          }
          return;
        case Role.HClause:
          if (k === 0) {
            if (open) push(Role.Data, false, false);
            return;
          }
          if (k === 1) {
            if (open) push(Role.Pattern, false, false);
            return;
          }
          return code(f, u, i, open);
        case Role.Spec:
        case Role.GuardSpec:
          if (k === 0) {
            if (open) push(Role.Pattern, false, false);
            else {
              const name = nameAt(i);
              if (name !== undefined) hide(name);
            }
            return;
          }
          if (f.role === Role.GuardSpec && open) {
            push(Role.Clause, false, false);
            return;
          }
          return code(f, u, i, open);
        case Role.Arity:
          if (k === 0) return lambdaList(u, i, open);
          return code(f, u, i, open);
        case Role.ForClauses:
          if (open) {
            const g = push(Role.Binding, false, false);
            g.shape = f.shape;
            return;
          }
          return code(f, u, i, open);
        case Role.MatchClause:
          if (k === 0) {
            if (open) push(Role.Pattern, false, false);
            else {
              const name = nameAt(i);
              if (name !== undefined) hide(name);
            }
            return;
          }
          return code(f, u, i, open);
        case Role.LetVec:
          return letvec(f, u, i, open);
        case Role.Method:
          if (k === 0) {
            if (!open) fnName(u, i);
            else push(Role.Data, false, false);
            return;
          }
          if (k === 1) {
            if (open && u.text === "[") {
              const g = push(Role.Pattern, false, false);
              g.param = true;
              return;
            }
            if (open && u.text === "(") {
              push(Role.Arity, true, false);
              f.flag = 1;
              return;
            }
          }
          if (f.flag === 1) {
            if (open && u.text === "(") push(Role.Arity, true, false);
            else if (open) push(Role.Data, false, false);
            return;
          }
          return code(f, u, i, open);
        case Role.Sig:
          if (k === 0) {
            if (!open) fnName(u, i);
            return;
          }
          if (open && u.text === "[") {
            const g = push(Role.Pattern, false, false);
            g.param = true;
          } else if (open) push(Role.Data, false, false);
          return;
        default:
      }
    };

    const bindName = (name: string, sink: Frame | null): void => {
      if (!nameLike(name)) return;
      if (sink === null) hide(name);
      else (sink.pending ??= []).push(name);
    };

    /** A function's name (a `defun`'s, `flet`'s, `defn`'s). */
    const fnName = (u: Unit, i: number): void => {
      if (u.flag || attached(i + 1)) return;
      if (u.kind === ID) {
        if (!numberLike(identifier(u, host))) u.cls = "function";
      } else if (u.kind === TOKEN && u.type === "car") u.cls = "function";
    };

    /** A lambda list where one may be (`(x y)`, Scheme's `args`, Clojure's `[x y]`). */
    const lambdaList = (u: Unit, i: number, open: boolean): void => {
      if (open) {
        if (clojure) {
          if (u.text === "[") {
            const g = push(Role.Pattern, false, false);
            g.param = true;
          } else push(Role.Data, false, false);
          return;
        }
        push(Role.Params, false, false);
        return;
      }
      if (u.kind === TOKEN && u.type === "lambda-parameter") return lambdaParameters(u, i);
      if (u.kind === ID) parameter(u, i);
    };

    /** An element in code: a form, a parameter's use, Clojure's class name. */
    const code = (_f: Frame, u: Unit, i: number, open: boolean): void => {
      if (open) {
        const t = u.text;
        if (t === "(" || (t === "[" && !clojure)) push(Role.Form, true, false);
        else push(Role.Seq, false, false);
        return;
      }
      use(u, i);
    };

    /** An element of a binding pattern. */
    const pattern = (f: Frame, u: Unit, i: number, open: boolean): void => {
      if (open) {
        const g = push(clojure && u.text === "{" ? Role.MapPattern : Role.Pattern, false, false);
        g.param = f.param;
        g.sink = f.sink;
        return;
      }
      const name = nameAt(i);
      if (name === undefined || !nameLike(name)) return;
      if (f.param && u.kind === ID) {
        parameter(u, i);
        return;
      }
      binds(f, name);
    };

    /** Clojure's binding vector: `pattern value` pairs, `:let [...]`, `:when x`. */
    const letvec = (f: Frame, u: Unit, i: number, open: boolean): void => {
      const k = f.n;
      if (k % 2 === 0) {
        // (the pair before's names hide from here on)
        flush(f.pending);
        f.pending = null;
        if (u.kind === TOKEN && u.type === "symbol") {
          f.flag = u.text === ":let" ? 2 : 1;
          return;
        }
        f.flag = 0;
        if (open) {
          const g = push(u.text === "{" ? Role.MapPattern : Role.Pattern, false, false);
          g.sink = f;
          return;
        }
        const name = nameAt(i);
        if (name !== undefined && nameLike(name)) (f.pending ??= []).push(name);
        return;
      }
      if (f.flag === 2 && open && u.text === "[") {
        push(Role.LetVec, false, false);
        return;
      }
      code(f, u, i, open);
    };

    /** Argument `a` of a form (its head's shape decides). */
    const argument = (f: Frame, u: Unit, i: number, open: boolean, a: number): void => {
      switch (f.shape) {
        case Shape.Call:
        case Shape.Body:
        case Shape.Cond:
          if (f.shape === Shape.Cond && open) {
            push(Role.Clause, false, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.Data:
          if (open) push(Role.Data, false, false);
          return;
        case Shape.Opaque:
          if (open) push(Role.Opaque, false, false);
          return;
        case Shape.Skip1:
          if (a === 0) {
            if (open) push(Role.Data, false, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.Code1:
          if (a === 0) return code(f, u, i, open);
          if (open) push(Role.Data, false, false);
          return;
        case Shape.Exprs1:
          if (a === 0 && open) {
            push(Role.Clause, false, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.Global:
          if (a === 0) {
            if (open) code(f, u, i, open);
            return;
          }
          return code(f, u, i, open);
        case Shape.Defun:
        case Shape.Defmacro:
          if (a === 0) {
            if (open) push(Role.Data, false, false);
            else fnName(u, i);
            return;
          }
          if (a === 1) {
            if (open) {
              const g = push(Role.Params, false, false);
              g.shape = f.shape;
            }
            return;
          }
          return code(f, u, i, open);
        case Shape.Defmethod:
          if (a === 0) {
            if (open) push(Role.Data, false, false);
            else fnName(u, i);
            return;
          }
          if (f.flag === 0) {
            // qualifiers (`:before`), then the lambda list
            if (open) {
              push(Role.SpecParams, false, false);
              f.flag = 1;
            }
            return;
          }
          return code(f, u, i, open);
        case Shape.Defgeneric:
          if (a === 0) {
            if (!open) fnName(u, i);
            else push(Role.Data, false, false);
            return;
          }
          if (a === 1 && open) {
            push(Role.Params, false, false);
            return;
          }
          if (open) push(Role.Data, false, false);
          return;
        case Shape.Lambda:
          if (a === 0) return lambdaList(u, i, open);
          return code(f, u, i, open);
        case Shape.Let:
        case Shape.LetStar:
        case Shape.Letrec:
          if (a === 0 && !open && !cl) {
            // Scheme's named `let`: a local procedure
            const name = nameAt(i);
            if (name !== undefined) hide(name);
            f.flag = 1;
            return;
          }
          if (a === f.flag) {
            if (open) {
              const g = push(Role.Bindings, false, false);
              g.shape = f.shape;
            }
            return;
          }
          return code(f, u, i, open);
        case Shape.Flet:
          if (a === 0) {
            if (open) push(Role.FnBindings, false, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.Do:
          if (a === 0) {
            if (open) {
              const g = push(Role.Bindings, false, false);
              g.shape = Shape.Do;
            }
            return;
          }
          if (a === 1 && open) {
            push(Role.Clause, false, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.Case:
          if (a === 0) return code(f, u, i, open);
          if (open) {
            const g = push(Role.Clause, false, false);
            g.skip = 1;
            return;
          }
          return code(f, u, i, open);
        case Shape.HandlerBind:
          if (a === 0) {
            if (open) push(Role.ClauseList, false, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.HandlerCase:
          if (a === 0) return code(f, u, i, open);
          if (open) {
            push(Role.HClause, true, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.Spec:
          if (a === 0) {
            if (open) push(Role.Spec, false, false);
            else code(f, u, i, open);
            return;
          }
          return code(f, u, i, open);
        case Shape.BindList:
        case Shape.Receive:
          if (a === 0) {
            if (open) {
              const g = push(Role.Pattern, false, false);
              g.sink = f;
            } else {
              const name = nameAt(i);
              if (name !== undefined) bindName(name, f);
            }
            return;
          }
          if (a === 2) {
            // (the names hide in the body, not in the expression)
            flush(f.pending);
            f.pending = null;
          }
          return code(f, u, i, open);
        case Shape.Loop:
          return loop(f, u, i, open);
        case Shape.Define:
          if (a === 0) {
            if (open) {
              const g = push(Role.Params, false, false);
              g.flag = 2;
            } else {
              const name = nameAt(i);
              if (name !== undefined && nameLike(name)) (f.after ??= []).push(name);
            }
            return;
          }
          return code(f, u, i, open);
        case Shape.DefineValues:
        case Shape.MatchDefine:
          if (a === 0) {
            if (open) {
              const g = push(Role.Pattern, false, false);
              g.sink = f;
              f.flag = 1;
            }
            return;
          }
          if (f.flag === 1) {
            // (a define's names hide after it)
            f.after = f.pending;
            f.pending = null;
            f.flag = 0;
          }
          return code(f, u, i, open);
        case Shape.CaseLambda:
          if (open) {
            push(Role.Arity, true, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.Guard:
          if (a === 0) {
            if (open) push(Role.GuardSpec, true, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.For:
        case Shape.ForStar:
          if (a === 0) {
            if (open) {
              const g = push(Role.ForClauses, false, false);
              g.shape = f.shape === Shape.For ? Shape.For : Shape.Letrec;
            }
            return;
          }
          return code(f, u, i, open);
        case Shape.ForFold:
          if (a === 0) {
            if (open) {
              const g = push(Role.Bindings, false, false);
              g.shape = Shape.Let;
            }
            return;
          }
          if (a === 1) {
            if (open) {
              const g = push(Role.ForClauses, false, false);
              g.shape = Shape.Letrec;
            }
            return;
          }
          return code(f, u, i, open);
        case Shape.Match:
          if (a === 0) return code(f, u, i, open);
          if (open) {
            push(Role.MatchClause, true, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.MatchLambda:
          if (open) {
            push(Role.MatchClause, true, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.MatchLet:
          if (a === 0) {
            if (open) {
              const g = push(Role.Bindings, false, false);
              g.shape = Shape.Let;
            }
            return;
          }
          return code(f, u, i, open);
        case Shape.Defn:
        case Shape.Fn:
        case Shape.CljDefmethod:
          return defn(f, u, i, open);
        case Shape.LetVec:
          if (a === 0 && open && u.text === "[") {
            push(Role.LetVec, false, false);
            return;
          }
          return code(f, u, i, open);
        case Shape.Letfn:
          if (a === 0 && open && u.text === "[") {
            const g = push(Role.Seq, false, false);
            g.flag = 1; // its lists are methods
            return;
          }
          return code(f, u, i, open);
        case Shape.Defmulti:
          if (a === 0 && !open) return fnName(u, i);
          return code(f, u, i, open);
        case Shape.Defprotocol:
          if (a === 0 && !open) {
            if (u.kind === ID && !u.flag && !attached(i + 1)) u.cls = "class-name";
            return;
          }
          if (open) {
            if (u.text === "(") push(Role.Sig, true, false);
            else push(Role.Data, false, false);
          }
          return;
        case Shape.Defrecord:
          if (a === 0 && !open) {
            if (u.kind === ID && !u.flag && !attached(i + 1)) u.cls = "class-name";
            return;
          }
          if (a === 1 && open && u.text === "[") {
            push(Role.Pattern, false, false);
            return;
          }
          return methods(f, u, i, open);
        case Shape.Methods:
          return methods(f, u, i, open);
        case Shape.Catch:
          if (a === 1 && !open) {
            const name = nameAt(i);
            if (name !== undefined) hide(name);
            return;
          }
          return code(f, u, i, open);
        case Shape.CljCase:
          if (a > 0 && a % 2 === 1) {
            // a test's constants: data, but for the default (the last: a closer after it)
            const end = open ? partner[i]! : i;
            const after = end >= 0 ? units[end + 1] : undefined;
            if (!(
              after !== undefined &&
              after.kind === TOKEN &&
              after.type === "punctuation" &&
              after.text === ")"
            )) {
              if (open) push(Role.Data, false, false);
              return;
            }
          }
          return code(f, u, i, open);
        default:
          return code(f, u, i, open);
      }
    };

    /** Clojure's `defn name doc? attrs? [params] body` / `([params] body)+` (`fn`: no name). */
    const defn = (f: Frame, u: Unit, i: number, open: boolean): void => {
      // flag: 0 before the name, 1 before the parameters, 2 the body, 3 arities
      if (f.flag === 0) {
        f.flag = 1;
        if (f.shape === Shape.CljDefmethod || f.shape === Shape.Defn) {
          if (!open) {
            fnName(u, i);
            if (f.shape === Shape.CljDefmethod) f.flag = 4;
            return;
          }
        } else if (!open && u.kind === ID) {
          // `(fn self [x] …)`: a local name
          const name = nameAt(i);
          if (name !== undefined) hide(name);
          return;
        }
      }
      if (f.flag === 4) {
        // a `defmethod`'s dispatch value
        f.flag = 1;
        return code(f, u, i, open);
      }
      if (f.flag === 1) {
        if (open && u.text === "[") {
          const g = push(Role.Pattern, false, false);
          g.param = true;
          f.flag = 2;
          return;
        }
        if (open && u.text === "(") {
          push(Role.Arity, true, false);
          f.flag = 3;
          return;
        }
        if (open) push(Role.Data, false, false);
        return;
      }
      if (f.flag === 3) {
        if (open && u.text === "(") push(Role.Arity, true, false);
        else if (open) push(Role.Data, false, false);
        return;
      }
      return code(f, u, i, open);
    };

    /** Clojure: `(name [params] body…)` method bodies among a form's arguments. */
    const methods = (f: Frame, u: Unit, i: number, open: boolean): void => {
      if (open && u.text === "(") {
        push(Role.Method, true, false);
        return;
      }
      code(f, u, i, open);
    };

    /** Common Lisp's `loop`: `for x in …`, `with y = …` bind the next element. */
    const loop = (f: Frame, u: Unit, i: number, open: boolean): void => {
      if (f.flag === 1) {
        f.flag = 0;
        if (open) {
          push(Role.Pattern, false, false);
          return;
        }
        const name = nameAt(i);
        if (name !== undefined) hide(name);
        return;
      }
      if (!open) {
        let word: string | undefined;
        if (u.kind === ID) word = nameAt(i);
        else if (u.kind === TOKEN && (u.type === "lisp-property" || u.type === "keyword"))
          word = u.type === "lisp-property" ? u.text.slice(1) : u.text;
        if (word !== undefined) {
          const w = word.toLowerCase();
          if (LOOP_BINDS.has(w)) {
            f.flag = 1;
            return;
          }
          if (LOOP_WORDS.has(w)) return;
        }
      }
      code(f, u, i, open);
    };

    /** In Common Lisp's `#| … |#` (Prism's code): 1, 2 after its `|` that may end it. */
    let block = 0;
    for (let i = 0; i < n; i++) {
      const u = units[i]!;
      if (block > 0) {
        if (u.kind === OTHER && u.text === "#" && block === 2) block = 0;
        else block = u.kind === OTHER && u.text === "|" ? 2 : 1;
        continue;
      }
      if (cl && u.kind === OTHER && u.text === "|" && prefix === Prefix.Hash) {
        block = 1;
        prefix = Prefix.None;
        continue;
      }
      if (u.kind !== OTHER && attached(i)) continue;
      const f = stack[stack.length - 1]!;
      if (u.kind === TOKEN && u.type === "punctuation") {
        const t = u.text;
        const c = t.charCodeAt(t.length - 1);
        if (c === 0x29 || c === 0x5d || c === 0x7d) {
          // a closer
          if (prefix === Prefix.Char) {
            prefix = Prefix.None;
            f.n++;
            continue;
          }
          prefix = Prefix.None;
          if (stack.length > 1) pop();
          continue;
        }
        if (c === 0x28 || c === 0x5b || c === 0x7b) {
          // an opener (`'(`, `` `( ``, `,(`: with its prefix)
          if (t.length === 2) {
            const p = t.charCodeAt(0);
            if (p === 0x27) prefix = prefix === Prefix.Hash && cl ? Prefix.FnQuote : Prefix.Quote;
            else if (p === 0x60) prefix = Prefix.Quasi;
            else if (p === 0x2c) prefix = Prefix.Unquote;
          }
          opener(f, u, i);
          continue;
        }
        if (t === "'") {
          prefix = Prefix.Quote;
          continue;
        }
        // (Clojure's `,` is a space; Common Lisp's ` . `)
        continue;
      }
      if (u.kind === OTHER) {
        if (prefix === Prefix.Char) {
          // `#\\`, `#\'`: the character
          prefix = Prefix.None;
          f.n++;
          continue;
        }
        switch (u.text) {
          case "'":
            prefix = prefix === Prefix.Hash && cl ? Prefix.FnQuote : Prefix.Quote;
            break;
          case "`":
            prefix = Prefix.Quasi;
            break;
          case ",":
            prefix = Prefix.Unquote;
            break;
          case "#":
            prefix = Prefix.Hash;
            break;
          case "\\":
            prefix = Prefix.Char;
            break;
          default:
        }
        continue;
      }
      if (u.kind === TOKEN && (u.type === "comment" || u.type === "heading")) {
        if (prefix === Prefix.Char) {
          prefix = Prefix.None;
          f.n++;
          swallowed(u.text);
        }
        continue;
      }
      if (u.kind === TOKEN && u.type === "splice" && u.text === ",@") {
        // (Common Lisp's `,@(…)`)
        prefix = Prefix.Unquote;
        continue;
      }
      if (u.kind === TOKEN && u.type === "operator" && clojure) {
        switch (u.text) {
          case "#":
            prefix = Prefix.Hash;
            continue;
          case "^":
            prefix = Prefix.Meta;
            continue;
          case "`":
            prefix = Prefix.Quasi;
            continue;
          case "~":
            prefix = Prefix.Unquote;
            continue;
          case "@":
            // (`~@`, `#?@`: as `~`, `#?`)
            // (`prefix` as set by `prefixed`, which TypeScript's narrowing doesn't see)
            if ((prefix as Prefix) !== Prefix.Unquote && (prefix as Prefix) !== Prefix.ReaderCond)
              prefix = Prefix.Deref;
            continue;
          default:
        }
      }
      if (u.kind === TOKEN && u.type === "function" && !clojure) {
        // (Scheme's `[`(a ,x)`: Prism's head is the quote)
        const t = u.text;
        if (t === "`" || t === "'" || t === "," || t === ",@") {
          prefix = t === "`" ? Prefix.Quasi : t === "'" ? Prefix.Quote : Prefix.Unquote;
          continue;
        }
      }
      // a name or a token: an element
      const p = prefix;
      prefix = Prefix.None;
      if (p !== Prefix.None && prefixed(f, u, i, p)) continue;
      if (f.role === Role.Data || f.role === Role.Opaque) {
        f.n++;
        continue;
      }
      element(f, u, i, false);
      f.n++;
    }

    /**
     * Prism's comment after `#\;` (`\;` in Clojure), a character: the rest of its line is code
     * Prism took for the comment. Its brackets still open and close lists (data: what they are
     * is unknown).
     */
    function swallowed(text: string): void {
      for (let k = 1; k < text.length; k++) {
        const c = text.charCodeAt(k);
        if (c === 0x28 || c === 0x5b || c === 0x7b) push(Role.Data, false, false);
        else if ((c === 0x29 || c === 0x5d || c === 0x7d) && stack.length > 1) pop();
        else if (c === 0x22 || c === 0x5c || c === 0x3b) return; // a string, a character, a comment
      }
    }

    /** An element after a reader macro; true if it is handled. */
    function prefixed(f: Frame, u: Unit, i: number, p: Prefix): boolean {
      switch (p) {
        case Prefix.Meta:
          // a type hint (not `^:private`): not an element
          if (u.kind === ID && clojure && !attached(i + 1) && nameLike(identifier(u, host)))
            u.cls = "class-name";
          return true;
        case Prefix.Discard:
        case Prefix.Feature:
          return true;
        case Prefix.Hash: {
          const name = u.kind === ID ? identifier(u, host) : "";
          if (clojure && name === "_") {
            prefix = Prefix.Discard;
            return true;
          }
          if (clojure && name.startsWith("?")) {
            prefix = Prefix.ReaderCond;
            return true;
          }
          if (cl && (name.startsWith("+") || name.startsWith("-"))) {
            // `#+sbcl`; `#+(or …)`: the feature expression, not an element
            if (name.length === 1) prefix = Prefix.Feature;
            return true;
          }
          // `#:k`, `#t`, `#inst`: data (an element, no name)
          u.flag = true;
          return false;
        }
        case Prefix.Char:
        case Prefix.Quote:
        case Prefix.Quasi:
          // data: an element, no name
          u.flag = true;
          return false;
        case Prefix.Deref:
          // `(@f x)`: no function's name
          if (f.role === Role.Form && f.n === 0) u.flag = true;
          return false;
        case Prefix.Unquote:
          if (f.quasi && (f.role === Role.Data || f.role === Role.Opaque)) {
            if (f.pat) {
              const name = nameAt(i);
              if (name !== undefined) hide(name);
            } else use(u, i);
            f.n++;
            return true;
          }
          return false;
        default:
          return false;
      }
    }

    /** An opening bracket at unit `i` in frame `f` (its prefix decides first). */
    function opener(f: Frame, u: Unit, i: number): void {
      const p = prefix;
      prefix = Prefix.None;
      const quasi = f.quasi;
      switch (p) {
        case Prefix.Meta:
        case Prefix.Discard:
        case Prefix.Feature:
          // not an element
          push(Role.Data, false, false);
          return;
        case Prefix.Char:
          // `#\(`: a character, no bracket
          f.n++;
          return;
        case Prefix.Quote:
          quoted(f, false);
          f.n++;
          return;
        case Prefix.Quasi:
          quoted(f, true);
          f.n++;
          return;
        case Prefix.Unquote:
          if (quasi && f.role === Role.Data) {
            if (f.pat) push(Role.Pattern, false, false);
            else if (clojure && u.text !== "(") push(Role.Seq, false, false);
            else push(Role.Form, true, false);
            f.n++;
            return;
          }
          break;
        case Prefix.Hash:
          f.n++;
          if (clojure) {
            // `#(…)`: a function; `#{…}`: a set
            if (f.role === Role.Data || f.role === Role.Opaque) push(f.role, false, quasi);
            else if (u.text === "(") push(Role.Form, true, false);
            else push(Role.Seq, false, false);
          } else push(Role.Data, false, false); // a vector
          return;
        case Prefix.ReaderCond:
          f.n++;
          if (f.role === Role.Data || f.role === Role.Opaque) push(f.role, false, quasi);
          else {
            // (in `deftype`, `reify`: `#?(:clj (m [this] …))`'s lists are methods)
            const g = push(Role.Seq, false, false);
            if (f.role === Role.Form && (f.shape === Shape.Methods || f.shape === Shape.Defrecord))
              g.flag = 1;
          }
          return;
        case Prefix.FnQuote:
          f.n++;
          if (f.role === Role.Data || f.role === Role.Opaque) push(f.role, false, quasi);
          else push(Role.Form, true, false);
          return;
        default:
      }
      if (f.role === Role.Data) {
        quoted(f, quasi);
        f.n++;
        return;
      }
      if (f.role === Role.Opaque) {
        push(f.role, false, quasi);
        f.n++;
        return;
      }
      element(f, u, i, true);
      f.n++;
    }

    /** Quoted data in frame `f` (in a pattern, its unquotes bind). */
    function quoted(f: Frame, quasi: boolean): void {
      const pat =
        f.pat ||
        f.role === Role.Pattern ||
        f.role === Role.MapPattern ||
        (f.role === Role.MatchClause && f.n === 0);
      push(Role.Data, false, quasi).pat = pat;
    }
  };
}

/** Common Lisp's macros by name: `with-…` take a spec, `def…` are data, `…-let` bind. */
function guess(name: string): Shape | undefined {
  if (name.startsWith("with-")) return Shape.Spec;
  if (name.startsWith("do-")) return Shape.Spec;
  if (name.startsWith("def")) return Shape.Data;
  if (name.endsWith("-let") || name.endsWith("-let*")) return Shape.LetStar;
  return undefined;
}

/** Clojure's macros by name: `…let`, `…loop`, `with-…`, `when-…`, `if-…`, `do…` bind a vector. */
function guessClojure(name: string): Shape | undefined {
  const slash = name.lastIndexOf("/");
  const s = slash >= 0 ? name.slice(slash + 1) : name;
  if (
    s.endsWith("let") ||
    s.endsWith("loop") ||
    s.startsWith("with-") ||
    s.startsWith("when-") ||
    s.startsWith("if-") ||
    s.startsWith("do-")
  )
    return Shape.LetVec;
  return undefined;
}

function table(entries: Record<string, Shape>): Map<string, Shape> {
  return new Map(Object.entries(entries));
}

const CL_FORMS = table({
  quote: Shape.Data,
  function: Shape.Data,
  declare: Shape.Data,
  declaim: Shape.Data,
  proclaim: Shape.Data,
  defclass: Shape.Data,
  defstruct: Shape.Data,
  "define-condition": Shape.Data,
  defpackage: Shape.Data,
  "in-package": Shape.Data,
  deftype: Shape.Data,
  defsystem: Shape.Data,
  defface: Shape.Data,
  // (Emacs Lisp's functions and macros whose names `guess` would take for data)
  "define-key": Shape.Call,
  defalias: Shape.Call,
  defvaralias: Shape.Call,
  "define-derived-mode": Shape.Call,
  "define-minor-mode": Shape.Call,
  "define-globalized-minor-mode": Shape.Call,
  "define-obsolete-function-alias": Shape.Call,
  "define-obsolete-variable-alias": Shape.Call,
  defgroup: Shape.Data,
  go: Shape.Data,
  the: Shape.Skip1,
  block: Shape.Skip1,
  "return-from": Shape.Skip1,
  "eval-when": Shape.Skip1,
  "multiple-value-setq": Shape.Skip1,
  "check-type": Shape.Code1,
  "cl-check-type": Shape.Code1,
  "print-unreadable-object": Shape.Exprs1,
  defvar: Shape.Global,
  defparameter: Shape.Global,
  defconstant: Shape.Global,
  defcustom: Shape.Global,
  "defvar-local": Shape.Global,
  "define-symbol-macro": Shape.Global,
  defun: Shape.Defun,
  "cl-defun": Shape.Defun,
  "defun*": Shape.Defun,
  defsubst: Shape.Defun,
  "define-compiler-macro": Shape.Defmacro,
  defmacro: Shape.Defmacro,
  "cl-defmacro": Shape.Defmacro,
  defmethod: Shape.Defmethod,
  "cl-defmethod": Shape.Defmethod,
  defgeneric: Shape.Defgeneric,
  "cl-defgeneric": Shape.Defgeneric,
  lambda: Shape.Lambda,
  let: Shape.Let,
  "lexical-let": Shape.Let,
  "symbol-macrolet": Shape.Let,
  prog: Shape.Let,
  "let*": Shape.LetStar,
  "lexical-let*": Shape.LetStar,
  "prog*": Shape.LetStar,
  "when-let": Shape.LetStar,
  "if-let": Shape.LetStar,
  "when-let*": Shape.LetStar,
  "if-let*": Shape.LetStar,
  flet: Shape.Flet,
  labels: Shape.Flet,
  macrolet: Shape.Flet,
  "cl-flet": Shape.Flet,
  "cl-labels": Shape.Flet,
  do: Shape.Do,
  "do*": Shape.Do,
  cond: Shape.Cond,
  case: Shape.Case,
  ecase: Shape.Case,
  ccase: Shape.Case,
  typecase: Shape.Case,
  etypecase: Shape.Case,
  ctypecase: Shape.Case,
  "cl-case": Shape.Case,
  "cl-ecase": Shape.Case,
  "cl-typecase": Shape.Case,
  pcase: Shape.Opaque,
  "condition-case": Shape.Opaque,
  "handler-case": Shape.HandlerCase,
  "restart-case": Shape.HandlerCase,
  "handler-bind": Shape.HandlerBind,
  dolist: Shape.Spec,
  dotimes: Shape.Spec,
  "cl-dolist": Shape.Spec,
  "cl-dotimes": Shape.Spec,
  "multiple-value-bind": Shape.BindList,
  "destructuring-bind": Shape.BindList,
  "with-slots": Shape.BindList,
  "with-accessors": Shape.BindList,
  "cl-multiple-value-bind": Shape.BindList,
  "cl-destructuring-bind": Shape.BindList,
  loop: Shape.Loop,
  "cl-loop": Shape.Loop,
});

const CLOJURE_FORMS = table({
  quote: Shape.Data,
  declare: Shape.Data,
  def: Shape.Global,
  defonce: Shape.Global,
  defn: Shape.Defn,
  "defn-": Shape.Defn,
  defmacro: Shape.Defn,
  definline: Shape.Defn,
  fn: Shape.Fn,
  "fn*": Shape.Fn,
  let: Shape.LetVec,
  "let*": Shape.LetVec,
  loop: Shape.LetVec,
  "loop*": Shape.LetVec,
  for: Shape.LetVec,
  doseq: Shape.LetVec,
  dotimes: Shape.LetVec,
  binding: Shape.LetVec,
  "with-open": Shape.LetVec,
  "with-local-vars": Shape.LetVec,
  "with-redefs": Shape.LetVec,
  "if-let": Shape.LetVec,
  "when-let": Shape.LetVec,
  "if-some": Shape.LetVec,
  "when-some": Shape.LetVec,
  "when-first": Shape.LetVec,
  "go-loop": Shape.LetVec,
  letfn: Shape.Letfn,
  defmulti: Shape.Defmulti,
  defmethod: Shape.CljDefmethod,
  defprotocol: Shape.Defprotocol,
  definterface: Shape.Defprotocol,
  defrecord: Shape.Defrecord,
  deftype: Shape.Defrecord,
  reify: Shape.Methods,
  "extend-type": Shape.Methods,
  "extend-protocol": Shape.Methods,
  proxy: Shape.Methods,
  catch: Shape.Catch,
  case: Shape.CljCase,
  // (functions and macros whose names `guessClojure` would take for binding forms)
  dorun: Shape.Call,
  doall: Shape.Call,
  doto: Shape.Call,
  do: Shape.Call,
  dosync: Shape.Call,
  "with-meta": Shape.Call,
  "with-out-str": Shape.Call,
  "with-in-str": Shape.Call,
  "if-not": Shape.Call,
  "when-not": Shape.Call,
  defstruct: Shape.Data,
  deftest: Shape.Call,
  "defrecord*": Shape.Data,
});

const SCHEME_FORMS = {
  quote: Shape.Data,
  "define-record-type": Shape.Data,
  "define-syntax": Shape.Opaque,
  "let-syntax": Shape.Opaque,
  "letrec-syntax": Shape.Opaque,
  "syntax-rules": Shape.Opaque,
  "syntax-case": Shape.Opaque,
  "er-macro-transformer": Shape.Opaque,
  define: Shape.Define,
  "define-values": Shape.DefineValues,
  lambda: Shape.Lambda,
  λ: Shape.Lambda,
  "named-lambda": Shape.Lambda,
  let: Shape.Let,
  "let-values": Shape.Let,
  "let*": Shape.LetStar,
  "let*-values": Shape.LetStar,
  letrec: Shape.Letrec,
  "letrec*": Shape.Letrec,
  "letrec-values": Shape.Letrec,
  "fluid-let": Shape.Let,
  do: Shape.Do,
  cond: Shape.Cond,
  case: Shape.Case,
  "case-lambda": Shape.CaseLambda,
  receive: Shape.Receive,
  guard: Shape.Guard,
};

const RACKET_FORMS = table({
  ...SCHEME_FORMS,
  struct: Shape.Data,
  "define-struct": Shape.Data,
  "define-syntax-rule": Shape.Opaque,
  "define-syntax-parser": Shape.Opaque,
  "syntax-parse": Shape.Opaque,
  "define/contract": Shape.Define,
  "define/public": Shape.Define,
  "define/private": Shape.Define,
  "define/override": Shape.Define,
  "define/augment": Shape.Define,
  "define/pubment": Shape.Define,
  "define/memo": Shape.Define,
  "opt-lambda": Shape.Lambda,
  "let/ec": Shape.Spec,
  "let/cc": Shape.Spec,
  ...Object.fromEntries(
    [
      "",
      "/list",
      "/vector",
      "/hash",
      "/hasheq",
      "/and",
      "/or",
      "/sum",
      "/product",
      "/first",
      "/last",
      "/set",
      "/string",
    ].flatMap((s) => [
      [`for${s}`, Shape.For],
      [`for*${s}`, Shape.ForStar],
    ]),
  ),
  "for/fold": Shape.ForFold,
  "for*/fold": Shape.ForFold,
  match: Shape.Match,
  "match*": Shape.Match,
  "match-lambda": Shape.MatchLambda,
  "match-lambda*": Shape.MatchLambda,
  "match-let": Shape.MatchLet,
  "match-let*": Shape.MatchLet,
  "match-define": Shape.MatchDefine,
  "with-handlers": Shape.Cond,
  parameterize: Shape.Cond,
});

export const lisp = refiner(
  LISP_LEXICON,
  classifier({ forms: CL_FORMS, cl: true, clojure: false }),
);
export const clojure = refiner(
  CLOJURE_LEXICON,
  classifier({ forms: CLOJURE_FORMS, cl: false, clojure: true }),
);
export const scheme = refiner(
  SCHEME_LEXICON,
  classifier({ forms: table(SCHEME_FORMS), cl: false, clojure: false }),
);
export const racket = refiner(
  SCHEME_LEXICON,
  classifier({ forms: RACKET_FORMS, cl: false, clojure: false }),
);
