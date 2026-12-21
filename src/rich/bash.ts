// Rich tokens for Bash (and the commands of a shell session): what Prism's Bash grammar leaves as
// plain text.
//
//   mytool -v --dry-run arg      mytool: function (a command Prism doesn't know);
//                                --dry-run: parameter (an option Prism misses: `-` in its name,
//                                or right before `;`, `|`, `)`)
//   a | b && c; (d) $(e) `f`     a … f: function (a command's name: the first word of a command)
//   X=1 Y=$(g) cmd               cmd: function (after the assignments before it)
//   f() ( … ), function f (      f: function (a function definition Prism misses)
//
// Prism already has the commands and builtins it knows (`function`, `builtin`), keywords,
// strings, variables, assignments' names, options (`parameter`), function definitions with a
// `{` body and comments: those stay as they are. Arguments stay plain.
//
// A word is a command's name where a command starts: at a line's start (not after a `\` that
// continues the line), after `;`, `&`, `|`, `&&`, `||`, `|&`, `!`, a group's `{` or a subshell's
// `(`, after `if`/`then`/`do`/`else`/`elif`/`while`/`until`, in `$(…)`, `` `…` `` and `<(…)`, and
// after the assignments that start a command; and only a whole word (a name alone, not glued to a
// string, a variable or other characters). What isn't code is skipped: `[ … ]`/`[[ … ]]` tests,
// arrays `x=(…)`, `case` patterns (`a|b)`), the words of a `for`. Where Prism lost track of the
// code (a quote or a backtick it didn't pair, a here-document it didn't see) the rest is left
// plain, but for a here-document whose end the refiner finds.
//
// One pass over the units (after one over their spacing); every lookahead is the next unit or a
// bracket's partner: linear.
import { isSpace } from "../core/chars";
import type { Token, TokenStream } from "../core/token";
import {
  ID,
  identifier,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";

/**
 * A word's characters: `[A-Za-z0-9_]`, and `-`, `.`, `/` (`apt-get`, `./configure`,
 * `/usr/bin/env`, `--dry-run`) start and continue one; `+` continues one (`g++`).
 */
function bashIdentifiers(): Uint8Array {
  const table = new Uint8Array(128);
  for (let c = 0; c < 128; c++) {
    if (
      (c >= 0x41 && c <= 0x5a) ||
      (c >= 0x61 && c <= 0x7a) ||
      (c >= 0x30 && c <= 0x39) ||
      c === 0x5f ||
      c === 0x2d ||
      c === 0x2e ||
      c === 0x2f
    )
      table[c] = 3;
  }
  table[0x2b] = 2;
  return table;
}

const ASCII = bashIdentifiers();

const LEXICON: Lexicon = {
  ascii: ASCII,
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    // `"… $(cmd) …"`, a here-document's `$(cmd)`: the command substitutions in them
    string: TokenKind.Holder,
    // `$(cmd)`, `` `cmd` ``: code of its own (`$x`, `${x}`, `$((…))` are no commands: see below)
    variable: TokenKind.Code,
  },
};

/**
 * A shell session's (`$ cmd`) commands: Prism's `command` token holds a `bash` token with the
 * command in Bash. Its strings aren't holders: a here-document's first line is a `bash` token too,
 * coloured as punctuation (refining in it would change Obsidian's colour).
 */
const SESSION: Lexicon = {
  ascii: ASCII,
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    command: TokenKind.Holder,
    bash: TokenKind.Code,
    variable: TokenKind.Code,
  },
};

/** A token unit's text (an operator's content is a stream: `["|"]`). */
function textOf(u: Unit, host: TokenStream): string {
  if (u.text !== "") return u.text;
  const content = (host[u.at] as Token).content;
  if (typeof content === "string") return content;
  if (content.length === 1 && typeof content[0] === "string") return content[0];
  return "";
}

/** Whether units are spaced: `gaps[i]` is 1 where a space (or comment) is before unit `i`. */
let gaps = new Uint8Array(1024);

/**
 * Fills `gaps` for the units: a cursor (an item of the stream and an offset in it) follows the
 * units, so finding a character's unit (`OTHER`, which has no place) only skips the spaces before
 * it. Each item and each space is passed once.
 */
function spacing(units: Unit[], host: TokenStream): void {
  const n = units.length;
  if (gaps.length < n) gaps = new Uint8Array(Math.max(n, gaps.length * 2));
  let ca = 0;
  let co = 0;
  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    let gap = false;
    if (u.kind === OTHER) {
      // the next character that isn't a space: this one
      for (;;) {
        const item = host[ca];
        if (item === undefined) break;
        if (typeof item !== "string") {
          gap = true; // (a comment)
          ca++;
          co = 0;
          continue;
        }
        while (co < item.length && isBlank(item.charCodeAt(co))) {
          co++;
          gap = true;
        }
        if (co < item.length) break;
        ca++;
        co = 0;
      }
      co++;
    } else {
      const ta = u.at;
      const to = u.kind === ID ? u.offset : 0;
      while (ca < ta) {
        const item = host[ca]!;
        if (typeof item !== "string" || co < item.length) gap = true;
        ca++;
        co = 0;
      }
      if (to > co) gap = true;
      if (u.kind === ID) co = u.end;
      else {
        ca = ta + 1;
        co = 0;
      }
    }
    gaps[i] = gap || u.nl ? 1 : 0;
  }
}

const isBlank = (c: number): boolean => c === 0x20 || c === 0x09 || c === 0x0a || isSpace(c);

/** Operators that end a command and start the next one. */
const SEPARATORS = new Set(["|", "||", "&&", "&", "|&"]);

/** Keywords after which a command starts. */
const OPENERS = new Set(["if", "then", "do", "else", "elif", "while", "until"]);

/**
 * A token that ends the word before it: `;`, `)`, an operator that separates or redirects, a
 * substitution's end (`$(…)`'s `)`, a backtick: `variable` tokens in it).
 */
function endsWord(u: Unit, host: TokenStream): boolean {
  if (u.kind !== TOKEN) return false;
  if (u.type === "punctuation") return u.text === ";" || u.text === ")";
  if (u.type === "variable") return u.text === ")" || u.text === "`";
  if (u.type !== "operator") return false;
  const c = textOf(u, host).charCodeAt(0);
  return c === 0x7c || c === 0x26 || c === 0x3c || c === 0x3e; // | & < >
}

/** Whether an identifier is a whole word: nothing glued after it. */
function wholeEnd(units: Unit[], i: number, host: TokenStream): boolean {
  const next = units[i + 1];
  return next === undefined || gaps[i + 1] === 1 || endsWord(next, host);
}

const isCode = (c: number): boolean =>
  (c >= 0x30 && c <= 0x39) || ((c | 0x20) >= 0x61 && (c | 0x20) <= 0x7a);

/** `-x`, `--long-name`: an option's name (a letter or digit after the dashes). */
function isOption(name: string): boolean {
  if (name.charCodeAt(0) !== 0x2d) return false;
  const k = name.charCodeAt(1) === 0x2d ? 2 : 1;
  return k < name.length && isCode(name.charCodeAt(k));
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const first = units[0]!;
  // a substitution's code (`$(`, a backtick) or a stream of code; `${…}`, `$((…))` aren't
  if (first.kind === TOKEN && first.type === "variable" && first.text === "$((") return;
  const second = units[1];
  if (first.kind === OTHER && first.text === "$" && second?.kind === OTHER && second.text === "{")
    return;
  spacing(units, host);

  /** At a command's start. */
  let expect = true;
  /** After `function`: the name. */
  let named = false;
  /** In an assignment's value (`X=…`) before a command. */
  let value = false;
  /** In a `for`'s or `select`'s words, a `case`'s word. */
  let words = false;
  /** `case`s open; after `case` (up to `in`); in a pattern (up to its `)`). */
  let cases = 0;
  let caseHead = false;
  let pattern = false;
  /** A here-document Prism didn't see: its delimiter (the rest is plain up to it). */
  let heredoc: string | undefined;
  let prev: Unit | undefined;
  /** A `$(` Prism didn't make a `variable` (its `)` is no bracket's partner). */
  let opened = false;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const gap = gaps[i] === 1;

    if (heredoc !== undefined) {
      // the delimiter alone on its line ends it
      if (u.nl && u.kind === ID && identifier(u, host) === heredoc) {
        const next = units[i + 1];
        if (next === undefined || next.nl) heredoc = undefined;
      }
      prev = u;
      continue;
    }

    if (
      u.nl &&
      !(
        prev !== undefined &&
        prev.kind === TOKEN &&
        prev.type === "punctuation" &&
        prev.text === "\\"
      )
    ) {
      // a new line: a new command (a pattern goes on)
      words = false;
      value = false;
      named = false;
      if (!pattern) expect = true;
    }

    if (value) {
      if (gap || endsWord(u, host)) value = false;
      else {
        // (a glued part of the value; an array `X=(…)` to its end)
        if (u.kind === TOKEN && u.type === "punctuation" && u.text === "(") {
          const p = partner[i]!;
          if (p <= i || units[p]!.text !== ")") return;
          i = p;
        }
        prev = units[i];
        continue;
      }
    }

    if (u.kind === ID) {
      if (pattern || words || caseHead) {
        // (a pattern, a `for`'s words)
      } else if (expect) {
        expect = false;
        const left = gap || prev === undefined || prev.kind === TOKEN;
        const name = identifier(u, host);
        const next = units[i + 1];
        if (named) {
          // `function f (`, `function f` on its own: a function Prism's `{` rule misses
          if (left && (wholeEnd(units, i, host) || isOpen(next))) u.cls = "function";
          named = false;
          expect = true;
        } else if (left && isCommand(name)) {
          if (isOpen(next) && partner[i + 1] === i + 2) {
            // `f() (…)`: a function's definition
            u.cls = "function";
            i += 2;
            expect = true;
            prev = units[i];
            continue;
          }
          if (wholeEnd(units, i, host)) u.cls = "function";
        }
      } else if (
        gap &&
        (host[u.at] as string).charCodeAt(u.offset) === 0x2d &&
        isOption(identifier(u, host))
      ) {
        // an argument: an option Prism misses
        const next = units[i + 1];
        if (
          wholeEnd(units, i, host) ||
          (next !== undefined &&
            next.kind === TOKEN &&
            next.type === "operator" &&
            textOf(next, host) === "=")
        )
          u.cls = "parameter";
      }
      prev = u;
      continue;
    }

    if (u.kind === OTHER) {
      const t = u.text;
      // a quote or a backtick Prism didn't pair: it lost track of what is code
      if ((t === "`" || t === '"' || t === "'") && !isBackslash(prev)) return;
      // a prompt (`$ cmd`, in a note) keeps the command's place
      if (t === "$" && expect && (i === 0 || u.nl) && i + 1 < n && gaps[i + 1] === 1) {
        prev = u;
        continue;
      }
      if (!pattern) expect = false;
      prev = u;
      continue;
    }

    // a token
    const t = textOf(u, host);
    switch (u.type) {
      case "punctuation":
        if (t === ";") {
          if (cases > 0 && prev !== undefined && prev.kind === TOKEN && prev.text === ";" && !gap) {
            // `;;`: the next pattern
            pattern = true;
            expect = false;
          } else if (!pattern) expect = true;
          words = false;
          caseHead = false;
        } else if (t === "(") {
          if (pattern) break;
          const before =
            prev !== undefined && prev.kind === TOKEN && prev.type === "operator" && !gap
              ? textOf(prev, host)
              : "";
          if (before === "=" || before === "+=") {
            // an array: skipped
            const p = partner[i]!;
            if (p <= i || units[p]!.text !== ")") return;
            i = p;
            expect = false;
          } else if (expect || before === "<" || before === ">") {
            // a subshell, a process substitution
            expect = true;
          } else expect = false;
        } else if (t === "$(") {
          expect = true; // (one Prism didn't make a `variable`)
          opened = true;
        } else if (t === ")") {
          if (pattern) {
            pattern = false;
            expect = true;
          } else if (partner[i]! < 0 && !opened) {
            // a `)` that closes nothing: Prism ended a `"$(…"…")"` early, and pairs the quotes
            // after it wrongly (strings' text looks like code)
            return;
          } else expect = false;
        } else if (t === "{") {
          // a group (in a command's place), or a brace expansion
        } else if (t === "[") {
          if (expect) {
            // a test: skipped
            const p = partner[i]!;
            if (p > i && units[p]!.text === "]") i = p;
          }
          expect = false;
        } else if (t === "\\") {
          const next = units[i + 1];
          if (next === undefined || !next.nl) expect = false;
        } else expect = false;
        break;
      case "operator":
        if (pattern) break;
        if (t === "&" && cases > 0 && !gap && prev !== undefined && prev.text === ";") {
          // `;&`: the next pattern
          pattern = true;
          expect = false;
        } else if (SEPARATORS.has(t)) {
          expect = true;
          words = false;
        } else if (t === "!") {
          // `! cmd`
        } else if (
          (t === "=" || t === "+=") &&
          expect &&
          !gap &&
          prev !== undefined &&
          prev.type === "assign-left"
        ) {
          value = true;
        } else if (t === "<<" || t === "<<-") {
          const next = units[i + 1];
          if (next === undefined || next.kind !== TOKEN || next.type !== "string") {
            // a here-document Prism didn't see: its delimiter (`<<\EOF`, `<<-EOF` indented)
            let k = i + 1;
            while (k < n && k < i + 4 && units[k]!.kind !== ID) k++;
            if (k >= n || units[k]!.kind !== ID) return;
            heredoc = identifier(units[k]!, host);
            i = k;
            prev = units[k];
            continue;
          }
          expect = false;
        } else expect = false;
        break;
      case "keyword":
        if (t === "in") {
          if (caseHead) {
            caseHead = false;
            pattern = true;
          }
          expect = false;
        } else if (t === "esac" && (pattern || expect)) {
          if (cases > 0) cases--;
          pattern = false;
          expect = false;
        } else if (pattern) {
          // (a pattern's word)
        } else if (!expect) {
          // (an argument)
        } else if (OPENERS.has(t)) {
          words = false;
        } else if (t === "for" || t === "select") {
          words = true;
          expect = false;
        } else if (t === "case") {
          cases++;
          caseHead = true;
          expect = false;
        } else if (t === "function") {
          named = true;
        } else expect = false;
        break;
      case "function-name": {
        // `f() {`, `function f {`: the body's `{` is next
        const next = units[i + 1];
        const close = units[i + 2];
        if (
          next !== undefined &&
          next.kind === TOKEN &&
          next.text === "(" &&
          close !== undefined &&
          close.kind === TOKEN &&
          close.text === ")"
        )
          i += 2;
        named = false;
        expect = true;
        break;
      }
      case "assign-left":
        // (its `=` makes the value next, then a command may come)
        break;
      case "variable":
        // a substitution's start (its first token), or a word
        if (t === "$(" || t === "`") expect = true;
        else if (!pattern) expect = false;
        break;
      default:
        if (!pattern) expect = false;
    }
    prev = units[i];
  }
}

const isOpen = (u: Unit | undefined): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "punctuation" && u.text === "(";

/** A command's name: not an option (`-x`), not a number. */
function isCommand(name: string): boolean {
  const c = name.charCodeAt(0);
  if (c === 0x2d) return false;
  for (let k = 0; k < name.length; k++) {
    const d = name.charCodeAt(k);
    if (d < 0x30 || d > 0x39) return true;
  }
  return false;
}

const isBackslash = (u: Unit | undefined): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "punctuation" && u.text === "\\";

export const bash = refiner(LEXICON, classify);
export const shellSession = refiner(SESSION, classify);
