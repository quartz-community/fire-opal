// Rich tokens for Go: what Prism's Go grammar leaves as plain text (it has keywords, builtins such
// as `int` and `len`, and `name(` as `function`; no types, fields or parameters).
//
//   func (s *Server) Handle(w http.ResponseWriter, a, b int, xs ...T) (n int, err error)
//                           s, w, a, b, xs, n, err: parameter;  Server, http, ResponseWriter, T: class-name
//   func Map[T, U any](…)   Map: function;  T, U, any: class-name (type parameters)
//   var x, y T / const X T  T: class-name (the names stay plain)
//   type Point struct {     Point: class-name;
//       X, Y float64 `tag`  X, Y: property (the tag is a string: untouched)
//       io.Reader           io, Reader: class-name (an embedded type)
//   }
//   interface { Read(p []byte) (int, error); ~int | ~string }   Read: function;  p: parameter
//   []T, map[K]V, chan T, *T, func(T) U, pkg.T, T[K]           K, V, T, U, pkg: class-name
//   Point{X: 1}, &pkg.T{…}, []T{{X: 1}}                       Point, pkg, T: class-name;  X: property
//   x.y                     y: property-access (`x.m(` is Prism's `function`)
//   x.(T), case T1, *T2:    T, T1, T2: class-name (type assertions, type switches)
//   make([]T, n), new(T)    T: class-name
//
// Ambiguities, left plain: a package or variable before `.` in an expression (`fmt.Println`,
// `p.X`: only the selected name is coloured), labels, `case x:` values, map literal keys and array
// literal indexes (`map[string]int{k: 1}`, `[...]string{Mon: "m"}`), composite literals in
// `if`/`for`/`switch` headers (Go needs them parenthesized there, so `if x {` is a block), and
// generic instantiations in expressions (`Map[int](xs)`).
//
// One pass over the units with a stack of brackets (a block, parameters, type parameters or
// arguments, a struct or interface body, a composite literal, a `var`/`const`/`type` group, other).
// Types are read by a small state machine on each frame (`Ty`). Every lookahead is the next unit or
// a bracket's partner; a parameter list is scanned once at its `(` to tell names from types (Go's
// lists are all named or all unnamed), skipping nested brackets: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
  isText,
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
  tokens: {
    comment: TokenKind.Space,
  },
};

const enum Role {
  /** A block or the file: statements, one per line. */
  Block,
  /** `func (…)`: parameters, results or a receiver. */
  Params,
  /** `func F[T any]`, `type A[T any]`: type parameters. */
  TypeParams,
  /** Types, comma-separated: `T[K, V]`, `map[K]`, `x.(T)`, `(T)`. */
  TypeArgs,
  /** `struct {…}`: fields, one per line. */
  Struct,
  /** `interface {…}`: methods and embedded types, one per line. */
  Interface,
  /** `T{…}`: a composite literal's elements. */
  Literal,
  /** `var (…)`, `const (…)`, `type (…)`: specs, one per line. */
  Group,
  /** `import (…)`: left alone. */
  Skip,
  /** Anything else: call arguments, an index, parentheses. */
  Other,
}

/** Where a frame is in reading a type. */
const enum Ty {
  None,
  /** A type starts at the next unit. */
  Start,
  /** After a type's name: `.` qualifies it, `[` opens its type arguments. */
  Name,
  /** After `pkg.`: the type's name. */
  Qual,
  /** After a qualified name or a builtin: `[` opens type arguments. */
  Name2,
  /** After `map`: `[K]`. */
  Map,
  /** After `func` in a type or an expression: its parameters. */
  Func,
  /** After `func` starting a declaration: a receiver, or the name. */
  FuncDecl,
  /** After a method's receiver: the name. */
  FuncRecv,
  /** After a function's name: type parameters, parameters. */
  FuncName,
  /** After the parameters: results (a list, or a type on the same line). */
  Result,
  /** After `struct`: its body. */
  Struct,
  /** After `interface`: its body. */
  Iface,
  /** After a `type` spec's name: type parameters, `=`, the type. */
  Spec,
  /** After a `type` spec's type parameters: `=`, the type. */
  Spec2,
  /** (as a frame's `after`) a type ended with this bracket: a `{` next opens a literal. */
  Typed,
}

/** What a type started with: a `{` after it opens a literal with field keys or other keys. */
const enum Head {
  None,
  Name,
  Bracket,
  Map,
  Other,
}

/** The statement a line frame is in. */
const enum Stmt {
  None,
  /** `var` and `const` names: they stay plain, a type may follow. */
  Names,
  /** `type` before its name. */
  TypeName,
  /** Struct field names: `A, B int`. */
  Fields,
  /** `import`: left alone. */
  Import,
}

interface Frame {
  role: Role;
  close: number;
  /** Newlines end statements (blocks, struct and interface bodies, groups). */
  lines: boolean;
  /** The next unit starts a statement (or a parameter, an element, …). */
  fresh: boolean;
  ty: Ty;
  head: Head;
  /** What the parent's `ty` becomes when this frame closes. */
  after: Ty;
  /** The head of the type this frame is part of (for `after: Ty.Typed`). */
  afterHead: Head;
  stmt: Stmt;
  /** Group: the statement each line is (`Names` or `TypeName`). */
  group: Stmt;
  /** Params: the list has names. */
  named: boolean;
  /** In an `if`/`for`/`switch`/`select` header: a `{` is its block. */
  header: boolean;
  /** The header is a type switch's (`x.(type)`). */
  switchHeader: boolean;
  /** A type switch's block: its `case`s hold types. */
  typeSwitch: boolean;
  /** In a type switch's `case`: types, comma-separated, to the `:`. */
  caseTypes: boolean;
  /** A `func`'s signature: the next `{` is its body. */
  funcBody: boolean;
  /** Literal: its keys are a map's or an array's (plain), not fields. */
  plainKeys: boolean;
  // ---- scopes (see "Parameter uses")
  /** Where its bindings start (a block unwinds to it when it closes). */
  mark: number;
  /** The scope its statements declare in: a block's (or a case's) id. */
  owner: number;
  /** The names the statement declares that hide one, bound at its end, in `pendingOwner`. */
  pending: string[] | undefined;
  pendingOwner: number;
  /** A `func`'s parameters, results and receiver (while `sigOpen`): bound in its body. */
  sig: string[] | undefined;
  sigOpen: boolean;
  /** The signature has come to a function type (a result's): its parameters name nothing. */
  sigType: boolean;
  /** Params: its names go to the parent's `sig`. */
  collect: boolean;
  /** An `if`/`for`/`switch`/`select` statement's scope: where it starts (-1: none), its id. */
  stmtMark: number;
  headerOwner: number;
  /** Block: the block of such a statement (its end may end the statement's scope). */
  chain: boolean;
  /** Block: where the first `case` started (-1: none); each case starts its names again. */
  caseMark: number;
}

/** Sets a frame up for a bracket (frames are reused, like the engine's units). */
function reset(f: Frame, role: Role, close: number): Frame {
  f.role = role;
  f.close = close;
  f.lines =
    role === Role.Block || role === Role.Struct || role === Role.Interface || role === Role.Group;
  f.fresh = true;
  f.ty = role === Role.TypeArgs ? Ty.Start : Ty.None;
  f.head = Head.None;
  f.after = Ty.None;
  f.afterHead = Head.None;
  f.stmt = Stmt.None;
  f.group = Stmt.None;
  f.named = false;
  f.header = false;
  f.switchHeader = false;
  f.typeSwitch = false;
  f.caseTypes = false;
  f.funcBody = false;
  f.plainKeys = false;
  f.mark = scope.mark;
  f.owner = 0;
  f.pending = undefined;
  f.pendingOwner = 0;
  f.sig = undefined;
  f.sigOpen = false;
  f.sigType = false;
  f.collect = false;
  f.stmtMark = -1;
  f.headerOwner = 0;
  f.chain = false;
  f.caseMark = -1;
  return f;
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: in its function's
// body and in the function literals there. A function's parameters, results and receiver are
// bound at its body's `{`, in the body's own scope: so `a, err := f()` there assigns the parameter
// `err` (`:=` declares only the names its scope doesn't have yet: those are found by a lookahead
// over the statement's first names, `a, b :=`), while in a nested block it declares a new `err`
// that hides it. Each `{…}` block is a scope, and so is an `if`/`for`/`switch`/`select` statement
// (its header's `x := …` lasts through its blocks and `else`s) and each `case`. A declaration
// (`:=`, `var`, `const`) binds after its statement (`x := x`: the `x` on the right is the
// parameter): at the next statement, a header's `;` or `{`, a case's `:`. A function type's or an
// interface method's parameters bind nothing. Only the names that hide a visible one are bound.
// Selectors, field keys, labels and types stay plain.

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

// The frames, by depth: reused from one bracket and one stream to the next (a long file opens
// thousands of brackets, and the garbage they would leave costs as much as reading them).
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
const isTok = (u: Unit | undefined, type: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === type;
/** `_` (Prism's `boolean`), a name that colours nothing. */
const isBlank = (u: Unit | undefined): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "boolean" && u.text === "_";

/** A unit that can start a type (after a name, a func's parameters). */
function startsType(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return u.text === "~";
  const t = u.type;
  if (t === "builtin") return true;
  if (t === "keyword") {
    const k = u.text;
    return k === "map" || k === "chan" || k === "func" || k === "struct" || k === "interface";
  }
  if (t === "operator") return u.text === "*" || u.text === "<-";
  return t === "punctuation" && (u.text === "[" || u.text === "(");
}

/** An operand before a `[` makes it an index (or a slice expression), not a type. */
function operand(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  return (
    t === "string" ||
    t === "char" ||
    t === "number" ||
    t === "boolean" ||
    t === "builtin" ||
    t === "function" ||
    (t === "punctuation" && (u.text === ")" || u.text === "]" || u.text === "}"))
  );
}

/**
 * Whether the parameter list from `open` to `close` has names: a parameter of two parts (a name
 * and a type) somewhere. `a, b int` has; `int, string`, `pkg.T`, `T[K]` haven't. Only the list's
 * own units are looked at (nested brackets are skipped).
 */
function namedList(units: Unit[], partner: Int32Array, open: number, close: number): boolean {
  let start = true;
  for (let k = open + 1; k < close; k++) {
    const u = units[k]!;
    if (start) {
      start = false;
      if ((u.kind === ID || isBlank(u)) && k + 1 < close) {
        const nx = units[k + 1]!;
        if (isPunct(nx, "[")) {
          // `a []T`, `a [N]T`: named; `T[K]` alone: a generic type
          const p = partner[k + 1]!;
          if (p > 0 && p + 1 < close && !isPunct(units[p + 1], ",")) return true;
        } else if (!isPunct(nx, ",") && !isText(nx, ".")) return true;
      }
    }
    if (isPunct(u, ",")) start = true;
    else if ((isPunct(u, "(") || isPunct(u, "[") || isPunct(u, "{")) && partner[k]! > k)
      k = partner[k]!;
  }
  return false;
}

/** Whether a `[` after a `type` spec's name opens type parameters (`[T any]`), not an array type (`[N]T`). */
function typeParamsAt(units: Unit[], partner: Int32Array, i: number): boolean {
  const close = partner[i]!;
  if (close < 0) return false;
  const a = units[i + 1];
  if (a === undefined || a.kind !== ID || i + 2 >= close) return false;
  const b = units[i + 2]!;
  return isPunct(b, ",") || (startsType(b) && !isPunct(b, "(")) || b.text === "~";
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  let depth = 0;
  scope.clear();
  const root = reset(frameAt(0), Role.Block, -1);
  let owners = 0;
  /** A `:=`'s names end before this unit, and declare in this scope. */
  let declEnd = -1;
  let declOwner = 0;
  /** No `:=` follows the names before this unit. */
  let scanned = 0;
  const bindPending = (f: Frame): void => {
    if (f.pending !== undefined)
      for (const name of f.pending) scope.bind(name, false, f.pendingOwner);
    f.pending = undefined;
  };
  /** A declared name (one that hides a visible one) for the statement's end. */
  const declare = (f: Frame, name: string, owner: number): void => {
    if (f.pending === undefined || f.pendingOwner !== owner) {
      bindPending(f);
      f.pending = [];
      f.pendingOwner = owner;
    }
    f.pending.push(name);
  };
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** The head of a type that ended at the unit before (or at this one): a `{` next is a literal. */
  let typed = Head.None;
  let pendingTyped = Head.None;

  const mark = (u: Unit | undefined, cls: string) => {
    if (u !== undefined && u.kind === ID && !glued(u, host)) u.cls = cls;
  };
  const push = (f: Frame, role: Role, i: number, after = Ty.None): Frame => {
    const child = reset(frameAt(depth + 1), role, partner[i]!);
    child.after = after;
    child.afterHead = f.head;
    child.owner = role === Role.Block ? ++owners : f.owner;
    // (an unpaired bracket opens nothing: it would never close)
    if (child.close > i) depth++;
    f.ty = Ty.None;
    return child;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const next = units[i + 1];
    let f = frames[depth]!;
    typed = pendingTyped;
    pendingTyped = Head.None;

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
          // a block's names end with it; a `var (…)` group's are its block's
          if (popped.role === Role.Block) {
            popped.pending = undefined;
            scope.unwind(popped.mark);
          } else if (popped.role === Role.Group) bindPending(popped);
          if (popped.chain && !isKeyword(next, "else")) {
            // the end of an `if`/`for`/`switch`/`select` statement: its header's names end
            const parent = frames[depth]!;
            if (parent.stmtMark >= 0) scope.unwind(parent.stmtMark);
            parent.stmtMark = -1;
          }
          if (popped.close === i) {
            const parent = frames[depth]!;
            if (popped.after === Ty.Typed) {
              parent.ty = Ty.None;
              parent.head = Head.None;
              pendingTyped = popped.afterHead === Head.None ? Head.Other : popped.afterHead;
            } else {
              parent.ty = popped.after;
              if (popped.after === Ty.None) parent.head = Head.None;
            }
            break;
          }
        }
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    if (f.role === Role.Skip) {
      if (isPunct(u, "(") || isPunct(u, "[") || isPunct(u, "{")) push(f, Role.Skip, i);
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- a new statement (a line of a block, a struct, an interface, a group)
    // (a line break ends one only after a token Go inserts a semicolon after; a `;` in an
    // `if`/`for`/`switch` header doesn't end it)
    const stmtStart =
      f.lines && (f.fresh || (u.nl && endsLine(prev)) || (isPunct(prev, ";") && !f.header));
    if (stmtStart) {
      // the last statement's declarations (and a header that had no block)
      bindPending(f);
      if (f.stmtMark >= 0 && !f.header) {
        scope.unwind(f.stmtMark);
        f.stmtMark = -1;
      }
      f.sigOpen = false;
      f.fresh = false;
      f.ty = Ty.None;
      f.head = Head.None;
      f.stmt = Stmt.None;
      f.header = false;
      f.caseTypes = false;
      f.funcBody = false;
      typed = Head.None;
      if (f.role === Role.Block) {
        if (isKeyword(u, "import")) f.stmt = Stmt.Import;
      } else if (f.role === Role.Group) {
        f.stmt = f.group;
      } else if (f.role === Role.Struct) {
        if (u.kind === ID) {
          const same = next !== undefined && !next.nl;
          if (
            !same ||
            (next.kind === TOKEN &&
              (next.type === "string" || isPunct(next, ";") || isPunct(next, "}"))) ||
            isText(next, ".")
          ) {
            f.ty = Ty.Start; // an embedded type
          } else if (isPunct(next, ",")) {
            f.stmt = Stmt.Fields;
          } else if (isPunct(next, "[")) {
            const p = partner[i + 1]!;
            const after = p > 0 ? units[p + 1] : undefined;
            if (after !== undefined && !after.nl && startsType(after)) f.stmt = Stmt.Fields;
            else f.ty = Ty.Start; // `List[int]`, embedded
          } else f.stmt = Stmt.Fields;
        } else if (isOp(u, "*")) f.ty = Ty.Start;
      } else if (f.role === Role.Interface) {
        if ((u.kind === ID || isTok(u, "function")) && isPunct(next, "(")) {
          mark(u, "function");
          f.ty = Ty.FuncName;
          prev2 = prev;
          prev = u;
          continue;
        }
        f.ty = Ty.Start;
      }
    } else if (!f.lines && f.fresh) {
      f.fresh = false;
      if (f.role === Role.Params && !f.named) f.ty = Ty.Start;
    }

    if (f.stmt === Stmt.Import) {
      if (isPunct(u, "(")) push(f, Role.Skip, i);
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- a type
    if (f.ty !== Ty.None) {
      let consumed = false;
      for (let again = true; again && f.ty !== Ty.None;) {
        again = false;
        switch (f.ty) {
          case Ty.Start:
            if (f.head === Head.None)
              f.head =
                u.kind === ID || isTok(u, "builtin")
                  ? Head.Name
                  : isPunct(u, "[")
                    ? Head.Bracket
                    : isKeyword(u, "map")
                      ? Head.Map
                      : Head.Other;
            if (u.kind === ID) {
              mark(u, "class-name");
              f.ty = Ty.Name;
              consumed = true;
            } else if (isTok(u, "builtin")) {
              f.ty = Ty.Name2;
              consumed = true;
            } else if (
              isOp(u, "*") ||
              isOp(u, "...") ||
              isOp(u, "<-") ||
              isText(u, "~") ||
              isKeyword(u, "chan")
            ) {
              consumed = true;
            } else if (isKeyword(u, "map")) {
              f.ty = Ty.Map;
              consumed = true;
            } else if (isKeyword(u, "func")) {
              // a function type: its parameters name nothing
              f.ty = Ty.Func;
              f.sigType = true;
              consumed = true;
            } else if (isKeyword(u, "struct")) {
              f.ty = Ty.Struct;
              consumed = true;
            } else if (isKeyword(u, "interface")) {
              f.ty = Ty.Iface;
              consumed = true;
            } else if (isPunct(u, "[") && partner[i]! > i) {
              // `[]T`, `[N]T`: the length is an expression
              push(f, Role.Other, i, Ty.Start);
              consumed = true;
            } else if (isPunct(u, "(") && partner[i]! > i) {
              push(f, Role.TypeArgs, i, Ty.Typed);
              consumed = true;
            } else {
              f.ty = Ty.None;
              f.head = Head.None;
            }
            break;
          case Ty.Name:
            if (isText(u, ".") && next?.kind === ID && !next.nl) {
              f.ty = Ty.Qual;
              consumed = true;
              break;
            }
          // falls through
          case Ty.Name2:
            if (isPunct(u, "[") && partner[i]! > i && !u.nl) {
              push(f, Role.TypeArgs, i, Ty.Typed);
              consumed = true;
            } else {
              typed = f.head === Head.None ? Head.Other : f.head;
              f.ty = Ty.None;
              f.head = Head.None;
            }
            break;
          case Ty.Qual:
            mark(u, "class-name");
            mark(units[i - 2], "class-name");
            f.ty = Ty.Name2;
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
              pushParams(f, i, Ty.Result);
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.FuncDecl:
            if (isPunct(u, "(") && partner[i]! > i) {
              pushParams(f, i, Ty.FuncRecv);
              consumed = true;
              break;
            }
          // falls through
          case Ty.FuncRecv:
            if (u.kind === ID || isTok(u, "function") || isBlank(u)) {
              // Prism has no `function` for a name before `[`, or beyond ASCII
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
              pushParams(f, i, Ty.Result);
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Result:
            if (isPunct(u, "(") && partner[i]! > i) {
              pushParams(f, i, Ty.None);
              consumed = true;
            } else if (startsType(u) && !isPunct(u, "(")) {
              f.ty = Ty.Start;
              f.head = Head.None;
              again = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Struct:
            if (isPunct(u, "{") && partner[i]! > i) {
              push(f, Role.Struct, i, Ty.Typed).afterHead =
                f.head === Head.None ? Head.Other : f.head;
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Iface:
            if (isPunct(u, "{") && partner[i]! > i) {
              push(f, Role.Interface, i, Ty.Typed).afterHead = Head.Other;
              consumed = true;
            } else f.ty = Ty.None;
            break;
          case Ty.Spec:
            if (isPunct(u, "[") && typeParamsAt(units, partner, i)) {
              push(f, Role.TypeParams, i, Ty.Spec2);
              consumed = true;
              break;
            }
          // falls through
          case Ty.Spec2:
            f.ty = Ty.Start;
            f.head = Head.None;
            if (isOp(u, "=")) consumed = true;
            else again = true;
            break;
        }
      }
      if (consumed) {
        prev2 = prev;
        prev = u;
        continue;
      }
    }

    // ---- names, keys, selectors, calls
    if (u.kind === ID) {
      const call = isPunct(next, "(") && !next!.nl;
      if (f.stmt === Stmt.TypeName) {
        mark(u, "class-name");
        f.stmt = Stmt.None;
        f.ty = Ty.Spec;
      } else if (f.stmt === Stmt.Names || f.stmt === Stmt.Fields) {
        if (f.stmt === Stmt.Fields) mark(u, "property");
        else if (scope.size > 0) {
          // `var x = x`: a name that hides one, from the statement's end
          const name = identifier(u, host);
          if (scope.get(name) !== undefined) declare(f, name, f.owner);
        }
        if (!isPunct(next, ",")) {
          f.stmt = Stmt.None;
          if (
            next !== undefined &&
            !next.nl &&
            startsType(next) &&
            !(f.role === Role.Group && isPunct(next, "("))
          ) {
            f.ty = Ty.Start;
            f.head = Head.None;
          }
        }
      } else if (f.role === Role.Params && f.named && isParamStart(prev)) {
        mark(u, "parameter");
        if (f.collect) {
          const parent = frames[depth - 1]!;
          (parent.sig ??= []).push(identifier(u, host));
        }
        if (!isPunct(next, ",") && !isPunct(next, ")")) {
          f.ty = Ty.Start;
          f.head = Head.None;
        }
      } else if (f.role === Role.TypeParams && isParamStart(prev)) {
        mark(u, "class-name");
        if (!isPunct(next, ",")) {
          f.ty = Ty.Start;
          f.head = Head.None;
        }
      } else if (isText(prev, ".") && prev!.kind === TOKEN) {
        mark(u, call ? "function" : "property-access");
      } else if (
        f.role === Role.Literal &&
        !f.plainKeys &&
        (isPunct(prev, "{") || isPunct(prev, ",")) &&
        isPunct(next, ":")
      ) {
        mark(u, "property");
      } else if (call && f.role !== Role.Params && f.role !== Role.TypeParams) {
        mark(u, "function");
      } else if (
        scope.size > 0 &&
        (f.role === Role.Block ||
          f.role === Role.Other ||
          f.role === Role.Literal ||
          f.role === Role.Group)
      ) {
        // ---- a name's use (or a `:=`'s name)
        const b = scope.lookup(u, host);
        if (b !== undefined) {
          if (i > declEnd && i >= scanned && f.role === Role.Block) {
            // `a, b := …`: a name in a block followed by more names and `:=` is one of its names
            // (a lookahead over the list, once: a list without `:=` isn't looked at again)
            let k = i;
            while (units[k]?.kind === ID || isBlank(units[k])) {
              k++;
              if (isPunct(units[k], ",")) k++;
              else break;
            }
            if (isOp(units[k], ":=")) {
              declEnd = k;
              declOwner = f.header ? f.headerOwner : f.owner;
            } else scanned = k;
          }
          if (i < declEnd) {
            // a new name in its scope, or the one it has already (`err` again: assigned)
            if (b.owner !== declOwner) declare(f, identifier(u, host), declOwner);
            else if (b.param) mark(u, "parameter");
          } else if (
            b.param &&
            !(stmtStart && f.role === Role.Block && isPunct(next, ":")) &&
            !isKeyword(prev, "goto") &&
            !isKeyword(prev, "break") &&
            !isKeyword(prev, "continue")
          )
            // (not a label: `L:`, `goto L`)
            mark(u, "parameter");
        }
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    if (isBlank(u) && f.stmt === Stmt.TypeName) {
      f.stmt = Stmt.None;
      f.ty = Ty.Spec;
      prev2 = prev;
      prev = u;
      continue;
    }
    if (
      isBlank(u) &&
      (f.stmt === Stmt.Names || (f.role === Role.Params && f.named && isParamStart(prev)))
    ) {
      if (f.stmt === Stmt.Names && isPunct(next, ",")) {
        // more names
      } else {
        f.stmt = Stmt.None;
        if (next !== undefined && !next.nl && startsType(next) && !isPunct(next, ",")) {
          f.ty = Ty.Start;
          f.head = Head.None;
        }
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- keywords
    if (u.kind === TOKEN && u.type === "keyword") {
      const k = u.text;
      if (k === "var" || k === "const") {
        if (isPunct(next, "(") && partner[i + 1]! > 0) {
          push(f, Role.Group, i + 1).group = Stmt.Names;
          prev2 = u;
          prev = next;
          i++;
          continue;
        }
        f.stmt = Stmt.Names;
      } else if (k === "type" && f.lines) {
        if (isPunct(next, "(") && partner[i + 1]! > 0) {
          push(f, Role.Group, i + 1).group = Stmt.TypeName;
          prev2 = u;
          prev = next;
          i++;
          continue;
        }
        f.stmt = Stmt.TypeName;
      } else if (k === "func") {
        f.funcBody = true;
        f.sig = undefined;
        f.sigOpen = true;
        f.sigType = false;
        // a declaration (`func f(`, `func (r T) m(`), or a literal (`func(x int) {`)
        f.ty =
          stmtStart && f.role === Role.Block && (f === root || !isPunct(next, "("))
            ? Ty.FuncDecl
            : Ty.Func;
      } else if (k === "map") {
        f.ty = Ty.Map;
        f.head = Head.Map;
      } else if (k === "chan") {
        f.ty = Ty.Start;
        f.head = Head.Other;
      } else if (k === "struct") {
        f.ty = Ty.Struct;
        f.head = Head.Other;
      } else if (k === "interface") {
        f.ty = Ty.Iface;
        f.head = Head.Other;
      } else if (k === "if" || k === "for" || k === "switch" || k === "select") {
        f.header = true;
        f.switchHeader = false;
        // (an `else if` goes on in its `if`'s scope)
        if (f.stmtMark < 0) f.stmtMark = scope.mark;
        f.headerOwner = ++owners;
      } else if (k === "case" || k === "default") {
        if (f.role === Role.Block) {
          // each case is a scope of its own
          if (f.caseMark < 0) f.caseMark = scope.mark;
          else scope.unwind(f.caseMark);
          f.owner = ++owners;
        }
        if (k === "case" && f.typeSwitch) {
          f.caseTypes = true;
          f.ty = Ty.Start;
          f.head = Head.None;
        }
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- brackets
    if (isPunct(u, "{")) {
      if (partner[i]! < 0) {
        push(f, Role.Other, i);
      } else if (f.funcBody) {
        f.funcBody = false;
        f.header = false;
        const body = push(f, Role.Block, i);
        // its parameters, in its body's scope
        if (f.sigOpen && f.sig !== undefined && body.close > i)
          for (const name of f.sig) scope.bind(name, true, body.owner);
        f.sig = undefined;
        f.sigOpen = false;
      } else if (typed !== Head.None && !(f.header && typed === Head.Name) && !u.nl) {
        push(f, Role.Literal, i).plainKeys = typed === Head.Map || typed === Head.Bracket;
      } else if (prev?.kind === ID && !u.nl && !f.header && f.role !== Role.Params) {
        // `T{…}`, `pkg.T{…}`: a composite literal of a named type
        mark(prev, "class-name");
        if (isText(prev2, ".") && prev2!.kind === TOKEN) mark(units[i - 3], "class-name");
        push(f, Role.Literal, i);
      } else if (
        f.role === Role.Literal &&
        (isPunct(prev, "{") || isPunct(prev, ",") || isPunct(prev, ":"))
      ) {
        // an element's literal with its type left out: `[]T{{X: 1}}`
        push(f, Role.Literal, i);
      } else {
        const typeSwitch = f.switchHeader && f.header;
        // a header's declarations, in its statement's scope
        if (f.header) bindPending(f);
        f.header = false;
        f.switchHeader = false;
        const block = push(f, Role.Block, i);
        block.typeSwitch = typeSwitch;
        block.chain = f.stmtMark >= 0;
      }
    } else if (isPunct(u, "(")) {
      if (partner[i]! < 0) push(f, Role.Other, i);
      else if (isText(prev, ".") && prev!.kind === TOKEN) {
        // a type assertion: `x.(T)`, `x.(type)`
        if (isKeyword(next, "type") && f.header) f.switchHeader = true;
        push(f, Role.TypeArgs, i);
      } else if (
        (isTok(prev, "builtin") || isTok(prev, "function")) &&
        (prev!.text === "make" || prev!.text === "new")
      ) {
        const c = push(f, Role.Other, i);
        c.ty = Ty.Start;
      } else push(f, Role.Other, i);
    } else if (isPunct(u, "[")) {
      if (partner[i]! > i && !operand(prev)) {
        // `[]T`, `[N]T` in an expression: a type
        f.head = Head.Bracket;
        push(f, Role.Other, i, Ty.Start).afterHead = Head.Bracket;
      } else push(f, Role.Other, i);
    } else if (isPunct(u, ",")) {
      if (f.role === Role.Params && !f.named) {
        f.ty = Ty.Start;
        f.head = Head.None;
      } else if (f.role === Role.TypeArgs || f.caseTypes) {
        f.ty = Ty.Start;
        f.head = Head.None;
      }
      f.funcBody = false;
    } else if (isPunct(u, ":")) {
      f.caseTypes = false;
      // `case v := <-ch:`
      bindPending(f);
    } else if (isPunct(u, ";") && f.header) {
      // `if x := f(); x > 0`
      bindPending(f);
    } else if (
      isOp(u, "|") &&
      (f.role === Role.TypeParams || f.role === Role.Interface) &&
      typed !== Head.None
    ) {
      // a union in a constraint: `~int | ~string`
      f.ty = Ty.Start;
      f.head = Head.None;
    }
    prev2 = prev;
    prev = u;
  }

  function pushParams(f: Frame, i: number, after: Ty): void {
    const close = partner[i]!;
    const c = reset(frameAt(depth + 1), Role.Params, close);
    c.after = after;
    c.named = namedList(units, partner, i, close);
    c.collect = f.sigOpen && !f.sigType;
    depth++;
    f.ty = Ty.None;
  }
}

/**
 * Whether a line break after this unit ends a statement: Go inserts a semicolon after a name, a
 * literal, `break`, `continue`, `fallthrough`, `return`, `++`, `--` and a closing bracket. After
 * anything else (an operator, `,`, `(`) the statement goes on.
 */
function endsLine(u: Unit | undefined): boolean {
  if (u === undefined || u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  if (t === "operator") return u.text === "++" || u.text === "--";
  if (t === "keyword") {
    const k = u.text;
    return k === "break" || k === "continue" || k === "fallthrough" || k === "return";
  }
  return true; // a string, a number, a builtin, a function name, `_`, `nil`, …
}

/** At a parameter's start: after the list's `(` (or `[`) or a `,`. */
function isParamStart(prev: Unit | undefined): boolean {
  return isPunct(prev, "(") || isPunct(prev, "[") || isPunct(prev, ",");
}

export const go = refiner(LEXICON, classify);
