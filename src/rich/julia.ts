// Rich tokens for Julia: what Prism's Julia grammar leaves as plain text (it has no calls, types or
// names at all).
//
//   f(x), push!(v, x), f.(xs)         f, push, f: function (a call, a broadcast call)
//   obj.f(x), obj.f                   f: function;  f: property-access (as JavaScript's `.x`)
//   @show x, Base.@kwdef              show, kwdef: function (a macro)
//   function f(x::Int, y=1; kw=2)     f: function;  x, y, kw: parameter;  Int: class-name
//   f(x) = …, x -> …, (a, b) -> …     f: function;  x, a, b: parameter
//   map(xs) do x … end                x: parameter
//   ::T, Vector{T}, where {T <: Real} T, Vector, Real: class-name (types)
//   struct P{T} <: A  x::T  end       P, T, A: class-name;  x: property (a field)
//   f(x; key = 1)                     key: parameter (it names the callee's parameter)
//   return x + y                      x, y: parameter (a parameter's use: see "Parameter uses")
//
// Prism already has keywords, numbers, strings, chars, `:` and `::` (punctuation), operators and
// comments: those stay as they are. Symbols (`:name`), modules (`Base.`), variables, `import`
// and `using` lines stay plain.
//
// One pass over the units with a stack of brackets (parameters, call arguments, types, indexes,
// other), a stack of `end` blocks and a stack of expression functions (see "Parameter uses").
// Every lookahead is the next units or a bracket's partner, at most a constant number of them:
// linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
  isWord,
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
  // `#= … =#` comments span lines; `#` ones don't (the engine tells them apart)
  tokens: {
    comment: TokenKind.Space,
  },
};

const enum Role {
  Root,
  /** a definition's, an arrow's or a `do`'s parameters: `f(…) =`, `(…) ->` */
  Params,
  /** a call's arguments: `f(…)`, `@m(…)` */
  Call,
  /** a type's parameters: `Vector{…}`, `where {…}` */
  Type,
  /** `[…]`: an index or an array (`begin` and `end` are indexes in an index) */
  Index,
  /** anything else */
  Other,
}

interface Frame {
  role: Role;
  close: number;
  /** Params and Call: at the start of a parameter or argument. */
  start: boolean;
  /** In an index: in `[…]` or a bracket inside one. */
  index: boolean;
  /** Where a comprehension's bindings start (-1: none). */
  mark: number;
}

const enum Block {
  /** `if`, `begin`, `while`, `try`, `quote`, `module`, `let`, … */
  Plain,
  /** `function`, `macro`, `do`: parameters */
  Function,
  /** `struct`: fields */
  Struct,
}

interface Open {
  kind: Block;
  /** The brackets open where it is: its `end` is at this depth. */
  depth: number;
  mark: number;
}

/** A function whose code is an expression: `f(x) = …`, `x -> …`. */
interface Expr {
  mark: number;
  /** The brackets and blocks open around it. */
  depth: number;
  blocks: number;
  /** Waiting for its `=` (1) or `->`'s `>` (2) at its depth; 0: in its code. */
  wait: number;
  started: boolean;
  /** `f(x) = a, b`: a definition's code takes a tuple (an arrow's ends at its `,`). */
  def: boolean;
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: in its function's
// code (from its name on: a default sees the parameters before it) and in the functions there
// (closures see the names around them, and `x = …` in a closure assigns its `x`). A function's
// code ends at its `end` (`function`, `macro`, `do`), or, for an expression (`f(x) = …`, `x -> …`),
// at a `,` or `;` in its bracket, its bracket's end, a block's `end` around it, or a line break no
// operator continues (early, where unsure: the parameters are then plain). New variables hide a
// parameter: a loop's (`for x in …`, from its line's end to the loop's `end`), `let x = …`'s (from
// its line's end), a comprehension's (in its bracket: one pass before, `comprehensions`),
// `catch e` and `local x` (to their block's end). Only the names that hide a visible parameter
// are bound.

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

/** Words and operators Prism leaves plain that are no comprehension's variables. */
const WORDS = new Set(["where", "mutable", "primitive", "isa", "outer"]);

/** Operators Prism leaves plain (names to the units): `x ∈ xs`, `f ∘ g`. */
const OPERATORS = new Set([
  "∈",
  "∉",
  "∋",
  "∌",
  "⊆",
  "⊇",
  "⊂",
  "⊃",
  "∘",
  "×",
  "⋅",
  "∪",
  "∩",
  "⊗",
  "⊕",
  "→",
  "∧",
  "∨",
  "≈",
  "≉",
  "≡",
  "≢",
  "÷",
  "∖",
]);

/** Keywords that open a block an `end` closes (`if`, `for`, `begin`, `type`: see below). */
const BLOCKS = new Set([
  "function",
  "macro",
  "while",
  "let",
  "try",
  "struct",
  "module",
  "baremodule",
  "quote",
  "do",
  "abstract",
]);

/** Whether `b` starts right where `a` ends (no space between). */
function touches(a: Unit, b: Unit | undefined, host: TokenStream): boolean {
  // (an identifier is in a string item: a token next to it is the next item)
  if (b === undefined || b.at !== a.at + 1) return false;
  if (a.kind === OTHER || b.kind === OTHER || (a.kind === ID && b.kind === ID)) return false;
  return (
    (b.kind !== ID || b.offset === 0) && (a.kind !== ID || a.end === (host[a.at] as string).length)
  );
}

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/** `=` (an assignment or a keyword argument), not `=>` (Prism has it as `=` and `>`). */
function isAssign(units: Unit[], k: number, host: TokenStream): boolean {
  const u = units[k];
  return isOp(u, "=") && !(isOp(units[k + 1], ">") && touches(u!, units[k + 1], host));
}

/** `->` (Prism has it as `-` and `>`) at unit k. */
function isArrow(units: Unit[], k: number, host: TokenStream): boolean {
  const u = units[k];
  return isOp(u, "-") && isOp(units[k + 1], ">") && touches(u!, units[k + 1], host);
}

/** The unit ends an operand: a name, a literal, a bracket's end (a comprehension's `for` follows). */
function operand(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "punctuation") return u.text === ")" || u.text === "]" || u.text === "}";
  return (
    t === "number" ||
    t === "string" ||
    t === "char" ||
    t === "boolean" ||
    t === "constant" ||
    (t === "keyword" && u.text === "end") ||
    (t === "operator" && u.text === "'")
  );
}

/** The unit before a line break carries the expression over it (`a +`, `a,`, `x ->`). */
function continues(u: Unit | undefined): boolean {
  if (u === undefined || u.kind !== TOKEN) return false;
  if (u.type === "operator") return u.text !== "'";
  return u.type === "punctuation" && (u.text === "," || u.text === "?");
}

/**
 * A token in a dotted name (`Base.show`, `push!`, `Base.print`, `approxπ`): `.`, or a token
 * Prism made of a piece of the name.
 */
function namePiece(u: Unit, prev: Unit | undefined, host: TokenStream): boolean {
  if (u.kind !== TOKEN) return false;
  if (u.type === "punctuation") return u.text === ".";
  // (`Base.in`, `Base.print`, `function print(`)
  if (u.type === "keyword")
    return (
      (isPunct(prev, ".") && touches(prev!, u, host)) ||
      ((u.text === "print" || u.text === "println") && isKeyword(prev, "function"))
    );
  return (
    (u.type === "constant" || (u.type === "operator" && u.text === "!")) &&
    prev !== undefined &&
    touches(prev, u, host)
  );
}

/** A parameter of an arrow without brackets: `x -> …`, `x::T -> …`. */
function arrowParameter(units: Unit[], partner: Int32Array, i: number, host: TokenStream): boolean {
  if (isArrow(units, i + 1, host)) return true;
  if (!isPunct(units[i + 1], "::") || units[i + 2]?.kind !== ID) return false;
  let k = i + 3;
  if (isPunct(units[k], "{") && partner[k]! > k) k = partner[k]! + 1;
  return isArrow(units, k, host);
}

/**
 * After a definition's `(…)` at `close`: `=`, or `::T` and `where …` before it (`f(x)::T where
 * {T} = …`). A constant number of units.
 */
function defines(units: Unit[], partner: Int32Array, close: number, host: TokenStream): boolean {
  let k = close + 1;
  for (let step = 0; step < 4; step++) {
    const u = units[k];
    if (u === undefined) return false;
    if (u.nl) return false;
    if (isAssign(units, k, host)) return true;
    if (isPunct(u, "::") || (u.kind === ID && isWord(u, host, "where"))) {
      k++;
      // a type: `T`, `T{…}`, `{…}`, `T <: S`
      if (isPunct(units[k], "{") && partner[k]! > k) k = partner[k]! + 1;
      else if (units[k]?.kind === ID) {
        k++;
        if (isPunct(units[k], "{") && partner[k]! > k) k = partner[k]! + 1;
        if (isOp(units[k], "<:") && units[k + 1]?.kind === ID) k += 2;
      } else return false;
    } else return false;
  }
  return false;
}

/**
 * The variables of each comprehension (`[f(x) for x in xs]`, `sum(x for (i, x) in …)`): the names
 * between a `for` that follows an operand and its `in`, `=` or `∈`, by the bracket's index. One
 * pass.
 */
function comprehensions(
  units: Unit[],
  partner: Int32Array,
  host: TokenStream,
): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const open: number[] = [];
  let into = -1;
  let depth = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    if (u.kind === ID) {
      if (into < 0) continue;
      const name = identifier(u, host);
      if (open.length === depth && name === "∈") into = -1;
      else if (!WORDS.has(name) && !OPERATORS.has(name)) {
        let names = out.get(into);
        if (names === undefined) out.set(into, (names = []));
        names.push(name);
      }
    } else if (u.kind !== TOKEN) {
      continue;
    } else if (u.type === "punctuation" && partner[i]! >= 0) {
      if (partner[i]! > i) open.push(i);
      else {
        open.pop();
        if (open.length < depth) into = -1;
      }
    } else if (isKeyword(u, "for") && open.length > 0 && operand(units[i - 1]) && !u.nl) {
      into = open[open.length - 1]!;
      depth = open.length;
    } else if (into >= 0 && open.length === depth && (isKeyword(u, "in") || isOp(u, "=")))
      into = -1;
  }
  return out;
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const root: Frame = { role: Role.Root, close: -1, start: false, index: false, mark: -1 };
  const stack: Frame[] = [root];
  const blocks: Open[] = [];
  const exprs: Expr[] = [];
  scope.clear();
  let comps: Map<number, string[]> | undefined;

  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** The statement's first unit (after a macro: `@inline f(x) = …`). */
  let head = 0;
  /** The units from `head` are a dotted name (`Base.show`): a `(` after it may define. */
  let chain = false;
  /** After `function` / `macro`: its name, up to its `(`. */
  let header = false;
  /** A `}` after which the name (`chain`) or the header goes on (`f{T}(…)`). */
  let chainAt = -1;
  let headerAt = -1;
  /** The `(` of a functor's parameters after its object's: `(f::F)(x)`. */
  let functor = -1;
  /** A type comes next: after `::`, `<:`, `where`. */
  let typeNext = false;
  /** After `struct` / `abstract type` / `primitive type`: the type's name. */
  let typeName = false;
  /** In an `import` / `using` / `export` line: left alone. */
  let importing = false;
  /** A `do`'s parameters (to its line's end), at this bracket depth (0: none). */
  let doDepth = 0;
  /** A `for`'s or `let`'s names that hide a parameter, bound at its line's end. */
  let hiding: string[] | undefined;
  /** In a `for`'s variables (up to `in`, `=`, `∈`), or at a `let`'s binding; at this depth. */
  let collecting = 0;
  let collectDepth = 0;

  const bindHiding = (): void => {
    if (hiding !== undefined) for (const name of hiding) scope.bind(name, false, 0);
    hiding = undefined;
    collecting = 0;
  };
  /** A name that hides a visible parameter, now. */
  const hide = (u: Unit): void => {
    if (scope.size === 0) return;
    const name = identifier(u, host);
    if (scope.get(name) !== undefined) scope.bind(name, false, 0);
  };
  const endBlock = (): void => {
    const b = blocks.pop()!;
    scope.unwind(b.mark);
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    let f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const start = f.start;
    f.start = false;

    // ---- a new statement
    if (
      i === 0 ||
      (u.nl && !continues(prev) && f.role !== Role.Params && f.role !== Role.Call) ||
      (isPunct(prev, ";") && f === root)
    ) {
      head = i;
      importing = false;
      typeNext = false;
    }
    if (u.nl || isPunct(u, ";")) {
      if (doDepth > 0 && stack.length === doDepth) doDepth = 0;
      if (collecting !== 0 && stack.length === collectDepth && !continues(prev)) bindHiding();
      if (u.nl && !continues(prev)) header = false;
    }

    // ---- the end of expressions' code
    while (exprs.length > 0) {
      const e = exprs[exprs.length - 1]!;
      let ends = stack.length < e.depth || blocks.length < e.blocks;
      if (!ends) {
        if (e.wait !== 0) {
          if (
            stack.length === e.depth &&
            ((e.wait === 1 && isAssign(units, i, host)) || (e.wait === 2 && isOp(u, ">")))
          ) {
            e.wait = 0;
            e.started = false;
            // (its first unit is the next one)
            e.depth = stack.length;
          }
          break;
        }
        if (!e.started) {
          e.started = true;
          break;
        }
        ends =
          stack.length === e.depth &&
          blocks.length === e.blocks &&
          ((isPunct(u, ",") && !e.def) || isPunct(u, ";") || (u.nl && !continues(prev)));
      }
      if (!ends) break;
      exprs.pop();
      scope.unwind(e.mark);
    }

    if (u.kind === ID) {
      const macro =
        prev !== undefined &&
        prev.kind === OTHER &&
        prev.text === "@" &&
        u.offset > 0 &&
        (host[u.at] as string).charCodeAt(u.offset - 1) === 0x40;
      // a module before its `.` (not a splat's `...`)
      const moduleDot = isPunct(next, ".") && touches(u, next, host) && !isPunct(units[i + 2], ".");
      if (importing) {
        if (macro && !glued(u, host)) u.cls = "function";
        prev2 = prev;
        prev = u;
        continue;
      }
      // `where` (after a signature or a type: a name's text is read only there); the other words
      // and operators Prism leaves plain (`isa`, `mutable`, `∈`) are names nothing binds
      const where =
        u.end - u.offset === 5 &&
        prev !== undefined &&
        (prev.kind === ID || prev.text === ")" || prev.text === "}") &&
        isWord(u, host, "where");
      let cls: string | undefined;
      const call =
        (isPunct(next, "(") && touches(u, next, host)) ||
        // `f.(x)`, `push!(v)`
        ((isPunct(next, ".") || isOp(next, "!")) &&
          touches(u, next, host) &&
          isPunct(units[i + 2], "(") &&
          touches(next!, units[i + 2], host));
      const dotted = isPunct(prev, ".") && touches(prev!, u, host);
      const symbol =
        isPunct(prev, ":") &&
        touches(prev!, u, host) &&
        (!operand(prev2) || !touches(prev2!, prev!, host));
      if (where) {
        typeNext = true;
        chain = false;
        prev2 = prev;
        prev = u;
        continue;
      }
      const type = (typeNext || f.role === Role.Type) && !isPunct(next, "[") && !isPunct(next, "(");
      if (macro) {
        // a macro: `@name` (`@Mod.name`: a module)
        if (!moduleDot) cls = "function";
      } else if (symbol) {
        // `:name`: a symbol, plain
      } else if (typeName) {
        cls = "class-name";
        typeName = false;
      } else if (header) {
        // `function a.b(`, `function f end` (a module before its `.`: plain)
        if (!moduleDot) cls = "function";
      } else if (dotted) {
        if (call) cls = "function";
        else if (moduleDot && units[i + 2]?.kind === OTHER) {
          // `Base.Experimental.@m`: a module
        } else if (!type) cls = "property-access";
        else if (!moduleDot) {
          cls = "class-name";
          typeNext = false;
        }
      } else if (type) {
        // a type (a module before its `.`: plain)
        if (!moduleDot) {
          cls = "class-name";
          typeNext = false;
        }
      } else if (isPunct(next, "{") && touches(u, next, host)) {
        // `Vector{T}`: a parametric type
        cls = "class-name";
      } else if (f.role === Role.Params && start) {
        cls = "parameter";
        scope.bind(identifier(u, host), true, 0);
      } else if (
        doDepth > 0 &&
        stack.length === doDepth &&
        (isKeyword(prev, "do") || isPunct(prev, ","))
      ) {
        cls = "parameter";
        scope.bind(identifier(u, host), true, 0);
      } else if (arrowParameter(units, partner, i, host)) {
        // `x -> …`: its code waits for the `>`
        exprs.push({
          mark: scope.mark,
          depth: stack.length,
          blocks: blocks.length,
          wait: 2,
          started: false,
          def: false,
        });
        cls = "parameter";
        scope.bind(identifier(u, host), true, 0);
      } else if (call) {
        cls = "function";
      } else if (f.role === Role.Call && start && isAssign(units, i + 1, host)) {
        // a keyword argument
        cls = "parameter";
      } else if (
        (i === head || (i === head + 1 && isKeyword(prev, "const"))) &&
        blocks.length > 0 &&
        blocks[blocks.length - 1]!.kind === Block.Struct &&
        blocks[blocks.length - 1]!.depth === stack.length &&
        (next === undefined ||
          next.nl ||
          isPunct(next, "::") ||
          isPunct(next, ";") ||
          isAssign(units, i + 1, host) ||
          isKeyword(next, "end"))
      ) {
        cls = "property";
      } else if (collecting === 1 || collecting === 2) {
        // a `for`'s variable, a `let`'s name: a new variable from the line's end (`for x ∈ xs`)
        if (collecting === 1 && u.end - u.offset === 1 && isWord(u, host, "∈")) {
          if (stack.length === collectDepth) collecting = 4;
        } else if (scope.size > 0 && scope.lookup(u, host) !== undefined)
          (hiding ??= []).push(identifier(u, host));
      } else if ((isKeyword(prev, "catch") && !u.nl) || isKeyword(prev, "local")) {
        hide(u);
      } else if (scope.size > 0) {
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param) cls = "parameter";
      }
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      if (typeNext && !moduleDot) typeNext = false;
      // a definition's name goes on over a dotted name
      if (i === head) chain = true;
      else if (!(chain && dotted)) chain = false;
      prev2 = prev;
      prev = u;
      continue;
    }

    const t = u.text;
    if (u.kind === OTHER) {
      // `@name` at a statement's start: the statement goes on after it
      if (t === "@" && i === head && next?.kind === ID) head = i + 2;
      typeNext = false;
    } else if (u.kind === TOKEN && u.type === "punctuation") {
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        if (close >= 0) {
          let role = Role.Other;
          if (t === "(") {
            if (
              header ||
              i === functor ||
              (isKeyword(prev, "function") && touches(prev!, u, host))
            ) {
              role = Role.Params;
              // `function (f::F)(x)`: a functor's parameters, then its call's
              if (
                header &&
                isPunct(units[close + 1], "(") &&
                touches(units[close]!, units[close + 1], host)
              )
                functor = close + 1;
            } else if (f.role === Role.Params && start) role = Role.Params;
            else if (doDepth > 0 && stack.length === doDepth) role = Role.Params;
            else if (
              isArrow(units, close + 1, host) &&
              !(prev?.kind === ID && touches(prev, u, host))
            ) {
              role = Role.Params;
              exprs.push({
                mark: scope.mark,
                depth: stack.length,
                blocks: blocks.length,
                wait: 2,
                started: false,
                def: false,
              });
            } else if (
              i === head &&
              isPunct(units[close + 1], "(") &&
              touches(units[close]!, units[close + 1], host) &&
              partner[close + 1]! > close &&
              defines(units, partner, partner[close + 1]!, host)
            ) {
              // `(f::F)(x) = …`: a functor's definition
              role = Role.Params;
              functor = close + 1;
              exprs.push({
                mark: scope.mark,
                depth: stack.length,
                blocks: blocks.length,
                wait: 1,
                started: false,
                def: true,
              });
            } else if (
              prev !== undefined &&
              touches(prev, u, host) &&
              (prev.kind === ID ||
                (prev.kind === TOKEN &&
                  ((prev.type === "keyword" &&
                    (prev.text === "print" || prev.text === "println")) ||
                    prev.text === ")" ||
                    prev.text === "]" ||
                    prev.text === "}" ||
                    prev.text === "." ||
                    prev.text === "!" ||
                    prev.type === "constant")))
            ) {
              // a call; a definition's signature: `f(…) = …` at a statement's start
              if (chain && !isPunct(prev, ".") && defines(units, partner, close, host)) {
                role = Role.Params;
                exprs.push({
                  mark: scope.mark,
                  depth: stack.length,
                  blocks: blocks.length,
                  wait: 1,
                  started: false,
                  def: true,
                });
              } else role = Role.Call;
            }
          } else if (t === "{") {
            if (
              typeNext ||
              f.role === Role.Type ||
              (prev !== undefined && touches(prev, u, host) && prev.kind === ID)
            )
              role = Role.Type;
            // `f{T}(x) = …`, `function f{T}(x)` (Julia 0.5): the name goes on after it
            if (prev?.kind === ID && touches(prev, u, host)) {
              if (chain) chainAt = close;
              if (header) headerAt = close;
            }
          } else role = Role.Index;
          const fr: Frame = {
            role,
            close,
            start: role === Role.Params || role === Role.Call,
            index: role === Role.Index || (f.index && role !== Role.Params),
            mark: -1,
          };
          // a comprehension's variables hide what they name (only parameters matter)
          if (scope.size > 0 && role !== Role.Params) {
            comps ??= comprehensions(units, partner, host);
            const names = comps.get(i);
            if (names !== undefined)
              for (const name of names)
                if (scope.get(name) !== undefined) {
                  if (fr.mark < 0) fr.mark = scope.mark;
                  scope.bind(name, false, 0);
                }
          }
          stack.push(fr);
        }
        header = false;
        typeNext = false;
      } else if (t === ")" || t === "]" || t === "}") {
        if (partner[i]! >= 0 && stack.length > 1) {
          const popped = stack.pop()!;
          // (the blocks a bracket's end leaves open end with it)
          while (blocks.length > 0 && blocks[blocks.length - 1]!.depth > stack.length) endBlock();
          if (popped.mark >= 0) scope.unwind(popped.mark);
          f = stack[stack.length - 1]!;
        }
        typeNext = false;
      } else if (t === "," || t === ";") {
        // (not a `,` in a block in the bracket: `f(begin a, b = x end)`)
        if (
          (f.role === Role.Params || f.role === Role.Call) &&
          !(blocks.length > 0 && blocks[blocks.length - 1]!.depth === stack.length)
        )
          f.start = true;
        if (stack.length === collectDepth) {
          if (collecting === 3) collecting = 2;
          else if (collecting === 4 && t === ",") collecting = 1;
        }
        typeNext = false;
      } else if (t === "::") {
        typeNext = true;
      } else if (t !== ".") typeNext = false;
    } else if (u.kind === TOKEN && u.type === "keyword") {
      const k = t;
      typeNext = false;
      if (k === "end") {
        if (blocks.length > 0 && blocks[blocks.length - 1]!.depth === stack.length) endBlock();
      } else if (k === "import" || k === "using" || k === "export") {
        importing = true;
      } else if (k === "begin") {
        if (!f.index) blocks.push({ kind: Block.Plain, depth: stack.length, mark: scope.mark });
      } else if (k === "if" || k === "for") {
        // a comprehension's `for` and `if` follow an operand in a bracket
        const clause =
          stack.length > 1 &&
          !u.nl &&
          operand(prev) &&
          !(
            blocks.length > 0 &&
            blocks[blocks.length - 1]!.depth === stack.length &&
            isKeyword(prev, "end")
          );
        if (!clause) {
          blocks.push({ kind: Block.Plain, depth: stack.length, mark: scope.mark });
          if (k === "for") {
            collecting = 1;
            collectDepth = stack.length;
            hiding = undefined;
          }
        }
      } else if (k === "let") {
        blocks.push({ kind: Block.Plain, depth: stack.length, mark: scope.mark });
        collecting = 2;
        collectDepth = stack.length;
        hiding = undefined;
      } else if (k === "in") {
        if (collecting === 1 && stack.length === collectDepth) collecting = 4;
      } else if (k === "type") {
        // `primitive type T 8 end` (after `abstract` its block is open)
        if (prev?.kind === ID && isWord(prev, host, "primitive")) {
          blocks.push({ kind: Block.Plain, depth: stack.length, mark: scope.mark });
          typeName = true;
        } else if (isKeyword(prev, "abstract")) typeName = true;
      } else if (BLOCKS.has(k)) {
        if (k !== "abstract" || isKeyword(next, "type")) {
          const kind =
            k === "struct"
              ? Block.Struct
              : k === "function" || k === "macro" || k === "do"
                ? Block.Function
                : Block.Plain;
          blocks.push({ kind, depth: stack.length, mark: scope.mark });
          if (k === "function" || k === "macro")
            header = !isPunct(next, "(") || !touches(u, next!, host);
          if (k === "struct") typeName = true;
          if (k === "do") doDepth = stack.length;
        }
      }
    } else if (u.kind === TOKEN && u.type === "operator") {
      if ((t === "<:" || t === ">:") && !importing) typeNext = true;
      else typeNext = false;
      if (stack.length === collectDepth && t === "=") {
        if (collecting === 1) collecting = 4;
        else if (collecting === 2) collecting = 3;
      }
    } else typeNext = false;
    const piece = namePiece(u, prev, host);
    chain = (chain && piece) || i === chainAt;
    if (i === headerAt) header = true;
    else if (header && !piece && !isKeyword(u, "function") && !isKeyword(u, "macro"))
      header = false;
    prev2 = prev;
    prev = u;
  }
}

export const julia = refiner(LEXICON, classify);
