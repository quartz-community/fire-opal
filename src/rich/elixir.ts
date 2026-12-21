// Rich tokens for Elixir: what Prism's Elixir grammar leaves as plain text (it colours modules,
// calls with parentheses, atoms, keys, attributes, strings and keywords, but no variables).
//
//   cart.total, user.name            total, name: property-access (a map's or a struct's field)
//   IO.puts "x", Mix.env             puts, env: function (a module's function, without `(`)
//   def add(cart, item, qty \\ 1)    cart, item, qty: parameter (the head's patterns' names)
//   fn x, acc -> x + acc end         x, acc: parameter (each clause's head)
//   def f(x), do: x * 2              x: parameter (a parameter's use: see "Parameter uses")
//
// Pins (`^x`), defaults' values (`\\ 1`), types in binaries (`x::binary`), guards (`when …`),
// variables, and local calls without parentheses (`foo x`: a variable or a call) stay plain.
//
// One pass over the units with a stack of brackets and a stack of blocks (`do`/`fn` … `end`). A
// clause's head (`pattern ->`) and a match's left side (`pattern = …`) are known only at their
// operator: the names since the clause's or statement's start are kept (each once) and classed
// then. Every other lookahead is the next unit: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isPunct,
  isKeyword,
  isText,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

/** `[A-Za-z_]` start a name, digits, `?` and `!` continue it (`valid?`, `save!`). */
const ASCII = asciiIdentifiers();
ASCII[0x3f] = 2;
ASCII[0x21] = 2;

const LEXICON: Lexicon = {
  ascii: ASCII,
  hash: false,
  tokens: {
    comment: TokenKind.LineSpace,
    string: TokenKind.Holder,
    interpolation: TokenKind.Code,
    delimiter: TokenKind.Skip,
  },
};

const DEFS = new Set([
  "def",
  "defp",
  "defmacro",
  "defmacrop",
  "defguard",
  "defguardp",
  "defn",
  "defnp",
]);

const enum Role {
  Root,
  /** `def f(…)`: the head's patterns */
  Params,
  Other,
}

interface Frame {
  role: Role;
  close: number;
}

const enum Block {
  /** `do … end` */
  Do,
  /** `fn … end`: its clauses' heads are parameters */
  Fn,
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: in its `def`'s
// body (`do … end`, or `do: …` to its line's end) and in the `fn`s there, and an `fn` clause's in
// its clause (to the next clause's head or the `fn`'s `end`). A name that a pattern binds again
// hides the parameter to the end of the `def` (or `fn`) it is in: a match's left side (`x = …`,
// `{a, x} = …`; the names on the right are seen before it, so they stay plain too), a `<-`'s, a
// `case`'s, `receive`'s, `with`'s, … clause's head. Where a pattern is unsure, a name is left plain.

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

/** A `def`'s body or an `fn`: where its bindings start, and the blocks open around it. */
interface Fun {
  mark: number;
  /** The blocks' depth at its start (`do`'s or `fn`'s block included). */
  blocks: number;
  /** `do: …`: ends at its line's end (the brackets open at its start). */
  inline: boolean;
  depth: number;
  fn: boolean;
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [{ role: Role.Root, close: -1 }];
  const blocks: Block[] = [];
  const funs: Fun[] = [];
  scope.clear();
  /** Names since the clause's or statement's start (unit indices), with their bracket depth. */
  const pending: number[] = [];
  const depths: number[] = [];
  /** Names in the clause's guard (`when …`). */
  const guards: number[] = [];
  /** Names a match binds again, hidden at its statement's end, and their functions' depth. */
  const later: number[] = [];
  const laterFuns: number[] = [];
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** `def name`: the head's `(` opens its parameters; then the body (`do`, `do:`) is the def's. */
  let def = 0;
  /** A def's head's bindings (from `def` to its body). */
  let defMark = -1;
  /** After `\\` (a default's value) or `::` (a binary's type): to the next `,` of the head. */
  let skipDefault = false;
  let spec = false;
  /** After `when` (a guard): the names aren't the head's. */
  let guard = false;

  const endFun = (): void => {
    scope.unwind(funs.pop()!.mark);
    // (a match in the function that ended: its names went with it)
    while (later.length > 0 && laterFuns[laterFuns.length - 1]! > funs.length) {
      later.pop();
      laterFuns.pop();
    }
  };
  /** The names of the matches of the current function's statement: hidden now. */
  const hideLater = (): void => {
    while (later.length > 0 && laterFuns[laterFuns.length - 1]! === funs.length) {
      hide(units[later.pop()!]!);
      laterFuns.pop();
    }
  };
  /** Hides a name's parameter: a pattern binds it again. */
  const hide = (u: Unit): void => {
    if (u.cls === "parameter") u.cls = undefined;
    const name = identifier(u, host);
    const b = scope.get(name);
    if (b !== undefined && b.param) scope.bind(name, false, 0);
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;

    if (later.length > 0 && (u.nl || isKeyword(u, "do") || isKeyword(u, "end")) && !continues(prev))
      hideLater();
    if (u.nl || (u.kind === OTHER && u.text === ";")) {
      // a line starts a statement (or a clause's head); `do: …` ends, and a head without a body
      pending.length = 0;
      depths.length = 0;
      guards.length = 0;
      guard = false;
      spec = false;
      if (
        def > 0 &&
        stack.length === 1 &&
        !continues(prev) &&
        !isKeyword(u, "when") &&
        !isKeyword(u, "do")
      ) {
        scope.unwind(defMark);
        def = 0;
      }
      while (funs.length > 0) {
        const fun = funs[funs.length - 1]!;
        if (!fun.inline || stack.length > fun.depth || continues(prev)) break;
        endFun();
      }
    }

    if (u.kind === ID) {
      let cls: string | undefined;
      if (glued(u, host) || isText(prev, "&") || isPunct(prev, "%") || dunder(u, host)) {
        // a piece of a name, a struct's name (`%__MODULE__{}`), `__MODULE__`
      } else if (isPunct(prev, ".")) {
        // `Mod.fun` (a call without parentheses), `map.key`
        if (prev2 !== undefined && prev2.kind === TOKEN && prev2.type === "module")
          cls = "function";
        else if (prev2 === undefined || prev2.kind !== TOKEN || prev2.type !== "number")
          cls = "property-access";
      } else if (f.role === Role.Params && !guard) {
        // a head's pattern: its names (not a pin's, a default's value, a binary's type)
        if (!isText(prev, "^") && !skipDefault && !spec && !isWord(u, host, "_")) {
          cls = "parameter";
          scope.bind(identifier(u, host), true, 0);
        }
      } else {
        if (scope.size > 0) {
          const b = scope.lookup(u, host);
          if (b !== undefined && b.param && !isText(prev, "^")) cls = "parameter";
        }
        if (!isText(prev, "^") && !spec) {
          if (guard) guards.push(i);
          else {
            pending.push(i);
            depths.push(stack.length);
          }
        }
      }
      if (cls !== undefined) u.cls = cls;
      prev2 = prev;
      prev = u;
      continue;
    }

    if (u.kind === TOKEN) {
      const t = u.text;
      if (u.type === "punctuation") {
        if (t === "(" || t === "[" || t === "{") {
          const close = partner[i]!;
          if (close >= 0) {
            let role = f.role === Role.Params ? Role.Params : Role.Other;
            if (t === "(" && def === 2 && prev !== undefined && prev.type === "function") {
              role = Role.Params;
              def = 3;
            }
            stack.push({ role, close });
          }
        } else if (t === ")" || t === "]" || t === "}") {
          if (partner[i]! >= 0 && stack.length > 1) {
            const popped = stack.pop()!;
            if (popped.role === Role.Params && stack[stack.length - 1]!.role !== Role.Params) {
              skipDefault = false;
              spec = false;
            }
            while (funs.length > 0) {
              const fun = funs[funs.length - 1]!;
              if (!fun.inline || stack.length >= fun.depth) break;
              endFun();
            }
          }
        } else if (t === ",") {
          if (f.role === Role.Params) skipDefault = false;
          spec = false;
        } else if (t === ">>") spec = false;
      } else if (u.type === "operator") {
        if (t === "\\\\" && f.role === Role.Params) skipDefault = true;
        else if (t === "::") spec = true;
        else if ((t === "=" || t === "<-") && f.role !== Role.Params) {
          // a match's (a generator's) left side binds its names again, from the statement's end
          // (the right side still sees the parameter: `state = %{state | a: 1}`)
          const d = stack.length;
          for (let k = pending.length - 1; k >= 0 && depths[k]! >= d; k--) {
            const w = units[pending[k]!]!;
            if (w.cls === "parameter") w.cls = undefined;
            later.push(pending[k]!);
            laterFuns.push(funs.length);
          }
          pending.length = 0;
          depths.length = 0;
        } else if (t === "->" && f.role !== Role.Params) {
          clause();
        }
      } else if (u.type === "keyword") {
        if (t === "fn") {
          blocks.push(Block.Fn);
          funs.push({ mark: scope.mark, blocks: blocks.length, inline: false, depth: 0, fn: true });
          pending.length = 0;
          depths.length = 0;
          guards.length = 0;
          guard = false;
        } else if (t === "do") {
          blocks.push(Block.Do);
          if (def > 0) {
            // the def's body
            funs.push({ mark: defMark, blocks: blocks.length, inline: false, depth: 0, fn: false });
            def = 0;
          }
          pending.length = 0;
          depths.length = 0;
          guards.length = 0;
          guard = false;
        } else if (t === "end") {
          if (blocks.length > 0) {
            while (funs.length > 0 && funs[funs.length - 1]!.blocks >= blocks.length) endFun();
            blocks.pop();
          }
        } else if (t === "when") {
          guard = true;
        } else if (DEFS.has(t)) {
          // a head: its scope starts here (one before it without a body ends)
          if (def > 0) scope.unwind(defMark);
          def = 1;
          defMark = scope.mark;
        }
      } else if (u.type === "function" && def === 1) {
        // (`def unquote(name)(…)`: a macro's name, no head)
        def = t === "unquote" ? 0 : 2;
      } else if (u.type === "attr-name" && t === "do:" && def > 0) {
        funs.push({
          mark: defMark,
          blocks: blocks.length,
          inline: true,
          depth: stack.length,
          fn: false,
        });
        def = 0;
      }
      if (def === 1 && u.type !== "keyword") def = 0;
    }
    prev2 = prev;
    prev = u;
  }

  /** A clause's head (`pattern ->`): an `fn`'s parameters, or a pattern binding its names. */
  function clause(): void {
    const inFn = blocks.length > 0 && blocks[blocks.length - 1] === Block.Fn;
    const d = stack.length;
    if (inFn) {
      // a new clause: the one before's parameters end
      const fun = funs[funs.length - 1];
      if (fun !== undefined && fun.fn) scope.unwind(fun.mark);
    }
    for (let k = 0; k < pending.length; k++) {
      if (depths[k]! < d) continue;
      const w = units[pending[k]!]!;
      if (inFn) {
        if (isWord(w, host, "_")) continue;
        w.cls = "parameter";
        scope.bind(identifier(w, host), true, 0);
      } else hide(w);
    }
    // the guard's names: the head's (a parameter, or a name it binds again: plain) or around it
    for (const k of guards) {
      const w = units[k]!;
      const b = scope.lookup(w, host);
      w.cls = b !== undefined && b.param ? "parameter" : undefined;
    }
    pending.length = 0;
    depths.length = 0;
    guards.length = 0;
    guard = false;
  }
}

/** Whether a unit ends a line that goes on (`a +`, `a,`, `|>` on the next line isn't seen). */
function continues(u: Unit | undefined): boolean {
  if (u === undefined || u.kind !== TOKEN) return false;
  if (u.type === "operator") return true;
  return (
    u.type === "punctuation" &&
    (u.text === "," || u.text === "(" || u.text === "[" || u.text === "{")
  );
}

/** `__MODULE__`, `__ENV__`: special forms, no variables. */
function dunder(u: Unit, host: TokenStream): boolean {
  const s = host[u.at] as string;
  return (
    u.end - u.offset > 4 &&
    s.charCodeAt(u.offset) === 0x5f &&
    s.charCodeAt(u.offset + 1) === 0x5f &&
    s.charCodeAt(u.end - 1) === 0x5f &&
    s.charCodeAt(u.end - 2) === 0x5f
  );
}

/** Whether an identifier unit is this word. */
function isWord(u: Unit, host: TokenStream, word: string): boolean {
  return u.end - u.offset === word.length && (host[u.at] as string).startsWith(word, u.offset);
}

export const elixir = refiner(LEXICON, classify);
