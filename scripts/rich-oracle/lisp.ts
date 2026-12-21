// Common Lisp (and the Lisp family's labeller: clojure.ts, scheme.ts, racket.ts), labelled by a
// tree-sitter grammar's syntax tree (built from source at the revision nvim-treesitter pins) and
// the family's own special forms. A Lisp grammar parses s-expressions only (lists, symbols,
// quotes), so what a symbol is comes from the forms around it: the tree is turned into plain
// s-expressions, and an evaluator walks them with the special forms each dialect has (`defun`,
// `let`, `lambda`, `cond`, Clojure's `defn` and binding vectors, Racket's `match`, …):
//
// - a list's head in code is a call (`function`), a special form's head may keep Prism's keyword;
// - a function's name (`defun`, `defn`, `(define (f …) …)`, `flet`'s) `function`;
// - a lambda list's names (`defun`, `lambda`, `fn`, `define`'s) are parameters, and so are their
//   uses where no `let`, `do`, `loop`, `match`, internal `define`, … hides them (lexical scope);
// - Clojure: a capitalised symbol (`String`, `java.util.Date`) and a `^Hint` are types;
// - quoted data (`'(a b)`, a quasiquote's template outside its unquotes) has no calls or uses.
//
// The colour each kind should have is the one Opal gives it in JavaScript: calls, function names
// and types the function colour, parameters the property colour, local names none. Unknown
// macros are taken as calls whose arguments are code. nvim-treesitter's highlight query over the
// same tree is scored too, for comparison with an editor.
import fs from "node:fs";
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, sourceWasm } from "./lib";

export type Dialect = "cl" | "clojure" | "scheme" | "racket";

/** An s-expression: a list (`(…)`; Clojure's `[…]` a vector, `{…}` a map), a symbol, … */
interface X {
  k: "list" | "vec" | "map" | "cond" | "sym" | "word" | "atom" | "kw" | "wrap";
  text: string;
  from: number;
  to: number;
  items: X[];
  /** A wrap's prefix: `'` quote, `` ` `` quasi, `,` / `~` unquote, CL's `#'`, … */
  prefix?: "quote" | "quasi" | "unquote" | "fnquote" | "data" | "code" | "feature";
  /** In an `ERROR`: left unlabelled. */
  error: boolean;
  /** Clojure's `^Hint`s on it. */
  hints?: X[];
}

const LISTS: Record<string, X["k"]> = {
  list_lit: "list",
  list: "list",
  anon_fn_lit: "list",
  vec_lit: "vec",
  map_lit: "map",
  set_lit: "vec",
  read_cond_lit: "cond",
  splicing_read_cond_lit: "cond",
  ns_map_lit: "map",
};
const WRAPS: Record<string, NonNullable<X["prefix"]>> = {
  quoting_lit: "quote",
  quote: "quote",
  syntax: "quote",
  quasisyntax: "quasi",
  syntax_quote: "quote",
  syn_quoting_lit: "quasi",
  quasiquote: "quasi",
  unquoting_lit: "unquote",
  unquote_splicing_lit: "unquote",
  unquote: "unquote",
  unquote_splicing: "unquote",
  unsyntax: "unquote",
  unsyntax_splicing: "unquote",
  var_quoting_lit: "fnquote",
  derefing_lit: "code",
  vector: "data",
  include_reader_macro: "feature",
};
/** Nodes whose children are elements of the list around them (CL's `defun`, `loop`). */
const FLATTEN = new Set([
  "defun",
  "defun_header",
  "defun_keyword",
  "loop_macro",
  "loop_clause",
  "for_clause",
  "with_clause",
  "do_clause",
  "while_clause",
  "repeat_clause",
  "condition_clause",
  "accumulation_clause",
  "termination_clause",
  "for_clause_word",
  "accumulation_verb",
]);
const SKIP = new Set(["dis_expr", "sexp_comment", "comment", "block_comment", "directive"]);
const KWS = new Set(["kwd_lit", "keyword"]);

/** The s-expressions of a node's children (its elements). */
function elements(node: Node, error: boolean, cl: boolean): X[] {
  const out: X[] = [];
  for (let i = 0; i < node.childCount; i++) {
    const c = node.child(i)!;
    const field = node.fieldNameForChild(i);
    if (
      field === "meta" ||
      field === "old_meta" ||
      field === "open" ||
      field === "close" ||
      field === "marker"
    )
      continue;
    const x = sexp(c, error, cl);
    if (x === undefined) continue;
    if (x.k === "wrap" && x.prefix === undefined) {
      out.push(...x.items);
      // (an `ERROR`'s mark, for `hasError`, even where it has no elements)
      if (x.error && !error) out.push({ ...x, k: "atom", items: [] });
    } else out.push(x);
  }
  return out;
}

/** A node as an s-expression (undefined: not one, as brackets and comments). */
function sexp(node: Node, outerError: boolean, cl: boolean): X | undefined {
  const t = node.type;
  const error = outerError || t === "ERROR";
  const base = { from: node.startIndex, to: node.endIndex, text: node.text, error };
  if (SKIP.has(t)) return undefined;
  const hints: X[] = [];
  for (let i = 0; i < node.childCount; i++)
    if (node.fieldNameForChild(i) === "meta" || node.fieldNameForChild(i) === "old_meta") {
      const v = node.child(i)!.childForFieldName("value");
      if (v?.type === "sym_lit") {
        const s = sexp(v, error, cl);
        if (s) hints.push(s);
      }
    }
  if (t === "sym_lit" || t === "symbol" || t === "package_lit") {
    // (Clojure: the symbol without its metadata)
    let from = node.startIndex;
    for (let i = 0; i < node.childCount; i++)
      if (node.fieldNameForChild(i) !== "meta" && node.fieldNameForChild(i) !== "old_meta") {
        from = node.child(i)!.startIndex;
        break;
      }
    const text = node.text.slice(from - node.startIndex);
    return { ...base, k: "sym", from, text, items: [], hints };
  }
  if (KWS.has(t)) return { ...base, k: "kw", items: [] };
  if (t === "dot") return { ...base, k: "word", items: [] };
  const list = LISTS[t];
  if (list) {
    // CL's `#( … )` is a vector: data
    const items = elements(node, error, cl);
    if (t === "vec_lit" && cl) return { ...base, k: "wrap", prefix: "data", items };
    return { ...base, k: list, items, hints };
  }
  const wrap = WRAPS[t];
  if (wrap) return { ...base, k: "wrap", prefix: wrap, items: elements(node, error, cl) };
  if ((FLATTEN.has(t) && node.childCount > 0) || t === "ERROR")
    return { ...base, k: "wrap", prefix: undefined, items: elements(node, error, cl) };
  if (node.childCount === 0) {
    if (!node.isNamed || FLATTEN.has(t)) {
      // brackets and markers aren't elements; CL's `loop` words are
      return /^[A-Za-z]/.test(node.text) ? { ...base, k: "word", items: [] } : undefined;
    }
    return { ...base, k: "atom", items: [] };
  }
  return { ...base, k: "atom", items: [] };
}

// ---- The special forms

/**
 * How a form treats its arguments. Every other head is a call (a function or an unknown macro)
 * whose arguments are code.
 */
type Shape =
  | "data" // quote, declare, defclass, …: no code
  | "skip1" // the first argument is data (`the`, `block`), the rest code
  | "code1" // the first argument is code, the rest data (`check-type`)
  | "exprs1" // the first argument is a list of expressions (`print-unreadable-object`)
  | "global" // `defvar x …`, `(def x …)`: the first a global's name
  | "defun" // name, lambda list, body
  | "defmethod" // name, qualifiers, a specialized lambda list, body
  | "defgeneric" // name, lambda list, options (data)
  | "lambda" // lambda list (or a rest symbol), body
  | "let" // bindings (visible in the body), body; Scheme's named `let`
  | "let*" // bindings, each visible from the next on
  | "letrec" // bindings visible in all of them
  | "flet" // function bindings, body
  | "do" // bindings (with steps), a clause, body
  | "cond" // clauses (code, no call at their head)
  | "case" // a key, clauses whose first element is data
  | "handler-case" // an expression, clauses `(type (var) body…)`
  | "spec" // `(var init…)`, body (`dolist`, `with-open-file`)
  | "bindlist" // names, expression, body (`multiple-value-bind`, `destructuring-bind`)
  | "loop"
  | "opaque" // macros' patterns and templates (`syntax-rules`): nothing known
  | "define" // Scheme's `define`
  | "define-values"
  | "case-lambda"
  | "receive"
  | "guard"
  | "for" // Racket's `for` (`for*`: sequential)
  | "for*"
  | "for/fold"
  | "match"
  | "match*"
  | "match-lambda"
  | "match-let"
  | "match-define"
  | "defn" // Clojure: `defn`, `defmacro`
  | "fn"
  | "letvec" // `let`, `loop`, `for`, `doseq`, … `[pattern value …]`
  | "letfn"
  | "defmulti"
  | "defmethod-clj"
  | "defprotocol"
  | "defrecord"
  | "methods" // `reify`, `extend-type`, `proxy`: lists are methods
  | "catch"
  | "clj-case";

const CL_FORMS: Record<string, Shape> = {
  quote: "data",
  function: "data",
  declare: "data",
  declaim: "data",
  defclass: "data",
  defstruct: "data",
  "define-condition": "data",
  defpackage: "data",
  "in-package": "data",
  deftype: "data",
  defsystem: "data",
  "asdf:defsystem": "data",
  go: "data",
  the: "skip1",
  block: "skip1",
  "return-from": "skip1",
  "eval-when": "skip1",
  defvar: "global",
  defparameter: "global",
  defconstant: "global",
  "define-symbol-macro": "global",
  defun: "defun",
  defmacro: "defun",
  "define-compiler-macro": "defun",
  "cl-defun": "defun",
  "cl-defmacro": "defun",
  "defun*": "defun",
  defsubst: "defun",
  defmethod: "defmethod",
  "cl-defmethod": "defmethod",
  defgeneric: "defgeneric",
  "cl-defgeneric": "defgeneric",
  lambda: "lambda",
  let: "let",
  "lexical-let": "let",
  "symbol-macrolet": "let",
  prog: "let",
  "let*": "let*",
  "lexical-let*": "let*",
  "prog*": "let*",
  "when-let": "let*",
  "if-let": "let*",
  "when-let*": "let*",
  "if-let*": "let*",
  flet: "flet",
  labels: "flet",
  macrolet: "flet",
  "cl-flet": "flet",
  "cl-labels": "flet",
  do: "do",
  "do*": "do",
  cond: "cond",
  case: "case",
  ecase: "case",
  ccase: "case",
  typecase: "case",
  etypecase: "case",
  ctypecase: "case",
  "cl-case": "case",
  "cl-ecase": "case",
  "cl-typecase": "case",
  pcase: "opaque",
  "handler-case": "handler-case",
  "restart-case": "handler-case",
  "condition-case": "opaque",
  "handler-bind": "case",
  dolist: "spec",
  dotimes: "spec",
  "do-symbols": "spec",
  "do-external-symbols": "spec",
  "do-all-symbols": "spec",
  "cl-dolist": "spec",
  "cl-dotimes": "spec",
  "with-open-file": "spec",
  "with-open-stream": "spec",
  "with-input-from-string": "spec",
  "with-output-to-string": "spec",
  "with-hash-table-iterator": "spec",
  "with-package-iterator": "spec",
  "with-simple-restart": "spec",
  "with-condition-restarts": "spec",
  "with-temp-buffer": "spec",
  "with-current-buffer": "spec",
  "multiple-value-bind": "bindlist",
  "destructuring-bind": "bindlist",
  "with-slots": "bindlist",
  "with-accessors": "bindlist",
  "cl-multiple-value-bind": "bindlist",
  "cl-destructuring-bind": "bindlist",
  "multiple-value-setq": "skip1",
  "check-type": "code1",
  "cl-check-type": "code1",
  "print-unreadable-object": "exprs1",
  loop: "loop",
  "cl-loop": "loop",
};

const CLOJURE_FORMS: Record<string, Shape> = {
  quote: "data",
  declare: "data",
  def: "global",
  defonce: "global",
  "def-": "global",
  defn: "defn",
  "defn-": "defn",
  defmacro: "defn",
  definline: "defn",
  fn: "fn",
  "fn*": "fn",
  let: "letvec",
  "let*": "letvec",
  loop: "letvec",
  "loop*": "letvec",
  for: "letvec",
  doseq: "letvec",
  dotimes: "letvec",
  binding: "letvec",
  "with-open": "letvec",
  "with-local-vars": "letvec",
  "with-redefs": "letvec",
  "if-let": "letvec",
  "when-let": "letvec",
  "if-some": "letvec",
  "when-some": "letvec",
  "when-first": "letvec",
  "go-loop": "letvec",
  letfn: "letfn",
  defmulti: "defmulti",
  defmethod: "defmethod-clj",
  defprotocol: "defprotocol",
  definterface: "defprotocol",
  defrecord: "defrecord",
  deftype: "defrecord",
  reify: "methods",
  "extend-type": "methods",
  "extend-protocol": "methods",
  proxy: "methods",
  catch: "catch",
  case: "clj-case",
};

const SCHEME_FORMS: Record<string, Shape> = {
  quote: "data",
  "define-record-type": "data",
  "define-syntax": "opaque",
  "let-syntax": "opaque",
  "letrec-syntax": "opaque",
  "syntax-rules": "opaque",
  "syntax-case": "opaque",
  "er-macro-transformer": "opaque",
  define: "define",
  "define-values": "define-values",
  lambda: "lambda",
  λ: "lambda",
  "named-lambda": "lambda",
  let: "let",
  "let-values": "let",
  "let*": "let*",
  "let*-values": "let*",
  letrec: "letrec",
  "letrec*": "letrec",
  "letrec-values": "letrec",
  "fluid-let": "let",
  do: "do",
  cond: "cond",
  case: "case",
  "case-lambda": "case-lambda",
  receive: "receive",
  guard: "guard",
};

const RACKET_FORMS: Record<string, Shape> = {
  ...SCHEME_FORMS,
  struct: "data",
  "define-struct": "data",
  "define-syntax-rule": "opaque",
  "define-syntax-parser": "opaque",
  "syntax-parse": "opaque",
  "define/contract": "define",
  "define/public": "define",
  "define/private": "define",
  "define/override": "define",
  "define/augment": "define",
  "define/pubment": "define",
  "define/memo": "define",
  "opt-lambda": "lambda",
  "let/ec": "spec",
  "let/cc": "spec",
  for: "for",
  "for/list": "for",
  "for/vector": "for",
  "for/hash": "for",
  "for/hasheq": "for",
  "for/and": "for",
  "for/or": "for",
  "for/sum": "for",
  "for/product": "for",
  "for/first": "for",
  "for/last": "for",
  "for/set": "for",
  "for/string": "for",
  "for*": "for*",
  "for*/list": "for*",
  "for*/vector": "for*",
  "for*/hash": "for*",
  "for*/and": "for*",
  "for*/or": "for*",
  "for*/sum": "for*",
  "for*/product": "for*",
  "for*/first": "for*",
  "for*/last": "for*",
  "for*/set": "for*",
  "for/fold": "for/fold",
  "for*/fold": "for/fold",
  match: "match",
  "match*": "match*",
  "match-lambda": "match-lambda",
  "match-lambda*": "match-lambda",
  "match-let": "match-let",
  "match-let*": "match-let",
  "match-define": "match-define",
  "with-handlers": "cond",
  parameterize: "cond",
};

const FORMS: Record<Dialect, Record<string, Shape>> = {
  cl: CL_FORMS,
  clojure: CLOJURE_FORMS,
  scheme: SCHEME_FORMS,
  racket: RACKET_FORMS,
};

const F = ["function"];
const P = ["property"];
const NONE = [null];

type Env = ReadonlyMap<string, boolean>;

function extend(env: Env, names: string[], param: boolean): Env {
  if (!names.length) return env;
  const e = new Map(env);
  for (const n of names) e.set(n, param);
  return e;
}

/** CL's lambda-list keywords and Clojure's `&`: no names. */
const marker = (s: string) => s.startsWith("&");

/** A Clojure symbol that names a class: capitalised, or `a.b.C` (no namespace's `/`). */
function isType(s: string): boolean {
  if (s.includes("/")) return false;
  const dot = s.lastIndexOf(".", s.length - 2);
  const c = s.charCodeAt(dot + 1);
  return c >= 0x41 && c <= 0x5a;
}

/** Labels the identifiers of a file's s-expressions. */
function labeller(dialect: Dialect) {
  const forms = FORMS[dialect];
  const cl = dialect === "cl";
  const clj = dialect === "clojure";
  return (top: X[]): Label[] => {
    const out: Label[] = [];
    const add = (x: X, row: string, expect: Array<string | null>) => {
      if (!x.error && x.to > x.from) out.push({ from: x.from, to: x.to, row, expect });
    };
    const hints = (x: X) => {
      for (const h of x.hints ?? []) add(h, "type", F);
    };

    /** Every symbol in data: no call, no use. */
    const data = (x: X, quasi: boolean, env: Env): void => {
      hints(x);
      if (x.k === "sym") add(x, "data", NONE);
      else if (x.k === "wrap" && x.prefix === "unquote" && quasi)
        for (const i of x.items) code(i, env);
      else for (const i of x.items) data(i, quasi || (x.k === "wrap" && x.prefix === "quasi"), env);
    };
    /** Names that bind (a pattern): none coloured. Returns them. */
    const binders = (x: X, names: string[], row = "local decl"): string[] => {
      hints(x);
      if (x.k === "sym") {
        if (!marker(x.text) && x.text !== "_") {
          add(x, row, NONE);
          names.push(x.text);
        }
      } else if (x.k === "wrap" && x.prefix === "quote") data(x, false, new Map());
      else for (const i of x.items) binders(i, names, row);
      return names;
    };
    const sym = (x: X, env: Env) => {
      hints(x);
      if (marker(x.text) || x.text === "." || x.text.startsWith("#")) return;
      if (env.get(x.text) === true) add(x, "parameter use", P);
      else if (clj && isType(x.text)) add(x, "type", F);
      else add(x, "other", NONE);
    };
    const code = (x: X, env: Env): void => {
      switch (x.k) {
        case "sym":
          return sym(x, env);
        case "list":
          return form(x, env);
        case "vec":
        case "map":
        case "cond":
          hints(x);
          for (const i of x.items) code(i, env);
          return;
        case "wrap":
          switch (x.prefix) {
            case "quote":
            case "data":
              return data(x, false, env);
            case "quasi":
              for (const i of x.items) data(i, true, env);
              return;
            case "fnquote":
              // `#'f` (a function's name: Prism's token), `#'(lambda …)`
              for (const i of x.items) if (i.k !== "sym") code(i, env);
              return;
            case "feature":
              x.items.forEach((i, n) => (n === 0 ? data(i, false, env) : code(i, env)));
              return;
            default:
              for (const i of x.items) code(i, env);
          }
          return;
        default:
      }
    };
    /** A body: forms in order (an internal `define` hides its name from the next forms on). */
    const body = (items: X[], env: Env): void => {
      for (const i of items) {
        code(i, env);
        if (i.k === "list" && !cl && !clj) {
          const h = i.items[0];
          const shape = h?.k === "sym" ? forms[h.text] : undefined;
          const a0 = i.items[1];
          if (a0 === undefined) continue;
          if (shape === "define" || shape === "define-values" || shape === "match-define") {
            const names: string[] = [];
            let n: X | undefined = a0;
            while (n?.k === "list" && shape === "define") n = n.items[0];
            if (n?.k === "sym") names.push(n.text);
            else if (shape !== "define") collect(a0, names);
            env = extend(env, names, false);
          }
        }
      }
    };
    const collect = (x: X, names: string[]) => {
      if (x.k === "sym") names.push(x.text);
      else if (x.k !== "wrap" || x.prefix !== "quote") for (const i of x.items) collect(i, names);
    };

    /** A lambda list's parameters (`decl` false: declared only, as a protocol's). */
    const lambdaList = (x: X, env: Env, kind: "cl" | "macro" | "method" | "scheme"): Env => {
      const names: string[] = [];
      let e = env;
      const param = (s: X) => {
        hints(s);
        if (marker(s.text) || s.text === "." || s.text === "_") return;
        add(s, "parameter decl", P);
        names.push(s.text);
        e = extend(e, [s.text], true);
      };
      if (x.k === "sym") {
        param(x);
        return e;
      }
      if (x.k !== "list" && x.k !== "vec") {
        code(x, env);
        return env;
      }
      let optional = false;
      for (const i of x.items) {
        if (i.k === "sym") {
          if (marker(i.text) && i.text !== "&rest" && i.text !== "&body" && i.text !== "&whole")
            optional = true;
          param(i);
        } else if (i.k === "list" || i.k === "vec") {
          if (kind === "macro" && !optional) {
            e = lambdaList(i, e, "macro");
          } else {
            // `(var default)`, `[var default]`, `((:key var) default)`, `(var class)`
            const [v, ...rest] = i.items;
            if (v?.k === "sym") param(v);
            else if (v?.k === "list") {
              const k = v.items[1];
              if (k?.k === "sym") param(k);
            }
            for (const r of rest) {
              if (kind === "method") data(r, false, e);
              else if (r.k === "sym" && cl && r === rest[1]) param(r);
              else code(r, e);
            }
          }
        } else if (i.k === "map" && clj) e = destructure(i, e, true);
        else code(i, e);
      }
      return e;
    };

    /** A Clojure binding pattern: its names (parameters, or locals). */
    const destructure = (x: X, env: Env, param: boolean): Env => {
      const names: string[] = [];
      const bind = (s: X) => {
        hints(s);
        if (marker(s.text) || s.text === "_") return;
        add(s, param ? "parameter decl" : "local decl", param ? P : NONE);
        names.push(s.text);
      };
      const walk = (p: X): void => {
        hints(p);
        if (p.k === "sym") bind(p);
        else if (p.k === "vec") for (const i of p.items) walk(i);
        else if (p.k === "map") {
          for (let j = 0; j < p.items.length; j++) {
            const key = p.items[j]!;
            const value = p.items[j + 1];
            j++;
            if (key.k === "kw") {
              const t = key.text;
              if (t.endsWith("keys") || t.endsWith("strs") || t.endsWith("syms")) {
                if (value) for (const n of value.items) if (n.k === "sym") bind(n);
              } else if (t === ":as") {
                if (value?.k === "sym") bind(value);
              } else if (value) data(value, false, env);
            } else {
              walk(key);
              if (value) data(value, false, env);
            }
          }
        } else code(p, env);
      };
      walk(x);
      return extend(env, names, param);
    };

    /** Clojure: `[params] body…` or `([params] body…)+` (a `defn`'s or `fn`'s). */
    const arities = (items: X[], env: Env): void => {
      let k = 0;
      while (k < items.length && items[k]!.k !== "vec" && items[k]!.k !== "list") {
        code(items[k]!, env);
        k++;
      }
      const first = items[k];
      if (first?.k === "vec") {
        body(items.slice(k + 1), destructure(first, env, true));
        return;
      }
      for (const a of items.slice(k)) {
        if (a.k === "list" && a.items[0]?.k === "vec")
          body(a.items.slice(1), destructure(a.items[0], env, true));
        else code(a, env);
      }
    };

    /** Bindings `((x init) y …)`: their names; inits are code in `init`'s scope. */
    const bindings = (x: X, env: Env, seq: "par" | "seq" | "rec"): Env => {
      if (x.k !== "list" && x.k !== "vec") {
        code(x, env);
        return env;
      }
      if (seq === "rec") {
        const names: string[] = [];
        for (const b of x.items) {
          const v = b.k === "list" || b.k === "vec" ? b.items[0] : b;
          if (v) collect(v, names);
        }
        env = extend(env, names, false);
      }
      let inner = env;
      const all: string[] = [];
      for (const b of x.items) {
        if (b.k === "list" || b.k === "vec") {
          const [v, ...rest] = b.items;
          for (const r of rest) code(r, seq === "par" ? env : inner);
          const names = v ? binders(v, []) : [];
          all.push(...names);
          if (seq !== "par") inner = extend(inner, names, false);
        } else if (b.k === "sym") {
          const names = binders(b, []);
          all.push(...names);
          if (seq !== "par") inner = extend(inner, names, false);
        } else code(b, env);
      }
      return extend(env, all, false);
    };

    const form = (x: X, env: Env): void => {
      hints(x);
      const items = x.items;
      const head = items[0];
      if (head === undefined) return;
      const args = items.slice(1);
      let name = head.k === "sym" || head.k === "word" ? head.text : undefined;
      if (name !== undefined && cl) {
        name = name.toLowerCase();
        const colon = name.lastIndexOf(":");
        if (colon > 0 && !forms[name]) name = name.slice(colon + 1);
      }
      if (name !== undefined && clj && !forms[name]) {
        // (`clojure.core/let`, `core/defn`: a core form)
        const slash = name.indexOf("/");
        if (slash > 0 && slash < name.length - 1 && forms[name.slice(slash + 1)])
          name = name.slice(slash + 1);
      }
      const shape = name === undefined ? undefined : forms[name];
      if (shape === undefined) {
        if (head.k === "sym") {
          hints(head);
          add(head, "call", env.get(head.text) === true ? ["function", "property"] : F);
        } else if (head.k !== "word") code(head, env);
        for (const a of args) code(a, env);
        return;
      }
      if (head.k === "sym") add(head, "special form", ["function", "keyword"]);
      const [a0, a1] = args;
      switch (shape) {
        case "data":
          for (const a of args) data(a, false, env);
          return;
        case "opaque":
          for (const a of args) opaque(a);
          return;
        case "skip1":
          if (a0) data(a0, false, env);
          for (const a of args.slice(1)) code(a, env);
          return;
        case "code1":
          if (a0) code(a0, env);
          for (const a of args.slice(1)) data(a, false, env);
          return;
        case "exprs1":
          if (a0) clause(a0, env, 0);
          for (const a of args.slice(1)) code(a, env);
          return;
        case "global":
          if (a0?.k === "sym") {
            hints(a0);
            add(a0, "global name", [null, "property"]);
          } else if (a0) code(a0, env);
          for (const a of args.slice(1)) code(a, env);
          return;
        case "defun": {
          if (a0?.k === "sym") add(a0, "function name", F);
          else if (a0) data(a0, false, env);
          const e = a1 ? lambdaList(a1, env, name === "defmacro" ? "macro" : "cl") : env;
          body(args.slice(2), e);
          return;
        }
        case "defmethod": {
          if (a0?.k === "sym") add(a0, "function name", F);
          else if (a0) data(a0, false, env);
          let k = 1;
          while (k < args.length && args[k]!.k !== "list") data(args[k++]!, false, env);
          const ll = args[k];
          const e = ll ? lambdaList(ll, env, "method") : env;
          body(args.slice(k + 1), e);
          return;
        }
        case "defgeneric":
          if (a0?.k === "sym") add(a0, "function name", F);
          if (a1) lambdaList(a1, env, "cl");
          for (const a of args.slice(2)) data(a, false, env);
          return;
        case "lambda": {
          const e = a0 ? lambdaList(a0, env, cl ? "cl" : "scheme") : env;
          body(args.slice(1), e);
          return;
        }
        case "let":
        case "let*":
        case "letrec": {
          let rest = args;
          let e = env;
          if (a0?.k === "sym" && !cl) {
            // a named `let`: its name is a local procedure
            add(a0, "local decl", NONE);
            e = extend(e, [a0.text], false);
            rest = args.slice(1);
          }
          const b = rest[0];
          if (!b) return;
          const seq = shape === "let" ? "par" : shape === "let*" ? "seq" : "rec";
          e = bindings(b, e, seq);
          body(rest.slice(1), e);
          return;
        }
        case "flet": {
          // (CL's function names: another namespace than the variables)
          if (a0?.k === "list") {
            for (const f of a0.items) {
              if (f.k !== "list") {
                code(f, env);
                continue;
              }
              const [n, ll, ...b] = f.items;
              if (n?.k === "sym") add(n, "function name", F);
              const e = ll ? lambdaList(ll, env, name === "macrolet" ? "macro" : "cl") : env;
              body(b, e);
            }
          } else if (a0) code(a0, env);
          body(args.slice(1), env);
          return;
        }
        case "do": {
          // `((var init step) …)`: the inits see the variables around, the steps the new ones
          let e = env;
          if (a0?.k === "list") {
            const names: string[] = [];
            for (const b of a0.items) {
              if (b.k !== "list") {
                if (b.k === "sym") binders(b, names);
                continue;
              }
              const [v, init] = b.items;
              if (init) code(init, env);
              if (v) binders(v, names);
            }
            e = extend(env, names, false);
            for (const b of a0.items)
              if (b.k === "list") for (const s of b.items.slice(2)) code(s, e);
          } else if (a0) code(a0, env);
          if (a1?.k === "list") for (const c of a1.items) code(c, e);
          else if (a1) code(a1, e);
          body(args.slice(2), e);
          return;
        }
        case "cond":
          for (const c of args) clause(c, env, 0);
          return;
        case "case":
          if (a0) code(a0, env);
          for (const c of args.slice(1)) clause(c, env, 1);
          return;
        case "handler-case":
          if (a0) code(a0, env);
          for (const c of args.slice(1)) {
            if (c.k !== "list") {
              code(c, env);
              continue;
            }
            const [type, vars, ...b] = c.items;
            if (type) data(type, false, env);
            const names = vars ? binders(vars, []) : [];
            body(b, extend(env, names, false));
          }
          return;
        case "spec": {
          let names: string[] = [];
          if (a0?.k === "list") {
            const [v, ...rest] = a0.items;
            for (const r of rest) code(r, env);
            if (v) names = binders(v, []);
          } else if (a0) code(a0, env);
          body(args.slice(1), extend(env, names, false));
          return;
        }
        case "bindlist": {
          const names = a0 ? binders(a0, []) : [];
          if (a1) code(a1, env);
          body(args.slice(2), extend(env, names, false));
          return;
        }
        case "loop": {
          let e = env;
          let bind = false;
          for (const a of args) {
            if (bind && (a.k === "sym" || a.k === "list")) {
              e = extend(e, binders(a, []), false);
              bind = false;
              continue;
            }
            bind = false;
            if (a.k === "word" || a.k === "sym" || a.k === "kw") {
              const t = a.text.replace(/^:/, "").toLowerCase();
              if (["for", "as", "with", "and", "into", "named", "using"].includes(t)) {
                bind = true;
                if (a.k !== "word") add(a, "loop word", NONE);
                continue;
              }
              if (a.k === "sym") {
                const w = t;
                if (LOOP_WORDS.has(w)) {
                  add(a, "loop word", NONE);
                  continue;
                }
              }
            }
            code(a, e);
          }
          return;
        }
        case "define": {
          if (a0?.k === "list") {
            // `(define (f a b) …)`, curried `(define ((f a) b) …)`
            let e = env;
            const heads: X[] = [];
            let h: X | undefined = a0;
            while (h?.k === "list") {
              heads.push(h);
              h = h.items[0];
            }
            if (h?.k === "sym") add(h, "function name", F);
            for (let j = heads.length - 1; j >= 0; j--) {
              const hl = heads[j]!;
              e = lambdaList({ ...hl, items: hl.items.slice(1) }, e, "scheme");
            }
            body(args.slice(1), e);
          } else {
            if (a0?.k === "sym") add(a0, "global name", [null, "property"]);
            for (const a of args.slice(1)) code(a, env);
          }
          return;
        }
        case "define-values":
          if (a0) binders(a0, [], "global name");
          for (const a of args.slice(1)) code(a, env);
          return;
        case "case-lambda":
          for (const c of args) {
            if (c.k === "list" && c.items[0]) {
              const e = lambdaList(c.items[0], env, "scheme");
              body(c.items.slice(1), e);
            } else code(c, env);
          }
          return;
        case "receive": {
          const names = a0 ? binders(a0, []) : [];
          if (a1) code(a1, env);
          body(args.slice(2), extend(env, names, false));
          return;
        }
        case "guard": {
          let e = env;
          if (a0?.k === "list") {
            const [v, ...cs] = a0.items;
            if (v) e = extend(env, binders(v, []), false);
            for (const c of cs) clause(c, e, 0);
          }
          body(args.slice(1), env);
          return;
        }
        case "for":
        case "for*": {
          const e = a0 ? forClauses(a0, env, shape === "for*") : env;
          body(args.slice(1), e);
          return;
        }
        case "for/fold": {
          let e = a0 ? bindings(a0, env, "par") : env;
          e = a1 ? forClauses(a1, e, true) : e;
          body(args.slice(2), e);
          return;
        }
        case "match":
        case "match*":
          if (a0) code(a0, env);
          for (const c of args.slice(1)) matchClause(c, env);
          return;
        case "match-lambda":
          for (const c of args) matchClause(c, env);
          return;
        case "match-let": {
          let e = env;
          if (a0?.k === "list")
            for (const b of a0.items) {
              if (b.k !== "list") continue;
              const [p, ...r] = b.items;
              for (const v of r) code(v, env);
              if (p) e = extend(e, pattern(p, [], env), false);
            }
          body(args.slice(1), e);
          return;
        }
        case "match-define":
          if (a0) pattern(a0, [], env);
          for (const a of args.slice(1)) code(a, env);
          return;
        case "defn":
          if (a0?.k === "sym") {
            hints(a0);
            add(a0, "function name", F);
          }
          arities(args.slice(1), env);
          return;
        case "fn": {
          let rest = args;
          if (a0?.k === "sym") {
            hints(a0);
            add(a0, "local decl", NONE);
            rest = args.slice(1);
          }
          arities(rest, a0?.k === "sym" ? extend(env, [a0.text], false) : env);
          return;
        }
        case "letvec": {
          const e = a0?.k === "vec" ? letvec(a0, env) : env;
          if (a0 && a0.k !== "vec") code(a0, env);
          body(args.slice(1), e);
          return;
        }
        case "letfn": {
          let e = env;
          if (a0?.k === "vec") {
            const names: string[] = [];
            for (const f of a0.items)
              if (f.k === "list" && f.items[0]?.k === "sym") names.push(f.items[0].text);
            e = extend(env, names, false);
            for (const f of a0.items) {
              if (f.k !== "list") continue;
              const [n, ...r] = f.items;
              if (n?.k === "sym") add(n, "function name", F);
              arities(r, e);
            }
          }
          body(args.slice(1), e);
          return;
        }
        case "defmulti":
          if (a0?.k === "sym") add(a0, "function name", F);
          for (const a of args.slice(1)) code(a, env);
          return;
        case "defmethod-clj":
          if (a0?.k === "sym") add(a0, "function name", F);
          if (a1) code(a1, env);
          arities(args.slice(2), env);
          return;
        case "defprotocol":
          if (a0?.k === "sym") {
            hints(a0);
            add(a0, "type", F);
          }
          for (const a of args.slice(1)) {
            if (a.k === "list" && a.items[0]?.k === "sym") {
              add(a.items[0], "function name", F);
              for (const v of a.items.slice(1))
                if (v.k === "vec") destructure(v, env, true);
                else data(v, false, env);
            } else data(a, false, env);
          }
          return;
        case "defrecord": {
          if (a0?.k === "sym") {
            hints(a0);
            add(a0, "type", F);
          }
          let e = env;
          if (a1?.k === "vec") e = extend(env, binders(a1, []), false);
          methods(args.slice(2), e);
          return;
        }
        case "methods":
          methods(args, env);
          return;
        case "catch": {
          if (a0) code(a0, env);
          const names = a1 ? binders(a1, []) : [];
          body(args.slice(2), extend(env, names, false));
          return;
        }
        case "clj-case":
          if (a0) code(a0, env);
          for (let j = 1; j < args.length; j++) {
            const a = args[j]!;
            if (j % 2 === 1 && j < args.length - 1) data(a, false, env);
            else code(a, env);
          }
          return;
        default:
      }
    };

    const LOOP_WORDS = new Set([
      "in",
      "on",
      "from",
      "to",
      "below",
      "above",
      "downto",
      "upto",
      "by",
      "across",
      "being",
      "the",
      "each",
      "of",
      "hash-key",
      "hash-keys",
      "hash-value",
      "hash-values",
      "collect",
      "collecting",
      "append",
      "appending",
      "nconc",
      "nconcing",
      "sum",
      "summing",
      "count",
      "counting",
      "maximize",
      "maximizing",
      "minimize",
      "minimizing",
      "do",
      "doing",
      "while",
      "until",
      "repeat",
      "always",
      "never",
      "thereis",
      "when",
      "if",
      "unless",
      "else",
      "end",
      "return",
      "finally",
      "initially",
      "then",
      "it",
    ]);

    /** A clause: its elements code (no call at its head); `data` first elements are data. */
    const clause = (c: X, env: Env, dataFirst: number): void => {
      if (c.k !== "list" && c.k !== "vec") {
        code(c, env);
        return;
      }
      c.items.forEach((i, n) => {
        if (n < dataFirst) data(i, false, env);
        else code(i, env);
      });
    };
    const opaque = (x: X): void => {
      hints(x);
      if (x.k === "sym") add(x, "opaque", NONE);
      for (const i of x.items) opaque(i);
    };
    /** Racket's `for` clauses `([x xs] #:when c …)`. */
    const forClauses = (x: X, env: Env, seq: boolean): Env => {
      if (x.k !== "list") {
        code(x, env);
        return env;
      }
      let inner = env;
      const all: string[] = [];
      for (const c of x.items) {
        if (c.k === "list") {
          const [v, ...r] = c.items;
          for (const e of r) code(e, seq ? inner : env);
          const names = v ? binders(v, []) : [];
          all.push(...names);
          if (seq) inner = extend(inner, names, false);
        } else code(c, inner);
      }
      return seq ? inner : extend(env, all, false);
    };
    /** A `match` pattern's names (its constructors' names are data). */
    const pattern = (p: X, names: string[], env: Env): string[] => {
      if (p.k === "sym") {
        if (p.text === "_" || p.text === "..." || p.text === "..") add(p, "pattern", NONE);
        else {
          add(p, "pattern", NONE);
          names.push(p.text);
        }
      } else if (p.k === "list") {
        const [h, ...r] = p.items;
        if (h?.k === "sym") {
          add(h, "pattern", NONE);
          if (h.text === "?" || h.text === "app") {
            const [pred, ...rest] = r;
            if (pred) code(pred, env);
            for (const x of rest) pattern(x, names, env);
            return names;
          }
          if (h.text === "quote") {
            for (const x of r) data(x, false, env);
            return names;
          }
        } else if (h) pattern(h, names, env);
        for (const x of r) pattern(x, names, env);
      } else if (p.k === "wrap" && (p.prefix === "quote" || p.prefix === "data"))
        data(p, false, env);
      else for (const x of p.items) pattern(x, names, env);
      return names;
    };
    const matchClause = (c: X, env: Env): void => {
      if (c.k !== "list") {
        code(c, env);
        return;
      }
      const [p, ...b] = c.items;
      const names = p ? pattern(p, [], env) : [];
      body(b, extend(env, names, false));
    };
    /** A Clojure binding vector `[pattern value …]` (`:let`, `:when`, `:while` in `for`). */
    const letvec = (v: X, env: Env): Env => {
      let e = env;
      const items = v.items;
      for (let j = 0; j < items.length; j += 2) {
        const p = items[j]!;
        const value = items[j + 1];
        if (p.k === "kw") {
          if (p.text === ":let" && value?.k === "vec") e = letvec(value, e);
          else if (value) code(value, e);
          continue;
        }
        if (value) code(value, e);
        e = destructure(p, e, false);
      }
      return e;
    };
    /** Clojure: method bodies `(name [params] body…)` among other arguments. */
    const methods = (items: X[], env: Env, inCond = false): void => {
      for (const m of items) {
        if (m.k === "cond" || (m.k === "vec" && inCond)) {
          // `#?(:clj (m [this] …))`, `#?@(:cljs [(m [this] …)])`: methods too
          methods(m.items, env, true);
          continue;
        }
        if (
          m.k === "list" &&
          m.items[0]?.k === "sym" &&
          m.items[1] &&
          (m.items[1].k === "vec" || m.items[1].k === "list")
        ) {
          add(m.items[0], "function name", F);
          arities(m.items.slice(1), env);
        } else code(m, env);
      }
    };

    body(top, new Map());
    return out;
  };
}

function hasError(x: X): boolean {
  if (x.error) return true;
  for (const i of x.items) if (hasError(i)) return true;
  for (const h of x.hints ?? []) if (hasError(h)) return true;
  return false;
}

/** The grammars nvim-treesitter pins, built from source. */
const GRAMMARS: Record<
  Dialect,
  { name: string; repo: string; rev: string; sha256: string; query: string }
> = {
  cl: {
    name: "commonlisp",
    repo: "https://github.com/tree-sitter-grammars/tree-sitter-commonlisp",
    rev: "32323509b3d9fe96607d151c2da2c9009eb13a2f",
    sha256: "c5dce5f55c5acf903594b53b648481b890770eadbdbd77d9bb2293e35b28e65b",
    query: "commonlisp",
  },
  clojure: {
    name: "clojure",
    repo: "https://github.com/clj-commons/tree-sitter-clojure",
    rev: "56a4c9de7940d18bad086cce0815544e0ac2b7f6",
    sha256: "abd5e1f81c60ec0e7a606159a32f4f7b6dd7163f04f81b1cc5bcae783f371cd9",
    query: "clojure",
  },
  racket: {
    name: "racket",
    repo: "https://github.com/6cdh/tree-sitter-racket",
    rev: "530640107e733f2fcac6ba63c505331d886b45d4",
    sha256: "b1c25f8db8b3061ee6a5b718c47d34e2b46f0819ef09ad54a4b6e9e4aeb105f3",
    query: "racket",
  },
  // (nvim-treesitter pins the tag v0.25.0: this commit)
  scheme: {
    name: "scheme",
    repo: "https://github.com/6cdh/tree-sitter-scheme",
    rev: "d57f35ab002940f83d7451bc87928261a9c8beb2",
    sha256: "ca193076b6efd48f58c3d9552015f235bfce1fc12247b30644cb2481bea81aa8",
    query: "scheme",
  },
};

export const ROWS = [
  "call",
  "special form",
  "function name",
  "parameter decl",
  "parameter use",
  "type",
  "global name",
  "local decl",
  "loop word",
  "pattern",
  "data",
  "opaque",
  "other",
];

/** The oracle for a dialect: `id` is its Prism id (its corpus, its tokens). */
export function oracle(
  name: string,
  id: string,
  dialect: Dialect,
  thresholds: Record<string, number>,
): OracleLanguage {
  const g = GRAMMARS[dialect];
  const wasm = () => sourceWasm(g.name, g.repo, g.rev, g.sha256);
  const label = labeller(dialect);
  let parse: ((code: string) => Label[]) | undefined;
  return {
    name,
    reference: `tree-sitter-${g.name} ${g.rev.slice(0, 7)}'s s-expressions and ${name}'s special forms`,
    // (Emacs Lisp's characters `?\"`, `?(` are strings and brackets to a Common Lisp grammar:
    // such files' trees are wrong from there on, without an `ERROR`)
    inputs: (only) =>
      (only ?? corpus(id))
        .filter(
          (file) => !file.endsWith(".el") || !/\?\\?["()\[\]]/.test(fs.readFileSync(file, "utf8")),
        )
        .map((file) => ({ file, language: id })),
    async setup() {
      const { parser: p } = await parser(await wasm());
      parse = (code) => {
        const tree = p.parse(code)!;
        // (the top-level forms from the first with an `ERROR` in it on are left out: the tree
        // around an `ERROR` can have elements in the wrong lists, strings where code is, …)
        const top = elements(tree.rootNode, tree.rootNode.type === "ERROR", dialect === "cl");
        const bad = top.findIndex(hasError);
        if (bad >= 0) top.length = bad;
        tree.delete();
        return label(top);
      };
    },
    labels: (code) => parse!(code),
    async engines() {
      return { "tree-sitter": await nvimHighlighter(await wasm(), g.query) };
    },
    rows: ROWS,
    thresholds,
  };
}

export default oracle("Common Lisp", "lisp", "cl", {
  call: 0.95,
  "special form": 0.98,
  "function name": 0.97,
  "parameter decl": 0.97,
  "parameter use": 0.98,
  "global name": 0.98,
  "local decl": 0.98,
  "loop word": 0.95,
  data: 0.99,
  opaque: 0.98,
  other: 0.99,
});
