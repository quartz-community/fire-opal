// Rich tokens for PowerShell: what Prism's PowerShell grammar leaves as plain text.
//
//   [System.IO.File]::ReadAllText($p)    System, IO, File: class-name (in Prism's `namespace`
//                                        token, which Obsidian leaves uncoloured);
//                                        ReadAllText: function ([Math]::PI: property-access)
//   $a.Length, $a.Trim().Split(',')      Length: property-access; Trim, Split: function
//   mytool -Force, Get-Item -Path $p     mytool: function (a command Prism doesn't know);
//                                        Force, Path: parameter (a command's `-Name`)
//   function Build { }, filter F { }     Build, F: function
//   class Foo : Bar { Run() { } }        Foo, Bar: class-name; Run: function (also `enum E`)
//   @{ Key = 1; Other = 2 }              Key, Other: property (a hashtable's keys)
//
// Prism already has cmdlets with an approved verb (`Get-Item`: `function`), its aliases (`ls`),
// keywords, variables, strings and comments: those stay as they are. Code in `$(…)` in a string
// is refined as code of its own. A command's other arguments, a switch's conditions, an enum's
// members and attributes' arguments stay plain.
//
// A command is a bare name where a statement starts (a line's start, after `;`, `|`, `&`, `=`,
// `{`, `(`, `$(`, `@(`) or after the call operator `&`, and only a whole word; its parameters are
// the names right after a `-` (spaced before it) up to the command's end. One pass over the units
// with a stack of brackets, each knowing what it holds (a block of statements, a hashtable, a
// switch's clauses, a class's members, a method's arguments, parameters); every lookahead is the
// next unit or two: linear.
import { isIdPart, isIdStart } from "../core/chars";
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  ID,
  identifier,
  isWord,
  type Lexicon,
  OTHER,
  RefinedToken,
  refiner,
  TOKEN,
  tokenOf,
  TokenKind,
  type Unit,
} from "./engine";
import { spacing } from "./spacing";

const ASCII = asciiIdentifiers();

const LEXICON: Lexicon = {
  ascii: ASCII,
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    // `"… $(code) …"`: the code in it (a `function` token)
    string: TokenKind.Holder,
    function: TokenKind.Code,
  },
};

const enum Kind {
  /** Statements: a script, a block `{ … }`, `( … )`, `$( … )`, `@( … )`. */
  Block,
  /** `@{ … }`: keys and values. */
  Hash,
  /** `switch (…) { … }`: conditions and their blocks. */
  Switch,
  /** `class X { … }`: members. */
  Class,
  /** `[ … ]` a type Prism didn't make a `namespace` (a string in it: `[ValidateSet('a')]`). */
  Type,
  /** `enum X { … }`, `[ … ]` indexes, a method's arguments, `param(…)`: no statements. */
  Other,
}

interface Frame {
  kind: Kind;
  close: number;
  /** Block: at a statement's start; Hash: at an entry's start. */
  start: boolean;
  /** Block: in a command's arguments. */
  args: boolean;
  /** `foreach (…)`: its `in` starts a pipeline. */
  each: boolean;
}

/** The units' spacing (`spacing`). */
let gaps: Uint8Array = new Uint8Array(0);

/** A token unit's text. */
function textOf(u: Unit, host: TokenStream): string {
  if (u.text !== "") return u.text;
  const content = tokenOf(u, host).content;
  return typeof content === "string" ? content : "";
}

const isPunct = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "punctuation" && u.text === text;
const isOther = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === OTHER && u.text === text;

/** Lowercase ASCII (keywords are case-insensitive). */
const lower = (s: string): string => s.toLowerCase();

/**
 * The names in a type literal (`[System.IO.File]`, `[List[string]]`, `[Parameter(Mandatory)]`):
 * Prism's `namespace` token, its content a string, becomes the text around class-name tokens.
 * An attribute's arguments (in parentheses) stay plain.
 */
function typeNames(token: Token): void {
  const s = token.content;
  if (typeof s !== "string") return;
  const out: TokenStream = [];
  let from = 0;
  /** In an attribute's `(…)`: how deep, and how deep in `[…]` (a type) there. */
  let depth = 0;
  let types = 0;
  let quote = 0;
  const n = s.length;
  let k = 0;
  while (k < n) {
    const c = s.charCodeAt(k);
    if (quote !== 0) {
      if (c === quote) quote = 0;
      k++;
      continue;
    }
    if (depth > 0) {
      if (c === 0x22 || c === 0x27) quote = c;
      else if (c === 0x28) depth++;
      else if (c === 0x29) depth--;
      else if (c === 0x5b) types++;
      else if (c === 0x5d && types > 0) types--;
    } else if (c === 0x28) depth++;
    if (c < 0x80 ? (ASCII[c]! & 1) === 0 : !isIdStart(c)) {
      k++;
      continue;
    }
    const start = k++;
    while (k < n) {
      const d = s.charCodeAt(k);
      if (d < 0x80 ? (ASCII[d]! & 2) !== 0 : isIdPart(d)) k++;
      else break;
    }
    // a type's name (an attribute's arguments' types too: `[OutputType([bool])]`); a static
    // member's (`[int]::MaxValue`)
    let cls: string | undefined;
    if (start >= 3 && s.charCodeAt(start - 1) === 0x3a && s.charCodeAt(start - 2) === 0x3a)
      cls =
        s.charCodeAt(start - 3) === 0x5d
          ? s.charCodeAt(k) === 0x28
            ? "function"
            : "property-access"
          : undefined;
    else if (depth === 0 || types > 0) cls = "class-name";
    if (cls === undefined) continue;
    if (start > from) out.push(s.slice(from, start));
    const name = s.slice(start, k);
    out.push(new RefinedToken(cls, name, undefined, name));
    from = k;
  }
  if (from === 0) return;
  if (from < n) out.push(s.slice(from));
  token.content = out;
}

/** Keywords after which a statement's `(…)` is an expression (`foreach ($x in $y)`). */
const EXPRESSION = new Set(["foreach", "for", "param", "catch"]);
/** Keywords that start a statement whose `{` comes next (the statement's start goes on). */
const BLOCKS = new Set([
  "else",
  "try",
  "finally",
  "begin",
  "process",
  "end",
  "do",
  "dynamicparam",
  "if",
  "elseif",
  "while",
  "until",
  "switch",
  "trap",
]);

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  gaps = spacing(units, host);
  const stack: Frame[] = [{ kind: Kind.Block, close: -1, start: true, args: false, each: false }];
  let prev: Unit | undefined;
  /** After `function`/`filter`/`workflow`: its name. */
  let named = false;
  /** After `class`/`enum` (up to its `{`): its name and base types; it's an enum. */
  let classHead = false;
  let isEnum = false;
  /** After `switch` (up to its `{`). */
  let switching = false;
  /** How many brackets were open at the `class`/`enum` and at the `switch` (their `{` is there). */
  let heads = 0;
  let switches = 0;
  /** The keyword before a `(`: its contents are an expression or parameters. */
  let keyword = "";

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const gap = gaps[i] === 1;

    if (u.nl && !isOther(prev, "`")) {
      // a line's start (not after a backtick that continues the line)
      if (f.kind === Kind.Block) {
        f.start = true;
        f.args = false;
      } else if (f.kind === Kind.Hash) f.start = true;
    }

    if (u.kind === ID) {
      const next = units[i + 1];
      const call = isPunct(next, "(") && !gaps[i + 1];
      const before = units[i - 2];
      let cls: string | undefined;
      if (
        isOther(prev, ":") &&
        !gap &&
        !gaps[i - 1] &&
        before !== undefined &&
        before.kind === TOKEN &&
        before.type === "variable"
      ) {
        // `$env:NAME`, `$script:name`: a variable's name (what a member is read from)
        u.flag = true;
      } else if (isPunct(prev, ".") && !gap && !gaps[i - 1] && isObject(before)) {
        // `$a.Name`, `$a.Method(`
        cls = call ? "function" : "property-access";
      } else if (
        isOther(prev, ":") &&
        !gap &&
        isOther(before, ":") &&
        !gaps[i - 1] &&
        before !== undefined &&
        isType(units[i - 3], gaps[i - 2] === 1)
      ) {
        // `[Type]::Member`
        cls = call ? "function" : "property-access";
      } else if (named) {
        // `function Name`, `filter Name`: a whole word (`Do-Thing` is pieces of Prism's)
        if (gap && wholeEnd(units, i, host)) cls = "function";
      } else if (classHead) {
        // `class Name : Base, IFace`, `enum Name`
        if (lower(identifier(u, host)) !== "enum" && wholeName(units, i)) cls = "class-name";
      } else if (f.kind === Kind.Hash) {
        // `Key = value`
        if (f.start && isOther(next, "=") && wholeName(units, i)) cls = "property";
      } else if (f.kind === Kind.Type) {
        // `[Name(`, `[Name.Sub]`
        if (wholeName(units, i)) cls = "class-name";
      } else if (f.kind === Kind.Class) {
        // a method's or a constructor's definition: `Name(`
        if (call) cls = "function";
      } else if (f.kind === Kind.Block && f.each && !f.start && !f.args && isWord(u, host, "in")) {
        // `foreach ($x in …)`: a pipeline next
        f.start = true;
        prev = u;
        continue;
      } else if (f.kind === Kind.Block && f.start) {
        const name = lower(identifier(u, host));
        if (name === "enum" && next !== undefined && next.kind === ID) {
          classHead = true;
          isEnum = true;
          heads = stack.length;
        } else if (name === "ps" && (i === 0 || u.nl)) {
          // a prompt in a note: `PS C:\> cmd`
          const end = prompt(units, i);
          if (end > i) {
            i = end;
            prev = units[i];
            continue;
          }
        } else if (
          (gap ||
            prev === undefined ||
            prev.kind === TOKEN ||
            isOther(prev, "&") ||
            isOther(prev, "=")) &&
          wholeEnd(units, i, host) &&
          !isOther(next, ":")
        )
          cls = "function";
        f.args = true;
      } else if (
        f.kind === Kind.Block &&
        f.args &&
        prev !== undefined &&
        prev.kind === TOKEN &&
        prev.type === "operator" &&
        prev.text === "-" &&
        !gap &&
        gaps[i - 1] === 1 &&
        (wholeEnd(units, i, host) || ((isOther(next, ":") || isOther(next, "=")) && !gaps[i + 1]))
      ) {
        // a command's `-Name`
        cls = "parameter";
      }
      if (cls !== undefined) u.cls = cls;
      named = false;
      if (f.kind === Kind.Block) f.start = false;
      if (f.kind === Kind.Hash) f.start = false;
      prev = u;
      continue;
    }

    if (u.kind === OTHER) {
      const t = u.text;
      if ((t === '"' || t === "'") && !isOther(prev, "`")) return; // (a quote Prism didn't pair)
      if (f.kind === Kind.Block) {
        if ((t === "=" && !f.args) || t === "&") {
          // an assignment's value; a call operator, `&&`, `&` (in the background): a statement
          f.start = true;
          f.args = false;
        } else if (t === "`" || t === "$" || t === "@") {
          // (a line's continuation; `$(`, `@(`, `@{` next)
        } else f.start = false;
      } else if (f.kind === Kind.Hash && t === "=") f.start = false;
      prev = u;
      continue;
    }

    // a token
    const t = textOf(u, host);
    if (
      (u.type === "keyword" || u.type === "function") &&
      isPunct(prev, ".") &&
      !gap &&
      !gaps[i - 1] &&
      isObject(units[i - 2])
    ) {
      // a member Prism took for a keyword or a command (`$a.Data`, `$_.Group`): what the next
      // member is read from
      u.flag = true;
      prev = u;
      continue;
    }
    if (u.type === "punctuation") {
      if (t === "(" || t === "{" || t === "[") {
        const close = partner[i]!;
        let frame: Frame;
        if (t === "[")
          frame = {
            kind: !gap && indexes(prev) ? Kind.Other : Kind.Type,
            close,
            start: false,
            args: false,
            each: false,
          };
        else if (t === "{") {
          let kind = Kind.Block;
          if (isOther(prev, "@") && !gap) kind = Kind.Hash;
          else if (classHead && heads === stack.length) {
            kind = isEnum ? Kind.Other : Kind.Class;
            classHead = false;
          } else if (switching && switches === stack.length) {
            kind = Kind.Switch;
            switching = false;
          }
          frame = { kind, close, start: true, args: false, each: false };
        } else {
          // `(`: statements, but a method's arguments (`$a.M(`, `Name(`) and parameters
          const statements =
            (prev === undefined || prev.kind !== ID || gap) &&
            f.kind !== Kind.Class &&
            !EXPRESSION.has(keyword) &&
            !named;
          const each = keyword === "foreach";
          frame = {
            kind: statements || each ? Kind.Block : Kind.Other,
            close,
            start: statements,
            args: false,
            each,
          };
        }
        named = false;
        keyword = "";
        // (an unclosed one to the end)
        stack.push(frame);
      } else if (t === ")" || t === "}" || t === "]") {
        if (partner[i]! >= 0) {
          while (stack.length > 1) {
            const popped = stack.pop()!;
            if (popped.close === i) {
              // (a type's `]`: a type may follow, `[Parameter()][string]`; an index may not)
              if (popped.kind === Kind.Type) u.flag = true;
              break;
            }
          }
          const g = stack[stack.length - 1]!;
          if (g.kind === Kind.Block) g.start = false;
          // (a switch's condition `{` block ended: the next condition)
          if (g.kind === Kind.Switch) g.start = true;
        }
      } else if (t === ";" || t === "|") {
        if (f.kind === Kind.Block) {
          f.start = true;
          f.args = false;
        } else if (f.kind === Kind.Hash) f.start = true;
      } else if (t === "." && f.kind === Kind.Block && f.start) {
        // dot-sourcing (`. ./script.ps1`), a path (`.\tool.exe`): a command
        f.start = false;
        f.args = true;
      } else if (f.kind === Kind.Block && t !== "," && t !== ".") f.start = false;
      prev = u;
      continue;
    }

    switch (u.type) {
      case "namespace":
        // a type, unless it indexes what's before it (`$a[x]`)
        if (gap || !indexes(prev)) typeNames(tokenOf(u, host));
        if (f.kind === Kind.Block) f.start = false;
        break;
      case "keyword": {
        const k = lower(t);
        keyword = k;
        // (a statement's keyword: not a parameter's name, `-Class`, nor a hashtable's key)
        if (f.kind !== Kind.Block || !f.start) {
          if (f.kind === Kind.Block && !f.args) f.start = false;
          if (f.kind === Kind.Hash) f.start = false;
          keyword = "";
          break;
        }
        if (k === "function" || k === "filter" || k === "workflow") named = true;
        else if (k === "class") {
          classHead = true;
          isEnum = false;
          heads = stack.length;
        } else if (k === "switch") {
          switching = true;
          switches = stack.length;
        }
        if (f.kind === Kind.Block) {
          // (`return`'s and `throw`'s value is a pipeline: a command may come)
          if (!BLOCKS.has(k) && k !== "return" && k !== "throw") f.start = false;
          f.args = false;
        }
        break;
      }
      case "function":
        if (f.kind === Kind.Block && f.start && (i === 0 || u.nl) && t === "PS") {
          // a prompt in a note: `PS C:\> cmd` (`ps` is an alias Prism knows)
          const end = prompt(units, i);
          if (end > i) {
            i = end;
            prev = units[i];
            continue;
          }
        }
        // a cmdlet Prism knows: its arguments next
        if (f.kind === Kind.Block) {
          f.start = false;
          f.args = true;
        }
        break;
      case "operator":
        if (f.kind === Kind.Block) {
          if (t === "+=" || t === "-=" || t === "*=" || t === "/=" || t === "%=") {
            f.start = true;
            f.args = false;
          } else if (!f.args) f.start = false;
        }
        break;
      default:
        if (f.kind === Kind.Block) {
          // `& $command -Name`, `& "path"`: a command's arguments next
          if (f.start && isOther(prev, "&")) f.args = true;
          f.start = false;
        }
    }
    prev = u;
  }
}

/** What a member is read from: a variable, a call's or an index's end, a string, a member. */
function isObject(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return u.flag || u.cls === "property-access" || u.cls === "function";
  if (u.kind !== TOKEN) return false;
  if (u.type === "variable" || u.type === "string" || u.type === "namespace") return true;
  if (u.flag && (u.type === "keyword" || u.type === "function")) return true;
  // (`{…}.Invoke()`: a script block's)
  return u.type === "punctuation" && (u.text === ")" || u.text === "]" || u.text === "}");
}

/** What `[…]` right after indexes: a variable, a call's or an index's end, a member. */
function indexes(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return u.flag || u.cls === "property-access" || u.cls === "function";
  if (u.kind !== TOKEN) return false;
  if (u.type === "variable" || u.type === "string") return true;
  return u.type === "punctuation" && (u.text === ")" || (u.text === "]" && !u.flag));
}

/** A type before `::` (glued): `[Type]`, `$type`. */
function isType(u: Unit | undefined, gap: boolean): boolean {
  return (
    u !== undefined &&
    !gap &&
    u.kind === TOKEN &&
    (u.type === "namespace" ||
      u.type === "variable" ||
      (u.type === "punctuation" && u.text === "]"))
  );
}

/**
 * A prompt that starts a line (`PS C:\path> `, `PS> `): the index of its `>` (followed by a space),
 * or -1. A prompt is on one line and short: at most 40 units are looked at.
 */
function prompt(units: Unit[], i: number): number {
  const stop = Math.min(units.length, i + 40);
  for (let k = i + 1; k < stop; k++) {
    const u = units[k]!;
    if (u.nl) return -1;
    if (u.kind === OTHER && u.text === ">" && k + 1 < units.length && gaps[k + 1] === 1) return k;
  }
  return -1;
}

/** A whole word: a space, a line's end or a statement's punctuation after it. */
function wholeEnd(units: Unit[], i: number, host: TokenStream): boolean {
  const next = units[i + 1];
  if (next === undefined || gaps[i + 1]) return true;
  if (next.kind !== TOKEN || next.type !== "punctuation") return false;
  const t = textOf(next, host);
  return t === ";" || t === "|" || t === ")" || t === "}" || t === "{" || t === "(";
}

/** A name not glued to a piece of a word after it (`Name.Sub` is a type's name: allowed). */
function wholeName(units: Unit[], i: number): boolean {
  const next = units[i + 1];
  return next === undefined || gaps[i + 1] === 1 || next.kind !== ID;
}

export const powershell = refiner(LEXICON, classify);
