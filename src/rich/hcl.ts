// Rich tokens for HCL (Terraform): what Prism's HCL grammar leaves as plain text.
//
//   var.x.y, module.m.out, a[0].b    x, y, out, b: property-access (attribute accesses)
//   merge(a, b), "${lower(x)}"       merge: function (a call; Prism has those in `${…}`)
//   [for k, v in m : v.id if k]      k, v: parameter (a for expression's variables and their uses)
//   { a: 1 }                         a: property (an object's key with `:`)
//   type = list(string)              string: class-name (a type keyword in a `type = …`)
//
// Prism already has block types and labels (`resource "aws_x"`), attributes' and objects' keys
// before `=` (`property`), strings, numbers and, in `${…}`, `var.x` and calls: those stay as they
// are. The names before an access (`var`, `local`, `each`, other variables), unquoted block labels
// and the keywords Prism leaves plain (`for`, `in`, `if`) stay plain.
//
// One pass over the units with a stack of brackets (Prism pairs `[`, `{`; `(` only in `${…}`):
// each knows whether it is an object and where its for expression is. Every lookahead is the
// next unit: linear.
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isText,
  isWord,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

/** `[A-Za-z_][A-Za-z0-9_-]*`: HCL's identifiers take `-`, which no token here splits. */
const ASCII = asciiIdentifiers();
ASCII[0x2d] = 2;

const LEXICON: Lexicon = {
  ascii: ASCII,
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    // a string's interpolations (`"${x}"`) are code of their own
    string: TokenKind.Holder,
    interpolation: TokenKind.Code,
  },
};

const enum For {
  None,
  /** `[for k, v` up to `in`: the variables. */
  Names,
  /** `in m` up to its `:`: the collection (the variables aren't visible yet). */
  Collection,
  /** After the `:`: the variables are visible. */
  Body,
}

interface Frame {
  close: number;
  /** An object's `{` (not a block's body, not an interpolation's). */
  object: boolean;
  /** At an object's element's start (after `{`, `,` or a line break). */
  start: boolean;
  for: For;
  /** For: the variables' names; the `?`s in the collection still waiting for their `:`. */
  names: string[] | undefined;
  ternaries: number;
  /** Where its bindings start (-1: none). */
  mark: number;
}

/** Terraform's type keywords, in a `type = …` attribute. */
const TYPES = new Set(["bool", "string", "number", "any"]);

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();
/** The variables visible at an interpolation's stream, for its own classify. */
const envs = new WeakMap<TokenStream, string[]>();
/** At most this many visible names are handed to an interpolation. */
const ENV_MAX = 64;

/** Hands the variables visible now to the interpolations of a string token. */
function handOver(t: Token): void {
  const content = t.content;
  if (typeof content === "string") return;
  let handed: string[] | undefined;
  for (let k = 0; k < content.length; k++) {
    const x = content[k]!;
    if (typeof x === "string" || x.type !== "interpolation" || typeof x.content === "string")
      continue;
    handed ??= scope.parameters(ENV_MAX) ?? [];
    if (handed.length) envs.set(x.content, handed);
  }
}

/** Whether a unit ends a value: a line break after it starts an object's next element. */
function endsValue(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return u.text === ")";
  const t = u.type;
  if (t === "punctuation") return u.text === "]" || u.text === "}" || u.text === ")";
  return t === "string" || t === "number" || t === "boolean" || t === "heredoc";
}

/** A `{` after these opens an object (else a block's body or an interpolation's code). */
function opensObject(prev: Unit | undefined): boolean {
  if (prev === undefined || prev.kind === ID) return false;
  const t = prev.text;
  return t === "=" || t === "(" || t === "[" || t === "," || t === ":" || t === "?" || t === ">";
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  scope.clear();
  const env = envs.get(host);
  if (env !== undefined) for (const name of env) scope.bind(name, true, 0);
  const frame = (close: number, object: boolean): Frame => ({
    close,
    object,
    start: object,
    for: For.None,
    names: undefined,
    ternaries: 0,
    mark: -1,
  });
  const stack: Frame[] = [frame(-1, false)];
  /** In a `type = …` attribute's value: from this depth (0: none). */
  let typeDepth = 0;
  let prev: Unit | undefined;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    // an object's element starts after a line break that follows a value
    if (u.nl && f.object && endsValue(prev)) f.start = true;
    const start = f.start;
    f.start = false;
    if (u.nl && typeDepth > 0 && stack.length <= typeDepth) typeDepth = 0;

    if (u.kind === ID) {
      let cls: string | undefined;
      if (f.for === For.Names) {
        if (isWord(u, host, "in")) f.for = For.Collection;
        else {
          cls = "parameter";
          (f.names ??= []).push(identifier(u, host));
        }
      } else if (isText(prev, ".")) cls = "property-access";
      else if (
        isWord(u, host, "for") &&
        prev !== undefined &&
        prev.kind === TOKEN &&
        partner[i - 1]! > i &&
        next !== undefined &&
        next.kind === ID
      ) {
        // `[for x in …`, `{for k, v in …`
        f.for = For.Names;
      } else if (isText(next, "(") && !next!.nl) {
        if (!isWord(u, host, "if") && !isWord(u, host, "in") && !isWord(u, host, "for")) {
          cls = "function";
          // a provider's function: `provider::assert::ipv6(…)`, every piece of its name
          for (let j = i; j >= 3; j -= 3) {
            const a = units[j - 3]!;
            if (!isText(units[j - 1], ":") || !isText(units[j - 2], ":") || a.kind !== ID) break;
            if (!glued(a, host)) a.cls = "function";
          }
        }
      } else if (start && f.object && isText(next, ":") && !next!.nl) cls = "property";
      else {
        if (typeDepth > 0 && TYPES.has(identifier(u, host))) cls = "class-name";
        else if (scope.size > 0) {
          const b = scope.lookup(u, host);
          if (b !== undefined && b.param) cls = "parameter";
        }
      }
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      prev = u;
      continue;
    }

    const t = u.text;
    if (u.kind === TOKEN && u.type === "punctuation" && (t === "[" || t === "{" || t === "(")) {
      const close = partner[i]!;
      stack.push(frame(close, t === "{" && opensObject(prev)));
    } else if (
      u.kind === TOKEN &&
      u.type === "punctuation" &&
      (t === "]" || t === "}" || t === ")")
    ) {
      if (partner[i]! >= 0)
        while (stack.length > 1) {
          const top = stack.pop()!;
          if (top.mark >= 0) scope.unwind(top.mark);
          if (top.close === i) break;
        }
    } else if (t === ",") {
      if (f.object) f.start = true;
    } else if (t === "?") {
      if (f.for === For.Collection) f.ternaries++;
    } else if (t === ":") {
      if (f.for === For.Collection) {
        if (f.ternaries > 0) f.ternaries--;
        else {
          f.for = For.Body;
          f.mark = scope.mark;
          if (f.names !== undefined) for (const name of f.names) scope.bind(name, true, 0);
        }
      }
    } else if (u.kind === TOKEN) {
      if (u.type === "property" && t === "type" && isText(next, "=")) typeDepth = stack.length;
      // a string's interpolations see the variables visible here
      else if (u.type === "string" && t === "" && scope.size > 0) handOver(tokenOf(u, host));
    }
    prev = u;
  }
}

export const hcl = refiner(LEXICON, classify);
