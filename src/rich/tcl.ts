// Rich tokens for Tcl: what Prism's Tcl grammar leaves as plain text (it colours `proc`'s name,
// variables, strings and the builtin commands it knows where they start a line or follow `[`).
//
//   myhelper $msg; log_it info       myhelper, log_it: function (a command's name, in a script)
//   report [format_list $args]       report, format_list: function
//   if {abs($x) > 1} {…}             abs: function (a math function in an expression)
//   proc greet {name {greeting hi}}  name, greeting: parameter
//
// A word is a command's name only in a script: the top level, `[…]`, and the braces that are
// scripts for certain (`proc`'s body; `if`'s, `while`'s, `for`'s, `foreach`'s, `lmap`'s, `catch`'s,
// `try`'s, `eval`'s, `uplevel`'s, `time`'s, `namespace eval`'s, `dict for`'s, …). Other braces are data (`set l {a b}`, `switch`'s cases, an
// object's definition): left alone, as are words in quotes (Prism's strings don't span lines),
// arguments, and names with `::`, `-` or `.` in them (`ttk::button`, `.f.b`).
//
// One pass over the units with a stack of brackets, each knowing what it holds (a script, an
// expression, data, parameters) and where its command is. Every lookahead is the next unit or a
// bracket's partner: linear.
import { isSpace } from "../core/chars";
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  ID,
  identifier,
  isPunct,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  type Unit,
} from "./engine";

const LEXICON: Lexicon = {
  // (digits start a unit too: `while 1 {…}`'s `1` is a word, counted; a number is never a name)
  ascii: asciiIdentifiers("0123456789"),
  hash: false,
  // (comments are units: the refiner looks at them, see `classify`)
  tokens: {},
};

const enum Role {
  /** a script: commands */
  Script,
  /** an expression: `expr {…}`, `if {…}` */
  Expr,
  /** data, or braces whose role is unknown */
  Data,
  /** `proc`'s parameters */
  Params,
  /** `{name default}` in `proc`'s parameters */
  Param,
}

/** The command whose words a script is reading. */
const enum Command {
  Other,
  Proc,
  If,
  While,
  For,
  /** `foreach`, `lmap`, `dict for`, … : the last word is the body */
  LastBody,
  /** `catch`, `time`: the first word is the body */
  FirstBody,
  Try,
  /** `eval`: every braced word is a script */
  Eval,
  Expr,
  /** `namespace eval ns {…}`, `dict for {k v} $d {…}`: the last word is the body */
  Sub,
}

interface Frame {
  role: Role;
  close: number;
  /** Script: the next word starts a command. Params, Param: at a parameter's name. */
  start: boolean;
  /** Script: the current command, its word count, and what `if` expects next. */
  command: Command;
  word: number;
  /** If: the next word is a condition (else a body), and whether the current one is. */
  cond: boolean;
  isCond: boolean;
  /** Sub: the second word is one that takes a script (`eval`, `for`). */
  sub: boolean;
}

function frame(role: Role, close: number): Frame {
  return {
    role,
    close,
    start: true,
    command: Command.Other,
    word: 0,
    cond: false,
    isCond: false,
    sub: false,
  };
}

/** Whether the text before a unit (in its own string, or the item before it) is a space. */
function spaceBefore(units: Unit[], i: number, host: TokenStream): boolean {
  const u = units[i]!;
  if (u.kind === ID) {
    if (u.offset > 0) return isSpace((host[u.at] as string).charCodeAt(u.offset - 1));
    return u.at === 0;
  }
  if (u.kind === TOKEN) {
    if (u.at === 0) return true;
    const b = host[u.at - 1];
    return typeof b === "string" && b.length > 0 && isSpace(b.charCodeAt(b.length - 1));
  }
  // a character of plain text: found from the unit after it, which must touch it
  const next = units[i + 1];
  if (next === undefined || next.nl) return false;
  let s: string;
  let k: number;
  if (next.kind === ID) {
    s = host[next.at] as string;
    k = next.offset;
  } else if (next.kind === TOKEN) {
    const b = host[next.at - 1];
    if (typeof b !== "string") return false;
    s = b;
    k = s.length;
  } else return false;
  if (k === 0 || s.charCodeAt(k - 1) !== u.text.charCodeAt(0)) return false;
  return k === 1
    ? next.at - 1 === 0 || (next.kind === ID && next.at === 0)
    : isSpace(s.charCodeAt(k - 2));
}

/** Whether an identifier unit is a whole word: a space, `;` or a script's end after it. */
function wholeWord(units: Unit[], i: number, host: TokenStream): boolean {
  const u = units[i]!;
  const s = host[u.at] as string;
  if (u.end < s.length) {
    const c = s.charCodeAt(u.end);
    return isSpace(c) || c === 0x3b;
  }
  const next = host[u.at + 1];
  if (next === undefined) return true;
  const nu = units[i + 1];
  return nu !== undefined && nu.kind === TOKEN && (isPunct(nu, "]") || isPunct(nu, "}"));
}

/** Whether a text's braces and square brackets pair up (as many open as close, never fewer). */
function balanced(text: string): boolean {
  let braces = 0;
  let squares = 0;
  for (let k = 0; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === 0x7b) braces++;
    else if (c === 0x7d && --braces < 0) return false;
    else if (c === 0x5b) squares++;
    else if (c === 0x5d && --squares < 0) return false;
  }
  return braces === 0 && squares === 0;
}

/**
 * The commands Prism colours as keywords at a line's start (`if`, `proc`, `set`, …): left plain
 * where it doesn't (after `;`), not coloured as calls.
 */
function control(name: string): boolean {
  switch (name) {
    case "break":
    case "class":
    case "continue":
    case "error":
    case "eval":
    case "exit":
    case "for":
    case "foreach":
    case "if":
    case "proc":
    case "return":
    case "switch":
    case "while":
    case "else":
    case "elseif":
    case "global":
    case "upvar":
    case "variable":
    case "set":
      return true;
    default:
      return false;
  }
}

/** The command a script's first word names. */
function commandOf(name: string): Command {
  switch (name) {
    case "proc":
      return Command.Proc;
    case "if":
      return Command.If;
    case "while":
      return Command.While;
    case "for":
      return Command.For;
    case "foreach":
    case "lmap":
    case "uplevel":
      return Command.LastBody;
    case "catch":
    case "time":
      return Command.FirstBody;
    case "try":
      return Command.Try;
    case "eval":
      return Command.Eval;
    case "expr":
      return Command.Expr;
    case "namespace":
    case "dict":
      return Command.Sub;
    default:
      return Command.Other;
  }
}

/** A unit's text (an identifier's name, a token's or a character's text). */
function textOf(u: Unit, host: TokenStream): string {
  return u.kind === ID ? identifier(u, host) : u.text;
}

/** The unit after a bracket's partner ends its command: a line break, `;`, a script's end. */
function lastWord(units: Unit[], close: number): boolean {
  const after = units[close + 1];
  return (
    after === undefined ||
    after.nl ||
    (after.kind === OTHER && after.text === ";") ||
    isPunct(after, "]") ||
    isPunct(after, "}")
  );
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [frame(Role.Script, -1)];
  /** In a quoted word that Prism's strings missed (it spans lines): to its closing quote. */
  let quote = false;
  /** A "comment" mid-command ended with `\`; a comment did; its next line is skipped. */
  let continued = false;
  let commentLine = false;
  let skipLine = false;
  let prev: Unit | undefined;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;

    // ---- a line break or `;` ends a script's command (not after `\`)
    if (
      u.nl &&
      f.role === Role.Script &&
      !(prev !== undefined && prev.kind === OTHER && prev.text === "\\") &&
      !continued &&
      !quote
    ) {
      f.start = true;
      f.word = 0;
      f.command = Command.Other;
    }
    if (u.nl) {
      continued = false;
      if (commentLine) {
        // the line after a comment's `\`: the comment's
        commentLine = false;
        skipLine = true;
      } else skipLine = false;
    }
    if (u.kind === TOKEN && u.type === "comment") {
      // Prism's comment starts at any `#`: one that isn't at a command's start is a word (`-bg
      // #ffe4c4`, `uplevel #0 [list …]`), and its `\` continues the command; one with unpaired
      // brackets in it (`{# }`) left the brackets around it unpaired: the rest is left alone
      const text = u.text;
      const slash = text.charCodeAt(text.length - 1) === 0x5c;
      if (f.role === Role.Script && f.start) commentLine = slash;
      else {
        if (!balanced(text)) return;
        continued = slash;
      }
      continue;
    }
    if (skipLine) {
      prev = u;
      continue;
    }
    if (u.kind === OTHER && u.text === '"') {
      quote = !quote;
      prev = u;
      continue;
    }
    if (quote) {
      prev = u;
      continue;
    }
    if (u.kind === OTHER && u.text === ";" && f.role === Role.Script) {
      f.start = true;
      f.word = 0;
      f.command = Command.Other;
      prev = u;
      continue;
    }

    // ---- a word's start: count it, and a script's first word names its command
    const closing = isPunct(u, "]") || isPunct(u, "}") || isPunct(u, ")");
    const wordStart = !closing && (f.start || spaceBefore(units, i, host));
    let word = -1;
    if (f.role === Role.Script && wordStart) {
      word = f.start ? 0 : f.word + 1;
      f.word = word;
      if (word === 0) {
        f.command = Command.Other;
        if (u.kind !== OTHER) f.command = commandOf(textOf(u, host));
        f.cond = f.command === Command.If;
      } else if (f.command === Command.Sub && word === 1) {
        const t = u.kind === OTHER || u.type === "punctuation" ? "" : textOf(u, host);
        f.sub = t === "eval" || t === "for" || t === "map" || t === "with" || t === "update";
      } else if (f.command === Command.If) {
        // conditions and bodies alternate, with `then`, `else`, `elseif` between
        const t = u.kind === OTHER || u.type === "punctuation" ? "" : textOf(u, host);
        if (t === "elseif") f.cond = true;
        else if (t === "else" || t === "then") f.cond = false;
        else {
          f.isCond = f.cond;
          f.cond = false;
        }
      }
    }
    const start = f.start;
    f.start = false;

    if (u.kind === ID) {
      let cls: string | undefined;
      const c = (host[u.at] as string).charCodeAt(u.offset);
      if (c >= 0x30 && c <= 0x39) {
        // a number
      } else if (
        f.role === Role.Script &&
        word === 0 &&
        start &&
        wholeWord(units, i, host) &&
        !control(identifier(u, host))
      )
        cls = "function";
      else if (f.role === Role.Expr && isPunct(units[i + 1], "(") && units[i + 1]!.at === u.at + 1)
        // `abs($x)`: a math function
        cls = "function";
      else if (
        (f.role === Role.Params && wordStart) ||
        (f.role === Role.Param && start) ||
        (f.role === Role.Script && f.command === Command.Proc && word === 2)
      ) {
        // (`proc f args {…}`, `proc f w {…}`: one parameter, no braces)
        if (wholeWord(units, i, host)) cls = "parameter";
      }
      if (cls !== undefined) u.cls = cls;
      // (an `if` word after a condition, `then`, `else`: the next word is a body)
      prev = u;
      continue;
    }

    if (u.kind === TOKEN && u.type === "punctuation") {
      const t = u.text;
      if (t === "{" || t === "[" || t === "(") {
        const close = partner[i]!;
        if (close >= 0) {
          let role = Role.Data;
          if (t === "[") {
            if (f.role === Role.Script || f.role === Role.Expr) role = Role.Script;
          } else if (t === "(") {
            if (f.role === Role.Expr) role = Role.Expr;
          } else if (f.role === Role.Params) {
            role = Role.Param;
          } else if (f.role === Role.Script && word > 0) {
            role = braceRole(f, word, units, i, close, host);
          } else if (f.role === Role.Expr) role = Role.Expr;
          stack.push(frame(role, close));
        }
      } else if ((t === "}" || t === "]" || t === ")") && partner[i]! >= 0 && stack.length > 1) {
        stack.pop();
      }
    }
    prev = u;
  }
}

/** What a braced word of a script's command holds (its `word`th word). */
function braceRole(
  f: Frame,
  word: number,
  units: Unit[],
  open: number,
  close: number,
  host: TokenStream,
): Role {
  switch (f.command) {
    case Command.Proc:
      return word === 2 ? Role.Params : word === 3 ? Role.Script : Role.Data;
    case Command.If:
      return f.isCond ? Role.Expr : Role.Script;
    case Command.While:
      return word === 1 ? Role.Expr : word === 2 ? Role.Script : Role.Data;
    case Command.For:
      return word === 2 ? Role.Expr : word <= 4 ? Role.Script : Role.Data;
    case Command.LastBody:
      return word >= 2 && lastWord(units, close) ? Role.Script : Role.Data;
    case Command.FirstBody:
      return word === 1 ? Role.Script : Role.Data;
    case Command.Try:
      if (word === 1) return Role.Script;
      // `finally {…}`
      return units[open - 1]?.kind === ID && identifier(units[open - 1]!, host) === "finally"
        ? Role.Script
        : Role.Data;
    case Command.Eval:
      return Role.Script;
    case Command.Expr:
      return Role.Expr;
    case Command.Sub:
      return f.sub && word >= 2 && lastWord(units, close) ? Role.Script : Role.Data;
    default:
      return Role.Data;
  }
}

export const tcl = refiner(LEXICON, classify);
