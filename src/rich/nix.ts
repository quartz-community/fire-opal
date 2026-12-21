// Rich tokens for Nix: what Prism's Nix grammar leaves as plain text.
//
//   { a = 1; b.c = 2; }              a, b, c: property (an attribute set's keys, `rec { }` too)
//   x.a.b, x.${y}.c                  a, b, c: property-access (a select's attributes)
//   f x, mkDerivation { … }          f, mkDerivation: function (a call: a name applied to an argument)
//   x: …, { a, b ? d, ... }@args: …  x, a, b, args: parameter (a lambda's parameters)
//   x: x + 1                         x: parameter (a parameter's use, also in `"${x}"`)
//
// Prism already has keywords (`let`, `in`, `with`, `inherit`, `builtins`, …), many builtins
// (`map`, `import`: `function`), strings, paths and numbers: those stay as they are. A `let`'s
// names, `inherit`'s names, `x ? a.b`'s attribute and `rec` stay plain; so does every piece of a
// name with a `-` (`foo-bar`, which Prism splits at the operator `-`) but a key's or a select's.
//
// One pass over the units with a stack of frames: brackets (`( … )`, a list, an attribute set,
// a lambda's formals, an interpolation's `${ … }`) and the constructs that end at a `;`, an `in`,
// a `then`, an `else` or a bracket's end (a `let`'s bindings and body, a lambda's body, `with`,
// `assert`, `if`). Every lookahead is the next unit or a bracket's partner: linear.
import { isIdPart } from "../core/chars";
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isPunct,
  isText,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

/** `[A-Za-z_][A-Za-z0-9_']*`: Nix's names (their `-` is Prism's operator: see `hyphened`). */
const ASCII = asciiIdentifiers();
ASCII[0x27] = 2;

const LEXICON: Lexicon = {
  ascii: ASCII,
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    // a string's interpolations (`"${x}"`) are code of their own
    string: TokenKind.Holder,
    interpolation: TokenKind.Code,
  },
};

const enum Role {
  /** The stream's top: an expression. */
  Root,
  /** `( … )`, an interpolation's `${ … }`: an expression. */
  Paren,
  /** `[ … ]`: its elements side by side are no call. */
  List,
  /** `{ a = …; }`, `rec { … }`: bindings. */
  Attrs,
  /** `{ a, b ? d, ... }` before `:` or `@`: a lambda's parameters. */
  Formals,
  /** `let` up to its `in`: bindings. */
  Let,
  /** `with e` and `assert e` up to their `;`. */
  Head,
  /** `inherit a b` (`inherit (e) a b`) up to its `;`. */
  Inherit,
  // ---- open-ended: they end at a `;`, `in`, `,` or bracket's end that isn't theirs
  /** `if c` (and its `then` branch) up to its `else`. */
  If,
  /** A lambda's body, a `let`'s, a `with`'s or an `assert`'s, an `else` branch. */
  Body,
}

interface Frame {
  role: Role;
  /** A bracket's partner (-1: none). */
  close: number;
  /** Where its bindings start (unwound at its end; -1: none). */
  mark: number;
  /** Attrs, Let: in a binding's attribute path (up to its `=`); `first`: its first attribute. */
  key: boolean;
  first: boolean;
  /** Formals: at a parameter's name (after `{` or `,`). */
  name: boolean;
  /** Names side by side are a list's elements, not a call. */
  list: boolean;
}

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();
/** The parameters visible at an interpolation's stream, for its own classify. */
const envs = new WeakMap<TokenStream, string[]>();
/** At most this many visible names are handed to an interpolation. */
const ENV_MAX = 64;

/** Whether a unit ends an operand: a name or a call after it is an argument. */
function endsOperand(u: Unit | undefined, host: TokenStream): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  if (t === "keyword")
    return u.text === "null" || u.text === "builtins" || u.text === "or" || gluedToken(u, host);
  return t === "string" || t === "url" || t === "number" || t === "boolean" || t === "function";
}

/** Whether a unit starts an argument: a name before it is a call (`f x`, `f { … }`). */
function startsOperand(u: Unit | undefined, host: TokenStream): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "punctuation") return u.text === "(" || u.text === "[" || u.text === "{";
  if (t === "keyword") return u.text === "null" || u.text === "builtins";
  return t === "string" || t === "url" || t === "number" || t === "boolean" || t === "function";
}

/** A `-` operator token at `at` in the host. */
function hyphen(host: TokenStream, at: number): boolean {
  const x = host[at];
  return x !== undefined && typeof x !== "string" && x.type === "operator" && x.content === "-";
}

/** The first (or last) character of a host item: a string's, or a token's text (-1: none). */
function edge(host: TokenStream, at: number, last: boolean): number {
  const x = host[at];
  if (x === undefined) return -1;
  const s = typeof x === "string" ? x : typeof x.content === "string" ? x.content : "";
  return s.length ? s.charCodeAt(last ? s.length - 1 : 0) : -1;
}

/** A name's character (or a digit, or `'`): what a `-` joins into one name (`a-b`, `x-1`). */
const namePart = (c: number): boolean => c === 0x27 || (c >= 0 && isIdPart(c));

/**
 * Whether the host item at `at` is part of a name with a `-` in it (`foo-bar`, `in-tree`, `x-1`):
 * Nix's names take `-`, Prism's operator `-` splits them. Touching a `-` that touches a name's
 * character on its other side.
 */
function hyphened(host: TokenStream, at: number, start: boolean, end: boolean): boolean {
  return (
    (end && hyphen(host, at + 1) && namePart(edge(host, at + 2, false))) ||
    (start && hyphen(host, at - 1) && namePart(edge(host, at - 2, true)))
  );
}

/** An identifier unit that is a piece of a name with a `-` (see `hyphened`). */
const hyphenedId = (u: Unit, host: TokenStream): boolean =>
  hyphened(host, u.at, u.offset === 0, u.end === (host[u.at] as string).length);

/** A keyword (or other) token that is a piece of a longer name (`in-tree`, `éin`, `with'`). */
function gluedToken(u: Unit, host: TokenStream): boolean {
  return (
    namePart(edge(host, u.at - 1, true)) ||
    namePart(edge(host, u.at + 1, false)) ||
    hyphened(host, u.at, true, true)
  );
}

/** Hands the parameters visible now to the interpolations of a string token. */
function handOver(t: Token): void {
  const content = t.content;
  if (typeof content === "string") return;
  let handed: string[] | undefined;
  for (let k = 0; k < content.length; k++) {
    const x = content[k]!;
    if (typeof x === "string" || x.type !== "interpolation" || typeof x.content === "string")
      continue;
    handed ??= scope.parameters(ENV_MAX) ?? [];
    if (handed.length) envs.set(x.content, handed);
  }
}

// ---- What `let`s and `rec { }`s bind
//
// A `let`'s names (and a `rec` set's keys) are visible in all of it, before their bindings too:
// a first pass finds each one's names (their bindings' first attributes and the names they
// inherit), so the main pass binds them where the `let` (the `{`) is. Only those that hide a
// visible parameter are bound. The pass runs once a stream has a parameter.

interface Level {
  /** The unit of the `let` or the `rec` set's `{` (-1: another bracket). */
  at: number;
  let: boolean;
  /** A bracket's partner. */
  close: number;
  /** At a binding's start. */
  key: boolean;
  /** In `inherit`'s names. */
  inherit: boolean;
  /** `with`s and `assert`s whose `;` is still to come. */
  heads: number;
}

function declarations(
  units: Unit[],
  partner: Int32Array,
  host: TokenStream,
): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const levels: Level[] = [{ at: -1, let: false, close: -1, key: false, inherit: false, heads: 0 }];
  const add = (at: number, name: string) => {
    const list = out.get(at);
    if (list === undefined) out.set(at, [name]);
    else list.push(name);
  };
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    const top = levels[levels.length - 1]!;
    const key = top.key;
    top.key = false;
    if (u.kind === ID) {
      if (top.at >= 0 && (key || top.inherit) && !hyphenedId(u, host) && !glued(u, host))
        add(top.at, identifier(u, host));
      continue;
    }
    if (u.kind !== TOKEN) continue;
    if (u.type === "punctuation") {
      const t = u.text;
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        const rec = t === "{" && isRec(units[i - 1], host);
        levels.push({ at: rec ? i : -1, let: false, close, key: rec, inherit: false, heads: 0 });
      } else if ((t === ")" || t === "]" || t === "}") && partner[i]! >= 0) {
        while (levels.length > 1 && levels.pop()!.close !== i) {
          /* (the `let`s left open in it end with it) */
        }
      } else if (t === ";") {
        if (top.heads > 0) top.heads--;
        else if (top.at >= 0) {
          top.key = true;
          top.inherit = false;
        }
      }
    } else if (u.type === "keyword" && !gluedToken(u, host)) {
      const t = u.text;
      if (t === "let")
        levels.push({ at: i, let: true, close: -1, key: true, inherit: false, heads: 0 });
      else if (t === "in") {
        if (top.let) levels.pop();
      } else if (t === "with" || t === "assert") top.heads++;
      else if (t === "inherit" && key) top.inherit = true;
    }
  }
  return out;
}

/** The unit before a `{` is `rec`: a recursive attribute set. */
const isRec = (u: Unit | undefined, host: TokenStream): boolean =>
  u !== undefined && u.kind === ID && isWordRec(u, host);
function isWordRec(u: Unit, host: TokenStream): boolean {
  const s = host[u.at] as string;
  return u.end - u.offset === 3 && s.startsWith("rec", u.offset) && !glued(u, host);
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  scope.clear();
  const env = envs.get(host);
  if (env !== undefined) for (const name of env) scope.bind(name, true, 0);
  const frame = (role: Role, close: number, mark: number, list: boolean): Frame => ({
    role,
    close,
    mark,
    key: role === Role.Attrs || role === Role.Let,
    first: true,
    name: role === Role.Formals,
    list,
  });
  const stack: Frame[] = [frame(Role.Root, -1, -1, false)];
  let decls: Map<number, string[]> | undefined;
  // The lambdas whose parameters wait for their `:`: where each one's bindings start, and the
  // stack's depth at its head (a lambda in a formal's default is another, deeper one)
  const heads: number[] = [];
  const headDepths: number[] = [];
  let prev: Unit | undefined;

  const pop = (): void => {
    const f = stack.pop()!;
    if (f.mark >= 0) scope.unwind(f.mark);
  };
  /** Ends the open-ended frames on top (down to an `If` with `stopAtIf`). */
  const closeOpen = (stopAtIf: boolean): void => {
    for (;;) {
      const f = stack[stack.length - 1]!;
      if (f.role === Role.Body || (f.role === Role.If && !stopAtIf)) pop();
      else break;
    }
  };
  /** A lambda's parameters with no `:` after them bind nothing. */
  const dropLambda = (): void => {
    while (heads.length && headDepths[headDepths.length - 1]! >= stack.length) {
      scope.unwind(heads.pop()!);
      headDepths.pop();
    }
  };
  /** A lambda's head starts here (unless one has at this depth: `args@{ … }`). */
  const startHead = (): void => {
    if (headDepths.length && headDepths[headDepths.length - 1] === stack.length) return;
    heads.push(scope.mark);
    headDepths.push(stack.length);
  };
  /** Binds the names a `let` (a `rec` set) at unit `i` has that hide a visible name. */
  const hide = (i: number): void => {
    if (scope.size === 0) return;
    decls ??= declarations(units, partner, host);
    const names = decls.get(i);
    if (names !== undefined)
      for (const name of names) if (scope.get(name) !== undefined) scope.bind(name, false, 0);
  };
  const bindParameter = (u: Unit): void => {
    startHead();
    scope.bind(identifier(u, host), true, 0);
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];

    if (u.kind === ID) {
      const pieces = hyphenedId(u, host);
      let cls: string | undefined;
      if ((f.role === Role.Attrs || f.role === Role.Let) && f.key) {
        // a binding's attribute path: a set's keys; a `let`'s first is its name
        if (!(f.role === Role.Let && f.first) && !isRec(u, host)) cls = "property";
      } else if (f.role === Role.Formals && f.name) {
        // (the lambda's head started at the `{`)
        if (!pieces) {
          cls = "parameter";
          scope.bind(identifier(u, host), true, 0);
        }
        f.name = false;
      } else if (f.role === Role.Inherit) {
        // (an inherited name: plain)
      } else if (isPunct(prev, ".")) cls = "property-access";
      else if (isText(prev, "?") && !(f.role === Role.Formals)) {
        // `x ? a.b`: an attribute's name
      } else if (pieces) {
        // a piece of `a-b`: a key's or a select's piece takes the class of the piece before
        const before = units[i - 2];
        if (
          isText(prev, "-") &&
          before !== undefined &&
          before.kind === ID &&
          (before.cls === "property" || before.cls === "property-access")
        )
          cls = before.cls;
      } else if (isPunct(next, ":") || (isText(next, "@") && isPunct(units[i + 2], "{"))) {
        // `x: …`, `args@{ … }: …`
        cls = "parameter";
        bindParameter(u);
      } else if (isRec(u, host) && isPunct(next, "{")) {
        // `rec { … }`
      } else if (!f.list && !endsOperand(prev, host) && startsOperand(next, host)) cls = "function";
      else if (scope.size > 0) {
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param) cls = "parameter";
      }
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      prev = u;
      continue;
    }

    if (u.kind === TOKEN) {
      const t = u.text;
      const type = u.type;
      if (type === "punctuation") {
        if (t === "(" || t === "[" || t === "{") {
          const close = partner[i]!;
          let role = t === "(" ? Role.Paren : t === "[" ? Role.List : Role.Attrs;
          let mark = -1;
          if (role === Role.Attrs) {
            if (prev !== undefined && prev.kind === TOKEN && prev.type === "antiquotation")
              role = Role.Paren;
            else if (
              isText(prev, "@") ||
              (close >= 0 && (isPunct(units[close + 1], ":") || isText(units[close + 1], "@")))
            ) {
              role = Role.Formals;
              startHead();
            } else if (isRec(prev, host)) {
              mark = scope.mark;
              hide(i);
            }
          }
          stack.push(frame(role, close, mark, role === Role.List));
        } else if (t === ")" || t === "]" || t === "}") {
          if (partner[i]! >= 0) {
            let formals = false;
            while (stack.length > 1) {
              const top = stack[stack.length - 1]!;
              pop();
              if (top.close === i) {
                formals = top.role === Role.Formals;
                break;
              }
            }
            // (a lambda's formals: their names wait for its `:`)
            if (!formals) dropLambda();
          }
        } else if (t === ";") {
          closeOpen(false);
          const top = stack[stack.length - 1]!;
          if (top.role === Role.Head) top.role = Role.Body;
          else {
            if (top.role === Role.Inherit) pop();
            const owner = stack[stack.length - 1]!;
            if (owner.role === Role.Attrs || owner.role === Role.Let) {
              owner.key = true;
              owner.first = true;
            }
          }
          dropLambda();
        } else if (t === ",") {
          closeOpen(false);
          const top = stack[stack.length - 1]!;
          if (top.role === Role.Formals) top.name = true;
        } else if (t === ":") {
          let mark = -1;
          if (headDepths.length && headDepths[headDepths.length - 1] === stack.length) {
            headDepths.pop();
            mark = heads.pop()!;
          }
          stack.push(frame(Role.Body, -1, mark, f.list));
        } else if (t === "." && f.key) f.first = false;
      } else if (type === "operator") {
        if (t === "=") {
          if (f.role === Role.Attrs || f.role === Role.Let) f.key = false;
        }
      } else if (type === "keyword" && !gluedToken(u, host)) {
        switch (t) {
          case "let": {
            const mark = scope.mark;
            hide(i);
            stack.push(frame(Role.Let, -1, mark, false));
            break;
          }
          case "in":
            closeOpen(false);
            if (stack[stack.length - 1]!.role === Role.Let)
              stack[stack.length - 1]!.role = Role.Body;
            dropLambda();
            break;
          case "with":
          case "assert":
            stack.push(frame(Role.Head, -1, -1, false));
            break;
          case "inherit":
            if ((f.role === Role.Attrs || f.role === Role.Let) && f.key) {
              f.key = false;
              stack.push(frame(Role.Inherit, -1, -1, false));
            }
            break;
          case "if":
            stack.push(frame(Role.If, -1, -1, false));
            break;
          case "then":
            closeOpen(true);
            dropLambda();
            break;
          case "else": {
            closeOpen(true);
            const top = stack[stack.length - 1]!;
            if (top.role === Role.If) top.role = Role.Body;
            dropLambda();
            break;
          }
          default:
        }
      } else {
        // a string's interpolations see the parameters visible here
        if (type === "string" && t === "" && scope.size > 0) handOver(tokenOf(u, host));
      }
    }
    prev = u;
  }
}

export const nix = refiner(LEXICON, classify);
