// Rich tokens for MATLAB: what Prism's MATLAB grammar leaves as plain text (it colours every name
// before `(` as a call, calls and indexes alike, and keywords, numbers, strings and comments).
//
//   s.field, obj.Value               field, Value: property-access (as JavaScript's `.x`)
//   function [a, b] = f(x, y)        x, y: parameter (and their uses in the function)
//   @(t) t.^2 + k                    t: parameter (an anonymous function's, and its uses)
//   hold on, disp hello              hold, disp: function (command syntax: a name before a word)
//   cellfun(@numel, c)               numel: function (a function handle)
//   classdef Foo < handle            Foo, handle: class-name
//   properties  Name  Value = 1      Name, Value: property (a class's properties block)
//
// Outputs (`a`, `b`), variables, command arguments, `"…"` strings' words (Prism knows only
// `'…'`), a `...` continuation's comment and `!` shell lines stay plain.
//
// One pass over the units with a stack of brackets and a stack of blocks (what each `end`
// closes: `if`, `for`, `function`, `classdef`, `properties`, …; an `end` in brackets is an
// index's). Every lookahead is the next units: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isPunct,
  isText,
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
  // (`%{ … %}` spans lines: `Space` keeps their line breaks)
  tokens: {
    comment: TokenKind.Space,
  },
};

const enum Role {
  Root,
  /** `function … f(…)`: its parameters */
  Params,
  /** `@(…)`: an anonymous function's parameters */
  Lambda,
  /** anything else */
  Other,
}

interface Frame {
  role: Role;
  close: number;
  start: boolean;
}

const enum Block {
  /** `if`, `for`, `while`, `switch`, `try`, `parfor`, `spmd` */
  Code,
  Function,
  Classdef,
  /** `properties`: its names are properties */
  Properties,
  /** `methods`: holds functions */
  Methods,
  /** `events`, `enumeration`, `arguments`: names left alone */
  Other,
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: in its function's
// code, up to its `end` (or the next `function`, where a file's functions have no `end`), in its
// nested functions and in the anonymous functions there. Assigning a parameter assigns it (MATLAB
// has no block scopes). A `function` in a function is nested only where every function of the code
// has its `end` (counted before); otherwise it ends the function before it. An anonymous function's code is the expression
// after its `)`, to a `,` or `;` of its bracket, its bracket's end or its line's end.

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

interface Lambda {
  /** The brackets open around it. */
  depth: number;
  mark: number;
}

/** Names at a statement's start that aren't commands (`global x`, `import pkg.*`). */
function notCommand(u: Unit, host: TokenStream): boolean {
  return (
    isWord(u, host, "global") ||
    isWord(u, host, "persistent") ||
    isWord(u, host, "import") ||
    isWord(u, host, "classdef") ||
    isWord(u, host, "properties") ||
    isWord(u, host, "methods") ||
    isWord(u, host, "events") ||
    isWord(u, host, "enumeration") ||
    isWord(u, host, "arguments") ||
    isWord(u, host, "spmd")
  );
}

/** The block a statement-starting unit opens (`classdef`, `properties`, …), or -1. */
function opens(u: Unit, host: TokenStream, inClass: boolean, inFunction: boolean): number {
  if (u.kind === TOKEN) {
    if (u.type === "keyword") {
      const t = u.text;
      return t === "if" ||
        t === "for" ||
        t === "parfor" ||
        t === "while" ||
        t === "switch" ||
        t === "try"
        ? Block.Code
        : -1;
    }
    // `properties (Access = private)`, `classdef (Sealed) A`: Prism's call
    if (u.type !== "function") return -1;
    const t = u.text;
    if (t === "classdef") return Block.Classdef;
    if (!inClass) return -1;
    if (t === "properties") return Block.Properties;
    if (t === "methods") return Block.Methods;
    if (t === "events" || t === "enumeration") return Block.Other;
    return -1;
  }
  if (u.kind !== ID) return -1;
  if (isWord(u, host, "spmd")) return Block.Code;
  if (isWord(u, host, "classdef")) return Block.Classdef;
  if (inFunction && isWord(u, host, "arguments")) return Block.Other;
  if (!inClass) return -1;
  if (isWord(u, host, "properties")) return Block.Properties;
  if (isWord(u, host, "methods")) return Block.Methods;
  if (isWord(u, host, "events") || isWord(u, host, "enumeration")) return Block.Other;
  return -1;
}

/**
 * Whether every `function` of the code has its `end` (so a `function` in a function's code is a
 * nested one, which sees its parent's names): the `end`s outside brackets are as many as the
 * blocks and functions. One pass, before the refiner's.
 */
function endsEveryFunction(units: Unit[], partner: Int32Array, host: TokenStream): boolean {
  let depth = 0;
  let statement = true;
  let skip = false;
  let quote = false;
  let continued = false;
  let blocks = 0;
  let functions = 0;
  let ends = 0;
  let prev: Unit | undefined;
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    if (u.nl) {
      skip = false;
      quote = false;
      if (!continued && depth === 0) statement = true;
      continued = false;
    }
    if (skip) continue;
    if (u.kind === OTHER) {
      if (u.text === '"') quote = !quote;
      else if (u.text === "!" && statement && !quote) skip = true;
      statement = false;
      continue;
    }
    if (quote) continue;
    const first = statement;
    statement = false;
    if (u.kind === TOKEN) {
      const t = u.text;
      if (u.type === "punctuation") {
        if ((t === "(" || t === "[" || t === "{") && partner[i]! >= 0) depth++;
        else if ((t === ")" || t === "]" || t === "}") && partner[i]! >= 0) depth--;
        else if ((t === "," || t === ";") && depth === 0) statement = true;
        else if (t === "...") {
          skip = true;
          continued = true;
        }
      } else if (u.type === "keyword" && depth === 0 && !isPunct(prev, ".")) {
        if (t === "function") functions++;
        else if (t === "end") ends++;
        else if (first && opens(u, host, false, false) >= 0) blocks++;
      } else if (u.type === "function" && first && depth === 0 && opens(u, host, true, true) >= 0)
        blocks++;
    } else if (first && depth === 0 && opens(u, host, true, true) >= 0) blocks++;
    prev = u;
  }
  return functions > 0 && ends === functions + blocks;
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [{ role: Role.Root, close: -1, start: false }];
  const blocks: Block[] = [];
  /** Each function block's scope mark (in `blocks` order). */
  const marks: number[] = [];
  const lambdas: Lambda[] = [];
  scope.clear();
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** The unit starts a statement. */
  let statement = true;
  /** In a `function` line before its parameters, and its scope mark. */
  let header = false;
  let headerMark = 0;
  /** After `=` in a function's header (before it: its outputs). */
  let named = false;
  /** In a `"…"` string, a `...` continuation's comment, a `!` shell line: to the line's end. */
  let skip = false;
  let quote = false;
  /** `classdef`'s line: its name and superclasses are classes. */
  let classLine = false;
  let continued = false;
  /** Every function has its `end`: a `function` in a function is nested (see "Parameter uses"). */
  const nested = endsEveryFunction(units, partner, host);

  /** How many `classdef` blocks are open. */
  let classes = 0;
  const inClass = (): boolean => classes > 0;
  const inFunction = (): boolean => marks.length > 0;
  const top = (): Block | undefined => blocks[blocks.length - 1];
  const pushBlock = (b: Block): void => {
    if (b === Block.Classdef) classes++;
    blocks.push(b);
  };
  const popBlock = (): void => {
    const b = blocks.pop();
    if (b === Block.Function) scope.unwind(marks.pop()!);
    else if (b === Block.Classdef) classes--;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const start = f.start;
    f.start = false;

    // ---- a line's start: the end of a skipped piece, of a header, of anonymous functions
    if (u.nl) {
      skip = false;
      quote = false;
      if (!continued) {
        // (a line break ends an expression: a matrix's row, or an error in parentheses)
        while (lambdas.length > 0) scope.unwind(lambdas.pop()!.mark);
        if (stack.length === 1) statement = true;
        if (header) {
          // the function's body
          header = false;
          blocks.push(Block.Function);
          marks.push(headerMark);
        }
        classLine = false;
      }
      continued = false;
    }
    if (skip) {
      prev2 = prev;
      prev = u;
      continue;
    }
    if (u.kind === OTHER) {
      if (u.text === '"') quote = !quote;
      else if (u.text === "!" && statement && !quote) skip = true;
      statement = false;
      prev2 = prev;
      prev = u;
      continue;
    }
    if (quote) {
      prev2 = prev;
      prev = u;
      continue;
    }
    const first = statement;
    statement = false;

    if (u.kind === ID) {
      let cls: string | undefined;
      if (glued(u, host)) {
        // a piece of a name
      } else if (first && stack.length === 1 && opens(u, host, inClass(), inFunction()) >= 0) {
        const b = opens(u, host, inClass(), inFunction()) as Block;
        if (b === Block.Classdef) classLine = true;
        pushBlock(b);
      } else if (classLine) {
        // `classdef Foo < handle & matlab.mixin.Copyable` (not its attributes: `(Sealed)`)
        if (stack.length === 1) cls = "class-name";
      } else if (header && !named) {
        // an output, or the name of `function f` (no parameters)
      } else if (isPunct(prev, ".") && !(prev2 !== undefined && prev2.type === "number")) {
        cls = "property-access";
      } else if (isText(prev, "@") && prev!.at + 1 === u.at && u.offset === 0) {
        // a function handle
        cls = "function";
      } else if ((f.role === Role.Params || f.role === Role.Lambda) && start) {
        cls = "parameter";
        scope.bind(identifier(u, host), true, 0);
      } else if (first && stack.length === 1 && top() === Block.Properties) {
        cls = "property";
      } else if (
        first &&
        stack.length === 1 &&
        top() !== Block.Other &&
        next !== undefined &&
        !next.nl &&
        (next.kind === ID ||
          (next.kind === TOKEN && (next.type === "number" || next.type === "string"))) &&
        !notCommand(u, host)
      ) {
        // command syntax: `hold on`, `disp hello`, `format long`
        cls = "function";
      } else if (scope.size > 0) {
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param) cls = "parameter";
      }
      if (cls !== undefined) u.cls = cls;
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- tokens
    const t = u.text;
    if (u.type === "punctuation") {
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        if (close >= 0) {
          let role = Role.Other;
          if (t === "(" && header && named && prev !== undefined && prev.type === "function")
            role = Role.Params;
          else if (t === "(" && isText(prev, "@")) {
            role = Role.Lambda;
            lambdas.push({ depth: stack.length, mark: scope.mark });
          }
          stack.push({ role, close, start: role !== Role.Other });
        }
      } else if (t === ")" || t === "]" || t === "}") {
        if (partner[i]! >= 0 && stack.length > 1) {
          stack.pop();
          // the anonymous functions in the bracket end (one whose parameters close goes on)
          while (lambdas.length > 0 && lambdas[lambdas.length - 1]!.depth > stack.length)
            scope.unwind(lambdas.pop()!.mark);
        }
      } else if (t === "," || t === ";") {
        if (f.role === Role.Params || f.role === Role.Lambda) f.start = true;
        while (lambdas.length > 0 && lambdas[lambdas.length - 1]!.depth === stack.length)
          scope.unwind(lambdas.pop()!.mark);
        if (stack.length === 1 && !header) statement = true;
      } else if (t === "...") {
        // a continuation: the rest of its line is a comment
        skip = true;
        continued = true;
      }
    } else if (u.type === "keyword") {
      if (t === "function" && !isPunct(prev, ".")) {
        // a function (or a block) left open ends here: a file's functions without `end` (where
        // every function has its `end`, one in a function is nested: it sees its parent's names)
        if (!(nested && top() === Block.Function))
          while (blocks.length > 0 && (top() === Block.Function || top() === Block.Code))
            popBlock();
        header = true;
        named = false;
        headerMark = scope.mark;
      } else if (t === "end" && stack.length === 1 && !isPunct(prev, ".")) {
        if (blocks.length > 0) popBlock();
      } else if (first && stack.length === 1) {
        const b = opens(u, host, inClass(), inFunction());
        if (b >= 0) pushBlock(b as Block);
      }
    } else if (u.type === "function" && first && stack.length === 1) {
      // `properties (Access = private)`, `methods (Static)`
      const b = opens(u, host, inClass(), inFunction());
      if (b >= 0) pushBlock(b as Block);
      if (b === Block.Classdef) classLine = true;
    } else if (u.type === "operator" && t === "=" && header && stack.length === 1) {
      named = true;
    }
    if (header && u.type === "function") named = true;
    prev2 = prev;
    prev = u;
  }
}

export const matlab = refiner(LEXICON, classify);
