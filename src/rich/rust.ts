// Rich tokens for Rust: what Prism's Rust grammar leaves as plain text. Prism already colours
// capitalised names (`class-name`: types, traits, variants), `name(` and `name::<` (`function`),
// `fn` and type definitions' names, `a::b::` paths (`namespace`), macros, lifetimes, attributes and
// constants; what stays plain are lower-case names:
//
//   fn f(&self, mut x: T, (a, b): (u8, u8), Point { x, y }: Point)   x, a, b, y: parameter
//   |a, b: u8| …            a, b: parameter (a closure's parameters)
//   x.field                 field: property-access (`x.m(` is Prism's `function`)
//   struct S { pub x: T }   x: property;  enum E { V { x: T } }  x: property
//   S { x: 1, ..d }         x: property (struct literals and struct patterns)
//   let x: c_int = …, -> c_int, x as c_int, type A = c_int   c_int: class-name (lower-case types)
//   .map(String::from), str::parse, mem::drop   from, parse, drop: property-access (a path's last
//                           name not called: a function by reference, as JavaScript's `obj.attr`)
//   crate::m!(…)            ::m: property (Prism's macro colour; Prism's uncoloured path, wrapped)
//
// Ambiguities, left plain: shorthand fields (`S { x }`: a field and a variable at once), `let`
// and `match` bindings, paths in patterns (`E::v =>`: a constant) and in `pub(in a::b)`, names in
// `use` declarations, lower-case names in generic arguments of expressions (`f::<c_int>`), and a
// `{` that isn't followed by `name:` or `name,` (a block: Rust needs struct literals in
// `if`/`match` heads parenthesized, and a block never starts with `name:` or `name,`) or that ends
// a type (`-> T { x }`, `where T: C { x }`: a body).
//
// One pass over the units with a stack of brackets (parameters, patterns, struct bodies, struct
// literals, types, other), counting angle brackets (Prism's `<`/`>` are operators) where types
// and generic headers are read. A closure's parameters are a token of their own (Prism's
// `closure-params`): refined as a stream of their own. Every lookahead is at most two units ahead:
// linear.
import { isIdPart, isIdStart } from "../core/chars";
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isIdText,
  isPunct,
  isWord,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  type Unit,
  uncoloured,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  // line breaks mean nothing to Rust; a closure's parameters are refined as code of their own
  tokens: {
    comment: TokenKind.LineSpace,
    "closure-params": TokenKind.Code,
  },
};

const enum Role {
  /** A block, an item body, a file: statements and items. */
  Block,
  /** `fn f(…)`, a closure's `|…|`: patterns, then types after `:`. */
  Params,
  /** `fn(…)` (a function pointer type): types, or `name: type`. */
  FnType,
  /** A bracket in a parameter's pattern: `(a, b)`, `[a, ..]`, `Point { x, y }`. */
  Pattern,
  /** `struct S {…}`, an enum variant's `{…}`: fields. */
  Struct,
  /** `enum E {…}`: variants. */
  Enum,
  /** `S { x: … }`: a struct literal's or a struct pattern's fields. */
  Literal,
  /** Anything else: call arguments, tuples, arrays, a bracket in a type. */
  Other,
  /** `pub(in a::b)`: a module's path, left alone. */
  Vis,
}

const enum Stmt {
  None,
  /** `let`, `const X`, `static X`: a `:` starts the type. */
  Let,
  /** `type A`: a `=` starts the type. */
  Alias,
}

const enum Decl {
  None,
  Struct,
  Enum,
}

interface Frame {
  role: Role;
  close: number;
  /** In a type (to its end: `,`, `;`, `=`, `{`, `where`, … outside angle brackets). */
  type: boolean;
  /** The whole bracket is a type (a tuple or array type, a tuple struct's fields). */
  inherit: boolean;
  /** Open angle brackets in the type (or in the header being read). */
  angle: number;
  /** The type is a cast's (`x as *mut c_void`): it ends where a type can't go on. */
  cast: boolean;
  /** The cast's type has its name: only `::` and `<` go on. */
  castName: boolean;
  /** The type is a turbofish's (`f::<T>`): it ends with its `>`. */
  fish: boolean;
  /** Params: in a parameter's type (after its `:`). */
  typed: boolean;
  /** Pattern, Literal: a struct pattern's `{` (`name:` is a field). */
  struct: boolean;
  /** After `fn`: its parameters' `(` comes at angle 0. */
  fn: boolean;
  /** After `struct`/`union`/`enum`: its body. */
  decl: Decl;
  /** In the declaration's `where` clause. */
  where: boolean;
  stmt: Stmt;
  /** The role of the bracket that just closed (for `) ->`). */
  closed: Role | undefined;
  // ---- scopes (see "Parameter uses")
  /** Where its bindings start: unwound when it closes. */
  mark: number;
  /** A `fn`'s body: the gate around it, restored when it closes (-1: none). */
  outerGate: number;
  /** A `fn`'s parameters (after its `)`): bound at its body's `{`, dropped at `;`. */
  sig: string[] | undefined;
  /** A `let`'s names (that hide one), bound at its `;`. */
  pending: string[] | undefined;
  /** An `if let`'s / `while let`'s names, bound at `&&` or the block's `{`. */
  cond: string[] | undefined;
  /** A `for`'s names, bound in its block. */
  loop: string[] | undefined;
  /** An `if`/`while` (and its `else if`s): where its condition's names start (-1: none). */
  condMark: number;
  /** A block of such a statement: its end may end their scope. */
  chain: boolean;
  /** A closure's parameters bound here (its body ends at `,` or `;`): where (-1: none). */
  closureMark: number;
  /** After `match`: its `{` holds arms. */
  matchNext: boolean;
  /** A `match`'s arms: 0 in a pattern, 1 in a guard, 2 in the arm's value. */
  arms: boolean;
  armState: number;
  /** Where the arm's names start. */
  armMark: number;
  /** A block that is an arm's value (`=> {…}`): its end ends the arm. */
  armBody: boolean;
}

function reset(f: Frame, role: Role, close: number, type = false): Frame {
  f.role = role;
  f.close = close;
  f.type = type;
  f.inherit = type;
  f.angle = 0;
  f.cast = false;
  f.castName = false;
  f.fish = false;
  f.typed = false;
  f.struct = false;
  f.fn = false;
  f.decl = Decl.None;
  f.where = false;
  f.stmt = Stmt.None;
  f.closed = undefined;
  f.mark = scope.mark;
  f.outerGate = -1;
  f.sig = undefined;
  f.pending = undefined;
  f.cond = undefined;
  f.loop = undefined;
  f.condMark = -1;
  f.chain = false;
  f.closureMark = -1;
  f.matchNext = false;
  f.arms = false;
  f.armState = 0;
  f.armMark = 0;
  f.armBody = false;
  return f;
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does. A `fn` is a gate:
// its body sees only its own parameters (each binding has its `fn`'s id, and a lookup takes a
// binding of the `fn` it is in), while a closure sees the names around it. A `fn`'s parameters
// bind at its body's `{`; a closure's (Prism's `closure-params`, or `|a, b|` Prism leaves as
// operators) where it starts, to the end of its body: a `,` or `;` in its bracket, or the
// bracket's end. Blocks are scopes; the lower-case names of a pattern bind (not a struct
// pattern's field names, paths, calls): a `let`'s after its `;` (`let x = x.trim();`: the `x` on
// the right is the parameter), an `if let`'s / `while let`'s from its `&&` or block to the end of
// the `if`'s `else`s (their scopes end late, which leaves names plain), a `for`'s in its block, a
// `match` arm's in its guard and value (to its `,` or its block's end). Only the names that hide a
// visible parameter are bound. Macro arguments are names like others (format strings are strings);
// shorthand fields (`S { x }`), labels and paths' names stay plain.

/** The names in scope (reused: one classify at a time); a binding's owner is its `fn`. */
const scope = new Scope();

const enum Pat {
  Let,
  Cond,
  For,
  Arm,
}

/** The unit ends an operand: a `|` after it is an operator, not a closure's. */
function operand(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  if (t === "operator") return u.text === "?";
  if (t === "keyword") return u.text === "self" || u.text === "Self";
  return t !== "macro" && t !== "closure-params";
}

/**
 * A closure's parameters' names (Prism's `closure-params` token), outside their types; `out` and
 * whether they are plain names (a struct pattern's `{ x: a }` names a field: then all are names
 * that only hide).
 */
function closureNames(token: TokenStream, out: string[]): boolean {
  let depth = 0;
  let typed = false;
  let plain = true;
  const walk = (items: TokenStream): void => {
    for (const t of items) {
      if (typeof t === "string") {
        if (typed) continue;
        for (let k = 0; k < t.length;) {
          const c = t.charCodeAt(k);
          if (c === 0x5f || (c < 0x80 ? (c | 0x20) >= 0x61 && (c | 0x20) <= 0x7a : isIdStart(c))) {
            let e = k + 1;
            while (e < t.length) {
              const d = t.charCodeAt(e);
              if (
                d < 0x80
                  ? d === 0x5f ||
                    (d >= 0x30 && d <= 0x39) ||
                    ((d | 0x20) >= 0x61 && (d | 0x20) <= 0x7a)
                  : isIdPart(d)
              )
                e++;
              else break;
            }
            if (e - k > 1 || c !== 0x5f) out.push(t.slice(k, e));
            k = e;
          } else if (c >= 0x30 && c <= 0x39) {
            k++;
            while (k < t.length && isIdPart(t.charCodeAt(k))) k++;
          } else k++;
        }
        continue;
      }
      const text = typeof t.content === "string" ? t.content : "";
      if (t.type === "punctuation" || t.type === "operator") {
        if (text === "(" || text === "[") depth++;
        else if (text === "{") {
          depth++;
          plain = false;
        } else if (text === ")" || text === "]" || text === "}") depth--;
        else if (text === "<" || text === "<<") depth += text.length;
        else if (text === ">" || text === ">>") depth -= text.length;
        else if (text === ":" && depth === 0) typed = true;
        else if (text === "," && depth <= 0) typed = false;
      } else if (typeof t.content !== "string" && !typed) walk(t.content);
    }
  };
  walk(token);
  return plain;
}

// The frames, by depth: reused from one bracket and one stream to the next. A closure's
// parameters are refined after the stream around them (the engine queues them), never inside it.
const frames: Frame[] = [];

function frameAt(depth: number): Frame {
  let f = frames[depth];
  if (f === undefined) {
    f = reset({} as Frame, Role.Other, -1);
    frames[depth] = f;
  }
  return f;
}

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/** The angle brackets an operator opens (+) or closes (-): `<`, `<<`, `>`, `>>`. */
function angleOf(u: Unit): number {
  if (u.kind !== TOKEN || u.type !== "operator") return 0;
  const t = u.text;
  return t === "<" ? 1 : t === "<<" ? 2 : t === ">" ? -1 : t === ">>" ? -2 : 0;
}

/** `name` or `CONST`: a name that a `:` after makes a typed binding (`const X: T`). */
function binding(u: Unit | undefined): boolean {
  return (
    u !== undefined &&
    (u.kind === ID || (u.kind === TOKEN && (u.type === "constant" || u.type === "class-name")))
  );
}

/**
 * Prism's path after `crate`, `self` or `super` that ends with a name (`::ffi::c_int`, uncoloured:
 * `module-declaration` as `namespace`): wrapped whole, its `::` keep their colour.
 */
function pathName(u: Unit, host: TokenStream): boolean {
  if (u.kind !== TOKEN || u.type !== "module-declaration") return false;
  const token = tokenOf(u, host);
  const content = token.content;
  if (typeof content === "string") return false; // `mod name`
  const last = content[content.length - 1];
  return typeof last === "string" && isIdText(last.trim()) && uncoloured(token);
}

/** Prism's path before a name: `std::mem::` (`namespace`), `crate::a::` (`module-declaration`). */
function pathBefore(u: Unit | undefined, host: TokenStream): boolean {
  if (u === undefined || u.kind !== TOKEN) return false;
  if (u.type === "namespace") return true;
  if (u.type !== "module-declaration") return false;
  const content = tokenOf(u, host).content;
  if (typeof content === "string") return false; // `mod name`
  const last = content[content.length - 1];
  return last !== undefined && typeof last !== "string" && last.type === "punctuation";
}

/** A name right after a digit (`2b`): no name of its own. */
function afterDigit(u: Unit, host: TokenStream): boolean {
  if (u.offset === 0) return false;
  const c = (host[u.at] as string).charCodeAt(u.offset - 1);
  return c >= 0x30 && c <= 0x39;
}

/** What a cast's type goes on with: names, paths, `*mut`, `&`, `dyn`, generics. */
function castPart(u: Unit): boolean {
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "keyword") return u.text !== "as";
  if (t === "operator")
    return u.text === "*" || u.text === "&" || u.text === "&&" || angleOf(u) > 0;
  if (t === "punctuation") return u.text === "::" || u.text === "(" || u.text === "[";
  return (
    t === "class-name" ||
    t === "namespace" ||
    t === "module-declaration" ||
    t === "lifetime-annotation"
  );
}

/** A struct's name before its literal's `{`: `S`, `V3` (Prism's `constant`), `Self`, `S::<T>`. */
function named(u: Unit | undefined): boolean {
  return (
    u !== undefined &&
    u.kind === TOKEN &&
    (u.type === "class-name" ||
      u.type === "constant" ||
      (u.type === "keyword" && u.text === "Self") ||
      u.text === ">")
  );
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  let depth = 0;
  // a closure's parameters (`|a, b: T|`, a stream of their own): parameters
  const closure = units[0]!.kind === TOKEN && units[0]!.type === "closure-punctuation";
  if (!closure) scope.clear();
  reset(frameAt(0), closure ? Role.Params : Role.Block, -1);
  let prev: Unit | undefined;
  // scopes (see "Parameter uses")
  /** The `fn` the code is in (0: none). */
  let gate = 0;
  let gates = 0;
  /** A pattern being read: its frame's depth (-1: none), what it is, its names that hide one. */
  let patDepth = -1;
  let patKind = Pat.Let as Pat;
  let patNames: string[] = [];
  /** A `fn`'s parameters being read: the depth of their `(` (-1: none), and their names. */
  let sigDepth = -1;
  let sigNames: string[] = [];
  const startPattern = (kind: Pat): void => {
    patDepth = depth;
    patKind = kind;
    patNames = [];
  };
  /** Binds names that hide one, in the current `fn`. */
  const bindAll = (names: string[] | undefined, param: boolean): void => {
    if (names !== undefined) for (const name of names) scope.bind(name, param, gate);
  };
  /** A closure's parameters, from here to the end of its body. */
  const closureStart = (f: Frame, names: string[], param: boolean): void => {
    if (f.closureMark < 0) f.closureMark = scope.mark;
    for (const name of names)
      if (param || scope.get(name)?.owner === gate) scope.bind(name, param, gate);
  };
  /** The end of a `match` arm: its names end, the next pattern starts. */
  const endArm = (f: Frame): void => {
    scope.unwind(f.armMark);
    f.armState = 0;
    startPattern(Pat.Arm);
    f.armMark = scope.mark;
  };
  /** In a `use` declaration (`use a::b as c;`): its names are left alone. */
  let using = false;

  const mark = (u: Unit, cls: string) => {
    if (!glued(u, host) && !isWord(u, host, "_") && !afterDigit(u, host)) u.cls = cls;
  };
  const push = (role: Role, i: number, type = false): Frame => {
    const child = reset(frameAt(depth + 1), role, partner[i]!, type);
    // (an unpaired bracket opens nothing: it would never close)
    if (child.close > i) depth++;
    return child;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const next = units[i + 1];
    const f = frames[depth]!;
    const closed = f.closed;
    f.closed = undefined;

    // ---- closing brackets
    if (
      u.kind === TOKEN &&
      u.type === "punctuation" &&
      (u.text === ")" || u.text === "]" || u.text === "}")
    ) {
      if (partner[i]! >= 0) {
        while (depth > 0) {
          const popped = frames[depth]!;
          if (patDepth >= depth) patDepth = -1;
          if (sigDepth >= depth) {
            // a `fn`'s parameters: bound at its body
            if (sigDepth === depth) frames[depth - 1]!.sig = sigNames;
            sigDepth = -1;
          }
          depth--;
          scope.unwind(popped.mark);
          if (popped.outerGate >= 0) gate = popped.outerGate;
          const parent = frames[depth]!;
          if (popped.chain && !isKeyword(next, "else")) {
            // the end of an `if` (and its `else`s) or a `while`: its condition's names end
            if (parent.condMark >= 0) scope.unwind(parent.condMark);
            parent.condMark = -1;
          }
          if (popped.armBody && parent.arms) endArm(parent);
          if (popped.close === i) {
            parent.closed = popped.role;
            break;
          }
        }
      }
      prev = u;
      continue;
    }

    // ---- the end of a type (a `{` that ends one opens a body: `-> T {`, `impl T {`, `where … {`)
    let typeEnd = false;
    if (f.type && !f.inherit) {
      const t = u.kind === ID ? "" : u.text;
      if (
        (f.angle <= 0 && (t === "," || t === "{" || (t === "=" && u.type === "operator"))) ||
        (f.cast &&
          f.angle <= 0 &&
          (!castPart(u) || (f.castName && !isPunct(u, "::") && angleOf(u) <= 0))) ||
        t === ";" ||
        t === "=>" ||
        u.type === "closure-punctuation" ||
        isKeyword(u, "where") ||
        isKeyword(u, "else")
      ) {
        f.type = false;
        f.cast = false;
        f.castName = false;
        f.fish = false;
        f.angle = 0;
        if (f.role === Role.Params) f.typed = false;
        typeEnd = t === "{";
      }
    }

    // ---- in a type
    if (f.type) {
      if (f.cast && f.angle <= 0)
        f.castName =
          u.kind === ID ||
          (u.kind === TOKEN &&
            (u.type === "class-name" ||
              u.type === "module-declaration" ||
              (u.type === "keyword" &&
                u.text !== "mut" &&
                u.text !== "const" &&
                u.text !== "dyn")));
      if (u.kind === ID) {
        // `fn(x: T)`'s name, a type's name
        mark(u, f.role === Role.FnType && isPunct(next, ":") ? "parameter" : "class-name");
      } else if (u.kind === TOKEN) {
        const a = angleOf(u);
        if (a !== 0) {
          f.angle += a;
          if (f.fish && f.angle <= 0) {
            f.type = false;
            f.fish = false;
            f.angle = 0;
          }
        } else if (pathName(u, host)) u.cls = "class-name";
        else if (isPunct(u, "(")) push(isKeyword(prev, "fn") ? Role.FnType : Role.Other, i, true);
        else if (isPunct(u, "[")) push(Role.Other, i, true);
        else if (isPunct(u, "{")) push(Role.Block, i); // `Foo<{ N }>`
      }
      prev = u;
      continue;
    }

    if (u.kind === ID) {
      if (f.role === Role.Vis) {
        // `pub(in a::b)`: modules
      } else if (f.role === Role.Params || f.role === Role.Pattern) {
        // a binding in a parameter's pattern; `Point { x: a }`'s field
        const field = f.struct && isPunct(next, ":");
        mark(u, field ? "property" : "parameter");
        if (sigDepth >= 0 && !field) sigNames.push(identifier(u, host));
      } else if (isPunct(prev, ".")) {
        mark(u, isPunct(next, "(") ? "function" : "property-access");
      } else if ((f.role === Role.Struct || f.role === Role.Literal) && isPunct(next, ":")) {
        mark(u, "property");
      } else if (
        (isPunct(prev, "::") || pathBefore(prev, host)) &&
        !using &&
        patDepth < 0 &&
        !isPunct(next, "::") &&
        !isPunct(next, "(")
      ) {
        // `Type::method`, `str::parse`, `mem::drop` not called: a function (or a variant, a
        // constant) by reference, as `obj.attr` (a module goes on with `::`; a pattern's
        // `E::v` is left plain)
        mark(u, "property-access");
      } else if (isPunct(next, "(")) {
        // a call Prism misses (a name beyond ASCII)
        mark(u, "function");
      } else if (patDepth >= 0) {
        // a pattern's name (not a path's: `a::B`)
        if (scope.size > 0 && !isPunct(next, "::")) {
          const name = identifier(u, host);
          if (scope.get(name)?.owner === gate) patNames.push(name);
        }
      } else if (
        scope.size > 0 &&
        !using &&
        !isPunct(prev, "::") &&
        !(prev !== undefined && prev.kind === TOKEN && prev.type === "namespace") &&
        !(
          f.role === Role.Literal &&
          (isPunct(prev, "{") || isPunct(prev, ",")) &&
          (isPunct(next, ",") || isPunct(next, "}"))
        )
      ) {
        // a name's use (a shorthand field `S { x }` is a field too: plain)
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param && b.owner === gate) mark(u, "parameter");
      }
      prev = u;
      continue;
    }

    // `crate::f(…)`, `super::f(…)`: a call; `crate::m!(…)`: a macro (Prism's `macro` colour)
    if (pathName(u, host) && !using && (isPunct(next, "(") || isOp(next, "!"))) {
      u.cls = isPunct(next, "(") ? "function" : "property";
      prev = u;
      continue;
    }

    // ---- the parameters' and patterns' own punctuation
    if (f.role === Role.Params || f.role === Role.Pattern) {
      if (isPunct(u, ":") && f.role === Role.Params && !f.typed) {
        f.typed = true;
        f.type = true;
        f.angle = 0;
      } else if (isPunct(u, "(") || isPunct(u, "[")) {
        push(Role.Pattern, i);
      } else if (isPunct(u, "{")) {
        push(Role.Pattern, i).struct = true;
      }
      prev = u;
      continue;
    }

    // ---- headers: `fn f<T>(`, `struct S<T> where … {`
    if (f.fn || f.decl !== Decl.None) {
      const a = angleOf(u);
      if (a !== 0) f.angle += a;
    }
    if (u.kind === TOKEN && u.type === "keyword") {
      const k = u.text;
      if (k === "fn") {
        f.fn = true;
        f.angle = 0;
        f.sig = undefined;
      } else if (k === "let") {
        f.stmt = Stmt.Let;
        // `if let`, `while let`, `&& let`: names for the block; else a statement's
        startPattern(
          isKeyword(prev, "if") || isKeyword(prev, "while") || isOp(prev, "&&")
            ? Pat.Cond
            : Pat.Let,
        );
      } else if (k === "for" && !isOp(next, "<")) {
        startPattern(Pat.For);
      } else if (k === "in" && patDepth === depth && patKind === Pat.For) {
        f.loop = patNames;
        patDepth = -1;
      } else if (k === "if" && f.arms && f.armState === 0 && patDepth === depth) {
        // a guard: the arm's names are visible in it
        bindAll(patNames, false);
        patDepth = -1;
        f.armState = 1;
      } else if (k === "if" || k === "while") {
        if (f.condMark < 0) f.condMark = scope.mark;
      } else if (k === "match") {
        f.matchNext = true;
      } else if (
        k === "struct" ||
        k === "enum" ||
        // (`h.union(&mut h2)` calls a method named `union`)
        (k === "union" && !isPunct(next, "("))
      ) {
        f.decl = k === "enum" ? Decl.Enum : Decl.Struct;
        f.where = false;
        f.angle = 0;
      } else if (k === "as" && !using) {
        // a cast's type: `x as *mut libc::c_void`
        f.type = true;
        f.cast = true;
        f.angle = 0;
      } else if (k === "impl" && f.role !== Role.Other) {
        // an `impl` header (`impl<T> Trait for Type`) is types up to its `{`
        f.type = true;
        f.angle = 0;
      } else if (k === "where") {
        f.where = true;
      } else if (k === "use") {
        using = true;
      } else if (k === "const" || k === "static") {
        // `const X: T`, `static mut X: T` (not `const fn`, `const {`)
        const name = isKeyword(next, "mut") ? units[i + 2] : next;
        const colon = isKeyword(next, "mut") ? units[i + 3] : units[i + 2];
        if (binding(name) && isPunct(colon, ":")) f.stmt = Stmt.Let;
      } else if (k === "type" && f.role !== Role.Other) {
        f.stmt = Stmt.Alias;
      }
    } else if (isPunct(u, "(")) {
      if (f.fn && f.angle <= 0) {
        f.fn = false;
        const fnType = isKeyword(prev, "fn");
        push(fnType ? Role.FnType : Role.Params, i, fnType);
        if (!fnType && partner[i]! > i) {
          sigDepth = depth;
          sigNames = [];
        }
      } else if (f.decl !== Decl.None && f.angle <= 0 && !f.where) {
        // a tuple struct's fields: types
        f.decl = Decl.None;
        push(Role.Other, i, true);
      } else if (f.role === Role.Enum) {
        push(Role.Other, i, true);
      } else push(isKeyword(prev, "pub") ? Role.Vis : Role.Other, i);
    } else if (isPunct(u, "{")) {
      f.fn = false;
      f.stmt = Stmt.None;
      // (`fn f() where T: Copy { x }`: a body)
      const header = f.where;
      f.where = false;
      // (a pattern that didn't end before a block: a `for<'a>`, broken code)
      if (patDepth === depth && !named(prev)) patDepth = -1;
      if (f.cond !== undefined) {
        bindAll(f.cond, false);
        f.cond = undefined;
      }
      const sig = f.sig;
      const loop = f.loop;
      const matchArms = f.matchNext && patDepth < 0;
      f.sig = undefined;
      f.loop = undefined;
      f.matchNext = false;
      const before = depth;
      if (f.decl !== Decl.None) {
        push(f.decl === Decl.Enum ? Role.Enum : Role.Struct, i);
        f.decl = Decl.None;
      } else if (f.role === Role.Enum) {
        push(Role.Struct, i);
      } else if (
        !typeEnd &&
        !header &&
        next?.kind === ID &&
        (isPunct(units[i + 2], ":") ||
          ((named(prev) || prev?.kind === ID) && isPunct(units[i + 2], ",")) ||
          (named(prev) && isPunct(units[i + 2], "}")))
      ) {
        // `S { x: … }`: a block never starts with `name:`, nor with `name,`; `S { x }` after a
        // type's name (a block's `{ x }` gets nothing from it: only `name:` is a field); not
        // after a type (`-> T { x }`: a body)
        // (a lower-case struct's name: `iovec { iov_base: … }`, `iovec { iov_base, … }`)
        if (prev?.kind === ID && !isPunct(units[i - 2], ".")) mark(prev, "class-name");
        push(Role.Literal, i);
      } else {
        const block = push(Role.Block, i);
        if (depth > before) {
          block.chain = f.condMark >= 0;
          block.armBody = f.arms && isOp(prev, "=>");
          if (sig !== undefined) {
            // a `fn`'s body: a gate, its parameters
            block.outerGate = gate;
            gate = ++gates;
            bindAll(sig, true);
          } else if (loop !== undefined) bindAll(loop, false);
          if (matchArms) {
            block.arms = true;
            startPattern(Pat.Arm);
            block.armMark = scope.mark;
          }
        }
      }
    } else if (isPunct(u, "[")) {
      push(Role.Other, i);
    } else if (isPunct(u, ";")) {
      if (f.closureMark >= 0) {
        scope.unwind(f.closureMark);
        f.closureMark = -1;
      }
      if (patDepth === depth) {
        if (patKind === Pat.Let) f.pending = patNames;
        patDepth = -1;
      }
      // a `let`'s names, from here
      bindAll(f.pending, false);
      f.pending = undefined;
      f.sig = undefined;
      f.matchNext = false;
      using = false;
      f.fn = false;
      f.where = false;
      f.decl = Decl.None;
      f.stmt = Stmt.None;
    } else if (isPunct(u, ",")) {
      if (f.closureMark >= 0) {
        scope.unwind(f.closureMark);
        f.closureMark = -1;
      }
      if (f.arms && f.armState === 2) endArm(f);
    } else if (u.kind === TOKEN && u.type === "closure-params") {
      // a closure's parameters: bound to the end of its body
      const names: string[] = [];
      const plain = closureNames(tokenOf(u, host).content as TokenStream, names);
      closureStart(f, names, plain);
    } else if (isOp(u, "|") && !operand(prev) && patDepth < 0) {
      // a closure Prism doesn't know (`=> |x| …`): its parameters, to the next `|`
      let k = i + 1;
      let plain = true;
      while (k < n && k < i + 64) {
        const v = units[k]!;
        if (isOp(v, "|")) break;
        if (v.kind !== ID && !isPunct(v, ",") && !isKeyword(v, "mut")) plain = false;
        k++;
      }
      if (k < n && isOp(units[k], "|") && k < i + 64) {
        const names: string[] = [];
        for (let j = i + 1; j < k; j++) {
          const v = units[j]!;
          if (v.kind !== ID) continue;
          names.push(identifier(v, host));
          if (plain) mark(v, "parameter");
        }
        closureStart(f, names, plain);
        if (plain) {
          prev = units[k]!;
          i = k;
          continue;
        }
      }
    } else if (isOp(u, "&&") && f.cond !== undefined) {
      // `if let Some(x) = a && x > 0`
      bindAll(f.cond, false);
      f.cond = undefined;
    } else if (isOp(u, "=>") && f.arms) {
      if (patDepth === depth && f.armState === 0) bindAll(patNames, false);
      if (patDepth === depth) patDepth = -1;
      f.armState = 2;
    } else if (isPunct(u, ":")) {
      if (patDepth === depth && patKind === Pat.Let) {
        // `let x: T`
        f.pending = patNames;
        patDepth = -1;
      }
      if (f.stmt === Stmt.Let || f.role === Role.Struct) {
        f.stmt = Stmt.None;
        f.type = true;
        f.angle = 0;
      }
    } else if (isOp(u, "=")) {
      if (patDepth === depth && (patKind === Pat.Let || patKind === Pat.Cond)) {
        if (patKind === Pat.Let) f.pending = patNames;
        else f.cond = patNames;
        patDepth = -1;
      }
      if (f.stmt === Stmt.Alias && !f.fn) {
        f.type = true;
        f.angle = 0;
      }
      f.stmt = Stmt.None;
    } else if (isPunct(u, "::") && isOp(next, "<")) {
      // a turbofish: `size_of::<c_long>()`
      f.type = true;
      f.fish = true;
      f.angle = 0;
    } else if (isPunct(u, "->")) {
      // a return type: after a function's or a closure's parameters, a function pointer's
      if (
        closed === Role.Params ||
        closed === Role.FnType ||
        (prev !== undefined && prev.kind === TOKEN && prev.type === "closure-params")
      ) {
        f.type = true;
        f.angle = 0;
      }
    }
    prev = u;
  }
}

export const rust = refiner(LEXICON, classify);
