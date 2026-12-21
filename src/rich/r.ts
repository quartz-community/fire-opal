// Rich tokens for R: what Prism's R grammar leaves as plain text (it has no calls or names at all).
//
//   f(x), is.na(x), pkg::f(x)        f, is.na: function (a call: a name before `(`)
//   x$f(…), x@f(…)                   f: function (a member called)
//   x$name, x@slot                   name, slot: property-access (as JavaScript's `.x`)
//   f <- function(x, y = 1, ...)     f: function;  x, y: parameter (also `f = function`)
//   \(x) x + 1                       x: parameter (and its use)
//   f(n = 1), df[i, drop = FALSE]    n, drop: parameter (it names the callee's parameter)
//   function(x) x * 2                x: parameter (a parameter's use: see "Parameter uses")
//
// Prism already has keywords, `TRUE`, `NULL`, numbers, strings, operators (`<-`, `%in%`, `::`,
// `$`) and comments: those stay as they are. Namespaces (`pkg::`), a namespace's data
// (`pkg::name`), formulas' terms (`y ~ x`), variables and names in backticks stay plain.
//
// One pass over the units with a stack of brackets (a function's parameters, a call's arguments,
// braces, other) and a stack of functions (see "Parameter uses"). Every lookahead is the next
// units or a bracket's partner: linear.
import { isIdPart } from "../core/chars";
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  ID,
  identifier,
  isKeyword,
  isPunct,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  tokenText,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  // a name has dots in it (`is.na`, `.x`): Prism leaves `.` in names as plain text
  ascii: asciiIdentifiers("."),
  hash: false,
  tokens: {
    comment: TokenKind.LineSpace,
  },
};

const enum Role {
  Root,
  /** `{ … }`: statements */
  Brace,
  /** `function(…)`, `\(…)` */
  Params,
  /** a call's arguments `f(…)`, an index `x[…]` */
  Call,
  /** `for (…)` */
  For,
  /** anything else: `(…)` around an expression */
  Other,
}

interface Frame {
  role: Role;
  close: number;
  /** Call: at the start of an argument. Params: at a parameter's name. For: at its variable. */
  start: boolean;
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: in its function's
// code (from its name on: a default sees the parameters before it) and in the functions there (R's
// closures see the names around them). Braces, `if` and loops have no names of their own: a
// function's variables are its own. `x <- …` (`=` as a statement, `… -> x`) assigns the
// function's own `x` (its parameter, the same variable) or makes `x` a new variable of the
// function, which hides a parameter around it from the end of its statement (the `x` on the right
// is still the parameter); `for (x in …)` likewise, from its name. `<<-` assigns the `x` around
// it. A function's code is its braces, or the expression after its `)`, which ends at a `,` or
// `;`, its bracket's end or a line break no operator continues (early, where unsure: the
// parameters are then plain). Only the names that hide a visible parameter are bound.

/** The names in scope (reused: one classify at a time); a binding's owner is its function. */
const scope = new Scope();

interface Fn {
  /** Its id (a binding's owner). */
  owner: number;
  /** Where its bindings start. */
  mark: number;
  /** In its parameters (its code hasn't started). */
  params: boolean;
  /** Its braces' end, or -1: an expression's code. */
  end: number;
  /** An expression's code: the bracket depth it is in, and whether it has started. */
  depth: number;
  started: boolean;
}

/** A new variable that hides a parameter, bound at the end of its statement. */
interface Pending {
  name: string;
  owner: number;
  /** The functions and brackets open where it is. */
  fns: number;
  depth: number;
}

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined &&
  u.kind === TOKEN &&
  (u.type === "operator" || u.type === "percent-operator") &&
  u.text === text;

/** The unit before a line break carries the expression over it (`a +`, `a,`, `x <-`). */
function continues(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === OTHER) return u.text === "\\";
  if (u.kind !== TOKEN) return false;
  if (u.type === "operator" || u.type === "percent-operator") return true;
  if (u.type === "keyword")
    return u.text === "else" || u.text === "function" || u.text === "in" || u.text === "repeat";
  return u.type === "punctuation" && u.text === ",";
}

/** A character of an R name (`$` isn't one, as `isIdPart`'s JavaScript has it). */
const namePart = (c: number): boolean => c !== 0x24 && (c === 0x2e || isIdPart(c));

/** The last (or first) character of a stream item's text; -1 for none. */
function edge(item: string | Token | undefined, last: boolean): number {
  if (item === undefined) return -1;
  const s = typeof item === "string" ? item : tokenText(item);
  if (s.length === 0) return -1;
  return s.charCodeAt(last ? s.length - 1 : 0);
}

/**
 * A token that is a piece of a name (`my.function`, `is.if`: Prism's `\b` sees `.`), or a name
 * that is a piece of one around a token (`x.5`, `éif`): left alone.
 */
function inName(u: Unit, host: TokenStream): boolean {
  if (u.kind === ID) {
    const s = host[u.at] as string;
    if (u.offset === 0 && u.at > 0 && namePart(edge(host[u.at - 1], true))) return true;
    return u.end === s.length && namePart(edge(host[u.at + 1], false));
  }
  return namePart(edge(host[u.at - 1], true)) || namePart(edge(host[u.at + 1], false));
}

/** The unit before a `(` or `[` makes it a call or an index: a name, a call's result. */
function callee(u: Unit | undefined, host: TokenStream): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  if (u.type === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  // (`my.function(`: a name with a keyword in it)
  return u.type === "keyword" && inName(u, host);
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [{ role: Role.Root, close: -1, start: false }];
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** In a name in backticks (`` `my var` ``): left alone. */
  let tick = false;
  /** After `function` or `\`: the `(` opens its parameters. */
  let header = false;

  // scopes (see "Parameter uses")
  scope.clear();
  const fns: Fn[] = [];
  let owners = 0;
  const pending: Pending[] = [];
  const owner = (): number => (fns.length > 0 ? fns[fns.length - 1]!.owner : 0);
  /**
   * `x <- …` / `for (x in …)`: the function's own `x`, or a new variable that hides a parameter
   * around it (returned: true, to bind). False: not a parameter of any function here.
   */
  const declares = (name: string): boolean => {
    const b = scope.get(name);
    return b !== undefined && b.owner !== owner();
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const start = f.start;
    f.start = false;

    // ---- the end of functions' code, then of statements that make variables
    while (fns.length > 0) {
      const fn = fns[fns.length - 1]!;
      if (fn.params) break;
      let ends: boolean;
      if (fn.end >= 0) ends = i > fn.end;
      else if (!fn.started) {
        fn.started = true;
        ends = stack.length < fn.depth;
      } else
        ends =
          stack.length < fn.depth ||
          (stack.length === fn.depth &&
            (isPunct(u, ",") || isPunct(u, ";") || (u.nl && !continues(prev))));
      if (!ends) break;
      fns.pop();
      scope.unwind(fn.mark);
    }
    // (the latest first: they end in the order they were made, so the loop stops at the first
    // that goes on)
    while (pending.length > 0) {
      const p = pending[pending.length - 1]!;
      if (fns.length < p.fns) pending.pop();
      else if (
        fns.length === p.fns &&
        (stack.length < p.depth ||
          (stack.length === p.depth &&
            (isPunct(u, ",") || isPunct(u, ";") || (u.nl && !continues(prev)))))
      ) {
        scope.bind(p.name, false, p.owner);
        pending.pop();
      } else break;
    }
    if (u.nl) tick = false;

    if (u.kind === ID) {
      if (tick) {
        prev2 = prev;
        prev = u;
        continue;
      }
      let cls: string | undefined;
      const call = isPunct(next, "(") && !next!.nl;
      if (isOp(prev, "$") || isOp(prev, "@")) cls = call ? "function" : "property-access";
      else if (isOp(prev, "::") || (isOp(prev, ":") && isOp(prev2, "::"))) {
        // `pkg::f(`; a namespace's data stays plain
        if (call) cls = "function";
      } else if (isOp(next, "::")) {
        // a namespace: plain
      } else if (f.role === Role.Params && start) {
        cls = "parameter";
        scope.bind(identifier(u, host), true, owner());
      } else if (call) {
        cls = "function";
      } else if (f.role === Role.Call && start && isOp(next, "=")) {
        // a named argument
        cls = "parameter";
      } else {
        const op = next !== undefined && next.kind === TOKEN ? next.text : "";
        const assigns =
          (op === "<-" || (op === "=" && (f.role === Role.Root || f.role === Role.Brace))) &&
          isOp(next, op);
        const name = scope.size > 0 ? identifier(u, host) : "";
        if (assigns && isKeyword(units[i + 2], "function") && !inName(units[i + 2]!, host))
          // `f <- function(…)`
          cls = "function";
        if (name !== "") {
          if ((assigns || isOp(prev, "->")) && declares(name)) {
            pending.push({ name, owner: owner(), fns: fns.length, depth: stack.length });
          } else if (f.role === Role.For && start && declares(name)) {
            scope.bind(name, false, owner());
          } else if (cls === undefined) {
            const b = scope.lookup(u, host);
            if (b !== undefined && b.param) cls = "parameter";
          }
        }
      }
      if (cls !== undefined && !inName(u, host)) u.cls = cls;
      prev2 = prev;
      prev = u;
      continue;
    }

    if (u.kind === OTHER) {
      if (u.text === "`") tick = !tick;
      else if (u.text === "\\" && isPunct(next, "(")) header = true;
    } else if (u.kind === TOKEN && u.type === "punctuation") {
      const t = u.text;
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        if (close >= 0) {
          let role = Role.Other;
          if (t === "{") role = Role.Brace;
          else if (t === "(" && header) {
            role = Role.Params;
            fns.push({
              owner: ++owners,
              mark: scope.mark,
              params: true,
              end: -1,
              depth: 0,
              started: false,
            });
          } else if (t === "(" && isKeyword(prev, "for") && !inName(prev!, host)) role = Role.For;
          else if (callee(prev, host) || (t === "[" && isPunct(prev, "["))) role = Role.Call;
          stack.push({ role, close, start: role !== Role.Other && role !== Role.Brace });
        }
      } else if (t === ")" || t === "]" || t === "}") {
        if (partner[i]! >= 0 && stack.length > 1) {
          const popped = stack.pop()!;
          if (popped.role === Role.Params) {
            // the function's code: its braces, or an expression
            const fn = fns[fns.length - 1]!;
            fn.params = false;
            if (isPunct(next, "{") && partner[i + 1]! >= 0) fn.end = partner[i + 1]!;
            else fn.depth = stack.length;
          }
        }
      } else if (t === ",") {
        if (f.role === Role.Call || f.role === Role.Params) f.start = true;
      }
      header = false;
    } else if (u.kind === TOKEN && u.type === "keyword") {
      header = u.text === "function" && !inName(u, host);
    } else {
      header = false;
    }
    prev2 = prev;
    prev = u;
  }
}

export const r = refiner(LEXICON, classify);
