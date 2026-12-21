// Rich tokens for Nim: what Prism's Nim grammar leaves as plain text (it has calls with brackets
// as `function` tokens, and no types, fields or parameters).
//
//   obj.field, obj.len, s.add x       field, len, add: property-access (as JavaScript's `.x`)
//   echo x, inc i                     echo, inc: function (a command call starting a statement)
//   proc f(a, b: int; c = 2): T =     a, b, c: parameter;  int, T: class-name
//   proc (x: int): int = …            x: parameter (a lambda)
//   var x: seq[T], let y: T = …       seq, T: class-name (types)
//   type P*[T] = ref object of B      P, T, B: class-name
//     x*, y: T                        x, y: property (a field);  T: class-name
//   f(key = 1), Point(x: 1)           key: parameter;  x: property (a field it sets)
//   except ValueError as e:, x is T   ValueError, T: class-name
//   result = a + b                    a, b: parameter (a parameter's use: see "Parameter uses")
//
// Prism already has keywords, operators (`.`, `:` and `=` are operators), numbers, strings, chars,
// comments and calls (`f(`, `f[T](`, `echo (x)`: a `function` token): those stay as they are.
// Imports, pragmas (`{. … .}`), enum values and concepts' bodies stay plain.
//
// One pass over the units with a stack of brackets (parameters, call arguments, types, other),
// the statements' indentation (as Python's) and the kind of the section a line is in (`var`,
// `type`, an object's fields). Every lookahead is the next unit: linear.
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isWord,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  // (Prism's `#` comments end at their line's end, `#[` ones too)
  tokens: {
    comment: TokenKind.LineSpace,
  },
};

const enum Role {
  Root,
  /** a routine's or lambda's parameters: `proc f(…)` */
  Params,
  /** a proc type's parameters: `proc (x: int)` in a type (no bindings) */
  TypeParams,
  /** a call's arguments: `f(…)` */
  Call,
  /** a type's brackets: `seq[…]`, `cast[…]`, `[T: X]` after a type's name */
  Type,
  /** `tuple[…]`: fields */
  Tuple,
  /** anything else: an index, an array, a set, a tuple, a parenthesized expression */
  Other,
}

const enum Ty {
  None,
  /** to the frame's end (a `Type` frame) */
  Whole,
  /** to a `,`, `;`, `=`, `{.` or the frame's end (a parameter's, a field's, a variable's) */
  Item,
  /** to `=` or `{.` (a routine's return type) */
  Return,
  /** to the statement's end (a type section's right side) */
  Statement,
  /** to `as` or `:` (`except …`) */
  Except,
}

interface Frame {
  role: Role;
  close: number;
  type: Ty;
  /** At the start of an item (after the bracket or a `,` / `;`). */
  start: boolean;
  /** Params: 0 at a name, 1 after it, 2 in its type, 3 in its default. */
  state: number;
  /** A lambda's parameters' bindings in it, from here (-1: none): unwound at its `,` or end. */
  mark: number;
  /** A `(…)` (a tuple's or object's `name: value`). */
  paren: boolean;
  /** Tuple: the names before a `:` (`tuple[a, b: int]`), coloured at it. */
  pending: Unit[] | undefined;
}

function frame(role: Role, close: number, type: Ty, paren = false): Frame {
  return { role, close, type, start: true, state: 0, mark: -1, paren, pending: undefined };
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: in its routine's
// body (from the header's `=`: the rest of its line and the lines indented past the header) and in
// the routines there (closures). A lambda in brackets (`map(xs, proc (x: int): int = x * 2)`)
// has its body to its bracket's `,` or end. Every block (the lines after a line ending in `:` or
// `=`, indented past it) ends at a line that isn't indented past its header; a line whose column
// isn't known ends them all. New variables hide a parameter: `var`, `let` and `const` names (from
// their statement's end: `let x = x` reads the parameter), a loop's variables and `except … as e`
// (in their block). A hiding name is bound in the block around its statement, so it hides at
// least as long as Nim's; only the names that hide a visible parameter are bound.

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

/** Routine keywords (Prism has `proc (` and `proc(` as a `function` token: a lambda). */
const ROUTINES = new Set(["proc", "func", "method", "iterator", "converter", "template", "macro"]);

/** A keyword, or Prism's `function` token of a keyword before `(` (`if (x)`, `proc (`). */
function word(u: Unit | undefined, host: TokenStream): string {
  if (u === undefined || u.kind !== TOKEN) return "";
  if (u.type === "keyword") return u.text;
  return u.type === "function" ? callee(u, host) : "";
}

/** A `function` token's text (Prism nests its content: `name`, or `name` and `*`; "" for those). */
function callee(u: Unit, host: TokenStream): string {
  const c = tokenOf(u, host).content;
  if (typeof c === "string") return c;
  return c.length === 1 && typeof c[0] === "string" ? c[0] : "";
}

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;
const isPunct = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "punctuation" && u.text === text;

/** An operator that ends with `:`: `:`, `*:` (an exported name's `*` and the colon). */
function colon(u: Unit | undefined): boolean {
  if (u === undefined || u.kind !== TOKEN || u.type !== "operator") return false;
  return u.text === ":" || u.text === "*:";
}

/** The unit before a line break carries the statement over it (`a +`, `a,`, `f(`). */
function continues(u: Unit | undefined): boolean {
  if (u === undefined || u.kind !== TOKEN) return false;
  if (u.type === "operator") return !colon(u) && u.text !== "=";
  return u.type === "punctuation" && u.text === ",";
}

/** Whether `b` starts right where `a` ends (no space between). */
function touches(a: Unit, b: Unit | undefined, host: TokenStream): boolean {
  if (b === undefined || b.at !== a.at + 1) return false;
  if (a.kind === OTHER || b.kind === OTHER || (a.kind === ID && b.kind === ID)) return false;
  return (
    (b.kind !== ID || b.offset === 0) && (a.kind !== ID || a.end === (host[a.at] as string).length)
  );
}

/**
 * After a name `u`, `next` starts a command call's argument: `echo x`, `echo "s"`, `inc i, 2`,
 * `echo $x`, `doAssert not x`, `assert [1] == y` (Nim's rule: an operator with a space before and
 * none after is a prefix; `a -1` is a call, `a - 1` and `a-1` aren't).
 */
function argument(
  u: Unit,
  next: Unit | undefined,
  after: Unit | undefined,
  host: TokenStream,
): boolean {
  if (next === undefined || next.nl) return false;
  if (next.kind === ID) return true;
  if (next.kind !== TOKEN || touches(u, next, host)) return false;
  const t = next.type;
  if (t === "string" || t === "number" || t === "char") return true;
  if (t === "function") {
    // (Prism's `and (`, `not (`: an operator before a bracket)
    const name = callee(next, host);
    return name === "not" || (!KEYWORDS.has(name) && !OPERATORS.has(name));
  }
  if (t === "punctuation") return next.text === "[";
  if (t === "operator") {
    const o = next.text;
    if (o === "not") return true;
    return (
      (o === "$" || o === "@" || o === "&" || o === "-" || o === "+" || o === "!" || o === "~") &&
      after !== undefined &&
      touches(next, after, host)
    );
  }
  return false;
}

/** Prism's word operators: a `function` token of one of these is the operator (`a and (b)`). */
const OPERATORS = new Set([
  "and",
  "div",
  "in",
  "is",
  "isnot",
  "mod",
  "not",
  "notin",
  "of",
  "or",
  "shl",
  "shr",
  "xor",
]);

/** Prism's keywords: a `function` token of one of these is the keyword (`if (x)`). */
const KEYWORDS = new Set([
  "addr",
  "as",
  "asm",
  "atomic",
  "bind",
  "block",
  "break",
  "case",
  "cast",
  "concept",
  "const",
  "continue",
  "converter",
  "defer",
  "discard",
  "distinct",
  "do",
  "elif",
  "else",
  "end",
  "enum",
  "except",
  "export",
  "finally",
  "for",
  "from",
  "func",
  "generic",
  "if",
  "import",
  "include",
  "interface",
  "iterator",
  "let",
  "macro",
  "method",
  "mixin",
  "nil",
  "object",
  "out",
  "proc",
  "ptr",
  "raise",
  "ref",
  "return",
  "static",
  "template",
  "try",
  "tuple",
  "type",
  "using",
  "var",
  "when",
  "while",
  "with",
  "without",
  "yield",
]);

/**
 * A piece of a name Prism split (`glued`: Prism's `\w` is ASCII-only, so `foré` is the keyword
 * `for` and `é`), but not a name after `$` (`$x`: Nim's `$` is an operator, never in a name).
 */
function split(u: Unit, host: TokenStream): boolean {
  if (!glued(u, host)) return false;
  const s = host[u.at] as string;
  if (u.end === s.length && u.at + 1 < host.length) {
    const c = edge(host[u.at + 1]!, false);
    if (c >= 0x80 || isWordChar(c)) return true;
  }
  if (u.offset === 0 && u.at > 0) {
    const c = edge(host[u.at - 1]!, true);
    if (c >= 0x80 || isWordChar(c)) return true;
  }
  return false;
}

/** `[A-Za-z0-9_]` */
function isWordChar(c: number): boolean {
  return (
    (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f
  );
}

/** The last (or first) character of a token's text; -1 for a string or an empty token. */
function edge(item: string | Token, last: boolean): number {
  if (typeof item === "string") return -1;
  let content = item.content;
  while (typeof content !== "string") {
    if (!content.length) return -1;
    const x = content[last ? content.length - 1 : 0]!;
    content = typeof x === "string" ? x : x.content;
  }
  return content.length ? content.charCodeAt(last ? content.length - 1 : 0) : -1;
}

/**
 * The column of a unit that starts a line, or -1 if unknown: the spaces before it, back to the
 * line break in the plain text before it.
 */
function indent(u: Unit, host: TokenStream): number {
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

/** A block: lines at `min` or more belong to it; its bindings start at `mark`. */
interface Level {
  min: number;
  mark: number;
}

const enum Section {
  None,
  /** `var`, `let`, `const` */
  Var,
  Type,
}

const enum Body {
  /** code */
  Code,
  /** an object's (or a tuple's) fields */
  Fields,
  /** an enum's values, a concept's body: plain */
  Plain,
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const root = frame(Role.Root, -1, Ty.None);
  const stack: Frame[] = [root];
  scope.clear();
  const levels: Level[] = [];

  let prev: Unit | undefined;
  /** The statement's column (-1: unknown). */
  let column = 0;
  /** A command call's callee may be here (a statement's start, the code after a block's `:`). */
  let command = 0;
  /** In `import …` / `from … import` / `export` / `include`: left alone. */
  let importing = false;
  /** In a pragma `{. … .}`: left alone. */
  let pragma = false;
  /** A routine's header: its parameters, the frame it is in (-1: none). */
  let header = -1;
  const names: string[] = [];
  /** After a header's parameters (or name): a `:` is its return type. */
  let afterParams = false;
  /** After `do` (at the root): its `:` starts its body, with its parameters. */
  let doHeader = false;
  /** A proc type (`proc` in a type): its `(` holds parameters that bind nothing. */
  let procType = false;
  /** A type's name or operand comes next (after `is`, `of` in a type). */
  let typeNext = false;
  /** The statement declares variables (up to its `:` or `=`): `var`, `let`, `const`, a section's line. */
  let declaring = false;
  /** Its names that hide a visible parameter (bound at its end), and its column. */
  let hiding: string[] | undefined;
  let hidingColumn = 0;
  /** A `for`'s variables (up to its `in`), bound in its block. */
  let loop = false;
  let loopNames: string[] | undefined;
  /** The statement is a field line: names up to its `:`. */
  let fields = false;
  /** The statement is a type's declaration: its name comes next (1), its generics (2). */
  let typeDecl = 0;
  /** Sections: the kind, the keyword's column, the column of its items (-1: not yet). */
  let section = Section.None;
  let sectionColumn = 0;
  let itemColumn = -1;
  /** The lines indented past `bodyColumn` are a type's body. */
  let body = Body.Code;
  let bodyColumn = -1;
  /** The statement's type body (set at its `object`, `enum`, …). */
  let pendingBody = Body.Code;
  /** `except … as e`: the name. */
  let exceptAs = false;

  const unwindTo = (col: number): void => {
    while (levels.length > 0 && (col < 0 || levels[levels.length - 1]!.min > col))
      scope.unwind(levels.pop()!.mark);
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    let f = stack[stack.length - 1]!;
    const next = units[i + 1];

    // ---- pragmas `{. … .}`: left alone
    if (pragma) {
      if (isPunct(u, ".}")) pragma = false;
      prev = u;
      continue;
    }

    // ---- a new statement: a line in the root frame (not carried over), or after `;`
    if (
      f === root &&
      (i === 0 ||
        (u.nl && (!continues(prev) || column < 0 || indent(u, host) <= column)) ||
        (prev?.kind === OTHER && prev.text === ";"))
    ) {
      const line = i === 0 || u.nl;
      if (line) {
        column = indent(u, host);
        if (hiding !== undefined && (column < 0 || column <= hidingColumn)) {
          unwindTo(column < 0 ? -1 : hidingColumn);
          for (const name of hiding) scope.bind(name, false, 0);
          hiding = undefined;
        }
        unwindTo(column);
        if (pendingBody !== Body.Code && bodyColumn >= 0) body = pendingBody;
        pendingBody = Body.Code;
        if (column >= 0 && column > bodyColumn && bodyColumn >= 0) {
          // a type's body
        } else {
          body = Body.Code;
          bodyColumn = -1;
        }
        if (section !== Section.None && (column < 0 || column <= sectionColumn))
          section = Section.None;
        if (section !== Section.None && itemColumn < 0) itemColumn = column;
      } else if (hiding !== undefined) {
        for (const name of hiding) scope.bind(name, false, 0);
        hiding = undefined;
      }
      command = i;
      importing = false;
      header = -1;
      doHeader = false;
      afterParams = false;
      procType = false;
      typeNext = false;
      declaring = false;
      fields = false;
      typeDecl = 0;
      loop = false;
      exceptAs = false;
      root.type = Ty.None;
      // what the line is
      const w = word(u, host);
      if (body !== Body.Code && line) {
        if (body === Body.Fields) {
          if (u.kind === ID || u.type === "identifier") fields = true;
        }
      } else if (section !== Section.None && line && column === itemColumn) {
        if (section === Section.Type) typeDecl = 1;
        else declaring = true;
      } else if (w === "var" || w === "let" || w === "const" || w === "using") {
        if (next === undefined || next.nl) {
          section = Section.Var;
          sectionColumn = column;
          itemColumn = -1;
        } else declaring = true;
      } else if (w === "type") {
        if (next === undefined || next.nl) {
          section = Section.Type;
          sectionColumn = column;
          itemColumn = -1;
        } else typeDecl = 1;
      } else if (
        u.kind === TOKEN &&
        u.type === "keyword" &&
        (w === "import" || w === "from" || w === "export" || w === "include")
      ) {
        importing = true;
      }
      if (typeDecl === 1) {
        // the lines indented past this one are its body
        pendingBody = Body.Plain;
      }
      if (body === Body.Code && (declaring || typeDecl)) hidingColumn = column;
    }

    // ---- imports: left alone
    if (isPunct(u, "{.")) {
      pragma = true;
      if (f.type === Ty.Return || f.type === Ty.Item) f.type = Ty.None;
      if (f.role === Role.Params && f.state === 2) f.state = 1;
      prev = u;
      continue;
    }
    if (importing || (body === Body.Plain && f === root)) {
      if (u.kind === TOKEN && u.type === "punctuation" && partner[i]! > i)
        stack.push(frame(Role.Other, partner[i]!, Ty.None));
      else if (u.kind === TOKEN && u.type === "punctuation" && partner[i]! >= 0 && partner[i]! < i)
        if (stack.length > 1) stack.pop();
      prev = u;
      continue;
    }

    const start = f.start;
    f.start = false;
    const inType = f.type !== Ty.None || f.role === Role.Type || f.role === Role.Tuple;

    if (u.kind === ID) {
      let cls: string | undefined;
      const dotted = isOp(prev, ".");
      if (typeDecl === 1) {
        cls = "class-name";
        typeDecl = 2;
      } else if (f.role === Role.Params && f.state === 0) {
        cls = "parameter";
        f.state = 1;
        if (header >= 0) names.push(identifier(u, host));
      } else if (f.role === Role.TypeParams && start) {
        cls = colon(next) || isPunct(next, ",") ? "parameter" : "class-name";
      } else if (f.role === Role.Tuple && f.type === Ty.None) {
        // a field's name (`tuple[a: int]`, `tuple[a, b: int]`), else a type (`tuple[int, T]`)
        if (start && colon(next)) cls = "property";
        else if (start && isPunct(next, ",")) {
          (f.pending ??= []).push(u);
          f.start = true;
        } else cls = "class-name";
      } else if (typeNext || inType) {
        cls = "class-name";
        if (typeNext && !isOp(next, ".") && !isPunct(next, "[")) typeNext = false;
      } else if (fields) {
        cls = "property";
      } else if (declaring || loop) {
        // a variable's name: it hides a visible parameter from its statement's end
        if (scope.size > 0 && scope.lookup(u, host) !== undefined) {
          if (loop) (loopNames ??= []).push(identifier(u, host));
          else (hiding ??= []).push(identifier(u, host));
        }
      } else if (exceptAs) {
        if (scope.size > 0 && scope.lookup(u, host) !== undefined)
          (loopNames ??= []).push(identifier(u, host));
        exceptAs = false;
      } else if (dotted) {
        cls = "property-access";
      } else if (f.role === Role.Call && start && isOp(next, "=")) {
        cls = "parameter";
      } else if (
        (f.role === Role.Call || f.role === Role.Other) &&
        f.paren &&
        start &&
        colon(next)
      ) {
        cls = "property";
      } else if (
        argument(u, next, units[i + 2], host) ||
        // `runnableExamples:`, `check: a == b` (a call with a block)
        (i === command &&
          f === root &&
          isOp(next, ":") &&
          !isWord(u, host, "true") &&
          !isWord(u, host, "false"))
      ) {
        cls = "function";
      } else if (scope.size > 0) {
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param) cls = "parameter";
      }
      if (cls !== undefined && !split(u, host)) u.cls = cls;
      prev = u;
      continue;
    }

    if (u.kind !== TOKEN) {
      if (u.text === ";" && f !== root) {
        f.start = true;
        if (f.role === Role.Params) f.state = 0;
        if (f.type === Ty.Item) f.type = Ty.None;
      }
      prev = u;
      continue;
    }
    const t = u.text;
    const w = word(u, host);
    if (u.type === "punctuation" && (t === "(" || t === "[" || t === "{")) {
      const close = partner[i]!;
      if (close >= 0) {
        let role = Role.Other;
        let type = Ty.None;
        if (t === "(") {
          if (procType) {
            role = Role.TypeParams;
            procType = false;
          } else if (inType) {
            type = Ty.Whole;
            role = Role.Type;
          } else if (header >= 0 && stack.length - 1 === header && !afterParams) {
            role = Role.Params;
          } else if (
            prev !== undefined &&
            prev.kind === TOKEN &&
            ((prev.type === "function" && !KEYWORDS.has(callee(prev, host))) ||
              ((prev.text === ")" || prev.text === "]") && touches(prev, u, host)))
          )
            role = Role.Call;
        } else if (t === "[") {
          if (word(prev, host) === "tuple") role = Role.Tuple;
          else if (inType || typeDecl === 2 || word(prev, host) === "cast" || typeNext) {
            role = Role.Type;
            type = Ty.Whole;
          }
        } else if (inType) {
          role = Role.Type;
          type = Ty.Whole;
        }
        stack.push(frame(role, close, type, t === "("));
      }
      if (typeDecl === 2 && t !== "[") typeDecl = 3;
      typeNext = false;
    } else if (u.type === "punctuation" && (t === ")" || t === "]" || t === "}")) {
      if (partner[i]! >= 0 && stack.length > 1) {
        const popped = stack.pop()!;
        if (popped.mark >= 0) scope.unwind(popped.mark);
        f = stack[stack.length - 1]!;
        if (popped.role === Role.Params && header >= 0) afterParams = true;
        if (popped.role === Role.TypeParams) afterParams = false;
        if (popped.pending !== undefined)
          for (const p of popped.pending) if (!split(p, host)) p.cls = "class-name";
      }
      typeNext = false;
    } else if (u.type === "punctuation" && t === ",") {
      f.start = true;
      if (f.role === Role.Params) f.state = 0;
      if (f.type === Ty.Item) f.type = Ty.None;
      if (f.mark >= 0) {
        scope.unwind(f.mark);
        f.mark = -1;
      }
      typeNext = false;
    } else if (u.type === "operator") {
      if (colon(u)) {
        if (f.role === Role.Params && f.state <= 1) {
          f.state = 2;
          f.type = Ty.Item;
        } else if (afterParams && f !== root && header === stack.length - 1) {
          f.type = Ty.Return;
          afterParams = false;
        } else if (f.role === Role.TypeParams || f.role === Role.Tuple) {
          f.type = Ty.Item;
          if (f.pending !== undefined) {
            for (const p of f.pending) if (!split(p, host)) p.cls = "property";
            f.pending = undefined;
          }
        } else if (f === root) {
          if (doHeader) {
            // a `do`'s body: its parameters' scope
            doHeader = false;
            root.type = Ty.None;
            opener(i);
            for (const name of names) scope.bind(name, true, 0);
            names.length = 0;
            header = -1;
            afterParams = false;
            prev = u;
            continue;
          }
          if (afterParams) {
            root.type = Ty.Return;
            afterParams = false;
          } else if (fields || declaring) {
            fields = false;
            declaring = false;
            root.type = Ty.Item;
          } else if (root.type === Ty.Except) {
            root.type = Ty.None;
          } else if (root.type === Ty.None) {
            // a block's `:`: its code (an object's fields: `of a: x: int`) may start here
            if (next !== undefined && !next.nl) {
              command = i + 1;
              if (body === Body.Fields && next.kind === ID) fields = true;
            }
          }
          if (loop) loop = false;
          if (root.type === Ty.None) opener(i);
        }
      } else if (t === "=") {
        if (f.role === Role.Params) {
          f.state = 3;
          f.type = Ty.None;
        } else if (f.role === Role.TypeParams) {
          f.type = Ty.None;
        } else if (header >= 0 && stack.length - 1 === header) {
          // a routine's body
          f.type = Ty.None;
          if (f === root) {
            const col = column < 0 ? 0 : column;
            levels.push({ min: col + 1, mark: scope.mark });
          } else if (f.mark < 0) f.mark = scope.mark;
          for (const name of names) scope.bind(name, true, 0);
          names.length = 0;
          header = -1;
          afterParams = false;
        } else if (typeDecl >= 1) {
          typeDecl = 0;
          root.type = Ty.Statement;
          pendingBody = Body.Plain;
          bodyColumn = column;
        } else {
          if (f.type === Ty.Item || f.type === Ty.Return) f.type = Ty.None;
          declaring = false;
          fields = false;
          if (f === root && (next === undefined || next.nl) && root.type === Ty.None) opener(i);
        }
      } else if (t === "of" && f !== root) {
        // (`(case x of a, b: …)`: no fields)
        f.paren = false;
      } else if (t === "->" && doHeader && afterParams) {
        root.type = Ty.Return;
      } else if (t === "is" || t === "isnot") {
        typeNext = true;
      } else if (t === "in" && loop) {
        loop = false;
      } else if (t === "of" && inType) {
        // `object of Base`
      } else if (t !== "." && t !== "|" && t !== "*") {
        typeNext = false;
      }
    } else if (w !== "") {
      if (w === "as" && root.type === Ty.Except) {
        root.type = Ty.None;
        exceptAs = true;
      } else if (ROUTINES.has(w)) {
        if (inType) {
          procType = true;
        } else {
          header = stack.length - 1;
          names.length = 0;
          afterParams = false;
          // a routine's name Prism leaves plain (no `(` after it)
          if (next?.kind === ID && !next.nl) {
            next.cls = split(next, host) ? undefined : "function";
            prev = next;
            i++;
            afterParams = true;
            continue;
          }
          if (next?.kind === TOKEN && next.type === "function") {
            prev = next;
            i++;
            continue;
          }
        }
      } else if (w === "object" || (w === "tuple" && (next === undefined || next.nl))) {
        if (f === root && root.type === Ty.Statement) {
          pendingBody = Body.Fields;
          body = Body.Code;
        }
      } else if (w === "enum" || w === "concept") {
        if (f === root && root.type === Ty.Statement) {
          pendingBody = Body.Plain;
          root.type = Ty.None;
          // the rest of the line: left alone
          let k = i + 1;
          while (k < n && !units[k]!.nl) k++;
          prev = units[k - 1];
          i = k - 1;
          if (bodyColumn >= 0) {
            body = Body.Plain;
          }
          continue;
        }
      } else if (w === "do" && f === root) {
        header = 0;
        doHeader = true;
        names.length = 0;
        afterParams = false;
      } else if (w === "for" && f === root) {
        loop = true;
        loopNames = undefined;
      } else if (w === "except" && f === root) {
        root.type = Ty.Except;
        loopNames = undefined;
      } else if (w === "case" && body === Body.Fields) {
        fields = true;
      } else if (w === "cast") {
        typeNext = true;
      }
    }
    prev = u;
  }

  /** A block's `:` or `=` at a line's end (or `:` before code on its line): a level. */
  function opener(at: number): void {
    const col = column < 0 ? 0 : column;
    levels.push({ min: col + 1, mark: scope.mark });
    if (loopNames !== undefined) for (const name of loopNames) scope.bind(name, false, 0);
    loopNames = undefined;
    void at;
  }
}

export const nim = refiner(LEXICON, classify);
