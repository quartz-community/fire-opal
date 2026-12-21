// Rich tokens for Ruby: what Prism's Ruby grammar leaves as plain text.
//
//   def m(a, b = 1, *r, k:, **o, &blk)   a, b, r, k, o, blk: parameter (also `def m a, b`)
//   def [](k), def []=(k, v), def x.== o  k, v, o: parameter (operator methods)
//   { |a, (b, c)| … }, do |x; y| … end    a, b, c, x, y: parameter (block parameters)
//   ->(x) { … }, -> x { … }               x: parameter
//   def m(a) a + 1 end, { |x| "#{x}" }    a, x: parameter (their uses: see "Parameter uses")
//   xs.map { _1 * 2 }                     _1: parameter (a block's numbered parameter)
//   Foo::Bar, class A < Base, rescue E    Foo, Bar, Base, E: class-name (a capitalised name is a
//                                         constant: a class or a module, nearly always)
//   obj.name, obj&.name, Foo::name        name: property-access (function if called with `(`)
//   256.times, $1.to_i                    times, to_i: property-access (Prism's number has the dot)
//   f(x), puts x, attr_reader :a, empty?  f, puts, attr_reader, empty: function (calls)
//
// Prism already has `def`'s name (`function`), `class`'s and `module`'s names, `X.new`'s class,
// all-caps constants, `@ivars` and `$globals` (`variable`), symbols (`key:` in hashes and keyword
// arguments too), strings, regexps and keywords (`require`, `include`, `raise`, `each`, `new`, …):
// those stay as they are. Code in `#{…}` interpolations is refined as code of its own. Locals and
// hash keys Prism misses stay plain.
//
// A call without parentheses (`puts x`) is a name followed on its line by an argument (a string,
// symbol, number, variable, constant or name, `$1`, a heredoc Prism misses: `<<-X, …`, or `do`);
// not after `alias`/`undef`, not on a line with a ternary `? :` or a `while`/`until`/`for` (whose
// `do` isn't a block's). A `do` is the name's only at a statement's start or after an assignment
// or `@xs <<` (`x = loop do`, `@f ||= lambda do`); after a name it is that call's (`f x do`). One pass over the
// units with a stack of brackets (parameters, block parameters, other); every lookahead is the
// next unit or two: linear.
import { isIdPart } from "../core/chars";
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
  isIdText,
  isText,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  tokenOf,
  TokenKind,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    content: TokenKind.Code,
    "string-literal": TokenKind.Holder,
    interpolation: TokenKind.Holder,
    "command-literal": TokenKind.Holder,
    "regex-literal": TokenKind.Holder,
    delimiter: TokenKind.Skip,
  },
};

const enum Role {
  Root,
  /** `def m(…)`, `->(…)`, a destructured block parameter `(a, b)` */
  Params,
  /** `|…|` after `{` or `do` (closed by the next `|`, not a bracket) */
  Block,
  /** `def m a, b` and `-> a, b {`: up to the line's end (or `{`, `do`) */
  Bare,
  /** anything else */
  Other,
}

/** Where a parameter list's names go (see "Parameter uses"). */
const enum Sink {
  /** nowhere */
  None,
  /** bound now, as parameters: a method's, a block's */
  Bind,
  /** a lambda's: bound where its body opens */
  Lambda,
  /** a block's locals after `;` (`|x; y|`): bound now, as variables */
  Local,
}

interface Frame {
  role: Role;
  close: number;
  /** Params, Block, Bare: 0 at a parameter, 1 after its name, 2 in its default. */
  state: number;
  sink: Sink;
  /** A `{`: its scope's index in `scopes` (-1: none). */
  scope: number;
}

function frame(role: Role, close: number, sink = Sink.None): Frame {
  return { role, close, state: 0, sink, scope: -1 };
}

// ---- Parameter uses
//
// A name that is a visible parameter (a method's, a block's or a lambda's) gets `parameter`, as its
// declaration does. In Ruby a name that is a local in scope is a variable, never a method call, so
// such a name is the parameter however it is used (`x -1`, `x [1]`; not `x(…)`, `x?`, `obj.x`).
// Scopes: `def`, `class` and `module` (to their `end`) see none of the names around them (gates);
// blocks (`{ … }`, `do … end`) and lambdas see them all, and their parameters hide the names they
// share (block-locals `|x; y|` as variables). An assignment never hides a visible name (`x = 1`
// assigns the parameter `x`), so only these declarations are bound. Every `end` closes the last
// construct that takes one: `def` (not an endless `def f(x) = …`, which ends with its line),
// `class`, `module`, `do` (not the `do` of a `while`, `until` or `for` on its line), `begin`,
// `case`, `for`, and `if`, `unless`, `while`, `until` where they start an expression (not as
// modifiers: `x if y`, `end while y`). Keywords after `.` are method names (`range.end`).
// Interpolations (`#{…}`, code of their own) get the parameters visible where they are.

/** The names in scope (reused: one classify at a time); a binding's owner is its gate. */
const scope = new Scope();
/** The parameters visible at an interpolation's stream, for its own classify. */
const envs = new WeakMap<TokenStream, string[]>();
/** The interpolations in a block's body (their `_1` is the block's numbered parameter). */
const inBlocks = new WeakSet<TokenStream>();
/** At most this many visible names are handed to an interpolation. */
const ENV_MAX = 64;

/** A construct that an `end` (or a `}`) closes. */
interface Construct {
  /** Where its bindings start. */
  mark: number;
  /** The gate around it (restored at its end). */
  gate: number;
  /** A `{`'s partner (closed by it, not by `end`); -1 for a keyword's. */
  close: number;
  /** An endless `def`: it ends with its line, at this bracket depth. */
  endless: boolean;
  /** The bracket stack's depth where it opened. */
  depth: number;
  /** A block's body (or a lambda's, a hash's: a `{`). */
  block: boolean;
}

/** Keywords after which `if`, `unless`, `while` and `until` start an expression (not modifiers). */
const EXPRESSION_KEYWORDS = new Set([
  "then",
  "do",
  "else",
  "elsif",
  "begin",
  "ensure",
  "and",
  "or",
  "not",
  "when",
  "in",
  "if",
  "unless",
  "while",
  "until",
  "case",
]);

/** Whether a keyword token is part of a name Prism split (`éend`: its `\b` is ASCII-only). */
function gluedToken(u: Unit, host: TokenStream): boolean {
  const before = host[u.at - 1];
  if (typeof before === "string" && before.length) {
    if (isIdPart(before.charCodeAt(before.length - 1))) return true;
  }
  const after = host[u.at + 1];
  return typeof after === "string" && after.length > 0 && isIdPart(after.charCodeAt(0));
}

/**
 * Whether the unit before `if`, `unless`, `while` or `until` (on its line) ends a value: then it is
 * a modifier (`x if y`, `return if y`, `end while y`, `f(x) if y`, `empty? if y`).
 */
function endsValue(prev: Unit, host: TokenStream): boolean {
  if (prev.kind === ID) return true;
  const t = prev.text;
  if (prev.kind === TOKEN) {
    const type = prev.type;
    if (type === "keyword") return !EXPRESSION_KEYWORDS.has(t);
    if (type === "punctuation") return t === ")" || t === "]" || t === "}";
    if (type !== "operator") return true;
  }
  // `empty? if`, `save! if`: the end of a method's name
  return (t === "?" || t === "!") && touchingBefore(prev, host);
}

/** The parameters visible now, for interpolations (undefined: not known since the last binding). */
let handed: string[] | undefined;

/**
 * Hands the parameters visible now (of gate `gate`) to the interpolations inside a token, and
 * whether they are in a block.
 */
function handOver(t: Token, gate: number, block: boolean): void {
  const content = t.content;
  if (typeof content === "string") return;
  const type = t.type;
  if (type === "content") {
    if (scope.size > 0) {
      handed ??= (scope.parameters(ENV_MAX) ?? []).filter(
        (name) => scope.get(name)!.owner === gate,
      );
      if (handed.length) envs.set(content, handed);
    }
    if (block) inBlocks.add(content);
  } else if (
    type === "interpolation" ||
    type === "string-literal" ||
    type === "command-literal" ||
    type === "regex-literal"
  ) {
    // (the holders of `LEXICON`)
    for (let k = 0; k < content.length; k++) {
      const x = content[k]!;
      if (typeof x !== "string" && typeof x.content !== "string") handOver(x, gate, block);
    }
  }
}

/** Whether `next` comes right after the identifier `u`, with no space between. */
function touching(u: Unit, next: Unit | undefined, host: TokenStream): boolean {
  return (
    next !== undefined &&
    next.kind === TOKEN &&
    next.at === u.at + 1 &&
    u.end === (host[u.at] as string).length
  );
}

/** A plain `in`: Crystal's keyword (Ruby's is Prism's keyword: never plain). */
function crystalIn(u: Unit, host: TokenStream): boolean {
  if (u.end - u.offset !== 2) return false;
  const s = host[u.at] as string;
  return s.charCodeAt(u.offset) === 0x69 && s.charCodeAt(u.offset + 1) === 0x6e;
}

/** Keywords a call without parentheses can take as its first argument. */
const ARGUMENT_KEYWORDS = new Set(["nil", "self", "not", "defined", "super", "do"]);

/** Whether a unit can start a call's first argument, as in `puts x` (after a space). */
function argument(u: Unit | undefined, host: TokenStream): boolean {
  if (u === undefined || u.nl) return false;
  if (u.kind === ID) return !glued(u, host) && !crystalIn(u, host);
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  return (
    t === "string-literal" ||
    t === "symbol" ||
    t === "number" ||
    t === "variable" ||
    t === "constant" ||
    t === "builtin" ||
    t === "boolean" ||
    t === "class-name" ||
    t === "command-literal" ||
    (t === "keyword" && ARGUMENT_KEYWORDS.has(u.text))
  );
}

/** A number Prism ended with the range's first dot: `0..n` is `0.`, `.`, `n`. */
function range(u: Unit | undefined): boolean {
  return u !== undefined && u.type === "number" && u.text.endsWith(".");
}

/** A method's name after a number Prism ended with its dot: `256.times`, `$1.to_i`. */
function afterNumber(u: Unit, prev: Unit | undefined): boolean {
  return (
    prev !== undefined &&
    prev.type === "number" &&
    prev.text.endsWith(".") &&
    prev.at === u.at - 1 &&
    (u.kind !== ID || u.offset === 0)
  );
}

/**
 * Whether a call without parentheses takes the unit at `k` as its first argument: one `argument`
 * starts, a global variable Prism leaves plain (`$1`, `$!`, `$~`), or a heredoc Prism misses (its
 * name not ending its line: `class_eval <<-RUBY, __FILE__`, `<<~EOS.strip`).
 */
function argumentAt(units: Unit[], k: number, host: TokenStream): boolean {
  const u = units[k];
  if (argument(u, host)) return true;
  if (u === undefined || u.nl) return false;
  const next = units[k + 1];
  if (u.kind === OTHER) {
    // (`$` and the token after it: plain text ending with the `$`, then that token)
    if (u.text !== "$" || next === undefined || next.kind !== TOKEN || next.nl) return false;
    const before = host[next.at - 1];
    return typeof before === "string" && before.endsWith("$");
  }
  if (u.kind !== TOKEN || u.text !== "<<" || !touchingAfter(u, next)) return false;
  // `<<-NAME`, `<<~NAME`, `<<-'NAME'` (not `<<NAME`: `buf <<FOO` may append to a local)
  if (!isText(next, "-") && !isText(next, "~")) return false;
  const name = units[k + 2];
  return (
    touchingAfter(next!, name) &&
    (name!.kind === ID ||
      name!.type === "constant" ||
      name!.type === "class-name" ||
      name!.type === "string-literal")
  );
}

/** Whether `next` starts right where the token `u` ends. */
function touchingAfter(u: Unit, next: Unit | undefined): boolean {
  return (
    next !== undefined &&
    !next.nl &&
    next.at === u.at + 1 &&
    (next.kind !== ID || next.offset === 0)
  );
}

/** `_1` to `_9`: a block's numbered parameters (Ruby 2.7; reserved since Ruby 3.0). */
function numbered(u: Unit, host: TokenStream): boolean {
  if (u.end - u.offset !== 2) return false;
  const s = host[u.at] as string;
  const d = s.charCodeAt(u.offset + 1);
  return s.charCodeAt(u.offset) === 0x5f && d >= 0x31 && d <= 0x39;
}

/** Comparisons: operators ending with `=` that don't assign. */
const COMPARISONS = new Set(["==", "!=", "<=", ">=", "==="]);

/** An assignment: `=`, `||=`, `+=`, `<<=`, … */
function assigns(u: Unit | undefined): boolean {
  if (u === undefined || u.kind === ID) return false;
  const t = u.text;
  return t === "=" || (u.type === "operator" && t.endsWith("=") && !COMPARISONS.has(t));
}

/**
 * `<value> << name` at a statement's start (`@filters << lambda do`): no call without parentheses
 * before the name, whose `do` would be that call's.
 */
function appends(units: Unit[], i: number): boolean {
  const op = units[i - 1]!;
  const value = units[i - 2];
  if (!isText(op, "<<") || op.nl || value === undefined) return false;
  if (value.kind !== ID && value.type !== "variable") return false;
  const before = units[i - 3];
  return value.nl || before === undefined || isText(before, ";");
}

/** A capitalised ASCII name: a constant (a class or a module). */
function capitalised(u: Unit, host: TokenStream): boolean {
  const c = (host[u.at] as string).charCodeAt(u.offset);
  return c >= 0x41 && c <= 0x5a;
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [frame(Role.Root, -1)];
  let prev: Unit | undefined;
  /** After `def`: its name, up to its parameters. */
  let header = false;
  /** After `->`: up to its parameters. */
  let arrow = false;
  /** On this line: no calls without parentheses (`alias`, a ternary, `while … do`). */
  let noCommand = false;
  /** On this line: a `while`, `until` or `for`, whose `do` isn't a block's. */
  let loop = false;

  // scopes (see "Parameter uses")
  scope.clear();
  handed = undefined;
  const scopes: Construct[] = [];
  let gates = 0;
  /** The gate whose code this is (0: the top level, or the code around an interpolation). */
  let gate = 0;
  const env = envs.get(host);
  if (env !== undefined) for (const name of env) scope.bind(name, true, 0);
  /** A `def` whose header goes on: its construct (an `=` after it makes it endless). */
  let def: Construct | undefined;
  /** A `while`, `until` or `for` on this line, whose `do` is its own. */
  let loopDo = false;
  /** A lambda's parameters, waiting for its body (at this bracket depth). */
  let lambda: string[] | undefined;
  let lambdaDepth = 0;
  /** On this line: `alias`, `undef` (their names are methods'). */
  let aliasing = false;

  /** How many of `scopes` an `end` closes (not `{`s). */
  let keywords = 0;
  /** How many of `scopes` are blocks' bodies (where `_1` is a numbered parameter). */
  let blocks = inBlocks.has(host) ? 1 : 0;
  const open = (close: number, isGate: boolean, block = false): Construct => {
    const c: Construct = {
      mark: scope.mark,
      gate,
      close,
      endless: false,
      depth: stack.length,
      block,
    };
    scopes.push(c);
    if (close < 0) keywords++;
    if (block) blocks++;
    if (isGate) {
      gate = ++gates;
      handed = undefined;
    }
    return c;
  };
  /** Closes the constructs from index `k` on. */
  const closeFrom = (k: number): void => {
    if (k >= scopes.length) return;
    const c = scopes[k]!;
    scope.unwind(c.mark);
    gate = c.gate;
    handed = undefined;
    for (let j = k; j < scopes.length; j++) {
      const d = scopes[j]!;
      if (d.close < 0) keywords--;
      if (d.block) blocks--;
      if (d === def) def = undefined;
    }
    scopes.length = k;
  };
  /** A block's or a lambda's body opens: its scope, and a lambda's parameters in it. */
  const body = (close: number): void => {
    open(close, false, true);
    if (lambda !== undefined && stack.length - (close >= 0 ? 1 : 0) === lambdaDepth) {
      for (const name of lambda) scope.bind(name, true, gate);
      handed = undefined;
    }
    lambda = undefined;
  };
  const declare = (f: Frame, name: string): void => {
    if (name === "_") return;
    handed = undefined;
    if (f.sink === Sink.Bind) scope.bind(name, true, gate);
    else if (f.sink === Sink.Local) scope.bind(name, false, gate);
    else if (f.sink === Sink.Lambda) lambda?.push(name);
  };

  /**
   * After a method's name (or a piece of it), `next` is the unit after it (`adjacent`: with no
   * space between). Its parameters follow in `(…)` or bare, up to the line's end: whether the
   * header goes on (to a `(`, or the rest of the name: `?`, `!`, a setter's `=`).
   */
  const afterName = (next: Unit | undefined, adjacent: boolean): boolean => {
    if (next === undefined || next.nl) return false;
    if (isPunct(next, "(")) return true;
    // (`def x.==`: a singleton method's receiver, then its name)
    if (
      adjacent &&
      (isText(next, "?") || isText(next, "!") || isText(next, "=") || isText(next, "."))
    )
      return true;
    if (next.kind === ID || isText(next, "*") || isText(next, "**") || isText(next, "&"))
      stack.push(frame(Role.Bare, -1, def !== undefined ? Sink.Bind : Sink.None));
    return false;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    let f = stack[stack.length - 1]!;
    const next = units[i + 1];
    if (u.nl) {
      noCommand = false;
      loop = false;
      header = false;
      arrow = false;
      loopDo = false;
      aliasing = false;
      // `def m a, b` ends with its line, block parameters too (unless a `,` goes on)
      while (
        (f.role === Role.Bare || f.role === Role.Block) &&
        !isText(prev, ",") &&
        stack.length > 1
      ) {
        stack.pop();
        f = stack[stack.length - 1]!;
      }
      if (def !== undefined && stack.length <= def.depth) def = undefined;
      if (lambda !== undefined && stack.length <= lambdaDepth) lambda = undefined;
      // an endless `def`'s body ends with its line (unless its `=` ends the line)
      const top = scopes[scopes.length - 1];
      if (top?.endless && stack.length <= top.depth && !isText(prev, "="))
        closeFrom(scopes.length - 1);
    }
    const params = f.role === Role.Params || f.role === Role.Block || f.role === Role.Bare;

    if (u.kind === ID) {
      let cls: string | undefined;
      const call = isPunct(next, "(") && !next!.nl;
      if (crystalIn(u, host)) {
        // Crystal's `in` (no keyword in Prism's grammar): `{% for x in xs %}`, `case x in`
      } else if (header) {
        // a name Prism's `\w` misses (beyond ASCII): `def é(`
        cls = "function";
        header = afterName(next, touching(u, next, host));
      } else if (params && f.state === 0) {
        cls = "parameter";
        f.state = 1;
        if (f.sink !== Sink.None && !glued(u, host)) declare(f, identifier(u, host));
      } else if (
        (isText(prev, ".") && !range(units[i - 2])) ||
        isText(prev, "&.") ||
        prev?.type === "double-colon" ||
        afterNumber(u, prev)
      ) {
        cls = capitalised(u, host) && !call ? "class-name" : call ? "function" : "property-access";
      } else if (capitalised(u, host)) {
        cls = call && touching(u, next, host) ? "function" : "class-name";
      } else if (blocks > 0 && !call && numbered(u, host)) {
        // a block's numbered parameter: `xs.map { _1 * 2 }` (no other name can be `_1`)
        cls = "parameter";
      } else if (
        scope.size > 0 &&
        !aliasing &&
        // (`x(1)`, `x (1)`, `x { … }`, `x y`, `x "s"`, `x do … end` call a method even where `x`
        // is a local; `x :a` is no call, `while x do` no block)
        !call &&
        !(isPunct(next, "{") && !next!.nl) &&
        !(
          !touching(u, next, host) &&
          // (not `argumentAt`: `x <<-Y` shifts a local, `x $1` is no Ruby)
          argument(next, host) &&
          next!.type !== "symbol" &&
          !(
            isKeyword(next, "do") &&
            // `Dir.chdir path do`, `f x do`: the block is the call's before it, `x` its argument
            (loop || (prev?.kind === ID && !u.nl && !glued(prev, host)))
          )
        ) &&
        !((isText(next, "?") || isText(next, "!")) && touching(u, next, host)) &&
        visible(u)
      ) {
        // a local in scope is a variable, not a call (`x -1`, `x [1]`, `x *y`)
        cls = "parameter";
      } else if (
        call ||
        // a block binds to the name before it: `select { |x| … }`, `f x { … }` calls `x`
        (isPunct(next, "{") && !next!.nl) ||
        (!noCommand &&
          (((isText(next, "?") || isText(next, "!")) && touching(u, next, host)) ||
            (!touching(u, next, host) &&
              argumentAt(units, i + 1, host) &&
              // `f x do`: the block is `f`'s; `loop do`, `x = loop do`, `@x ||= lambda do`,
              // `@xs << lambda do`: the name's
              (!isKeyword(next, "do") ||
                (!loop &&
                  (prev === undefined ||
                    u.nl ||
                    isText(prev, ";") ||
                    assigns(prev) ||
                    appends(units, i)))))))
      ) {
        cls = "function";
      }
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      prev = u;
      continue;
    }

    const t = u.text;
    if (u.kind === TOKEN && u.type === "punctuation") {
      if (t === "[" && header && partner[i] === i + 1) {
        // `def [](k)`, `def []=(k, v)`, `def self.[](k)`: the index operators' names
        i++;
        prev = units[i];
        header = afterName(units[i + 1], units[i + 1]?.at === units[i]!.at + 1);
        continue;
      }
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        let role = Role.Other;
        let sink = Sink.None;
        if (t === "(" && (header || arrow || (params && f.state === 0)) && close >= 0) {
          role = Role.Params;
          // a method's, a lambda's, or a destructured parameter's (as the list around it)
          sink = header
            ? def !== undefined
              ? Sink.Bind
              : Sink.None
            : arrow
              ? Sink.Lambda
              : f.sink;
        }
        if (t === "{" && f.role === Role.Bare && arrow) {
          stack.pop();
          f = stack[stack.length - 1]!;
        }
        const fr = frame(role, close, sink);
        stack.push(fr);
        if (t === "{" && close >= 0) {
          // a block's (or a hash's) scope, to its `}`
          fr.scope = scopes.length;
          body(close);
        }
        if (t === "{" && isText(next, "|")) {
          stack.push(frame(Role.Block, -1, close >= 0 ? Sink.Bind : Sink.None));
          i++;
          prev = next;
          header = arrow = false;
          continue;
        }
        if (params && t === "(") f.state = 1;
        header = arrow = false;
      } else if (t === ")" || t === "]" || t === "}") {
        if (partner[i]! >= 0)
          while (stack.length > 1) {
            const popped = stack.pop()!;
            if (popped.close === i) {
              const k = popped.scope;
              if (k >= 0 && k < scopes.length && scopes[k]!.close === i) closeFrom(k);
              break;
            }
          }
        header = arrow = false;
      } else if (t === "," && params) {
        f.state = 0;
      } else if (t === ";") {
        if (f.role === Role.Block) {
          f.state = 0;
          if (f.sink === Sink.Bind) f.sink = Sink.Local;
        } else {
          while (stack[stack.length - 1]!.role === Role.Bare && stack.length > 1) stack.pop();
          noCommand = loop = loopDo = aliasing = false;
          if (def !== undefined && stack.length <= def.depth) def = undefined;
          const top = scopes[scopes.length - 1];
          if (top?.endless && stack.length <= top.depth) closeFrom(scopes.length - 1);
        }
        header = arrow = false;
      } else if (t !== "." || !header) header = false;
    } else if (u.kind === TOKEN && u.type === "method-definition") {
      header = afterName(next, next?.at === u.at + 1);
    } else if (isKeyword(u)) {
      // (a keyword after `.` is a method's name: `range.end`, `self.class`)
      const method =
        isText(prev, ".") ||
        afterNumber(u, prev) ||
        isText(prev, "&.") ||
        prev?.type === "double-colon" ||
        isKeyword(prev, "def") ||
        gluedToken(u, host);
      if (t === "def") {
        header = true;
        if (!method) def = open(-1, true);
      } else {
        header = false;
        if (t === "alias" || t === "undef") noCommand = aliasing = true;
        else if (t === "while" || t === "until" || t === "for") loop = true;
        else if (t === "do" && f.role === Role.Bare) {
          stack.pop();
          f = stack[stack.length - 1]!;
        }
        if (!method) {
          if (t === "end") {
            // the last construct an `end` closes (and the `{`s left open in it)
            if (keywords > 0) {
              let k = scopes.length - 1;
              while (scopes[k]!.close >= 0) k--;
              closeFrom(k);
            }
          } else if (t === "class" || t === "module") {
            open(-1, true);
          } else if (t === "begin" || t === "case") {
            open(-1, false);
          } else if (t === "for") {
            open(-1, false);
            loopDo = true;
          } else if (t === "if" || t === "unless" || t === "while" || t === "until") {
            if (u.nl || prev === undefined || !endsValue(prev, host)) {
              open(-1, false);
              if (t === "while" || t === "until") loopDo = true;
            }
          } else if (t === "do") {
            if (loopDo) loopDo = false;
            else {
              body(-1);
              if (isText(next, "|")) {
                stack.push(frame(Role.Block, -1, Sink.Bind));
                i++;
                prev = next;
                continue;
              }
            }
          }
        }
        if (t === "do" && isText(next, "|")) {
          stack.push(frame(Role.Block, -1, Sink.None));
          i++;
          prev = next;
          continue;
        }
      }
    } else if (isText(u, "|") && f.role === Role.Block) {
      stack.pop();
    } else if (
      (isText(u, "-") && isText(next, ">") && next!.at === u.at + 1) ||
      // (Crystal's `->` is one operator; `->obj.m(T)` and `A -> B` aren't lambdas)
      (isText(u, "->") && crystalLambda(units, partner, i, host))
    ) {
      // `->(x)`, `-> x {`
      if (isText(u, "-")) {
        i++;
        prev = next;
      } else prev = u;
      lambda = [];
      lambdaDepth = stack.length;
      const after = units[i + 1];
      if (after !== undefined && after.kind === ID && !after.nl)
        stack.push(frame(Role.Bare, -1, Sink.Lambda));
      arrow = true;
      continue;
    } else if (
      header &&
      (isText(u, "?") || isText(u, "!") || isText(u, "=")) &&
      touchingBefore(u, host)
    ) {
      // the end of a method's name: `def empty?`, `def save!(`, `def name=(v)`
      header = afterName(next, next?.at === u.at + 1);
    } else if (isText(u, "=")) {
      header = false;
      if (params && f.state === 1) f.state = 2;
      else if (def !== undefined && stack.length === def.depth) {
        // an endless method: `def f(x) = x + 1`
        def.endless = true;
        def = undefined;
      }
    } else if (u.type === "symbol" && params && f.state === 0) {
      // a keyword parameter (`k:`, Prism's symbol): its default follows
      f.state = 2;
      if (f.sink !== Sink.None && isIdText(u.text)) declare(f, u.text);
    } else if (isText(u, "?") && !touchingBefore(u, host)) {
      // a ternary: `a ? b :c` isn't `b(:c)`
      noCommand = true;
      header = false;
    } else if (!isText(u, "*") && !isText(u, "**") && !isText(u, "&")) {
      // an operator's method: `def ==(other)`, `def <=>(other)`
      header =
        isKeyword(prev, "def") || (header && isText(prev, "."))
          ? afterName(next, next?.at === u.at + 1)
          : false;
      if (params && f.state === 0 && u.kind === TOKEN) f.state = 1;
      // a string's interpolations see the parameters visible here
      if (u.kind === TOKEN && u.text === "" && (scope.size > 0 || blocks > 0))
        handOver(tokenOf(u, host), gate, blocks > 0);
    }
    prev = u;
  }

  /** Whether an identifier is a parameter visible here. */
  function visible(u: Unit): boolean {
    const b = scope.lookup(u, host);
    return b !== undefined && b.param && b.owner === gate;
  }
}
/** Whether a token comes right after something (no space before it): `empty?` vs `a ? b`. */
function touchingBefore(u: Unit, host: TokenStream): boolean {
  const before = host[u.at - 1];
  if (typeof before !== "string") return u.at > 0;
  const c = before.charCodeAt(before.length - 1);
  return !(c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d);
}

export const ruby = refiner(LEXICON, classify);

/**
 * Whether Crystal's `->` at `i` starts a proc literal: `->(x : T) {` (its `)` before `{` or `do`)
 * or `-> x {` (a lowercase name after a space); not a method's pointer (`->obj.m(T)`, `->f`) or a
 * proc type (`A -> B`, `-> Int32`).
 */
function crystalLambda(units: Unit[], partner: Int32Array, i: number, host: TokenStream): boolean {
  const n = units[i + 1];
  if (n === undefined) return false;
  if (isPunct(n, "(")) {
    const c = partner[i + 1]!;
    return c > 0 && (isPunct(units[c + 1], "{") || isKeyword(units[c + 1], "do"));
  }
  if (n.kind !== ID || n.offset === 0) return false;
  const s = host[n.at] as string;
  const before = s.charCodeAt(n.offset - 1);
  const first = s.charCodeAt(n.offset);
  return (before === 0x20 || before === 0x09) && !(first >= 0x41 && first <= 0x5a);
}

/**
 * Crystal: Prism's Crystal grammar extends Ruby's, and so does its refiner. Crystal's own tokens
 * hold code: annotations `@[Link("m")]` (their arguments) and macro expansions `{{ x }}`.
 */
export const crystal = refiner(
  {
    ascii: LEXICON.ascii,
    hash: false,
    tokens: {
      ...LEXICON.tokens,
      attribute: TokenKind.Holder,
      args: TokenKind.Code,
      expansion: TokenKind.Holder,
    },
  },
  classify,
);
