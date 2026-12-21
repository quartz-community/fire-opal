// Rich tokens for Lua: what Prism's Lua grammar leaves as plain text.
//
//   function f(a, b, ...)            a, b: parameter (also `local function`, `function(…)`)
//   function obj.a:m(self_, x)       a: property-access;  x: parameter
//   t.x, t.x.y                       x, y: property-access
//   t:m "s", f "s", f [[s]]          m, f: function (a call with a string argument)
//   { key = v, [k] = v, v }          key: property (a table constructor's field name)
//   return a + b                     a, b: parameter (a parameter's use, `self` in `a:m()` too)
//
// Prism already has calls with parentheses or a table (`f(`, `t:m{`: `function`), keywords,
// strings, numbers and comments: those stay as they are. Loop variables, locals and labels stay
// plain.
//
// One pass over the units with a stack of brackets (a function's parameters, a table constructor,
// other) and a stack of blocks (see "Parameter uses"). Every lookahead is the next units:
// linear.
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
  // `--[[ … ]]` comments span lines; `--` ones don't (the engine tells them apart)
  tokens: {
    comment: TokenKind.Space,
  },
};

const enum Role {
  Root,
  /** `function f(…)` */
  Params,
  /** `{ … }` */
  Table,
  /** anything else: a call's arguments, an index, a parenthesized expression */
  Other,
}

interface Frame {
  role: Role;
  close: number;
  /** Table: at the start of a field (after `{`, `,`, `;`). */
  fieldStart: boolean;
  /** Params: the parameters' names. */
  names: string[] | undefined;
  /** How many blocks were open when it opened (a bracket's end ends the blocks in it). */
  blocks: number;
}

/** A string token on the same line: `f "s"` calls `f`. */
const stringArgument = (u: Unit | undefined): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "string" && !u.nl;

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: in its function's
// code and in the functions there (Lua's closures see the names around them). The blocks are
// exact from the keywords: `function`, `do` (also a `while`'s and a `for`'s), `if` (each
// `elseif`/`else` starts its branch's names again) and `repeat` end at their `end` (`until`: a
// `repeat`'s locals are visible in its condition, so they last to the end of the block around
// it). A function's parameters (and `self` in `function a:m()`) bind at their `)`. Only `local`
// declares: `local x = x or d` binds `x` after its statement (the `x` on the right is the
// parameter), which ends at a `;`, a statement's keyword, a line break that no operator or `,`
// continues, or a name right after an expression's end; `local function f` binds `f` before its
// body; `for k, v in` / `for i =` bind at their `do`. A plain `x = …` assigns. Only the names
// that hide a visible parameter are bound. Field names, labels and `goto`'s target stay plain.

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

const enum Block {
  /** `function`, `do`, `if`: ends at `end` */
  End,
  /** `if`: also `elseif` and `else` start its names again */
  If,
  /** `repeat`: ends at `until` */
  Repeat,
}

/** Keywords that start a statement: a `local`'s statement has ended before them. */
const STATEMENT = new Set([
  "local",
  "return",
  "if",
  "for",
  "while",
  "repeat",
  "do",
  "end",
  "else",
  "elseif",
  "until",
  "break",
  "goto",
]);

/** The unit before a line break carries the statement over it (`a +`, `a,`, `x =`). */
function continues(u: Unit | undefined): boolean {
  if (u === undefined || u.kind !== TOKEN) return false;
  if (u.type === "operator") return true;
  if (u.type === "keyword")
    return u.text === "and" || u.text === "or" || u.text === "not" || u.text === "local";
  return u.type === "punctuation" && (u.text === "," || u.text === "." || u.text === ":");
}

/** The unit ends an expression: a name or a call right after it starts a new statement. */
function endsExpression(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  if (t === "string" || t === "number") return true;
  if (t === "keyword")
    return u.text === "end" || u.text === "true" || u.text === "false" || u.text === "nil";
  return (
    t === "punctuation" && (u.text === ")" || u.text === "]" || u.text === "}" || u.text === "...")
  );
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [
    { role: Role.Root, close: -1, fieldStart: false, names: undefined, blocks: 0 },
  ];
  let prev: Unit | undefined;
  /** After `function`: its name (`a.b:c`), up to the parameters' `(`. */
  let header = false;
  /** The header has a `:`: the function has `self`. */
  let method = false;

  // scopes (see "Parameter uses")
  scope.clear();
  /** The open blocks: each one's kind, and where its bindings start. */
  const kinds: Block[] = [];
  const marks: number[] = [];
  /** A `local`'s names that hide a parameter, bound at the end of its statement. */
  let local: string[] | undefined;
  /** Where the `local` is: its bracket and block depths. */
  let localFrames = 0;
  let localBlocks = 0;
  /** In a `local`'s names (up to its `=`), and in an attribute (`<const>`). */
  let declaring = false;
  let attribute = false;
  /** A `for`'s names (that hide a parameter), bound at its `do`; in them (up to `in` / `=`). */
  let loop: string[] | undefined;
  let looping = false;
  const endBlock = (): void => {
    kinds.pop();
    scope.unwind(marks.pop()!);
  };
  const bindLocal = (): void => {
    if (local !== undefined) for (const name of local) scope.bind(name, false, 0);
    local = undefined;
    declaring = false;
    attribute = false;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const fieldStart = f.fieldStart;
    f.fieldStart = false;
    // (a header is on one line: `-- a function\nf(x)` calls `f`)
    if (u.nl) header = false;

    // ---- the end of a `local`'s statement
    if (
      (local !== undefined || declaring) &&
      stack.length <= localFrames &&
      kinds.length <= localBlocks &&
      (stack.length < localFrames ||
        kinds.length < localBlocks ||
        (u.nl && !continues(prev)) ||
        (u.kind === TOKEN &&
          ((u.type === "punctuation" && u.text === ";") ||
            (u.type === "keyword" && STATEMENT.has(u.text)))) ||
        (!declaring &&
          endsExpression(prev) &&
          (u.kind === ID ||
            (u.kind === TOKEN && (u.type === "function" || isKeyword(u, "function"))))))
    )
      bindLocal();

    if (u.kind === ID) {
      let cls: string | undefined;
      if (f.role === Role.Params) {
        cls = "parameter";
        (f.names ??= []).push(identifier(u, host));
      } else if (isPunct(prev, ":") || stringArgument(next) || (header && isPunct(next, "(")))
        // `t:m "s"`: a method call (`:` is nothing else in an expression); `f "s"`: a call;
        // `function é(`: a name Prism's ASCII `\w` misses
        cls = "function";
      else if (isPunct(prev, ".")) cls = "property-access";
      else if (fieldStart && f.role === Role.Table && isText(next, "=")) cls = "property";
      else if (declaring || looping) {
        // a `local`'s or a `for`'s name (an attribute's `const` is none)
        if (!attribute && scope.size > 0) {
          const name = identifier(u, host);
          if (scope.get(name) !== undefined) {
            if (declaring) (local ??= []).push(name);
            else (loop ??= []).push(name);
          }
        }
      } else if (
        scope.size > 0 &&
        !isPunct(prev, "::") &&
        !isKeyword(prev, "goto") &&
        !isText(prev, ":")
      ) {
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param) cls = "parameter";
      }
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      // the header goes on over the function's name (`a.b:c`), and only over it
      if (header && !isPunct(next, ".") && !isPunct(next, ":") && !isPunct(next, "("))
        header = false;
      prev = u;
      continue;
    }

    const t = u.text;
    if (u.kind === TOKEN && u.type === "punctuation") {
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        const role =
          t === "{" ? Role.Table : t === "(" && header && close >= 0 ? Role.Params : Role.Other;
        stack.push({
          role,
          close,
          fieldStart: role === Role.Table,
          names: undefined,
          blocks: kinds.length,
        });
        header = false;
      } else if (t === ")" || t === "]" || t === "}") {
        if (partner[i]! >= 0)
          while (stack.length > 1) {
            const popped = stack.pop()!;
            // (the blocks a bracket's end leaves open end with it)
            while (kinds.length > popped.blocks) endBlock();
            if (popped.close === i) {
              if (popped.role === Role.Params && kinds.length > 0) {
                // the function's parameters, in its block
                if (popped.names !== undefined)
                  for (const name of popped.names) scope.bind(name, true, 0);
                if (method) scope.bind("self", true, 0);
              }
              break;
            }
          }
        header = false;
      } else if (t === "," || t === ";") {
        // (not in a function's code in the table: `local a, b = …`)
        if (f.role === Role.Table && kinds.length === f.blocks) f.fieldStart = true;
        header = false;
      } else if (t === ":") {
        if (header) method = true;
      } else if (t !== ".") header = false;
    } else if (u.kind === TOKEN && u.type === "keyword") {
      header = false;
      switch (t) {
        case "function":
          header = true;
          method = false;
          kinds.push(Block.End);
          marks.push(scope.mark);
          break;
        case "local":
          if (isKeyword(next, "function")) {
            // `local function f`: `f` is visible in its own body and after it
            const name = units[i + 2];
            if (name !== undefined && scope.size > 0) {
              const text =
                name.kind === ID
                  ? identifier(name, host)
                  : name.kind === TOKEN && name.type === "function"
                    ? name.text
                    : undefined;
              if (text !== undefined && scope.get(text) !== undefined) scope.bind(text, false, 0);
            }
          } else {
            declaring = true;
            local = undefined;
            localFrames = stack.length;
            localBlocks = kinds.length;
          }
          break;
        case "for":
          looping = true;
          loop = undefined;
          break;
        case "in":
          looping = false;
          break;
        case "do":
          looping = false;
          kinds.push(Block.End);
          marks.push(scope.mark);
          if (loop !== undefined) for (const name of loop) scope.bind(name, false, 0);
          loop = undefined;
          break;
        case "if":
          kinds.push(Block.If);
          marks.push(scope.mark);
          break;
        case "elseif":
        case "else":
          if (kinds.length > 0 && kinds[kinds.length - 1] === Block.If)
            scope.unwind(marks[marks.length - 1]!);
          break;
        case "repeat":
          kinds.push(Block.Repeat);
          marks.push(scope.mark);
          break;
        case "until":
          // its locals stay visible in the condition: they end with the block around it
          if (kinds.length > 0 && kinds[kinds.length - 1] === Block.Repeat) {
            kinds.pop();
            marks.pop();
          }
          break;
        case "end":
          if (kinds.length > 0 && kinds[kinds.length - 1] !== Block.Repeat) endBlock();
          break;
      }
    } else if (u.kind === TOKEN && u.type === "operator") {
      if (t === "=") {
        declaring = false;
        looping = false;
      } else if (declaring && t === "<") attribute = true;
      else if (declaring && t === ">") attribute = false;
      header = false;
    } else if (!(u.kind === TOKEN && u.type === "function")) {
      header = false;
    }
    prev = u;
  }
}

export const lua = refiner(LEXICON, classify);
