// Rich tokens for Python: what Prism's Python grammar leaves as plain text.
//
//   obj.attr                         attr: property-access (as JavaScript's `.x`)
//   f(x), obj.m(x), Foo(x)           f, m, Foo: function (as JavaScript's calls)
//   def f(a, b: T = 1, *a, **k)      a, b, …: parameter;  T: class-name
//   lambda x, y=1: …                 x, y: parameter
//   -> T, x: T = …, List[T], X | Y   T, List, X, Y: class-name (type hints)
//   class A(Base, mod.Mixin[T])      Base, mod, Mixin, T: class-name
//   except (E1, mod.E2) as e         E1, mod, E2: class-name
//   f(key=value)                     key: parameter (it names the callee's parameter)
//   class A:  name: T = 1 / name = 1 name: property (a field of the class body)
//
//   >>> def f(x):                    a REPL's prompts start their lines
//
// Prism already has `def`'s name (`function`), `class`'s name (`class-name`), decorators,
// keywords, builtins (`int`, `str`, `len`, …), strings and f-strings: those stay as they are, and
// nothing inside strings is refined. Import statements are left alone.
//
// One pass over the units with a stack of brackets (parameters, call arguments, class bases,
// types, other). Indentation tells which statements are directly in a class body, and where a
// `def`'s or `class`'s body ends. Every lookahead is the next unit or a bracket's partner, and a
// closure's use looks at most `NESTING` bodies up: linear.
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
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  // f-strings (`string-interpolation`) are one unit: their code isn't refined
  tokens: {
    comment: TokenKind.LineSpace,
  },
};

const enum Role {
  Root,
  /** `def f(…)` */
  Params,
  /** a call's arguments: `f(…)` */
  Call,
  /** `class A(…)` */
  Bases,
  /** `def f[T]`, `class A[T]` */
  TypeParams,
  /** anything else: a tuple, a list, a subscript, a dict */
  Other,
}

const enum Type {
  None,
  /** inside a bracket opened in a type: ends with the bracket */
  Inherit,
  /** `def f(x: T`: ends at `,`, `=` */
  Param,
  /** `-> T`: ends at `:` */
  Return,
  /** `x: T` as a statement: ends at `=`, the line's end */
  Statement,
  /** `except T`: ends at `as`, `:` */
  Except,
}

interface Frame {
  role: Role;
  close: number;
  type: Type;
  /** Params: 0 at a parameter, 1 after its name, 2 in its default. */
  state: number;
  /** `lambda`: 0 none, 1 at a parameter, 2 after its name, 3 in its default. */
  lambda: number;
  /** Call and Bases: at the start of an argument. */
  argStart: boolean;
  /** Bases: the last unit was (part of) a base class's name. */
  base: boolean;
  /** The bracket that just closed: its role (for `def f[T](`, `) ->`). */
  closed: Role | undefined;
  /** Where the bindings made in it start in `trail` (unwound when it closes). */
  mark: number;
  /** Lambda bodies in it: their parameters' bindings from here, or -1. */
  lambdaMark: number;
  /** The parameters of the lambda being declared (bound at its `:`). */
  lambdaNames: string[] | undefined;
  /** Names in it may be an assignment's targets (not in a call, a header, a subscript). */
  targets: boolean;
}

function frame(role: Role, close: number, type = Type.None): Frame {
  return {
    role,
    close,
    type,
    state: 0,
    lambda: 0,
    argStart: role === Role.Call || role === Role.Bases,
    base: false,
    closed: undefined,
    mark: 0,
    lambdaMark: -1,
    lambdaNames: undefined,
    targets: role === Role.Root,
  };
}

// ---- Parameter uses
//
// A name in a function's code that is one of its parameters gets `parameter`, as the declaration
// does (`self` too: it is the first parameter). In Python a function's names are its own whatever
// order they come in: an assignment to a parameter (`x = x + 1`) is the parameter again, and any
// assignment in a nested function makes the name that function's own, even after its first use.
// So a parameter is coloured in its own function's code (and in lambdas there, which can't
// assign) as it comes. In a nested `def` or `class` body (a closure's use) it is a candidate: the
// nested bodies record what their own code binds (over-approximated: every target of an
// assignment, annotation, `for`, `as`, `import`, `def`, `class`, `:=`, `global`, `nonlocal`,
// `del`, `case`), and once the code is read each candidate is coloured if no body between it and
// the function binds the name (a class body counts only for its own code, not for functions in
// it), at most `NESTING` bodies up. A `def`'s or `class`'s body is the lines indented past its
// header (one pass: a stack of bodies, popped by a line at or left of a header's column; a line
// whose column isn't known pops them all). Lambdas' parameters are bound at their `:` and end at a `,` or `for` in their bracket,
// its end, or the statement's; comprehensions' targets (`for x in`) hide parameters in their
// bracket (found in one pass before, `comprehensions`). Defaults, annotations and decorators
// belong to the code around the function, as in Python. f-strings are left alone.

/** The names in scope (reused: one classify at a time); a binding's owner is its body. */
const scope = new Scope();
const bind = (name: string, param: boolean, owner: number) => scope.bind(name, param, owner);
const unwind = (mark: number) => scope.unwind(mark);

/** A `def`'s or `class`'s body: its header's column, where its bindings start, its id. */
interface Body {
  column: number;
  mark: number;
  owner: number;
  /** The body around it. */
  outer: number;
  /** Its code may use a parameter of a function around it: it records its bindings. */
  closure: boolean;
}

/** How many bodies up a closure's use is looked for (beyond: left plain). */
const NESTING = 16;

/** Operators that assign (`=`, `+=`, …): not comparisons. */
function assigns(t: string): boolean {
  return (
    t.charCodeAt(t.length - 1) === 0x3d /* = */ &&
    t !== "==" &&
    t !== "!=" &&
    t !== "<=" &&
    t !== ">=" &&
    t !== ":="
  );
}

/**
 * The targets of each comprehension (`[x for x, y in …]`): the names between a `for` and its `in`
 * in a bracket, by the bracket's index. One pass.
 */
function comprehensions(
  units: Unit[],
  partner: Int32Array,
  host: TokenStream,
): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const open: number[] = [];
  /** Collecting targets for this bracket (-1: none), at this depth. */
  let into = -1;
  let depth = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    if (u.kind === ID) {
      if (into >= 0) {
        let names = out.get(into);
        if (names === undefined) out.set(into, (names = []));
        names.push(identifier(u, host));
      }
    } else if (u.kind === TOKEN && u.type === "punctuation" && partner[i]! >= 0) {
      if (partner[i]! > i) open.push(i);
      else {
        open.pop();
        if (open.length < depth) into = -1;
      }
    } else if (isKeyword(u, "for") && open.length > 0) {
      into = open[open.length - 1]!;
      depth = open.length;
    } else if (isKeyword(u, "in") && open.length === depth) into = -1;
  }
  return out;
}

/** Prism keywords that call like functions (Python 2's `print` and `exec`). */
const CALLABLE_KEYWORDS = new Set(["print", "exec"]);

function isOp(u: Unit | undefined, text: string): boolean {
  return u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;
}

/** The unit before a `(` makes it a call: a name, a call's or subscript's result, a decorator. */
function callee(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  return (
    t === "builtin" ||
    t === "decorator" ||
    t === "function" ||
    t === "class-name" ||
    (t === "keyword" && CALLABLE_KEYWORDS.has(u.text)) ||
    (t === "punctuation" && (u.text === ")" || u.text === "]"))
  );
}

/**
 * The column of a unit that starts a line, or -1 if unknown: the spaces and tabs before it, back
 * to the line break in the plain text before it.
 */
function indent(units: Unit[], i: number, host: TokenStream): number {
  const u = units[i]!;
  let s: string;
  let k: number;
  if (u.kind === ID) {
    s = host[u.at] as string;
    k = u.offset;
  } else if (u.kind === TOKEN) {
    const before = host[u.at - 1];
    if (typeof before !== "string") return u.at === 0 ? 0 : -1;
    s = before;
    k = s.length;
  } else return -1;
  let col = 0;
  while (k > 0) {
    const c = s.charCodeAt(k - 1);
    if (c === 0x20 || c === 0x09) {
      col++;
      k--;
    } else if (c === 0x0a || c === 0x0d) return col;
    else return -1;
  }
  return u.at === 0 ? col : -1;
}

/**
 * A REPL's prompt starting a line (`>>> `, `... `: a doctest, an interpreter session; no Python
 * line starts so): the index of the unit after it, or -1. Its column is the one after the
 * prompt's space (`promptColumn`).
 */
function promptEnd(units: Unit[], i: number, host: TokenStream): number {
  const u = units[i]!;
  if (u.kind !== TOKEN) return -1;
  let j: number;
  if (u.type === "operator" && u.text === ">>") {
    const g = units[i + 1];
    if (!isOp(g, ">") || g!.at !== u.at + 1) return -1;
    j = i + 2;
  } else if (u.type === "punctuation" && u.text === ".") {
    const a = units[i + 1];
    const b = units[i + 2];
    if (!isPunct(a, ".") || !isPunct(b, ".") || a!.at !== u.at + 1 || b!.at !== u.at + 2) return -1;
    j = i + 3;
  } else return -1;
  // a space after it, and code on the line (`...` alone is Python's Ellipsis)
  const after = host[units[j - 1]!.at + 1];
  const w = units[j];
  if (w === undefined || w.nl || typeof after !== "string" || after.charCodeAt(0) !== 0x20)
    return -1;
  return j;
}

/** The column of the unit after a prompt: the spaces after the prompt's own. */
function promptColumn(units: Unit[], j: number, host: TokenStream): number {
  const u = units[j]!;
  if (u.kind === ID) return u.offset - 1;
  const before = host[u.at - 1];
  return typeof before === "string" ? before.length - 1 : 0;
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [frame(Role.Root, -1)];
  const root = stack[0]!;

  // scopes (see "Parameter uses")
  scope.clear();
  const bodies: Body[] = [];
  let owners = 0;
  /** The body the code is in (0: the module). */
  let owner = 0;
  /** A `def` or `class` header waiting for its `:`: its column, and a def's parameters. */
  let header: { column: number; names: string[]; cls: boolean } | undefined;
  // closures (bodies by id: the body around, a class body, what its code binds)
  const outerOf: number[] = [-1];
  const classBody: boolean[] = [false];
  const boundIn: Array<Set<string> | undefined> = [undefined];
  /** The body the code is in records its bindings. */
  let recording = false;
  /** Names (units) that an assignment in the statement would bind (recording). */
  const pending: number[] = [];
  /** The statement binds every name in it (`global`, `nonlocal`, `case`). */
  let bindAll = false;
  /** `del`: its targets are bound (as an assignment's). */
  let deleting = false;
  /** Between a `for` and its `in`. */
  let forTarget = false;
  /** `as (a, b)`: names up to here are bound. */
  let bindUntil = -1;
  /** Uses that may be a closure's: unit, its body, the parameter's body. */
  const closures: number[] = [];
  const binds = (name: string): void => {
    let set = boundIn[owner];
    if (set === undefined) boundIn[owner] = set = new Set();
    set.add(name);
  };
  const flush = (): void => {
    for (const at of pending) binds(identifier(units[at]!, host));
    pending.length = 0;
  };
  let comps: Map<number, string[]> | undefined;
  const open = (fr: Frame, at: number): void => {
    fr.mark = scope.mark;
    // (a bracket starting a line starts a statement: `(a, b) = …`, `[a, b] = …`)
    fr.targets =
      (fr.role === Role.Other || fr.role === Role.Call) &&
      stack[stack.length - 1]!.targets &&
      (units[at]!.nl || !callee(units[at - 1]));
    stack.push(fr);
    // a comprehension's targets hide what they name (only parameters matter)
    if (scope.size === 0) return;
    comps ??= comprehensions(units, partner, host);
    const names = comps.get(at);
    if (names !== undefined)
      for (const name of names) if (scope.get(name) !== undefined) bind(name, false, owner);
  };
  const endBodies = (column: number): void => {
    while (bodies.length && (column < 0 || column <= bodies[bodies.length - 1]!.column)) {
      const b = bodies.pop()!;
      unwind(b.mark);
      owner = b.outer;
    }
    recording = bodies.length > 0 && bodies[bodies.length - 1]!.closure;
  };
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** The unit after a REPL's prompt (`>>> `), which starts its line. */
  let prompt = -1;

  // statement state (root frame)
  /** The statement so far is a name or a dotted name (`x`, `self.x`): a `:` annotates it. */
  let simple = false;
  /** `import …` / `from … import …`: left alone. */
  let importing = false;
  /** `type X = …` (a builtin `type`, then a name): the name and the value are types. */
  let alias = false;
  /** The column of the statement's first unit (-1 unknown). */
  let column = -1;
  /** Class bodies: the header's column and the body's column. */
  const classes: Array<{ header: number; body: number }> = [];
  /** A `class` statement at this column, waiting for its body. */
  let pendingClass = -1;
  /** The statement is directly in a class body. */
  let inClassBody = false;
  /** A class body on its header's line (`class A: x = 1; y = 2`). */
  let inlineClass = false;
  /** The statement's first unit. */
  let first = 0;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    let f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const t = u.kind === ID ? "" : u.text;
    const closed = f.closed;
    f.closed = undefined;

    // ---- a new statement: a line in the root frame (not continued with `\`), or after `;`
    const pt = prev === undefined || prev.kind === ID ? "" : prev.text;
    if (f === root && (i === 0 || u.nl) && pt !== "\\" && u.kind === TOKEN) {
      // a REPL's prompt: the line starts after it (its units are skipped, `prev` stays)
      const j = promptEnd(units, i, host);
      if (j >= 0) {
        prompt = j;
        i = j - 1;
        continue;
      }
    }
    const startsLine = i === 0 || u.nl || i === prompt;
    if (
      f === root &&
      (i === 0 || i === prompt || (u.nl && pt !== "\\") || (pt === ";" && prev!.kind === TOKEN))
    ) {
      // the bodies a line ends, and the statement's lambdas
      const line = startsLine;
      if (root.lambdaMark >= 0) {
        unwind(root.lambdaMark);
        root.lambdaMark = -1;
      }
      root.lambdaNames = undefined;
      header = undefined;
      const heading =
        isKeyword(u, "def") ||
        isKeyword(u, "class") ||
        (isKeyword(u, "async") && isKeyword(next, "def"));
      // the line's column (-2: not needed yet)
      let col = -2;
      if (line && (bodies.length > 0 || heading)) {
        col = i === prompt ? promptColumn(units, i, host) : indent(units, i, host);
        endBodies(col);
        if (heading && col >= 0) header = { column: col, names: [], cls: isKeyword(u, "class") };
      }
      simple = true;
      importing = false;
      pending.length = 0;
      forTarget = false;
      bindAll = false;
      deleting = false;
      f.lambda = 0;
      f.type = Type.None;
      first = i;
      // the column matters in and for class bodies only
      if (startsLine && (classes.length > 0 || pendingClass >= 0 || isKeyword(u, "class"))) {
        column =
          col !== -2 ? col : i === prompt ? promptColumn(units, i, host) : indent(units, i, host);
        if (column >= 0) {
          while (classes.length && classes[classes.length - 1]!.header >= column) classes.pop();
          if (pendingClass >= 0 && column > pendingClass)
            classes.push({ header: pendingClass, body: column });
          pendingClass = -1;
        }
      }
      if (line) inlineClass = false;
      inClassBody =
        inlineClass ||
        (column >= 0 && classes.length > 0 && classes[classes.length - 1]!.body === column);
      if (isKeyword(u, "class") && column >= 0) pendingClass = column;
      if (isKeyword(u, "import") || isKeyword(u, "from")) importing = true;
      if (isKeyword(u, "global") || isKeyword(u, "nonlocal") || isKeyword(u, "case"))
        bindAll = true;
      deleting = isKeyword(u, "del");
      alias = u.kind === TOKEN && u.type === "builtin" && u.text === "type" && next?.kind === ID;
    }
    // ---- the end of a type
    if (f.type !== Type.None && f.type !== Type.Inherit) {
      const ends =
        t === "," ||
        t === "=" ||
        t === ";" ||
        t === "{" ||
        (t === ":" && u.kind === TOKEN) ||
        // (a soft keyword before a `.` is a name: `except case.SkipTest`)
        (u.kind === TOKEN && u.type === "keyword" && !isText(next, ".")) ||
        (u.kind === TOKEN && u.type === "operator" && t !== "|" && t !== "*" && t !== "**") ||
        (u.kind === OTHER && t !== "\\") ||
        (u.nl && f === root && pt !== "\\");
      if (ends) f.type = Type.None;
    }

    // ---- closing brackets
    if (u.kind === TOKEN && u.type === "punctuation" && (t === ")" || t === "]" || t === "}")) {
      if (partner[i]! >= 0) {
        while (stack.length > 1) {
          const popped = stack.pop()!;
          unwind(popped.mark);
          if (popped.close === i) {
            stack[stack.length - 1]!.closed = popped.role;
            break;
          }
        }
      }
      simple = false;
      prev2 = prev;
      prev = u;
      continue;
    }

    if (importing) {
      if (recording && u.kind === ID) binds(identifier(u, host));
      // brackets still open and close (a parenthesized import list spans lines)
      if (u.kind === TOKEN && u.type === "punctuation" && (t === "(" || t === "[" || t === "{"))
        open(frame(Role.Other, partner[i]!), i);
      prev2 = prev;
      prev = u;
      continue;
    }

    const inType = f.type !== Type.None;
    const argStart = f.argStart;
    f.argStart = false;
    const base = f.base;
    f.base = false;

    if (u.kind === ID) {
      let cls: string | undefined;
      const dotted = isText(prev, ".") && !isText(prev2, ".");
      const call = isPunct(next, "(") && !next!.nl;
      if (isKeyword(prev, "def") || isKeyword(prev, "class")) {
        // a name Prism misses (beyond ASCII, or before `[T]`)
        cls = isKeyword(prev, "def") ? "function" : "class-name";
      } else if (alias && i === first + 1) {
        cls = "class-name";
      } else if (inType) {
        cls = call ? "function" : "class-name";
      } else if (f.lambda === 1) {
        cls = "parameter";
        f.lambda = 2;
        (f.lambdaNames ??= []).push(identifier(u, host));
      } else if (f.role === Role.Params && f.state === 0) {
        cls = "parameter";
        f.state = 1;
        header?.names.push(identifier(u, host));
      } else if (f.role === Role.Bases && (argStart || (base && dotted)) && !call) {
        if (isOp(next, "=")) cls = "parameter";
        else {
          cls = "class-name";
          f.base = true;
        }
      } else if (call) {
        cls = "function";
      } else if (dotted) {
        cls = "property-access";
      } else if (argStart && f.role === Role.Call && isOp(next, "=")) {
        cls = "parameter";
      } else if (i === first && inClassBody && (isOp(next, "=") || isPunct(next, ":"))) {
        cls = "property";
      } else if (scope.size > 0 && !dotted) {
        // a parameter of the function whose code this is
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param) {
          if (b.owner === owner) cls = "parameter";
          // a closure's use: decided at the end
          else if (recording) closures.push(i, owner, b.owner);
        }
      }
      if (recording) {
        // what the body's own code binds
        if (
          bindAll ||
          forTarget ||
          i < bindUntil ||
          isKeyword(prev, "as") ||
          isKeyword(prev, "def") ||
          isKeyword(prev, "class")
        )
          binds(identifier(u, host));
        else if (isOp(next, ":=")) binds(identifier(u, host));
        else if (
          f.targets &&
          !dotted &&
          !isText(next, ".") &&
          !isPunct(next, "(") &&
          !isPunct(next, "[")
        ) {
          if (deleting) binds(identifier(u, host));
          else pending.push(i);
        }
      }
      // (a piece of a name Prism split is no name: its class is dropped, its role kept)
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      if (prev !== undefined && i !== first && !isText(prev, ".")) simple = false;
      prev2 = prev;
      prev = u;
      continue;
    }

    const annotates = simple && i > first;
    // a builtin's name as the target (`file: Path`, `self.type: str`) is still a name
    simple =
      simple &&
      (isText(u, ".") ||
        (u.kind === TOKEN && u.type === "builtin" && (i === first || isText(prev, "."))));

    if (
      recording &&
      u.kind === TOKEN &&
      (u.type === "function" || u.type === "class-name") &&
      (isKeyword(prev, "def") || isKeyword(prev, "class"))
    )
      binds(u.text);

    // an assignment: its targets are the body's own
    if (
      recording &&
      f === root &&
      f.lambda === 0 &&
      u.kind === TOKEN &&
      u.type === "operator" &&
      assigns(t)
    )
      flush();

    if (u.kind === TOKEN && u.type === "keyword") {
      const k = u.text;
      if (k === "for") forTarget = true;
      else if (k === "in") forTarget = false;
      // a soft keyword as a module's name: `class A(case.TestCase)`
      if (f.role === Role.Bases && argStart && isText(next, ".")) f.base = true;
      if (k === "for" && f.lambdaMark >= 0) {
        // a comprehension's `for` ends the lambdas before it
        unwind(f.lambdaMark);
        f.lambdaMark = -1;
      }
      if (k === "lambda") {
        f.lambda = 1;
        f.lambdaNames = undefined;
      } else if (k === "except") f.type = Type.Except;
      // a soft keyword's name (`match`, `case`, `type`, `_`) where a parameter goes
      else if (f.lambda === 1) f.lambda = 2;
      else if (f.role === Role.Params && f.state === 0) f.state = 1;
    } else if (isPunct(u, "(")) {
      const close = partner[i]!;
      if (recording && isKeyword(prev, "as")) bindUntil = close;
      let role = Role.Other;
      let type = Type.None;
      const header = close < 0 ? undefined : headerOf(units, partner, i);
      if (close < 0) role = Role.Other;
      else if (header === "def") role = Role.Params;
      else if (header === "class") role = Role.Bases;
      else if (callee(prev)) role = Role.Call;
      else if (inType) type = Type.Inherit;
      open(frame(role, close, type), i);
    } else if (isPunct(u, "[")) {
      const close = partner[i]!;
      if (recording && isKeyword(prev, "as")) bindUntil = close;
      if (
        close >= 0 &&
        ((prev?.type === "function" && prev.kind === TOKEN) ||
          prev?.type === "class-name" ||
          (prev?.kind === ID && (isKeyword(prev2, "def") || isKeyword(prev2, "class"))) ||
          (alias && i === first + 2))
      )
        open(frame(Role.TypeParams, close, Type.Inherit), i);
      else if (inType || (f.role === Role.Bases && base))
        open(frame(Role.Other, close, Type.Inherit), i);
      else open(frame(Role.Other, close), i);
      if (f.role === Role.Bases && base) f.base = true;
    } else if (isPunct(u, "{")) {
      open(frame(Role.Other, partner[i]!), i);
    } else if (isPunct(u, ":")) {
      if (f.lambda !== 0) {
        // a lambda's body: its parameters' scope
        f.lambda = 0;
        if (f.lambdaNames !== undefined) {
          if (f.lambdaMark < 0) f.lambdaMark = scope.mark;
          for (const name of f.lambdaNames) bind(name, true, owner);
          f.lambdaNames = undefined;
        }
      } else if (f === root && header !== undefined) {
        // a `def`'s or `class`'s body: the lines indented past its header
        const around = bodies.length > 0 ? bodies[bodies.length - 1]! : undefined;
        const closure =
          around !== undefined && (around.closure || (!classBody[around.owner] && scope.size > 0));
        bodies.push({
          column: header.column,
          mark: scope.mark,
          owner: ++owners,
          outer: owner,
          closure,
        });
        outerOf.push(owner);
        classBody.push(header.cls);
        boundIn.push(undefined);
        owner = owners;
        recording = closure;
        for (const name of header.names) bind(name, true, owner);
        if (header.cls && next !== undefined && !next.nl) {
          // the body on the header's line: a statement in it
          inlineClass = inClassBody = simple = true;
          first = i + 1;
        }
        header = undefined;
        pending.length = 0;
      } else if (f.role === Role.Params && f.state === 1) f.type = Type.Param;
      else if (f === root && annotates && !inType) {
        f.type = Type.Statement;
        // `x: T` makes `x` the body's own, with a value or without
        if (recording) flush();
      }
      if (f === root) pending.length = 0;
    } else if (isOp(u, "-") && isOp(next, ">") && closed === Role.Params) {
      f.type = Type.Return;
      prev2 = u;
      prev = next;
      i++;
      simple = false;
      continue;
    } else if (isOp(u, "=")) {
      if (alias && f === root) {
        f.type = Type.Statement;
        alias = false;
      }
      if (f.role === Role.Params && f.state === 1) f.state = 2;
      if (f.lambda === 2) f.lambda = 3;
    } else if (isPunct(u, ",")) {
      if (f.lambdaMark >= 0) {
        // the end of the lambdas' bodies in this bracket
        unwind(f.lambdaMark);
        f.lambdaMark = -1;
      }
      if (f.lambda === 2 || f.lambda === 3) f.lambda = 1;
      else {
        if (f.role === Role.Params) f.state = 0;
        if (f.role === Role.Call || f.role === Role.Bases) f.argStart = true;
      }
    } else if (isOp(u, "*") || isOp(u, "**")) {
      // `*args`, `**kwargs`, a bare `*`: still at a parameter (or an argument)
      if (argStart) f.argStart = true;
    } else if (isOp(u, "/") && f.role === Role.Params && f.state === 0) {
      // positional-only marker
    } else if (u.kind === TOKEN && f.role === Role.Bases && argStart && u.type === "builtin") {
      // a builtin base (`tuple[str, T]`): its `[…]` holds types
      f.base = true;
    } else if (u.kind === TOKEN && f.role === Role.Params && f.state === 0) {
      // a name Obsidian already colours (a builtin: `id`, `type`) where a parameter goes
      f.state = 1;
    } else if (u.kind === TOKEN && f.lambda === 1) {
      f.lambda = 2;
    }
    if (f.role === Role.Bases && base && isText(u, ".")) f.base = true;
    prev2 = prev;
    prev = u;
  }

  // closures' uses: a parameter if no body between binds the name
  for (let c = 0; c < closures.length; c += 3) {
    const u = units[closures[c]!]!;
    const param = closures[c + 2]!;
    const name = identifier(u, host);
    let body = closures[c + 1]!;
    let fromFunction = false;
    let steps = 0;
    while (body !== param && body > 0 && ++steps <= NESTING) {
      if (!(classBody[body] && fromFunction) && boundIn[body]?.has(name)) break;
      if (!classBody[body]) fromFunction = true;
      body = outerOf[body]!;
    }
    if (body === param && !glued(u, host)) u.cls = "parameter";
  }
}

/**
 * Whether the `(` at `i` follows a `def`'s or `class`'s name (or its type parameters): `def f(`,
 * `class A(`, `def f[T](`.
 */
function headerOf(units: Unit[], partner: Int32Array, i: number): "def" | "class" | undefined {
  let name = i - 1;
  if (isPunct(units[name], "]") && partner[name]! >= 0) name = partner[name]! - 1;
  const u = units[name];
  if (u === undefined) return undefined;
  if (u.kind === TOKEN && u.type === "function") return "def";
  if (u.kind === TOKEN && u.type === "class-name") return "class";
  if (u.kind !== ID) return undefined;
  if (isKeyword(units[name - 1], "def")) return "def";
  if (isKeyword(units[name - 1], "class")) return "class";
  return undefined;
}

export const python = refiner(LEXICON, classify);
