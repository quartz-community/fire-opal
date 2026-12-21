// Rich tokens for Zig: what Prism's Zig grammar leaves as plain text. Prism already has keywords,
// the builtin types (`u8`, `void`: `keyword`), `@builtins`, `name(` as `function`, labels, and most
// types where Zig writes them (`x: T`, `) T {`, `const T = struct`: `class-name`).
//
//   fn f(comptime T: type, a: T) T { … }    T, a: parameter (and their uses in the body)
//   x.y, .red, error.Oops                  y, red, Oops: property-access (`x.m(` is Prism's `function`)
//   .{ .x = 1 }, T{ .x = 1 }               x: property (an initializer's key)
//   struct { x: i32, y: f32 = 0 }          x, y: property (a container's fields)
//   enum { red, green = 2 }, union(enum) { a: T, b }   red, green, a, b: property
//   const E = error{ A, B };               E: class-name (A, B stay plain)
//   if (o) |v| …, for (xs, 0..) |x, i| …, catch |err| …, => |*p| …
//                                          v, x, i, err, p: parameter (captures, as nvim has them)
//
// Zig has no shadowing (a name can't hide one in scope), so a parameter's or a capture's name is
// its use wherever it is visible but after `.` (a member) and as a field's name. A function's
// parameters are visible in its body (and in the containers and functions nested there: a
// generic's `T`); a capture in the block or expression after it (to its `;`, `,`, `else` or
// bracket's end). The object before `.` stays plain (a variable or a namespace: `std.mem`), and
// so do variables, error sets' names and a struct's tuple fields (`struct { u32, bool }`: types).
//
// One pass over the units with a stack of brackets (code, a container's body, a parameter list,
// anything else). Every lookahead is the next unit or two, or a bracket's partner; a capture's
// `|a, *b|` is read once and skipped: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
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
  // (Zig has line comments only)
  tokens: { comment: TokenKind.LineSpace },
};

const enum Role {
  /** A block, an initializer, a switch's prongs: code. */
  Code,
  /** `struct {…}`, `opaque {…}`, the file: fields (`x: T`) and declarations. */
  Struct,
  /** `union {…}`: fields (`x: T`, `x`). */
  Union,
  /** `enum {…}`: values (`x`, `x = 1`). */
  Enum,
  /** `fn f(…)`, `fn (…)`: parameters. */
  Params,
  /** Anything else: parentheses, arguments, an index, an error set. */
  Other,
}

/** A capture's scope, after its `|…|`. */
const enum Cap {
  None,
  /** Its body is next: a block, or an expression. */
  Expect,
  /** After `while (…) |x| :`: the continue expression's `(…)`, then the body. */
  Cont,
  /** An expression body: to the frame's `;`, `,`, `else` or end. */
  Expr,
}

interface Frame {
  role: Role;
  close: number;
  /** Where its bindings start: unwound at its end. */
  mark: number;
  /** A container's: the next unit starts a field or a declaration. Params: a parameter. */
  fresh: boolean;
  /** Params: a function's (`fn f(`): its names go to the parent's `sig`. */
  collect: boolean;
  /** A named function's parameters, bound at its body's `{` (while `awaitBody`). */
  sig: string[] | undefined;
  awaitBody: boolean;
  cap: Cap;
  /** Where the open captures' bindings start (-1: none). */
  capMark: number;
}

const scope = new Scope();
const frames: Frame[] = [];

function reset(f: Frame, role: Role, close: number): Frame {
  f.role = role;
  f.close = close;
  f.mark = scope.mark;
  f.fresh = true;
  f.collect = false;
  f.sig = undefined;
  f.awaitBody = false;
  f.cap = Cap.None;
  f.capMark = -1;
  return f;
}

function frameAt(depth: number): Frame {
  let f = frames[depth];
  if (f === undefined) {
    f = reset({} as Frame, Role.Other, -1);
    frames[depth] = f;
  }
  return f;
}

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/** A unit that can start a field's type after `x:` (not a label's block or loop: `x: {`, `x: for`). */
function startsType(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind !== TOKEN) return u.kind === ID;
  if (u.type === "punctuation") return u.text !== "{" && u.text !== "}" && u.text !== ":";
  if (u.type === "keyword") {
    const k = u.text;
    return k !== "while" && k !== "for" && k !== "inline" && k !== "switch";
  }
  return u.type !== "label";
}

/** The keyword a container's `{` follows: `struct {`, `union(enum) {`, `enum(u8) {` (else ""). */
function containerKeyword(units: Unit[], partner: Int32Array, i: number): string {
  let k = i - 1;
  const prev = units[k];
  if (isPunct(prev, ")")) {
    const open = partner[k]!;
    if (open < 1) return "";
    k = open - 1;
  }
  const u = units[k];
  if (u === undefined || u.kind !== TOKEN || u.type !== "keyword") return "";
  const t = u.text;
  if (t === "struct" || t === "union" || t === "enum") return t;
  if (t === "opaque" && k === i - 1) return "struct";
  return t === "error" && k === i - 1 ? "error" : "";
}

/** A capture's `|` after `if (…)`, `while (…)`, `for (…)`, `catch`, `else` or a prong's `=>`. */
function captureAt(units: Unit[], partner: Int32Array, i: number): boolean {
  const prev = units[i - 1];
  if (prev === undefined) return false;
  if (isKeyword(prev, "catch") || isKeyword(prev, "else") || isOp(prev, "=>")) return true;
  if (!isPunct(prev, ")")) return false;
  const open = partner[i - 1]!;
  if (open < 1) return false;
  const k = units[open - 1]!;
  return isKeyword(k, "if") || isKeyword(k, "while") || isKeyword(k, "for");
}

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  scope.clear();
  let depth = 0;
  reset(frameAt(0), Role.Struct, -1);

  const mark = (u: Unit, cls: string): void => {
    if (!glued(u, host)) u.cls = cls;
  };
  const push = (role: Role, i: number, mark = scope.mark): Frame => {
    const f = reset(frameAt(depth + 1), role, partner[i]!);
    f.mark = mark;
    // (an unpaired bracket opens nothing: it would never close)
    if (f.close > i) depth++;
    return f;
  };
  /** Ends the frame's expression captures. */
  const endCaptures = (f: Frame): void => {
    if (f.capMark >= 0) scope.unwind(f.capMark);
    f.capMark = -1;
    f.cap = Cap.None;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = frames[depth]!;
    const prev = units[i - 1];
    const next = units[i + 1];

    // ---- closing brackets
    if (
      u.kind === TOKEN &&
      u.type === "punctuation" &&
      (u.text === ")" || u.text === "]" || u.text === "}")
    ) {
      if (partner[i]! >= 0) {
        while (depth > 0) {
          const popped = frames[depth]!;
          depth--;
          scope.unwind(popped.mark);
          if (popped.close === i) break;
        }
        const parent = frames[depth]!;
        // a container's declaration (`fn f() {…}`) ends at its body's `}`
        if (u.text === "}" && parent.role !== Role.Code && parent.role !== Role.Other)
          parent.fresh = true;
        else if (parent.role === Role.Params) parent.fresh = false;
      }
      continue;
    }

    // ---- a capture's body
    if (f.cap === Cap.Expect || f.cap === Cap.Cont) {
      if (isPunct(u, "{") && partner[i]! > i) {
        // a block: the captures end with it
        push(Role.Code, i, f.capMark);
        f.capMark = -1;
        f.cap = Cap.None;
        continue;
      }
      if (f.cap === Cap.Expect && isPunct(u, ":")) {
        f.cap = Cap.Cont;
        continue;
      }
      if (f.cap === Cap.Cont && isPunct(u, "(") && partner[i]! > i) {
        push(Role.Other, i);
        continue;
      }
      f.cap = Cap.Expr;
    }

    if (u.kind === ID) {
      const fresh = f.fresh;
      f.fresh = false;
      if (isPunct(prev, ".")) {
        // a member, an enum literal, an error's name; `.x =` starting an initializer's element
        const before = units[i - 2];
        if ((isPunct(before, "{") || isPunct(before, ",")) && isOp(next, "=")) mark(u, "property");
        else mark(u, "property-access");
        continue;
      }
      if (fresh && f.role !== Role.Code && f.role !== Role.Other) {
        if (f.role === Role.Params) {
          if (isPunct(next, ":")) {
            mark(u, "parameter");
            const name = identifier(u, host);
            if (name !== "_") {
              scope.bind(name, true, 0);
              if (f.collect) (frames[depth - 1]!.sig ??= []).push(name);
            }
            continue;
          }
        } else if (isPunct(next, ":")) {
          // `x: T` (not a label's `x: for`, `x: {`)
          if (f.role !== Role.Enum && startsType(units[i + 2])) {
            mark(u, "property");
            continue;
          }
        } else if (
          (f.role === Role.Enum || f.role === Role.Union) &&
          (isPunct(next, ",") || isPunct(next, "}") || (f.role === Role.Enum && isOp(next, "=")))
        ) {
          mark(u, "property");
          continue;
        }
      }
      if (
        (isKeyword(prev, "const") || isKeyword(prev, "var")) &&
        isOp(next, "=") &&
        isKeyword(units[i + 2], "error") &&
        isPunct(units[i + 3], "{")
      ) {
        // `const E = error{…}`: an error set (Prism has `class-name` for a struct's, an enum's)
        mark(u, "class-name");
        continue;
      }
      // a parameter's or a capture's use (no name can hide one)
      if (scope.size > 0) {
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param) mark(u, "parameter");
      }
      continue;
    }

    // ---- everything else
    if (u.kind === TOKEN) {
      const t = u.type;
      if (t === "punctuation") {
        const c = u.text;
        if (c === "{") {
          f.fresh = false;
          if (partner[i]! < i) {
            push(Role.Other, i);
            continue;
          }
          const k = containerKeyword(units, partner, i);
          if (k === "struct") push(Role.Struct, i);
          else if (k === "union") push(Role.Union, i);
          else if (k === "enum") push(Role.Enum, i);
          else if (k === "error") push(Role.Other, i);
          else {
            const body = push(Role.Code, i);
            if (f.awaitBody) {
              // a function's body: its parameters (unwound with it)
              if (f.sig !== undefined && body.close > i)
                for (const name of f.sig) scope.bind(name, true, 0);
              f.sig = undefined;
              f.awaitBody = false;
            }
          }
          continue;
        }
        if (c === "(") {
          f.fresh = false;
          if (partner[i]! < i) continue;
          // `fn f(`, `fn (`: parameters
          if (
            isKeyword(prev, "fn") ||
            (isKeyword(units[i - 2], "fn") && prev!.type === "function")
          ) {
            const named = !isKeyword(prev, "fn");
            const params = push(Role.Params, i);
            if (named && params.close > i) {
              params.collect = true;
              f.sig = undefined;
              f.awaitBody = true;
            }
          } else push(Role.Other, i);
          continue;
        }
        if (c === "[") {
          f.fresh = false;
          if (partner[i]! > i) push(Role.Other, i);
          continue;
        }
        if (c === "," || c === ";") {
          if (f.cap === Cap.Expr) endCaptures(f);
          f.awaitBody = false;
          f.sig = undefined;
          f.fresh = true;
          continue;
        }
        f.fresh = false;
        continue;
      }
      if (t === "operator" && u.text === "|" && captureAt(units, partner, i)) {
        // `|a, *b|`: read once, skipped
        let k = i + 1;
        let ok = false;
        for (;;) {
          if (isOp(units[k], "*")) k++;
          if (units[k]?.kind !== ID) break;
          k++;
          if (isPunct(units[k], ",")) k++;
          else {
            ok = isOp(units[k], "|");
            break;
          }
        }
        if (ok) {
          const capMark = scope.mark;
          for (let j = i + 1; j < k; j++) {
            const v = units[j]!;
            if (v.kind !== ID) continue;
            mark(v, "parameter");
            const name = identifier(v, host);
            if (name !== "_") scope.bind(name, true, 0);
          }
          if (f.capMark < 0) f.capMark = capMark;
          f.cap = Cap.Expect;
          f.fresh = false;
          i = k;
          continue;
        }
      }
      if (t === "keyword") {
        const k = u.text;
        if (k === "else" && f.cap === Cap.Expr) endCaptures(f);
        // (`comptime x: T` in a container or a parameter list: the name is still at the start)
        if (k === "comptime" || k === "noalias") continue;
      }
      f.fresh = false;
      continue;
    }
    f.fresh = false;
  }
}

export const zig = refiner(LEXICON, classify);
