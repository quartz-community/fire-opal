// Rich tokens for Odin: what Prism's Odin grammar leaves as plain text (it has keywords, `name(`
// and `name :: proc` as `function`, `#directives`; no types, fields or parameters, not even `int`).
//
//   add :: proc(a, b: int, c := 3) -> (res: int, ok: bool) {   a, b, c, res, ok: parameter;  int, bool: class-name
//   Entity :: struct { pos: Vec2, using base: Base }          Entity, Vec2, Base: class-name;  pos, base: property
//   Kind :: enum u8 { A, B = 2 }                              Kind, u8: class-name;  A, B: property
//   Shape :: union { Circle, Square }; Id :: distinct int     Shape, Circle, Square, Id, int: class-name
//   x: [dynamic]^T, m: map[K]V, s: []rl.Color, p: $T          T, K, V, Color: class-name (`rl` stays plain)
//   e := Entity{pos = {1, 2}}, []int{1, 2}                    Entity, int: class-name;  pos: property
//   cast(T)x, transmute(T)x, x.(T), new(T), make([]T, n)      T: class-name
//   x.y, .Red                                                 y, Red: property-access (`x.f(` is Prism's `function`)
//   f(x, flags = .A)                                          flags: parameter (a named argument)
//   switch v in u { case int, ^Foo: }                         int, Foo: class-name (a type switch's cases)
//
// Ambiguities, left plain: a package or variable before `.` (`fmt.println`, `p.x`: only the
// selected name is coloured), constants (`N :: 5`, `X :: Other`: a value or a type), `size_of(x)`
// and other calls' arguments, `[N]T`'s length, attributes (`@(private)`), labels, compound literals
// in `if`/`for`/`switch`/`when` headers (`if x {` is a block).
//
// Parameters' uses: a procedure's parameters and named results are visible in its body, not in the
// procedures nested there (Odin has no closures: a binding's `owner` is its procedure). Each block
// is a scope, an `if`/`for`/`switch`/`when` header's names (`if x := f(); …`, `for v, i in xs`)
// last to the end of its statement (its `else`s), each `case` is a scope. A declaration (`x := x`,
// `x: T`, `x :: …`) hides a parameter after its statement: only those that hide one are bound.
//
// One pass over the units with a stack of brackets (a block, a container's body, parameters, a
// literal, arguments or parentheses, type arguments, an attribute). Types are read by a small state
// machine on each frame (`Ty`). Every lookahead is the next unit or two, a bracket's partner, or a
// declaration's `a, b :` (read once): linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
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
  // block comments can hold line breaks, which end statements
  tokens: { comment: TokenKind.Space },
};

const enum Role {
  /** A block or the file: statements, one per line. */
  Block,
  /** `struct {…}`, `bit_field {…}`: fields (`a, b: T`). */
  Struct,
  /** `enum {…}`: values. */
  Enum,
  /** `union {…}`: types. */
  Union,
  /** `proc(…)`, `-> (…)`: parameters (named or not). */
  Params,
  /** `T{…}`, `{…}` in an expression: a compound literal (`key = value`). */
  Literal,
  /** Types: `T(int)`, `map[K]`, `bit_set[E; u8]`, `cast(T)`, `x.(T)`, `new(T)`. */
  TypeArgs,
  /** `@(…)`, `proc{…}`: left alone. */
  Skip,
  /** Anything else: arguments, parentheses, an index, an array type's length. */
  Other,
}

/** Where a frame is in reading a type. */
const enum Ty {
  None,
  /** A type starts at the next unit. */
  Start,
  /** After a type's name: `.` qualifies it (`pkg.T`), `(` instantiates it (`Vec(f32)`). */
  Name,
  /** After `pkg.`: the type's name. */
  Qual,
  /** After a type that ended: a `{` next opens a literal (in an expression). */
  Done,
  /** After `map`, `matrix`, `bit_set`: `[…]`, then the type (none for `bit_set`). */
  Map,
  Matrix,
  BitSet,
  /** After `proc`: a calling convention, its parameters. */
  Proc,
  /** After a `proc`'s parameters: `->`, then its results. */
  Arrow,
  /** After `->`: `(…)` results or a type. */
  Result,
  /** After `struct`, `union`: `(…)` parameters, directives, the body. */
  Container,
  /** After `enum`: a backing type, the body. */
  Enum,
}

interface Frame {
  role: Role;
  close: number;
  /** Statements end at line breaks (blocks). */
  lines: boolean;
  /** The next unit starts a statement, an element, a parameter. */
  fresh: boolean;
  ty: Ty;
  /** What the parent's `ty` becomes when this frame closes. */
  after: Ty;
  /** The container's role a `{` opens (`Ty.Container`). */
  body: Role;
  /** A `proc` type's parameters name nothing; a literal's (or a declaration's) have a body. */
  typeOnly: boolean;
  /** In an `if`/`for`/`switch`/`when` header: a `{` is its block. */
  header: boolean;
  /** The header is a type switch's (`switch v in u`). */
  switchIn: boolean;
  /** A type switch's block: its `case`s hold types. */
  typeSwitch: boolean;
  /** In a type switch's `case`: types, comma-separated, to the `:`. */
  caseTypes: boolean;
  /** A procedure's signature has been read: the next `{` (on its line) is its body. */
  awaitBody: boolean;
  /** Params: the list has names (`a: T`); its names go to the parent's `sig` (`collect`). */
  named: boolean;
  collect: boolean;
  /** At a parameter's type or default (to its `,`). */
  inType: boolean;
  /** TypeArgs: `bit_set[…]` (a type is a name before `]` or `;`, not a range's). */
  bitSet: boolean;
  /** Skip: an attribute before a statement (the statement starts after it). */
  restart: boolean;
  /** After a container's `where` clause: the role its `{` opens (else -1). */
  whereBody: Role | -1;
  // ---- scopes
  mark: number;
  /** The procedure whose code this is (a binding's owner). */
  proc: number;
  /** A signature's parameters and named results, bound in its body. */
  sig: string[] | undefined;
  /** Names the statement declares that hide one, bound at its end. */
  pending: string[] | undefined;
  /** A header's statement: where its names start (-1: none). */
  stmtMark: number;
  /** Where the first `case` started (-1: none). */
  caseMark: number;
  /** A declaration's names end before this unit (they stay plain). */
  declEnd: number;
}

const scope = new Scope();
const frames: Frame[] = [];

function reset(f: Frame, role: Role, close: number): Frame {
  f.role = role;
  f.close = close;
  f.lines = role === Role.Block;
  f.fresh = true;
  f.ty = role === Role.TypeArgs ? Ty.Start : Ty.None;
  f.after = Ty.None;
  f.body = Role.Struct;
  f.typeOnly = false;
  f.header = false;
  f.switchIn = false;
  f.typeSwitch = false;
  f.caseTypes = false;
  f.awaitBody = false;
  f.named = false;
  f.collect = false;
  f.inType = false;
  f.bitSet = false;
  f.restart = false;
  f.whereBody = -1;
  f.mark = scope.mark;
  f.proc = 0;
  f.sig = undefined;
  f.pending = undefined;
  f.stmtMark = -1;
  f.caseMark = -1;
  f.declEnd = -1;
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

/**
 * Whether a line break after this unit ends a statement: Odin inserts a semicolon after a name,
 * a literal, a closing bracket, `^` (a dereference), `---`, `break`, `continue`, `fallthrough`,
 * `return`, `or_return`.
 */
function endsLine(u: Unit | undefined): boolean {
  if (u === undefined || u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  if (t === "operator") return u.text === "^" || u.text === "?";
  if (t === "keyword") {
    const k = u.text;
    return (
      k === "break" ||
      k === "continue" ||
      k === "fallthrough" ||
      k === "return" ||
      k === "or_return" ||
      k === "context" ||
      k === "typeid"
    );
  }
  return t !== "arrow" && t !== "directive" && t !== "constant-parameter-sign";
}

/** An operand before a `[` makes it an index, not an array type. */
function operand(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  if (t === "operator") return u.text === "^" || u.text === "?";
  return t !== "keyword" && t !== "arrow" && t !== "directive" && t !== "constant-parameter-sign";
}

/** Whether a name starts with a capital (`Maybe(T)`: a generic type, not `type_of(x)`). */
function upper(text: string): boolean {
  const c = text.charCodeAt(0);
  return c >= 0x41 && c <= 0x5a;
}

/** Whether the parameter list from `open` to `close` has names: a `:` of its own. */
function namedList(units: Unit[], partner: Int32Array, open: number, close: number): boolean {
  for (let k = open + 1; k < close; k++) {
    const u = units[k]!;
    if (isPunct(u, ":")) return true;
    if ((isPunct(u, "(") || isPunct(u, "[") || isPunct(u, "{")) && partner[k]! > k) k = partner[k]!;
  }
  return false;
}

/** A label's `name:` before a loop, a switch, a block (not a declaration's). */
function labelAfter(u: Unit | undefined): boolean {
  if (u === undefined) return true;
  if (isPunct(u, "{")) return true;
  if (u.kind !== TOKEN) return false;
  if (u.type === "directive") return true;
  if (u.type !== "keyword") return false;
  const k = u.text;
  return k === "for" || k === "switch" || k === "if" || k === "when" || k === "do";
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  scope.clear();
  let depth = 0;
  let procs = 0;
  /** The unit the current statement started at. */
  let stmtAt = -1;
  reset(frameAt(0), Role.Block, -1);

  const mark = (u: Unit | undefined, cls: string): void => {
    if (u !== undefined && u.kind === ID && !glued(u, host)) u.cls = cls;
  };
  const push = (f: Frame, role: Role, i: number, after = Ty.None): Frame => {
    const c = reset(frameAt(depth + 1), role, partner[i]!);
    c.after = after;
    c.proc = f.proc;
    // (an unpaired bracket opens nothing: it would never close)
    if (c.close > i) depth++;
    f.ty = Ty.None;
    return c;
  };
  const bindPending = (f: Frame): void => {
    if (f.pending !== undefined) for (const name of f.pending) scope.bind(name, false, f.proc);
    f.pending = undefined;
  };
  /** A declared name: it hides a parameter (or a local that does) after the statement. */
  const declare = (f: Frame, u: Unit): void => {
    if (scope.size === 0) return;
    const b = scope.lookup(u, host);
    if (b !== undefined && b.owner === f.proc) (f.pending ??= []).push(identifier(u, host));
  };
  /** A use: a visible parameter of this procedure. */
  const use = (f: Frame, u: Unit): void => {
    if (scope.size === 0) return;
    const b = scope.lookup(u, host);
    if (b !== undefined && b.param && b.owner === f.proc) mark(u, "parameter");
  };
  const pushParams = (f: Frame, i: number, after: Ty, collect: boolean): void => {
    const close = partner[i]!;
    const c = push(f, Role.Params, i, after);
    c.named = namedList(units, partner, i, close);
    c.collect = collect && c.named;
    c.typeOnly = f.typeOnly;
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
          if (popped.role === Role.Block) scope.unwind(popped.mark);
          if (popped.close === i) {
            const parent = frames[depth]!;
            parent.ty = popped.after;
            // (an attribute before a declaration: the statement starts after it)
            parent.fresh = popped.restart;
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

    // ---- a new statement (a line of a block)
    let stmtStart = false;
    if (f.lines) {
      stmtStart = f.fresh || (u.nl && endsLine(prev)) || (isPunct(prev, ";") && !f.header);
      // (a body's or a header's `{` on a line of its own: Allman style)
      if (
        stmtStart &&
        isPunct(u, "{") &&
        !f.fresh &&
        (f.awaitBody || f.header || f.whereBody !== -1 || f.ty === Ty.Container || f.ty === Ty.Enum)
      )
        stmtStart = false;
      if (stmtStart) {
        stmtAt = i;
        bindPending(f);
        if (f.stmtMark >= 0 && !f.header) {
          scope.unwind(f.stmtMark);
          f.stmtMark = -1;
        }
        f.fresh = false;
        f.ty = Ty.None;
        f.header = false;
        f.caseTypes = false;
        f.awaitBody = false;
        f.sig = undefined;
        f.typeOnly = false;
        f.whereBody = -1;
        // `a, b :` : a declaration (`:=`, `: T`, `::`) or a label
        if (u.kind === ID || isTok(u, "discard")) {
          let k = i;
          while (units[k]?.kind === ID || isTok(units[k], "discard")) {
            k++;
            if (isPunct(units[k], ",")) k++;
            else break;
          }
          if (isPunct(units[k], ":")) {
            const after = units[k + 1];
            if (k === i + 1 && labelAfter(after)) {
              // a label: `name: for …`
              f.declEnd = k;
            } else if (
              isOp(after, "=") ||
              isPunct(after, ":") ||
              (after !== undefined && !after.nl)
            ) {
              f.declEnd = k;
              for (let j = i; j < k; j++) if (units[j]!.kind === ID) declare(f, units[j]!);
              if (isPunct(after, ":")) {
                // `Name :: struct …`: a type's declaration
                const v = units[k + 2];
                const kw =
                  v !== undefined && v.kind === TOKEN && v.type === "keyword" ? v.text : "";
                const close = isPunct(v, "[") ? partner[k + 2]! : -1;
                const elem = close > 0 ? units[close + 1] : undefined;
                const end = close > 0 ? units[close + 2] : undefined;
                if (
                  k === i + 1 &&
                  ((elem?.kind === ID &&
                    !elem.nl &&
                    (end === undefined || end.nl || isPunct(end, ";"))) ||
                    kw === "struct" ||
                    kw === "enum" ||
                    kw === "union" ||
                    kw === "distinct" ||
                    kw === "bit_set" ||
                    (kw === "" && isTok(v, "directive") && v!.text === "#type"))
                ) {
                  mark(u, "class-name");
                } else if (
                  k === i + 1 &&
                  isTok(v, "directive") &&
                  isKeyword(units[k + 3], "proc")
                ) {
                  // `f :: #force_inline proc` (Prism's `function` needs `:: proc`)
                  mark(u, "function");
                }
              }
            }
          }
        }
      }
    } else if (f.fresh) {
      // an element's start (a parameter, a field, a literal's element, an argument)
      f.fresh = false;
      f.inType = false;
      if (f.role === Role.Union) f.ty = Ty.Start;
      else if (f.role === Role.Params && !f.named) f.ty = Ty.Start;
    }

    // ---- a type
    if (f.ty !== Ty.None) {
      let consumed = false;
      for (let again = true; again && f.ty !== Ty.None;) {
        again = false;
        switch (f.ty) {
          case Ty.Start:
            if (
              isTok(u, "procedure-name") &&
              upper(u.text) &&
              isPunct(next, "(") &&
              partner[i + 1]! > i + 1
            ) {
              // `Maybe(T)`, `pkg.Stack(T)`: a generic type (Prism's `function`), its arguments
              push(f, Role.TypeArgs, i + 1, Ty.Done);
              i++;
              consumed = true;
            } else if (u.kind === ID) {
              if (isTok(prev, "constant-parameter-sign")) u.cls = "class-name";
              else if (isPunct(next, ".") && units[i + 2]?.kind === ID) {
                // `pkg.T`: the package stays plain
              } else if (!f.bitSet || isPunct(next, "]") || isPunct(next, ";"))
                mark(u, "class-name");
              f.ty = Ty.Name;
              consumed = true;
            } else if (
              isOp(u, "^") ||
              isOp(u, "..") ||
              isTok(u, "constant-parameter-sign") ||
              isTok(u, "directive") ||
              isKeyword(u, "distinct")
            ) {
              consumed = true;
            } else if (isKeyword(u, "typeid")) {
              f.ty = Ty.Done;
              consumed = true;
            } else if (isKeyword(u, "map")) {
              f.ty = Ty.Map;
              consumed = true;
            } else if (isKeyword(u, "matrix")) {
              f.ty = Ty.Matrix;
              consumed = true;
            } else if (isKeyword(u, "bit_set")) {
              f.ty = Ty.BitSet;
              consumed = true;
            } else if (isKeyword(u, "proc")) {
              f.ty = Ty.Proc;
              f.typeOnly = true;
              consumed = true;
            } else if (isKeyword(u, "struct") || isKeyword(u, "union")) {
              f.ty = Ty.Container;
              f.body = u.text === "struct" ? Role.Struct : Role.Union;
              consumed = true;
            } else if (isKeyword(u, "enum")) {
              f.ty = Ty.Enum;
              consumed = true;
            } else if (isPunct(u, "[") && partner[i]! > i) {
              // `[]T`, `[N]T`, `[dynamic]T`, `[^]T`: the length is an expression
              push(f, Role.Other, i, Ty.Start);
              consumed = true;
            } else {
              f.ty = Ty.None;
            }
            break;
          case Ty.Name:
            if (isPunct(u, ".") && next?.kind === ID && !next.nl) {
              f.ty = Ty.Qual;
              consumed = true;
              break;
            }
            if (isPunct(u, "(") && partner[i]! > i && !u.nl) {
              push(f, Role.TypeArgs, i, Ty.Done);
              consumed = true;
              break;
            }
            f.ty = Ty.Done;
            again = true;
            break;
          case Ty.Qual:
            if (isTok(u, "procedure-name")) {
              f.ty = Ty.Start;
              again = true;
              break;
            }
            mark(u, "class-name");
            f.ty = Ty.Name;
            consumed = true;
            break;
          case Ty.Map:
          case Ty.Matrix:
            if (isPunct(u, "[") && partner[i]! > i) {
              push(f, f.ty === Ty.Map ? Role.TypeArgs : Role.Other, i, Ty.Start);
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.BitSet:
            if (isPunct(u, "[") && partner[i]! > i) {
              push(f, Role.TypeArgs, i, Ty.Done).bitSet = true;
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Proc:
            if (isTok(u, "string") || isTok(u, "directive")) consumed = true;
            else if (isPunct(u, "(") && partner[i]! > i) {
              pushParams(f, i, Ty.Arrow, !f.typeOnly);
              consumed = true;
            } else if (isPunct(u, "{") && partner[i]! > i) {
              // `proc{a, b}`: a procedure group
              push(f, Role.Skip, i);
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Arrow:
            if (isTok(u, "arrow")) {
              f.ty = Ty.Result;
              consumed = true;
            } else {
              f.ty = Ty.Done;
              if (!f.typeOnly) f.awaitBody = true;
              again = true;
            }
            break;
          case Ty.Result:
            if (!f.typeOnly) f.awaitBody = true;
            if (isPunct(u, "(") && partner[i]! > i) {
              pushParams(f, i, Ty.Done, !f.typeOnly);
              consumed = true;
            } else if (isOp(u, "!")) {
              // `-> !`: no return
              f.ty = Ty.Done;
              consumed = true;
            } else {
              f.ty = Ty.Start;
              again = true;
            }
            break;
          case Ty.Container:
            if (isTok(u, "directive") || isTok(u, "string")) consumed = true;
            else if (isPunct(u, "(") && partner[i]! > i) {
              // `struct($T: typeid)`: its parameters name types
              const c = push(f, Role.Params, i, Ty.Container);
              c.named = namedList(units, partner, i, partner[i]!);
              c.typeOnly = true;
              consumed = true;
            } else if (isPunct(u, "{") && partner[i]! > i) {
              push(f, f.body, i, Ty.Done);
              consumed = true;
            } else if (isKeyword(u, "where")) {
              // its body after the clause
              f.whereBody = f.body;
              f.ty = Ty.None;
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Enum:
            if (isPunct(u, "{") && partner[i]! > i) {
              push(f, Role.Enum, i, Ty.Done);
              consumed = true;
            } else if (isPunct(u, "(") && partner[i]! > i) {
              // `enum (u16) {`
              push(f, Role.TypeArgs, i, Ty.Enum);
              consumed = true;
            } else if (u.kind === ID) {
              // the backing type: `enum u8 {`
              mark(u, "class-name");
              consumed = true;
            } else if (!(isPunct(u, ".") && next?.kind === ID)) f.ty = Ty.None;
            else consumed = true;
            break;
          case Ty.Done:
            f.ty = Ty.None;
            if (
              isPunct(u, "{") &&
              partner[i]! > i &&
              !u.nl &&
              !f.header &&
              !f.awaitBody &&
              f.role !== Role.Params &&
              f.role !== Role.TypeArgs &&
              f.role !== Role.Struct &&
              f.role !== Role.Union
            ) {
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
      if (i < f.declEnd) continue; // a declaration's names, a label
      if (isPunct(prev, ".")) {
        // a member, an implicit selector (`.Red`); a literal's type: `pkg.T{`
        if (isPunct(next, "{") && !next!.nl && !f.header && partner[i + 1]! > i + 1) {
          mark(u, "class-name");
          push(f, Role.Literal, i + 1);
          i++;
        } else mark(u, "property-access");
        continue;
      }
      if (isTok(prev, "constant-parameter-sign")) {
        // `$T`: a polymorphic parameter's name (a struct's: a type's), or a type (the `$` is no
        // piece of the name: `glued` would see it as one)
        if (f.role === Role.Params && f.named && !f.inType && f.after !== Ty.Container) {
          u.cls = "parameter";
          if (f.collect) (frames[depth - 1]!.sig ??= []).push(identifier(u, host));
        } else if (f.role !== Role.Other) u.cls = "class-name"; // (`[$N]T`: a length's name)
        continue;
      }
      const start = isPunct(prev, "(") || isPunct(prev, "{") || isPunct(prev, ",");
      if (f.role === Role.Params) {
        if (f.named && !f.inType && (isPunct(next, ",") || isPunct(next, ":"))) {
          if (f.after === Ty.Container) mark(u, "class-name");
          else {
            mark(u, "parameter");
            if (f.collect) (frames[depth - 1]!.sig ??= []).push(identifier(u, host));
          }
          continue;
        }
      } else if (f.role === Role.Struct) {
        if (!f.inType && (isPunct(next, ",") || isPunct(next, ":"))) {
          mark(u, "property");
          continue;
        }
      } else if (f.role === Role.Enum) {
        if (start || isTok(prev, "directive")) mark(u, "property");
        continue;
      } else if (start && isOp(next, "=") && (f.role === Role.Literal || f.role === Role.Other)) {
        // `T{key = v}`, `f(name = v)`
        mark(u, f.role === Role.Literal ? "property" : "parameter");
        continue;
      }
      if (isKeyword(prev, "break") || isKeyword(prev, "continue")) continue;
      if (
        isPunct(next, "{") &&
        !next!.nl &&
        !f.header &&
        !f.awaitBody &&
        partner[i + 1]! > i + 1 &&
        (f.role === Role.Block ||
          f.role === Role.Other ||
          f.role === Role.Literal ||
          (f.role === Role.Params && f.inType)) &&
        !stmtStart &&
        !(isTok(prev, "keyword") && !isKeyword(prev, "return") && !isKeyword(prev, "in"))
      ) {
        // `T{…}`: a compound literal
        mark(u, "class-name");
        push(f, Role.Literal, i + 1);
        i++;
        continue;
      }
      use(f, u);
      continue;
    }

    if (isTok(u, "discard")) continue;

    // ---- keywords
    if (u.kind === TOKEN && u.type === "keyword") {
      const k = u.text;
      if (k === "proc") {
        // a literal (its body next) or a type
        f.ty = Ty.Proc;
        f.typeOnly = false;
        f.sig = undefined;
      } else if (k === "struct" || k === "union") {
        f.ty = Ty.Container;
        f.body = k === "struct" ? Role.Struct : Role.Union;
      } else if (k === "enum") {
        f.ty = Ty.Enum;
      } else if (k === "map" || k === "bit_set" || k === "matrix") {
        f.ty = k === "map" ? Ty.Map : k === "bit_set" ? Ty.BitSet : Ty.Matrix;
      } else if (k === "distinct") {
        f.ty = Ty.Start;
      } else if (k === "cast" || k === "transmute") {
        if (isPunct(next, "(") && partner[i + 1]! > i + 1) {
          push(f, Role.TypeArgs, i + 1);
          i++;
        }
      } else if (k === "if" || k === "for" || k === "switch" || k === "when") {
        if (f.lines) {
          f.header = true;
          f.switchIn = false;
          // (an `else if` goes on in its `if`'s scope)
          if (f.stmtMark < 0) f.stmtMark = scope.mark;
          // `for v, i in xs`, `switch v in u`, `if x, ok := f(); …`: the names declared
          let j = i + 1;
          if (isOp(units[j], "&")) j++;
          const first = j;
          while (units[j]?.kind === ID || isTok(units[j], "discard")) {
            j++;
            if (isPunct(units[j], ",")) {
              j++;
              if (isOp(units[j], "&")) j++;
            } else break;
          }
          if (
            j > first &&
            (isKeyword(units[j], "in") || (isPunct(units[j], ":") && !isPunct(units[j + 1], ":")))
          ) {
            if (k === "switch" && isKeyword(units[j], "in")) f.switchIn = true;
            for (let m = first; m < j; m++) if (units[m]!.kind === ID) declare(f, units[m]!);
            f.declEnd = j;
          }
        }
      } else if (k === "do") {
        if (f.header) {
          bindPending(f);
          f.header = false;
        }
      } else if (k === "case") {
        if (f.role === Role.Block) {
          // each case is a scope of its own
          if (f.caseMark < 0) f.caseMark = scope.mark;
          else scope.unwind(f.caseMark);
          if (f.typeSwitch) {
            f.caseTypes = true;
            f.ty = Ty.Start;
          }
        }
      }
      continue;
    }

    // ---- brackets and punctuation
    if (isPunct(u, "{")) {
      if (partner[i]! < 0) continue;
      if (f.whereBody !== -1) {
        push(f, f.whereBody, i, Ty.Done);
        f.whereBody = -1;
      } else if (f.awaitBody) {
        // a procedure's body: its parameters
        f.awaitBody = false;
        f.header = false;
        const body = push(f, Role.Block, i);
        body.proc = ++procs;
        if (f.sig !== undefined && body.close > i)
          for (const name of f.sig) scope.bind(name, true, body.proc);
        f.sig = undefined;
      } else if (
        f.header ||
        (f.lines && !(isOp(prev, "=") || isPunct(prev, ",") || isKeyword(prev, "return")))
      ) {
        // a header's block (its names in its statement's scope), a block
        const switchIn = f.switchIn && f.header;
        if (f.header) bindPending(f);
        f.header = false;
        f.switchIn = false;
        const block = push(f, Role.Block, i);
        block.typeSwitch = switchIn;
      } else if (f.role === Role.Struct || f.role === Role.Union || f.role === Role.Params) {
        push(f, Role.Other, i);
      } else {
        // `{…}` in an expression: a literal (its type left out)
        push(f, Role.Literal, i);
      }
      continue;
    }
    if (isPunct(u, "(")) {
      if (partner[i]! < 0) continue;
      if (isPunct(prev, "@")) push(f, Role.Skip, i).restart = stmtAt === i - 1;
      else if (isOp(next, "^"))
        push(f, Role.TypeArgs, i); // `(^T)(p)`: a prefix `^` is a pointer type's
      else if (isPunct(prev, "."))
        push(f, Role.TypeArgs, i); // `x.(T)`
      else if (
        isTok(prev, "procedure-name") &&
        (prev!.text === "new" || prev!.text === "make") &&
        !isPunct(units[i - 2], ".")
      ) {
        push(f, Role.Other, i).ty = Ty.Start;
      } else push(f, Role.Other, i);
      continue;
    }
    if (isPunct(u, "[")) {
      if (partner[i]! > i && !operand(prev)) {
        // `[]T{…}`, `[N]T{…}` in an expression: a type
        push(f, Role.Other, i, Ty.Start);
      } else if (partner[i]! > i) push(f, Role.Other, i);
      continue;
    }
    if (isPunct(u, ",")) {
      f.fresh = !f.lines;
      f.inType = false;
      if (f.caseTypes || f.role === Role.TypeArgs) f.ty = Ty.Start;
      continue;
    }
    if (isPunct(u, ":")) {
      if (f.caseTypes) {
        f.caseTypes = false;
        f.ty = Ty.None;
        continue;
      }
      if (f.role === Role.Params || f.role === Role.Struct) {
        if (!f.inType) {
          f.inType = true;
          if (!isOp(next, "=")) f.ty = Ty.Start;
        }
        continue;
      }
      if (f.lines && i === f.declEnd) {
        // a declaration's `:`: a type next (`x: T`), or a value (`x := v`, `x :: v`)
        if (!isOp(next, "=") && !isPunct(next, ":") && !labelAfter(next)) f.ty = Ty.Start;
        else if (isPunct(next, ":")) {
          const v = units[i + 2];
          if (isKeyword(v, "distinct") || (isTok(v, "directive") && v!.text === "#type")) {
            f.ty = Ty.Start;
            i++;
          }
        }
      }
      continue;
    }
    if (isPunct(u, ";")) {
      if (f.header) bindPending(f);
      if (f.role === Role.TypeArgs) f.ty = Ty.Start;
      continue;
    }
    if (isOp(u, "=")) {
      if (f.role === Role.Params || f.role === Role.Struct) f.inType = true;
      continue;
    }
  }
}

export const odin = refiner(LEXICON, classify);
