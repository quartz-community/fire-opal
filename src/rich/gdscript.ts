// Rich tokens for GDScript (Godot): what Prism's GDScript grammar leaves as plain text.
//
//   obj.attr, $Node.position         attr, position: property-access (as JavaScript's `.x`; also
//                                    an enum's member or an inner class: `State.Idle`)
//   Vector2, Input, MyClass          class-name (a capitalised name with a small letter: Godot's
//                                    style for classes; `MAX_SPEED` is Prism's constant)
//   func f(a, b: int = 1, c := 2)    a, b, c: parameter (also lambdas' `func(x)`, a setter's
//                                    `set(value)`, a signal's `signal hit(damage)`)
//   Array[int], x is int             int: class-name (a typed array's types, `is`'s type)
//   func f(x): return x * 2          x: parameter (a parameter's use: see "Parameter uses")
//
// Prism already has calls and function names (`function`), types after `:`, `->`, `as`,
// `extends` and `class_name` (`class-name`), constants, keywords, `$Node` paths and strings:
// those stay as they are. Annotations (`@export`), node paths (`$A/B`, `%Unique`), enum members
// and the names `var`, `const`, `signal`, `enum`, `class` declare stay plain.
//
// One pass over the units with a stack of brackets and a stack of function bodies (see
// "Parameter uses"). Every lookahead is the next units or a bracket's partner, and a line's
// column is the spaces before it: linear.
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
  tokens: {
    comment: TokenKind.LineSpace,
  },
};

const enum Role {
  Root,
  /** `func f(…)`, `func(…)`, `set(…)`: parameters, bound for the body */
  Params,
  /** `signal s(…)`: parameters with no body */
  Signal,
  /** `Array[…]` after a type: types */
  Types,
  /** `enum E { … }`: its members */
  Enum,
  /** anything else */
  Other,
}

interface Frame {
  role: Role;
  close: number;
  /** Params, Signal: at a parameter's name. */
  start: boolean;
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: in its function's
// body, and in the lambdas there (they see the names around them). A body is the lines indented
// past its header's line (lines inside a bracket opened in the body don't count), or the rest of
// the header's line (`func(x): return x`), which also ends at a `,` or at its bracket's end. A
// line whose column isn't known ends every body. `var x`, `const x`, `for x` and a pattern's
// `var x` that name a visible parameter hide it to the end of the body they are in (a block's end
// would be earlier: the parameter is plain there, never wrongly coloured). Parameters are bound
// at their names (a default sees those before it) and unbound when their body ends, or at the
// header's line end if it has no body.

/** The names in scope (reused: one classify at a time); a binding's owner is its function. */
const scope = new Scope();

interface Body {
  /** The column of its header's line; -1: the rest of the header's line. */
  column: number;
  /** The brackets open around it. */
  depth: number;
  /** Where its bindings start. */
  mark: number;
}

/** A header between its parameters and its `:`. */
interface Header {
  column: number;
  depth: number;
  mark: number;
}

/** `Vector2`, `Input`: a capital letter first and a small one somewhere. */
function capitalised(u: Unit, host: TokenStream): boolean {
  const s = host[u.at] as string;
  const c = s.charCodeAt(u.offset);
  if (c < 0x41 || c > 0x5a) return false;
  for (let k = u.offset + 1; k < u.end; k++) {
    const d = s.charCodeAt(k);
    if (d >= 0x61 && d <= 0x7a) return true;
  }
  return false;
}

/** GDScript's types with lower-case names: `bool`, `int`, `float`, `void`. */
function builtinType(u: Unit, host: TokenStream): boolean {
  const len = u.end - u.offset;
  if (len !== 3 && len !== 4 && len !== 5) return false;
  const name = identifier(u, host);
  return name === "int" || name === "bool" || name === "float" || name === "void";
}

/** The character before an identifier unit in its string (-1: it starts the string). */
function before(u: Unit, host: TokenStream): number {
  return u.offset > 0 ? (host[u.at] as string).charCodeAt(u.offset - 1) : -1;
}

/** Whether a token unit is right before an identifier unit (nothing between them). */
function touches(t: Unit | undefined, u: Unit): boolean {
  return t !== undefined && t.kind === TOKEN && u.offset === 0 && t.at + 1 === u.at;
}

/** Whether two units touch: the first ends where the second starts. */
function adjacent(a: Unit | undefined, b: Unit, host: TokenStream): boolean {
  if (a === undefined || a.kind === OTHER) return false;
  if (a.kind === ID) {
    if (a.end !== (host[a.at] as string).length) return false;
  }
  if (b.kind === ID && b.offset !== 0) return false;
  return a.at + 1 === b.at;
}

/**
 * The column of a unit that starts a line, or -1 if unknown: the spaces and tabs before it, back
 * to the line break in the plain text before it.
 */
function indent(u: Unit, next: Unit | undefined, host: TokenStream): number {
  let s: string;
  let k: number;
  if (u.kind === OTHER) {
    // (a character of plain text: found from the unit after it, which must touch it: `@export`)
    if (next === undefined || next.nl) return -1;
    if (next.kind === ID) {
      s = host[next.at] as string;
      k = next.offset;
    } else if (next.kind === TOKEN) {
      const b = host[next.at - 1];
      if (typeof b !== "string") return -1;
      s = b;
      k = s.length;
    } else return -1;
    if (k === 0 || s.charCodeAt(k - 1) !== u.text.charCodeAt(0)) return -1;
    k--;
  } else if (u.kind === ID) {
    s = host[u.at] as string;
    k = u.offset;
  } else if (u.kind === TOKEN) {
    const b = host[u.at - 1];
    if (typeof b !== "string") return u.at === 0 ? 0 : -1;
    s = b;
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

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [{ role: Role.Root, close: -1, start: false }];
  scope.clear();
  const bodies: Body[] = [];
  let header: Header | undefined;
  /** The column of the line's first unit (-2: not known yet), and that unit. */
  let column = -2;
  let lineStart = 0;
  /** `var`, `const`, `for` or a pattern's `var`: the next name declares a variable. */
  let declaring = false;
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** In a node path (`$A/B/C`, `%A/B`): its names stay plain. */
  let path = false;
  /** The unit that is a type (after a parameter's or a `for` variable's `:`). */
  let typeAt = -1;
  /** A `for`'s variable. */
  let forVar = -1;

  const lineColumn = (): number => {
    if (column === -2) column = indent(units[lineStart]!, units[lineStart + 1], host);
    return column;
  };
  const endBody = (): void => {
    scope.unwind(bodies.pop()!.mark);
  };
  const endHeader = (): void => {
    scope.unwind(header!.mark);
    header = undefined;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const start = f.start;
    f.start = false;

    // ---- a line's start: the bodies and the header it ends
    if (u.nl && !(prev !== undefined && prev.kind === OTHER && prev.text === "\\")) {
      lineStart = i;
      column = -2;
      const depth = stack.length;
      if (header !== undefined && depth <= header.depth) endHeader();
      while (bodies.length > 0) {
        const b = bodies[bodies.length - 1]!;
        if (depth > b.depth) break;
        if (b.column >= 0) {
          const col = lineColumn();
          if (col >= 0 && col > b.column) break;
        }
        endBody();
      }
    } else if (i === 0) lineStart = 0;

    if (u.kind === ID) {
      let cls: string | undefined;
      const call = isPunct(next, "(");
      const ch = before(u, host);
      const inPath = path && isText(prev, "/") && touches(prev, u);
      path = false;
      if (i === typeAt) {
        // `x: T` in parameters or a `for` (Prism's types don't reach a line's start)
        if (!glued(u, host)) cls = "class-name";
      } else if (glued(u, host) || ch === 0x40 /* @ */) {
        // a piece of a name, an annotation
      } else if (inPath) {
        // a node path's name (`$A/B`)
        path = true;
      } else if (
        isText(prev, "%") &&
        touches(prev, u) &&
        !(prev2 !== undefined && adjacent(prev2, prev!, host) && value(prev2))
      ) {
        // `%Unique`: a scene-unique node
        path = true;
      } else if ((f.role === Role.Params || f.role === Role.Signal) && start) {
        // (`...args`: variadic)
        cls = "parameter";
        if (f.role === Role.Params) scope.bind(identifier(u, host), true, 0);
      } else if (isPunct(prev, ".") && !(prev2 !== undefined && prev2.type === "number")) {
        // (`State.Idle`, `Engine.Type`: an enum's member, an inner class; the same colour)
        if (!call) cls = "property-access";
      } else if (f.role === Role.Types) {
        cls = "class-name";
      } else if (declaring) {
        // `var x`, `for x`: hides a parameter (to the end of the body)
        if (scope.size > 0) {
          const name = identifier(u, host);
          if (scope.get(name) !== undefined) scope.bind(name, false, 0);
        }
      } else if (
        isKeyword(prev, "var") ||
        isKeyword(prev, "const") ||
        isKeyword(prev, "signal") ||
        isKeyword(prev, "enum") ||
        isKeyword(prev, "class") ||
        isKeyword(prev, "func") ||
        f.role === Role.Enum
      ) {
        // a declaration's name, an enum's member
      } else {
        const b = scope.size > 0 ? scope.lookup(u, host) : undefined;
        if (b !== undefined) {
          if (b.param) cls = "parameter";
        } else if (!call && capitalised(u, host)) {
          cls = "class-name";
        } else if (
          (isKeyword(prev, "is") || (isKeyword(prev, "not") && isKeyword(prev2, "is"))) &&
          builtinType(u, host)
        )
          // `x is int` (a capitalised type is a class-name anyway)
          cls = "class-name";
      }
      declaring = false;
      if (cls !== undefined) u.cls = cls;
      prev2 = prev;
      prev = u;
      continue;
    }

    if (u.kind === TOKEN) {
      const t = u.text;
      // `$Node/Child`: a node path goes on at a `/` right after its last name
      path = u.type === "variable" || (path && t === "/" && adjacent(prev, u, host));
      if (u.type === "punctuation") {
        if (t === "(" || t === "[" || t === "{") {
          const close = partner[i]!;
          if (close >= 0) {
            let role = Role.Other;
            if (t === "(") {
              if (
                isKeyword(prev, "func") ||
                (isKeyword(prev2, "func") && prev!.type === "function")
              )
                role = Role.Params;
              else if (prev !== undefined && prev.type === "function" && isKeyword(prev2, "signal"))
                role = Role.Signal;
              else if (
                prev !== undefined &&
                prev.kind === TOKEN &&
                prev.type === "function" &&
                prev.text === "set" &&
                prev.nl &&
                isPunct(units[close + 1], ":")
              )
                role = Role.Params;
            } else if (t === "[") {
              if (prev !== undefined && prev.kind === TOKEN && prev.type === "class-name")
                role = Role.Types;
            } else if (
              isKeyword(prev, "enum") ||
              (prev !== undefined && prev.kind === ID && isKeyword(prev2, "enum"))
            )
              role = Role.Enum;
            if (role === Role.Params) {
              // a new header (one left without its `:` ends here)
              if (header !== undefined) endHeader();
              header = { column: lineColumn(), depth: stack.length, mark: scope.mark };
            }
            stack.push({ role, close, start: role === Role.Params || role === Role.Signal });
          }
        } else if (t === ")" || t === "]" || t === "}") {
          if (partner[i]! >= 0 && stack.length > 1) {
            const popped = stack.pop()!;
            const depth = stack.length;
            if (popped.role !== Role.Params || header === undefined || header.depth !== depth) {
              if (header !== undefined && header.depth > depth) endHeader();
            }
            while (bodies.length > 0 && bodies[bodies.length - 1]!.depth > depth) endBody();
          }
        } else if (t === ",") {
          if (f.role === Role.Params || f.role === Role.Signal) f.start = true;
          // a body on its header's line ends at a `,` of its bracket
          while (
            bodies.length > 0 &&
            bodies[bodies.length - 1]!.column < 0 &&
            bodies[bodies.length - 1]!.depth === stack.length
          )
            endBody();
          if (header !== undefined && header.depth === stack.length) endHeader();
        } else if (t === "." && start && (f.role === Role.Params || f.role === Role.Signal)) {
          f.start = true;
        } else if (
          t === ":" &&
          prev !== undefined &&
          prev.kind === ID &&
          (i - 1 === forVar ||
            ((f.role === Role.Params || f.role === Role.Signal) && prev.cls === "parameter"))
        ) {
          typeAt = i + 1;
        } else if (t === ":" && header !== undefined && header.depth === stack.length) {
          // the body: the lines indented past the header's, or the rest of its line
          const h = header;
          header = undefined;
          let col = -1;
          if (next !== undefined && next.nl) {
            col = h.column;
            if (col < 0) {
              scope.unwind(h.mark);
              prev2 = prev;
              prev = u;
              continue;
            }
          }
          bodies.push({ column: col, depth: h.depth, mark: h.mark });
        }
      } else if (u.type === "keyword") {
        if (t === "for" && next !== undefined && next.kind === ID) forVar = i + 1;
        declaring =
          ((t === "var" || t === "const") && scope.size > 0) || (t === "for" && scope.size > 0);
      }
    }
    prev2 = prev;
    prev = u;
  }
}

/** A unit that ends a value (`a % b`'s `a`): a name, a number, a string, a closing bracket. */
function value(u: Unit): boolean {
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  if (u.type === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  return u.type !== "operator" && u.type !== "keyword";
}

export const gdscript = refiner(LEXICON, classify);
