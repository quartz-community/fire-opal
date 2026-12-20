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
//
// Ambiguities, left plain: shorthand fields (`S { x }`: a field and a variable at once), `let`
// and `match` bindings, paths' last names that aren't called (`a::b::c`), names in `use`
// declarations, lower-case names in generic arguments of expressions (`f::<c_int>`), and a `{`
// that isn't followed by `name:` (a block: Rust needs struct literals in `if`/`match` heads
// parenthesized, and a block never starts with `name:`).
//
// One pass over the units with a stack of brackets (parameters, patterns, struct bodies, struct
// literals, types, other), counting angle brackets (Prism's `<`/`>` are operators) where types
// and generic headers are read. A closure's parameters are a token of their own (Prism's
// `closure-params`): refined as a stream of their own. Every lookahead is at most two units ahead:
// linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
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
  return f;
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

/** A struct's name before its literal's `{`: `S`, `Self`, `S::<T>`. */
function named(u: Unit | undefined): boolean {
  return (
    u !== undefined &&
    u.kind === TOKEN &&
    (u.type === "class-name" || (u.type === "keyword" && u.text === "Self") || u.text === ">")
  );
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  let depth = 0;
  // a closure's parameters (`|a, b: T|`, a stream of their own): parameters
  const closure = units[0]!.kind === TOKEN && units[0]!.type === "closure-punctuation";
  reset(frameAt(0), closure ? Role.Params : Role.Block, -1);
  let prev: Unit | undefined;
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
          depth--;
          if (popped.close === i) {
            frames[depth]!.closed = popped.role;
            break;
          }
        }
      }
      prev = u;
      continue;
    }

    // ---- the end of a type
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
      if (f.role === Role.Params || f.role === Role.Pattern) {
        // a binding in a parameter's pattern; `Point { x: a }`'s field
        mark(u, f.struct && isPunct(next, ":") ? "property" : "parameter");
      } else if (isPunct(prev, ".")) {
        mark(u, isPunct(next, "(") ? "function" : "property-access");
      } else if ((f.role === Role.Struct || f.role === Role.Literal) && isPunct(next, ":")) {
        mark(u, "property");
      } else if (isPunct(next, "(")) {
        // a call Prism misses (a name beyond ASCII)
        mark(u, "function");
      }
      prev = u;
      continue;
    }

    // `crate::f(…)`, `super::f(…)`: a call
    if (pathName(u, host) && isPunct(next, "(") && !using) {
      u.cls = "function";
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
      } else if (k === "let") {
        f.stmt = Stmt.Let;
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
        push(isKeyword(prev, "fn") ? Role.FnType : Role.Params, i, isKeyword(prev, "fn"));
      } else if (f.decl !== Decl.None && f.angle <= 0 && !f.where) {
        // a tuple struct's fields: types
        f.decl = Decl.None;
        push(Role.Other, i, true);
      } else if (f.role === Role.Enum) {
        push(Role.Other, i, true);
      } else push(Role.Other, i);
    } else if (isPunct(u, "{")) {
      f.fn = false;
      f.stmt = Stmt.None;
      if (f.decl !== Decl.None) {
        push(f.decl === Decl.Enum ? Role.Enum : Role.Struct, i);
        f.decl = Decl.None;
      } else if (f.role === Role.Enum) {
        push(Role.Struct, i);
      } else if (
        next?.kind === ID &&
        (isPunct(units[i + 2], ":") ||
          (named(prev) && (isPunct(units[i + 2], ",") || isPunct(units[i + 2], "}"))))
      ) {
        // `S { x: … }`: a block never starts with `name:`; `S { x, y: … }` after a type's name
        // (a block's `{ x }` gets nothing from it: only `name:` is a field)
        // (a lower-case struct's name: `iovec { iov_base: … }`)
        if (prev?.kind === ID && !isPunct(units[i - 2], ".")) mark(prev, "class-name");
        push(Role.Literal, i);
      } else push(Role.Block, i);
    } else if (isPunct(u, "[")) {
      push(Role.Other, i);
    } else if (isPunct(u, ";")) {
      using = false;
      f.fn = false;
      f.decl = Decl.None;
      f.stmt = Stmt.None;
    } else if (isPunct(u, ":")) {
      if (f.stmt === Stmt.Let || f.role === Role.Struct) {
        f.stmt = Stmt.None;
        f.type = true;
        f.angle = 0;
      }
    } else if (isOp(u, "=")) {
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
