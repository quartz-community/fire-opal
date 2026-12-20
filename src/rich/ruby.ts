// Rich tokens for Ruby: what Prism's Ruby grammar leaves as plain text.
//
//   def m(a, b = 1, *r, k:, **o, &blk)   a, b, r, k, o, blk: parameter (also `def m a, b`)
//   def [](k), def []=(k, v), def x.== o  k, v, o: parameter (operator methods)
//   { |a, (b, c)| … }, do |x; y| … end    a, b, c, x, y: parameter (block parameters)
//   ->(x) { … }, -> x { … }               x: parameter
//   Foo::Bar, class A < Base, rescue E    Foo, Bar, Base, E: class-name (a capitalised name is a
//                                         constant: a class or a module, nearly always)
//   obj.name, obj&.name, Foo::name        name: property-access (function if called with `(`)
//   f(x), puts x, attr_reader :a, empty?  f, puts, attr_reader, empty: function (calls)
//
// Prism already has `def`'s name (`function`), `class`'s and `module`'s names, `X.new`'s class,
// all-caps constants, `@ivars` and `$globals` (`variable`), symbols (`key:` in hashes and keyword
// arguments too), strings, regexps and keywords (`require`, `include`, `raise`, `each`, `new`, …):
// those stay as they are. Code in `#{…}` interpolations is refined as code of its own. Locals and
// hash keys Prism misses stay plain.
//
// A call without parentheses (`puts x`) is a name followed on its line by an argument (a string,
// symbol, number, variable, constant or name, or `do`); not after `alias`/`undef`, not on a line
// with a ternary `? :` or a `while`/`until`/`for` (whose `do` isn't a block's). One pass over the
// units with a stack of brackets (parameters, block parameters, other); every lookahead is the
// next unit or two: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  isKeyword,
  isPunct,
  isText,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";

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

interface Frame {
  role: Role;
  close: number;
  /** Params, Block, Bare: 0 at a parameter, 1 after its name, 2 in its default. */
  state: number;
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

/** Keywords a call without parentheses can take as its first argument. */
const ARGUMENT_KEYWORDS = new Set(["nil", "self", "not", "defined", "super", "do"]);

/** Whether a unit can start a call's first argument, as in `puts x` (after a space). */
function argument(u: Unit | undefined, host: TokenStream): boolean {
  if (u === undefined || u.nl) return false;
  if (u.kind === ID) return !glued(u, host);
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

/** A capitalised ASCII name: a constant (a class or a module). */
function capitalised(u: Unit, host: TokenStream): boolean {
  const c = (host[u.at] as string).charCodeAt(u.offset);
  return c >= 0x41 && c <= 0x5a;
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [{ role: Role.Root, close: -1, state: 0 }];
  let prev: Unit | undefined;
  /** After `def`: its name, up to its parameters. */
  let header = false;
  /** After `->`: up to its parameters. */
  let arrow = false;
  /** On this line: no calls without parentheses (`alias`, a ternary, `while … do`). */
  let noCommand = false;
  /** On this line: a `while`, `until` or `for`, whose `do` isn't a block's. */
  let loop = false;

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
      stack.push({ role: Role.Bare, close: -1, state: 0 });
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
      // `def m a, b` ends with its line, block parameters too (unless a `,` goes on)
      while (
        (f.role === Role.Bare || f.role === Role.Block) &&
        !isText(prev, ",") &&
        stack.length > 1
      ) {
        stack.pop();
        f = stack[stack.length - 1]!;
      }
    }
    const params = f.role === Role.Params || f.role === Role.Block || f.role === Role.Bare;

    if (u.kind === ID) {
      let cls: string | undefined;
      const call = isPunct(next, "(") && !next!.nl;
      if (header) {
        // a name Prism's `\w` misses (beyond ASCII): `def é(`
        cls = "function";
        header = afterName(next, touching(u, next, host));
      } else if (params && f.state === 0) {
        cls = "parameter";
        f.state = 1;
      } else if (
        (isText(prev, ".") && !range(units[i - 2])) ||
        isText(prev, "&.") ||
        prev?.type === "double-colon"
      ) {
        cls = capitalised(u, host) && !call ? "class-name" : call ? "function" : "property-access";
      } else if (capitalised(u, host)) {
        cls = call && touching(u, next, host) ? "function" : "class-name";
      } else if (
        call ||
        // a block binds to the name before it: `select { |x| … }`, `f x { … }` calls `x`
        (isPunct(next, "{") && !next!.nl) ||
        (!noCommand &&
          (((isText(next, "?") || isText(next, "!")) && touching(u, next, host)) ||
            (!touching(u, next, host) &&
              argument(next, host) &&
              // `f x do`: the block is `f`'s; `loop do`, `x = loop do`: the name's
              (!isKeyword(next, "do") ||
                (!loop &&
                  (prev === undefined || u.nl || isText(prev, "=") || isText(prev, ";")))))))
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
        if (t === "(" && (header || arrow || (params && f.state === 0)) && close >= 0)
          role = Role.Params;
        if (t === "{" && f.role === Role.Bare && arrow) {
          stack.pop();
          f = stack[stack.length - 1]!;
        }
        stack.push({ role, close, state: 0 });
        if (t === "{" && isText(next, "|")) {
          stack.push({ role: Role.Block, close: -1, state: 0 });
          i++;
          prev = next;
          header = arrow = false;
          continue;
        }
        if (params && t === "(") f.state = 1;
        header = arrow = false;
      } else if (t === ")" || t === "]" || t === "}") {
        if (partner[i]! >= 0) while (stack.length > 1) if (stack.pop()!.close === i) break;
        header = arrow = false;
      } else if (t === "," && params) {
        f.state = 0;
      } else if (t === ";") {
        if (f.role === Role.Block) f.state = 0;
        else {
          while (stack[stack.length - 1]!.role === Role.Bare && stack.length > 1) stack.pop();
          noCommand = loop = false;
        }
        header = arrow = false;
      } else if (t !== "." || !header) header = false;
    } else if (u.kind === TOKEN && u.type === "method-definition") {
      header = afterName(next, next?.at === u.at + 1);
    } else if (isKeyword(u)) {
      if (t === "def") header = true;
      else {
        header = false;
        if (t === "alias" || t === "undef") noCommand = true;
        else if (t === "while" || t === "until" || t === "for") loop = true;
        else if (t === "do" && f.role === Role.Bare) stack.pop();
        if (t === "do" && isText(next, "|")) {
          stack.push({ role: Role.Block, close: -1, state: 0 });
          i++;
          prev = next;
          continue;
        }
      }
    } else if (isText(u, "|") && f.role === Role.Block) {
      stack.pop();
    } else if (isText(u, "-") && isText(next, ">") && next!.at === u.at + 1) {
      // `->(x)`, `-> x {`
      i++;
      prev = next;
      const after = units[i + 1];
      if (after !== undefined && after.kind === ID && !after.nl)
        stack.push({ role: Role.Bare, close: -1, state: 0 });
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
    } else if (u.type === "symbol" && params && f.state === 0) {
      // a keyword parameter (`k:`, Prism's symbol): its default follows
      f.state = 2;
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
    }
    prev = u;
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
