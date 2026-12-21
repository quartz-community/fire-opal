// Rich tokens for V: what Prism's V grammar leaves as plain text (it has keywords, the builtin
// types (`int`, `string`: `builtin`), `name(` as `function`, a declaration's name (`struct Foo`:
// `class-name`); no other types, fields or parameters).
//
//   fn (mut c Config) add[T](item T, opts ?Opts) !Item {   c, item, opts: parameter;  Config, T, Opts, Item: class-name;  add: function
//   struct Config {                Config: Prism's;
//       Base                       Base: class-name (an embedded struct)
//   pub mut:
//       items []Item = [] @[json]  items: property;  Item: class-name
//   }
//   enum Color { red  green = 2 }  red, green: property
//   interface Shape { area() f64  name string }   name: property
//   type Expr = Add | Num          Add, Num: class-name
//   Point{x: 1}, &Point{…}, []T{len: n}, f(a, name: 'x')   Point, T: class-name;  x, len, name: property
//   x.y, .red                      y, red: property-access (`x.f(` is Prism's `function`)
//   x as T, x is T, map[K]V, []T, ?T, !T, &T, chan T, fn (T) U, pkg.T   T, U, K, V: class-name
//
// Ambiguities, left plain: a module or variable before `.` (`os.args`, `p.x`), `match` arms (a
// type's or a value's: `Add { … }`), generic calls (`f[int](x)`: an index?), map literals' keys,
// `sizeof(x)` and `typeof(x)` (a type or an expression),
// labels, attributes (`@[json: 'x']`, `[inline]`), the names a statement declares (`x := …`).
//
// Parameters' uses: a function's receiver and parameters are visible in its body. V forbids
// shadowing (no name can hide a parameter), and a closure (`fn [x] (a int) {…}`) sees only its
// own parameters and what its capture list names: a binding's `owner` is its function.
//
// One pass over the units with a stack of brackets (a block, a struct's, an interface's or an
// enum's body, parameters, type arguments, a literal, arguments, a `match`'s arms, an attribute).
// Types are read by a small state machine on each frame (`Ty`). Every lookahead is the next unit
// or two or a bracket's partner; a parameter list is scanned once at its `(` to tell names from
// types (all named or all unnamed), skipping nested brackets: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
  isText,
  isWord,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  tokens: {
    // block comments can hold line breaks, which end statements
    comment: TokenKind.Space,
    // a string's `${…}` is code of its own
    string: TokenKind.Holder,
    interpolation: TokenKind.Holder,
    "interpolation-expression": TokenKind.Code,
    "interpolation-punctuation": TokenKind.Skip,
  },
};

const enum Role {
  /** A block or the file: statements, one per line. */
  Block,
  /** `struct {…}`, `union {…}`: fields, one per line (`pub mut:` sections). */
  Struct,
  /** `interface {…}`: methods and fields, one per line. */
  Interface,
  /** `enum {…}`: values. */
  Enum,
  /** `fn (…)`: parameters (named or not), a receiver. */
  Params,
  /** `fn f[T]`: type parameters. */
  TypeParams,
  /** Types, comma-separated: `T[K]`, `map[K]`, `(int, string)`. */
  TypeArgs,
  /** `T{…}`: a struct's or an array's initializer (`key: value`). */
  Literal,
  /** `match x {…}`: arms (`values {…}`). */
  Match,
  /** Attributes, imports, a capture list: left alone. */
  Skip,
  /** Anything else: arguments (`name: value`), parentheses, an index, an array literal. */
  Other,
}

const enum Ty {
  None,
  /** A type starts at the next unit. */
  Start,
  /** After a type's name: `.` qualifies it, `[` (no space before) opens its type arguments. */
  Name,
  /** After `pkg.`: the type's name. */
  Qual,
  /** After a type that ended: a `{` next opens an initializer (in an expression). */
  Done,
  /** After `map`: `[K]`, then the type. */
  Map,
  /** After `fn` in a type: its parameters. */
  Func,
  /** After `fn` starting a declaration: a receiver, or the name. */
  FuncDecl,
  /** After a function's name: type parameters, parameters. */
  FuncName,
  /** After a signature's parameters: a result on the same line (a list, or a type). */
  Result,
  /** After `struct` in a type: its body. */
  Struct,
}

interface Frame {
  role: Role;
  close: number;
  /** Statements end at line breaks (blocks, bodies, a `match`'s arms). */
  lines: boolean;
  /** The next unit starts a statement, an element, a parameter. */
  fresh: boolean;
  ty: Ty;
  after: Ty;
  /** Params: the list has names (`a int`); its names go to the parent's `sig` (`collect`). */
  named: boolean;
  collect: boolean;
  /** In an `if`/`for`/`match`/`lock`/`select` header: a `{` is its block. */
  header: boolean;
  /** The header is a `match`'s: its block holds arms. */
  match: boolean;
  /** A signature has been read: the next `{` is its body. */
  awaitBody: boolean;
  /** A signature's parameters (and a closure's captures), bound in its body. */
  sig: string[] | undefined;
  /** A `type A = B | C` statement: `|` starts a type. */
  sum: boolean;
  /** A literal's keys are a struct's or an array's (not a map's). */
  keyed: boolean;
  mark: number;
  /** The function whose code this is (a binding's owner). */
  fn: number;
}

const scope = new Scope();
const frames: Frame[] = [];

function reset(f: Frame, role: Role, close: number): Frame {
  f.role = role;
  f.close = close;
  f.lines =
    role === Role.Block ||
    role === Role.Struct ||
    role === Role.Interface ||
    role === Role.Enum ||
    role === Role.Match;
  f.fresh = true;
  f.ty = role === Role.TypeArgs ? Ty.Start : Ty.None;
  f.after = Ty.None;
  f.named = false;
  f.collect = false;
  f.header = false;
  f.match = false;
  f.awaitBody = false;
  f.sig = undefined;
  f.sum = false;
  f.keyed = true;
  f.mark = scope.mark;
  f.fn = 0;
  return f;
}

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
const isTok = (u: Unit | undefined, type: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === type;

/** A unit that can start a type (after a parameter's or a field's name). */
function startsType(u: Unit | undefined): boolean {
  if (u === undefined || u.nl) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "builtin" || t === "generic" || t === "class-name") return true;
  if (t === "keyword") {
    const k = u.text;
    return k === "fn" || k === "chan" || k === "struct" || k === "shared" || k === "atomic";
  }
  if (t === "operator")
    return (
      u.text === "?" || u.text === "!" || u.text === "&" || u.text === "&&" || u.text === "..."
    );
  return t === "punctuation" && (u.text === "[" || u.text === "(");
}

/** An operand before a `[` makes it an index. */
function operand(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  if (t === "operator") return u.text === "?" || u.text === "!";
  return t !== "keyword";
}

/**
 * Whether a line break after this unit ends a statement: after a name, a literal, a closing
 * bracket, `:` (a section's, a label's), `?`/`!` (an option's propagation), `++`, `--`,
 * `return`, `break`, `continue`.
 */
function endsLine(u: Unit | undefined): boolean {
  if (u === undefined || u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  // (`pub mut:`, a label's `outer:`)
  if (t === "punctuation")
    return u.text === ")" || u.text === "]" || u.text === "}" || u.text === ":";
  if (t === "operator")
    return u.text === "?" || u.text === "!" || u.text === "++" || u.text === "--";
  if (t === "keyword") {
    const k = u.text;
    return k === "return" || k === "break" || k === "continue" || k === "none";
  }
  return true;
}

/** A unit at a line's start that continues the statement before: a binary operator, `.`. */
function continues(u: Unit): boolean {
  if (u.kind !== TOKEN) return false;
  if (u.type === "punctuation") return u.text === ".";
  if (u.type !== "operator") return false;
  const t = u.text;
  return (
    t === "||" ||
    t === "&&" ||
    t === "|" ||
    t === "==" ||
    t === "!=" ||
    t === "<" ||
    t === ">" ||
    t === "<=" ||
    t === ">=" ||
    t === "+" ||
    t === "/" ||
    t === "%" ||
    t === "^" ||
    t === ">>"
  );
}

/** Whether the parameter list from `open` to `close` has names: an element of two parts. */
function namedList(units: Unit[], partner: Int32Array, open: number, close: number): boolean {
  let start = true;
  for (let k = open + 1; k < close; k++) {
    const u = units[k]!;
    if (start) {
      start = false;
      // (`mut x T`; `fn (mut T)`: a type's)
      let j = k;
      while (isKeyword(units[j], "mut") || isKeyword(units[j], "shared")) j++;
      const w = units[j]!;
      if (w.kind === ID && j + 1 < close) {
        const nx = units[j + 1]!;
        if (isPunct(nx, "[") && !spaceBeforeUnit(nx)) {
          // `T[K]`: a generic type, unless a type follows its `]`
          const p = partner[j + 1]!;
          if (p > 0 && p + 1 < close && !isPunct(units[p + 1], ",")) return true;
        } else if (!isPunct(nx, ",") && !isPunct(nx, ".")) return true;
      }
    }
    if (isPunct(u, ",")) start = true;
    else if ((isPunct(u, "(") || isPunct(u, "[") || isPunct(u, "{")) && partner[k]! > k)
      k = partner[k]!;
  }
  return false;
}

/** The host the units come from (`spaceBeforeUnit` reads it). */
let hostNow: TokenStream = [];
/** Whether a token unit has a space (or line break) right before it. */
function spaceBeforeUnit(u: Unit): boolean {
  if (u.nl) return true;
  const before = hostNow[u.at - 1];
  if (typeof before !== "string" || before.length === 0) return false;
  const c = before.charCodeAt(before.length - 1);
  return c === 0x20 || c === 0x09;
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  hostNow = host;
  scope.clear();
  let depth = 0;
  let fns = 0;
  /** The unit the current statement started at. */
  let stmtAt = -1;
  reset(frameAt(0), Role.Block, -1);

  const mark = (u: Unit | undefined, cls: string): void => {
    if (u !== undefined && u.kind === ID && !glued(u, host)) u.cls = cls;
  };
  const push = (f: Frame, role: Role, i: number, after = Ty.None): Frame => {
    const c = reset(frameAt(depth + 1), role, partner[i]!);
    c.after = after;
    c.fn = f.fn;
    if (c.close > i) depth++;
    f.ty = Ty.None;
    return c;
  };
  const pushParams = (f: Frame, i: number, after: Ty, collect: boolean): void => {
    const c = push(f, Role.Params, i, after);
    c.named = namedList(units, partner, i, partner[i]!);
    c.collect = collect && c.named;
    if (!c.named) c.ty = Ty.Start;
  };
  /** A `{` after a type, in an expression: an initializer (not in a header, not a body). */
  const literalAt = (f: Frame, i: number): boolean => {
    const u = units[i];
    return (
      isPunct(u, "{") &&
      !u!.nl &&
      partner[i]! > i &&
      !f.header &&
      !f.awaitBody &&
      f.role !== Role.Match &&
      f.role !== Role.Struct &&
      f.role !== Role.Interface &&
      f.role !== Role.Params &&
      f.role !== Role.TypeArgs &&
      f.role !== Role.TypeParams
    );
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const next = units[i + 1];
    const prev = units[i - 1];
    const f = frames[depth]!;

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
          scope.unwind(popped.mark);
          if (popped.close === i) {
            const parent = frames[depth]!;
            parent.ty = popped.after;
            parent.fresh = false;
            break;
          }
        }
      }
      continue;
    }

    if (f.role === Role.Skip) {
      if ((isPunct(u, "(") || isPunct(u, "[") || isPunct(u, "{")) && partner[i]! > i)
        push(f, Role.Skip, i);
      continue;
    }

    // ---- a new statement (a line of a block or a body)
    let stmtStart = false;
    if (f.lines) {
      stmtStart = f.fresh || (u.nl && endsLine(prev)) || (isPunct(prev, ";") && !f.header);
      // (a line that starts with a binary operator or `.` goes on: `|| x`, a sum type's `| B`)
      if (stmtStart && !f.fresh && continues(u)) stmtStart = false;
      if (stmtStart) {
        stmtAt = i;
        f.fresh = false;
        f.ty = Ty.None;
        f.header = false;
        f.match = false;
        f.awaitBody = false;
        f.sig = undefined;
        f.sum = false;
        // `[attribute]` on a line of its own; `import`, `module`: left alone
        if (isPunct(u, "[") && partner[i]! > i && f.role === Role.Block) {
          push(f, Role.Skip, i);
          continue;
        }
        if (isKeyword(u, "import") || isKeyword(u, "module")) {
          // (to the line's end: its units are skipped)
          let k = i + 1;
          while (k < n && !units[k]!.nl) {
            if ((isPunct(units[k], "{") || isPunct(units[k], "(")) && partner[k]! > k)
              k = partner[k]!;
            k++;
          }
          i = k - 1;
          continue;
        }
        if (
          f.role === Role.Interface &&
          (u.kind === ID || isTok(u, "function")) &&
          isPunct(next, "(")
        ) {
          // a method: `name(…) T`
          mark(u, "function");
          f.ty = Ty.FuncName;
          continue;
        }
        if (f.role === Role.Struct || f.role === Role.Interface) {
          if (u.kind === ID) {
            if (isPunct(next, ":")) {
              // (none: a section's `pub mut:` is keywords)
            } else if (startsType(next) && !isPunct(next, "(")) {
              mark(u, "property");
              f.ty = Ty.Start;
              continue;
            } else {
              // an embedded struct: `Base`, `pkg.Base`
              f.ty = Ty.Start;
            }
          }
        } else if (f.role === Role.Enum) {
          if (u.kind === ID) {
            mark(u, "property");
            continue;
          }
        } else if (f.role === Role.Block && u.kind === ID && isPunct(next, ":")) {
          // a label: `outer: for …`
          continue;
        }
      }
    } else if (f.fresh) {
      f.fresh = false;
    }

    // ---- a type
    if (f.ty !== Ty.None) {
      let consumed = false;
      for (let again = true; again && f.ty !== Ty.None;) {
        again = false;
        switch (f.ty) {
          case Ty.Start:
            if (u.nl && f.lines && i !== stmtAt) {
              // (a type doesn't start on a line of its own)
              f.ty = Ty.None;
              break;
            }
            if (u.kind === ID) {
              if (isWord(u, host, "map") && isPunct(next, "[") && !spaceBeforeUnit(next!)) {
                f.ty = Ty.Map;
              } else if (isPunct(next, ".") && units[i + 2]?.kind === ID) {
                // `pkg.T`: the module stays plain
                f.ty = Ty.Qual;
                i++;
              } else {
                mark(u, "class-name");
                f.ty = Ty.Name;
              }
              consumed = true;
            } else if (isTok(u, "builtin") || isTok(u, "class-name") || isTok(u, "generic")) {
              f.ty = Ty.Done;
              consumed = true;
            } else if (
              isOp(u, "?") ||
              isOp(u, "!") ||
              isOp(u, "&") ||
              isOp(u, "&&") ||
              isOp(u, "...") ||
              isKeyword(u, "chan") ||
              isKeyword(u, "shared") ||
              isKeyword(u, "atomic") ||
              isKeyword(u, "mut")
            ) {
              consumed = true;
            } else if (isKeyword(u, "fn")) {
              f.ty = Ty.Func;
              consumed = true;
            } else if (isKeyword(u, "struct")) {
              f.ty = Ty.Struct;
              consumed = true;
            } else if (isPunct(u, "[") && partner[i]! > i) {
              // `[]T`, `[N]T`: the length is an expression
              push(f, Role.Other, i, Ty.Start);
              consumed = true;
            } else if (isPunct(u, "(") && partner[i]! > i) {
              // `(int, string)`: results
              push(f, Role.TypeArgs, i, Ty.Done);
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Name:
            if (isPunct(u, "[") && partner[i]! > i && !spaceBeforeUnit(u)) {
              push(f, Role.TypeArgs, i, Ty.Done);
              consumed = true;
              break;
            }
            f.ty = Ty.Done;
            again = true;
            break;
          case Ty.Qual:
            mark(u, "class-name");
            f.ty = Ty.Name;
            consumed = true;
            break;
          case Ty.Map:
            if (isPunct(u, "[") && partner[i]! > i) {
              push(f, Role.TypeArgs, i, Ty.Start);
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Func:
            if (isPunct(u, "(") && partner[i]! > i) {
              pushParams(f, i, Ty.Result, false);
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Struct:
            if (isPunct(u, "{") && partner[i]! > i) {
              push(f, Role.Struct, i, Ty.Done);
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.FuncDecl:
            if (isPunct(u, "(") && partner[i]! > i) {
              // a receiver
              pushParams(f, i, Ty.FuncDecl, true);
              consumed = true;
              break;
            }
            if (u.kind === ID && isPunct(next, ".")) {
              // `fn C.printf(…)`, `fn JS.f(…)`
              i++;
              consumed = true;
              break;
            }
            if (u.kind === ID || isTok(u, "function") || isTok(u, "generic-function")) {
              // Prism has no `function` for a name before `[`
              mark(u, "function");
              f.ty = Ty.FuncName;
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.FuncName:
            if (isPunct(u, "[") && partner[i]! > i) {
              push(f, Role.TypeParams, i, Ty.FuncName);
              consumed = true;
            } else if (isPunct(u, "(") && partner[i]! > i) {
              // (a declaration's, a method's, a closure's: a body may follow)
              pushParams(f, i, Ty.Result, true);
              f.awaitBody = true;
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Result:
            if (startsType(u)) {
              f.ty = Ty.Start;
              again = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Done:
            f.ty = Ty.None;
            if (literalAt(f, i)) {
              push(f, Role.Literal, i);
              consumed = true;
            }
            break;
        }
      }
      if (consumed) continue;
    }

    // ---- names
    if (u.kind === ID) {
      if (isPunct(prev, ".") && !isPunct(units[i - 2], ".")) {
        // a member, an enum's value (`.red`); `pkg.T{…}`: a struct's initializer (not the ORM's
        // `sql app.db {`)
        if (literalAt(f, i + 1) && !stmtStart && units[i - 3]?.kind !== ID) {
          mark(u, "class-name");
          push(f, Role.Literal, i + 1);
          i++;
        } else mark(u, "property-access");
        continue;
      }
      const start = isPunct(prev, "(") || isPunct(prev, "{") || isPunct(prev, ",") || u.nl;
      if (f.role === Role.Params) {
        if (
          f.named &&
          (isPunct(prev, "(") ||
            isPunct(prev, ",") ||
            isKeyword(prev, "mut") ||
            isKeyword(prev, "shared"))
        ) {
          mark(u, "parameter");
          if (f.collect) (frames[depth - 1]!.sig ??= []).push(identifier(u, host));
          if (startsType(next)) f.ty = Ty.Start;
          continue;
        }
      } else if (f.role === Role.TypeParams) {
        mark(u, "class-name");
        continue;
      } else if (f.role === Role.Enum) {
        continue; // (a value's expression)
      } else if (
        start &&
        isPunct(next, ":") &&
        (f.role === Role.Literal ? f.keyed : f.role === Role.Other)
      ) {
        // `T{key: v}`, `[]T{len: n}`, `f(a, name: v)`
        mark(u, "property");
        continue;
      }
      if (isKeyword(prev, "break") || isKeyword(prev, "continue") || isKeyword(prev, "goto"))
        continue;
      if (
        prev?.kind !== ID &&
        !isOp(prev, "<-") && // (a `select`'s `x := <-ch {`)
        !(isTok(prev, "keyword") && !isKeyword(prev, "return") && !isKeyword(prev, "in"))
      ) {
        if (literalAt(f, i + 1)) {
          // `T{…}`: a struct's initializer (not the ORM's `sql db {`)
          mark(u, "class-name");
          push(f, Role.Literal, i + 1);
          i++;
          continue;
        }
        if (isPunct(next, "[") && !spaceBeforeUnit(next!) && literalAt(f, partner[i + 1]! + 1)) {
          // `T[U]{…}`: a generic struct's
          mark(u, "class-name");
          push(f, Role.TypeArgs, i + 1, Ty.Done);
          i++;
          continue;
        }
      }
      if (scope.size > 0) {
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param && b.owner === f.fn) mark(u, "parameter");
      }
      continue;
    }

    // ---- keywords
    if (u.kind === TOKEN && u.type === "keyword") {
      const k = u.text;
      if (k === "fn") {
        f.sig = undefined;
        if ((stmtStart || isKeyword(prev, "pub")) && f.role === Role.Block) f.ty = Ty.FuncDecl;
        else if (isPunct(next, "[") && partner[i + 1]! > i + 1) {
          // a closure's captures: `fn [x, mut y] (…)`, bound in its body
          const close = partner[i + 1]!;
          for (let j = i + 2; j < close; j++) {
            const c = units[j]!;
            if (c.kind !== ID) continue;
            const b = scope.lookup(c, host);
            if (b !== undefined && b.param && b.owner === f.fn) {
              mark(c, "parameter");
              (f.sig ??= []).push(identifier(c, host));
            }
          }
          i = close;
          f.ty = Ty.FuncName;
          f.awaitBody = false;
        } else f.ty = Ty.FuncName;
      } else if (k === "struct" || k === "union" || k === "interface" || k === "enum") {
        // `struct Name {`: Prism's `class-name`; the body
        let j = i + 1;
        if (isTok(units[j], "class-name")) j++;
        if (isTok(units[j], "generic")) j++;
        if (isPunct(units[j], "[") && partner[j]! > j) {
          // `struct Node[T, U]`: its type parameters
          const close = partner[j]!;
          for (let m = j + 1; m < close; m++) mark(units[m], "class-name");
          j = close + 1;
        }
        if (k === "enum" && isKeyword(units[j], "as")) {
          // `enum E as u8 {`
          mark(units[j + 1], "class-name");
          j += 2;
        }
        if (isPunct(units[j], "{") && partner[j]! > j) {
          const role = k === "interface" ? Role.Interface : k === "enum" ? Role.Enum : Role.Struct;
          push(f, role, j, Ty.Done);
          i = j;
        } else if (k === "struct" && isPunct(next, "{")) f.ty = Ty.Struct;
      } else if (k === "type" && stmtStart) {
        f.sum = true;
      } else if (k === "as" || k === "is" || k === "chan") {
        f.ty = Ty.Start;
      } else if (k === "if" || k === "match") {
        // (an expression's too: `x := if c { a } else { b }`)
        f.header = true;
        f.match = k === "match";
      } else if (k === "for" || k === "lock" || k === "rlock" || k === "select") {
        if (f.lines) f.header = true;
      } else if (k === "$if" || k === "$for") {
        if (f.lines) f.header = true;
      }
      continue;
    }

    // ---- brackets and punctuation
    if (isPunct(u, "{")) {
      if (partner[i]! < 0) continue;
      if (f.awaitBody) {
        f.awaitBody = false;
        const body = push(f, Role.Block, i);
        body.fn = ++fns;
        if (f.sig !== undefined && body.close > i)
          for (const name of f.sig) scope.bind(name, true, body.fn);
        f.sig = undefined;
      } else if (f.header) {
        const match = f.match;
        f.header = false;
        f.match = false;
        push(f, match ? Role.Match : Role.Block, i);
      } else if (f.role === Role.Literal || f.role === Role.Other) {
        // a map literal, a nested initializer with its type left out
        push(f, Role.Literal, i).keyed = false;
      } else if (f.role === Role.Block && !stmtStart && (isOp(prev, ":=") || isOp(prev, "="))) {
        push(f, Role.Literal, i).keyed = false;
      } else push(f, Role.Block, i);
      continue;
    }
    if (isPunct(u, "(")) {
      if (partner[i]! < 0) continue;
      if (f.lines && isKeyword(prev, "const")) push(f, Role.Block, i);
      else push(f, Role.Other, i);
      continue;
    }
    if (isPunct(u, "[")) {
      if (partner[i]! < 0) continue;
      if (isText(prev, "@")) push(f, Role.Skip, i);
      else if (!operand(prev)) {
        // `[]T`, `[N]T` in an expression: a type (else an array literal)
        const p = partner[i]!;
        const after = units[p + 1];
        if (
          p === i + 1 ||
          (after !== undefined &&
            !spaceBeforeUnit(after) &&
            (after.kind === ID ||
              isTok(after, "builtin") ||
              isPunct(after, "[") ||
              isOp(after, "&")))
        )
          push(f, Role.Other, i, Ty.Start);
        else push(f, Role.Other, i);
      } else push(f, Role.Other, i);
      continue;
    }
    if (isPunct(u, ",")) {
      if (f.role === Role.TypeArgs || (f.role === Role.Params && !f.named)) f.ty = Ty.Start;
      continue;
    }
    if (isOp(u, "=") && f.sum) {
      f.ty = Ty.Start;
      continue;
    }
    if (isOp(u, "|") && f.sum) {
      f.ty = Ty.Start;
      continue;
    }
  }
}

export const v = refiner(LEXICON, classify);
