// Rich tokens for C-like languages (Java, C#, Kotlin; later Swift, Dart, Scala, C and C++): one
// classifier, driven by a `CLike` dialect of keyword sets and switches, for what their Prism
// grammars leave as plain text:
//
//   obj.field, obj?.field            field: property-access (as JavaScript's `.x`)
//   f (x), obj.m(x)                  f, m: function (where Prism misses one: a space, beyond ASCII)
//   void f(int a, final T b)         a, b: parameter (and a lowercase type: class-name)
//   fun f(a: Int = 1): T             a: parameter;  Int, T: class-name (`postfix` dialects)
//   (a, b) -> …,  x => …,  { a -> } a, b, x: parameter (lambdas)
//   class A { int x, y = 1; T z; }   x, y, z: property (fields; C#'s `T P { get; }` too)
//   class A { val x: T }             x: property (`postfix`: `val`/`var` in a class body)
//   enum E { A, B }                  A, B: property (as TypeScript's enum members)
//   f(name = v), @A(name = v)        name: parameter (`namedArguments`; annotations always)
//   new T { P = 1 }                  P: property (C#'s object initializers)
//   (int a, string b) t              a, b: property (C#'s tuple element names)
//   f<T>(…), x as T, fun T.f()       f: function;  T: class-name (`postfix` dialects)
//
// What Prism tokenizes stays as it is. Where a name's role is unclear (a label, a case pattern,
// a local variable, a comparison that might be a generic), it stays plain.
//
// One pass over the units with a stack of brackets, each knowing what it holds (statements, a
// class body, declared parameters, call arguments, a type, …). Every lookahead is the next unit,
// a bracket's partner or bounded (`SCAN`): linear.
import type { TokenStream } from "../core/token";
import {
  glued,
  ID,
  isKeyword,
  isPunct,
  isText,
  type Lexicon,
  refiner,
  type Refiner,
  TOKEN,
  type Unit,
} from "./engine";

/** A C-like language: its keywords, and which constructs it has. */
export interface CLike {
  lexicon: Lexicon;
  /**
   * `name: Type` (Kotlin, Swift, Scala): parameters, variables and return types are annotated,
   * and the refiner finds the types (`class-name`). Otherwise `Type name` (Java, C#, C, Dart):
   * Prism finds most types, and a name after a type is declared.
   */
  postfix: boolean;
  /** Keyword tokens that are types (`int`, `void`): a name after one is declared. */
  typeKeywords: ReadonlySet<string>;
  /** Keywords that keep a member's or parameter's start (`public`, `final`, `out`, `vararg`). */
  modifiers: ReadonlySet<string>;
  /** Keywords after which the next `{` opens a class body (`class`, `interface`, `object`). */
  classKeywords: ReadonlySet<string>;
  /** Keywords after which the next `{` opens an enum body (its members are `property`). */
  enumKeywords: ReadonlySet<string>;
  /** Keywords whose `(` right after them holds declared parameters (`catch`). */
  paramKeywords: ReadonlySet<string>;
  /** Keywords after which the first `(` holds declared parameters (`record`; `fun`, `class`). */
  headerKeywords: ReadonlySet<string>;
  /** `postfix`: of `headerKeywords`, those that declare a function (`fun`): `): T` returns T. */
  functionKeywords: ReadonlySet<string>;
  /** Keywords whose next name is a type's Prism misses (`class X`, `typealias X`). */
  typeNameKeywords: ReadonlySet<string>;
  /** `postfix`: keywords that declare a variable (`val`, `var`): a name, then `: Type`. */
  declKeywords: ReadonlySet<string>;
  /** `postfix`: keywords a type follows (`as`, `is`). */
  typeAfter: ReadonlySet<string>;
  /** Keywords a case label follows: plain up to its `:` or arrow (`case`). */
  caseKeywords: ReadonlySet<string>;
  /** Keywords whose `{` holds arms `pattern -> value` (`switch`, `when`): no lambdas there. */
  switchKeywords: ReadonlySet<string>;
  /** Statements left alone to their end (Kotlin's `import`; Java's are Prism's namespaces). */
  imports: ReadonlySet<string>;
  /** A lambda's arrow after its parameters: `(a, b) ->`, `x =>` (Java `->`, C# `=>`). */
  arrow: string | undefined;
  /** Lambdas in braces: `{ a, b -> … }` (Kotlin). */
  braceLambdas: boolean;
  /** `f(name = value)`: a named argument (Kotlin). Annotations' arguments are, regardless. */
  namedArguments: boolean;
  /** `name {` calls `name` with a lambda (Kotlin). */
  trailingLambdas: boolean;
  /** `name<T>(…)`, with `<` and `>` operators: a generic call (Kotlin). */
  genericCalls: boolean;
  /** `X::m`: `m` is a function. */
  methodReferences: boolean;
  /** Statements end with their line (Kotlin). */
  lineStatements: boolean;
  /** `new T(…) {`: an anonymous class's body (Java: `class`), an object initializer (C#: `init`). */
  newBody: "class" | "init";
  /** `(int a, string b) name`: a tuple type's element names are `property` (C#). */
  tuples: boolean;
  /** `(T) x`, `(T[]) x`, `(a.T) x`: a cast's type (Java, C#). */
  casts: boolean;
}

/** How far the refiner looks for a lambda's arrow, or for the end of a generic's `<…>`. */
const SCAN = 48;

const enum Role {
  /** statements: a method's body, the top level */
  Block,
  ClassBody,
  EnumBody,
  /** declared parameters: `void f(…)`, `catch (…)`, `(a, b) ->`, `{ a, b ->` */
  Params,
  /** a call's arguments */
  Call,
  /** C#'s `new T { … }` */
  Init,
  /** `switch (x) { … }`, `when { … }` */
  Switch,
  /** anything else (an expression in parentheses, an index, a C# tuple type) */
  Other,
}

const enum Type {
  None,
  /** inside a bracket opened in a type: ends with the bracket */
  Inherit,
  /** `a: T` of a parameter or a variable: ends at `,`, `=`, the line's end */
  Annotation,
  /** `): T` of a function: ends at `{`, `=`, the line's end */
  Return,
  /** a class header's supertypes `: A, B<C>`: ends at `{`, the line's end */
  Heading,
  /** one type, after `as`, `is` */
  One,
}

interface Frame {
  role: Role;
  close: number;
  type: Type;
  /** `<` nesting in the type */
  angle: number;
  /** Params and Call: 0 at a parameter (an argument), 1 after its name, 2 in a default value. */
  state: number;
  /** Bodies and blocks: at the start of a member or a statement. */
  start: boolean;
  /**
   * A declaration: 0 none yet, 1 after its type (`postfix`: after `val`), 2 after a field's
   * name, 3 in its value, 4 a method's (no fields).
   */
  decl: number;
  /** The declaration declares fields: a `,` starts another one. */
  fields: boolean;
  /** The body the next `{` opens. */
  pending: Role | undefined;
  /** The next `(` holds declared parameters: 1 a function's, 2 another's (`class C(`). */
  header: number;
  /** The next name is a type's (`class X`). */
  typeName: boolean;
  /** `typealias X =`: a type follows the `=`. */
  alias: boolean;
  /** A case label, a switch arm's pattern: plain. */
  label: boolean;
  /** Left alone to the statement's end (an import). */
  skip: boolean;
  /** Call: opened by `new T(` (its `{` is a body). Params: a function's. Other: a tuple type. */
  flag: boolean;
}

function frame(role: Role, close: number, type = Type.None): Frame {
  return {
    role,
    close,
    type,
    angle: 0,
    state: 0,
    start:
      role === Role.Block ||
      role === Role.ClassBody ||
      role === Role.EnumBody ||
      role === Role.Init,
    decl: 0,
    fields: false,
    pending: undefined,
    header: 0,
    typeName: false,
    alias: false,
    label: false,
    skip: false,
    flag: false,
  };
}

/** A refiner for a C-like language. */
export function clike(d: CLike): Refiner {
  return refiner(d.lexicon, (units, partner, host) => classify(d, units, partner, host));
}

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/**
 * The index of the `>` that closes the `<` at `i`, if what is between them can be type arguments
 * (names, `.`, `,`, `?`, `*`, nested `<…>`, `in`/`out`; with `params`, also `:` bounds and
 * `reified`), within `SCAN` units; -1 otherwise (`a < b && c > d` is a comparison).
 */
export function angleClose(units: Unit[], i: number, params: boolean): number {
  let depth = 0;
  const n = units.length;
  for (let k = i; k < n && k < i + SCAN; k++) {
    const u = units[k]!;
    if (u.kind === ID) continue;
    const t = u.text;
    if (t === "<") depth++;
    else if (t === ">") {
      if (--depth === 0) return k;
    } else if (!(
      t === "," ||
      t === "." ||
      t === "?" ||
      t === "*" ||
      (params && t === ":") ||
      (u.kind === TOKEN &&
        ((u.type === "keyword" && (t === "in" || t === "out" || (params && t === "reified"))) ||
          u.type === "class-name" ||
          u.type === "annotation"))
    ))
      return -1;
  }
  return -1;
}

/** Whether the `{` at `i` starts a lambda with parameters: `{ a, (b, c): T ->`, within `SCAN`. */
function braceLambdaAt(units: Unit[], partner: Int32Array, i: number): boolean {
  const close = partner[i]!;
  let depth = 0;
  for (let k = i + 1; k < units.length && k < i + SCAN && k !== close; k++) {
    const u = units[k]!;
    if (u.kind === ID) continue;
    const t = u.text;
    if (t === "->") return depth === 0 && k > i + 1;
    if (t === "(" || t === "<") depth++;
    else if (t === ")" || t === ">") depth--;
    else if (!(t === "," || t === ":" || t === "." || t === "?")) return false;
    if (depth < 0) return false;
  }
  return false;
}

/** A name before a `(`: plain, or Prism's `function`, `class-name` (a constructor's). */
function isName(u: Unit | undefined): boolean {
  return (
    u !== undefined &&
    (u.kind === ID ||
      (u.kind === TOKEN &&
        (u.type === "function" || u.type === "class-name" || u.type === "generic-method")))
  );
}

/** The unit before a `(` makes it a call: a name, a call's or index's result, `this`, `super`. */
function callee(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  return (
    t === "function" ||
    t === "class-name" ||
    t === "generic-method" ||
    t === "constructor-invocation" ||
    (t === "keyword" && (u.text === "this" || u.text === "super" || u.text === "base")) ||
    (t === "punctuation" && (u.text === ")" || u.text === "]")) ||
    (t === "operator" && u.text === ">")
  );
}

function classify(d: CLike, units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const postfix = d.postfix;
  const stack: Frame[] = [frame(Role.Block, -1)];
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** The frame a bracket just closed (for the unit right after it). */
  let closed: Frame | undefined;
  /** A generic call's type arguments (`f<T>(`) and type parameters (`fun <T>`) end here. */
  let typeUntil = -1;

  /** A unit that ends a type, so that a name after it is declared (`int`, `T`, `T[]`, `T...`). */
  const typeEnd = (k: number, depth = 0): boolean => {
    const u = units[k];
    if (u === undefined) return false;
    if (u.kind === ID) return u.cls === "class-name";
    if (u.kind !== TOKEN) return false;
    const t = u.type;
    if (t === "class-name" || t === "generics" || t === "return-type") return true;
    if (t === "keyword") return d.typeKeywords.has(u.text);
    if (t === "punctuation") {
      if (u.text === "]") {
        // `T[]`, `T[,]` (not `a[i]`)
        const o = partner[k]!;
        return (
          o >= 0 &&
          depth < 4 &&
          (o === k - 1 || isPunct(units[k - 1], ",")) &&
          typeEnd(o - 1, depth + 1)
        );
      }
      // `T...`
      if (u.text === ".") return isText(units[k - 1], ".") && isText(units[k - 2], ".");
    }
    return false;
  };

  /** Whether the unit before a line break leaves the statement open (`a +`, `x.`, `val`). */
  const open = (u: Unit | undefined): boolean => {
    if (u === undefined || u.kind === ID) return false;
    if (u.kind === TOKEN && u.type !== "operator" && u.type !== "punctuation")
      return (
        u.type === "keyword" &&
        !(
          u.text === "this" ||
          u.text === "null" ||
          u.text === "super" ||
          u.text === "return" ||
          u.text === "break" ||
          u.text === "continue"
        )
      );
    const t = u.text;
    return !(
      t === ")" ||
      t === "]" ||
      t === "}" ||
      t === "?" ||
      t === "!!" ||
      t === "++" ||
      t === "--" ||
      t === ">" ||
      t === ";"
    );
  };
  /** Whether a unit at a line's start continues the line before (`.x`, `?: y`, `&& z`). */
  const continues = (u: Unit): boolean => {
    if (u.kind === ID) return false;
    const t = u.text;
    return (
      t === "." ||
      t === "?." ||
      t === "?:" ||
      t === "&&" ||
      t === "||" ||
      t === "?" ||
      t === ":" ||
      t === "->" ||
      t === "=" ||
      t === "as" ||
      t === "{"
    );
  };

  /** A field's name is followed by `=`, `;`, `,`, `[]`, or (C#) a property's `{`, `=>`. */
  const declares = (i: number): boolean => {
    const next = units[i + 1];
    if (next === undefined) return true;
    if (next.kind === ID) return false;
    const t = next.text;
    return (
      t === "=" ||
      t === ";" ||
      t === "," ||
      t === "{" ||
      t === "=>" ||
      (t === "[" && isPunct(units[i + 2], "]"))
    );
  };

  /** A name that starts with a capital letter (`A`-`Z`). */
  const capital = (u: Unit): boolean => {
    const c = (host[u.at] as string).charCodeAt(u.offset);
    return c >= 0x41 && c <= 0x5a;
  };

  /** A brace lambda's parameters (`{ a: T -> }`: the `->` ends the type). */
  const braced = (f: Frame): boolean => f.close >= 0 && isPunct(units[partner[f.close]!], "{");

  /** The `(` of `@A(` (an annotation's arguments). */
  const annotationArguments = (f: Frame): boolean => {
    const o = f.close >= 0 ? partner[f.close]! : -1;
    return o > 0 && units[o - 1]!.kind === TOKEN && units[o - 1]!.type === "annotation";
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const t = u.kind === ID ? "" : u.text;
    const justClosed = closed;
    closed = undefined;

    // ---- a statement's start at a line's start (Kotlin)
    if (
      d.lineStatements &&
      u.nl &&
      f.type !== Type.Inherit &&
      (f.role === Role.Block ||
        f.role === Role.ClassBody ||
        f.role === Role.EnumBody ||
        f.role === Role.Switch) &&
      f.angle === 0 &&
      i > typeUntil &&
      // (an import ends with its line: `import a.*`)
      (f.skip || (!open(prev) && !continues(u)))
    ) {
      f.type = Type.None;
      f.decl = 0;
      f.header = 0;
      f.typeName = false;
      f.alias = false;
      f.skip = false;
      f.start = true;
      f.pending = undefined;
      if (f.role === Role.Switch) f.label = true;
    }

    // ---- the end of a type
    if (f.type !== Type.None && f.type !== Type.Inherit && f.type !== Type.One) {
      const k = u.kind === TOKEN && u.type === "keyword" ? t : "";
      if (
        (f.angle === 0 &&
          ((t === "," && f.type !== Type.Heading) ||
            t === "=" ||
            t === ";" ||
            t === "{" ||
            t === "=>" ||
            (t === "->" && f.role === Role.Params && braced(f)))) ||
        (k !== "" &&
          k !== "in" &&
          k !== "out" &&
          k !== "suspend" &&
          k !== "dynamic" &&
          k !== "reified")
      ) {
        f.type = Type.None;
        f.angle = 0;
      }
    }
    if (f.type === Type.One && f.angle === 0 && u.kind !== ID && t !== "<" && t !== ".") {
      // `as? T`: the `?` before the type; `is T?`: after it
      if (!(t === "?" && (isKeyword(prev) || isText(prev, ">") || prev?.kind === ID))) {
        f.type = Type.None;
      }
    }

    // ---- closing brackets
    if (u.kind === TOKEN && u.type === "punctuation" && (t === ")" || t === "]" || t === "}")) {
      if (partner[i]! >= 0 && stack.length > 1) {
        let popped: Frame;
        do popped = stack.pop()!;
        while (popped.close !== i && stack.length > 1);
        const parent = stack[stack.length - 1]!;
        closed = popped;
        if (t === "}" && parent.type === Type.None) {
          // a method's, a property's or a nested class's body: the next member starts
          parent.start = true;
          parent.decl = 0;
          parent.fields = false;
        }
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    if (f.skip) {
      if (t === ";") f.skip = false;
      else if (
        u.kind === TOKEN &&
        u.type === "punctuation" &&
        (t === "(" || t === "[" || t === "{")
      )
        stack.push(frame(Role.Other, partner[i]!));
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- a type (and a generic call's type arguments)
    if (i <= typeUntil || f.type !== Type.None) {
      if (u.kind === ID) {
        // (`(x: Int) -> R`: a function type's parameter name)
        if (!(f.type === Type.Inherit && isText(next, ":")) && !glued(u, host))
          u.cls = "class-name";
        if (f.type === Type.One && f.angle === 0 && !isText(next, ".") && !isText(next, "<"))
          if (!isText(next, "?") || isText(units[i + 2], ".")) f.type = Type.None;
      } else if (t === "<") {
        if (i > typeUntil) f.angle++;
      } else if (t === ">") {
        if (i > typeUntil && f.angle > 0) f.angle--;
        if (f.type === Type.One && f.angle === 0 && !isText(next, ".") && !isText(next, "?"))
          f.type = Type.None;
      } else if (isPunct(u, "(") && f.type === Type.Heading && isName(prev)) {
        // `: Base(x)`: the superclass constructor's arguments
        stack.push(frame(Role.Call, partner[i]!));
      } else if (isPunct(u, "(") || isPunct(u, "[")) {
        stack.push(frame(Role.Other, partner[i]!, Type.Inherit));
      } else if (isPunct(u, "{")) {
        stack.push(frame(Role.Block, partner[i]!));
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    if (u.kind === ID) identifier(i, u, f, next);
    else if (u.kind === TOKEN && u.type === "keyword") keyword(i, u, f, next);
    else if (isPunct(u, "(")) paren(i, f);
    else if (isPunct(u, "{")) brace(i, f, justClosed);
    else if (isPunct(u, "[")) {
      const close = partner[i]!;
      if (units[i + 1]?.type === "attribute" && close >= 0) {
        // a C# attribute `[A(…)]`, Prism's: the member or parameter starts after it
        prev2 = prev;
        prev = units[close]!;
        i = close;
        continue;
      }
      // C#'s indexer `T this[int i]`
      const indexer = f.role === Role.ClassBody && f.decl === 1 && isKeyword(prev, "this");
      stack.push(frame(indexer ? Role.Params : Role.Other, close));
      if (indexer) f.decl = 4;
      if (!(f.state === 0 && f.role === Role.Params)) f.start = false;
    } else if (u.kind === TOKEN && u.type === "annotation") {
      // `@A`, `@A(…)`: the member or parameter starts after it
      if (isPunct(next, "(") && partner[i + 1]! >= 0) {
        stack.push(frame(Role.Call, partner[i + 1]!));
        prev2 = u;
        prev = next;
        i++;
        continue;
      }
    } else other(i, u, f, justClosed);
    prev2 = prev;
    prev = u;
  }

  // ---- identifiers
  function identifier(i: number, u: Unit, f: Frame, next: Unit | undefined): void {
    let cls: string | undefined;
    const dotted = (isText(prev, ".") && !isText(prev2, ".")) || isText(prev, "?.");
    const call =
      (isPunct(next, "(") && !(d.lineStatements && next!.nl)) ||
      (d.trailingLambdas &&
        isPunct(next, "{") &&
        !next!.nl &&
        // `a infix {`: an infix function's name, no call of its own
        !(
          prev !== undefined &&
          !u.nl &&
          (prev.kind === ID || isPunct(prev, ")") || isPunct(prev, "}") || isPunct(prev, "]"))
        ));
    const start = f.start;
    f.start = false;
    u.flag = start;
    if (f.typeName) {
      // `class X`, `class X<T>`
      cls = "class-name";
      f.typeName = false;
      if (isOp(next, "<")) typeUntil = Math.max(typeUntil, angleClose(units, i + 1, true));
    } else if (
      postfix &&
      (f.decl === 1 || f.header === 1) &&
      !dotted &&
      (isText(next, ".") || isOp(next, "<") || (isText(next, "?") && isText(units[i + 2], ".")))
    ) {
      // `val T.x`, `fun T.f()`, `fun List<T>.f()`: the receiver's type
      cls = "class-name";
      if (isOp(next, "<")) typeUntil = Math.max(typeUntil, angleClose(units, i + 1, false));
    } else if (postfix && f.decl === 1) {
      // `val x`: a field in a class body, a local elsewhere
      if (f.role === Role.ClassBody) cls = "property";
      f.decl = 2;
    } else if (f.role === Role.Params && f.state === 0 && !dotted) {
      if (postfix) {
        if (
          isText(next, ":") ||
          isText(next, ",") ||
          isText(next, "->") ||
          isOp(next, "=") ||
          i + 1 === f.close
        ) {
          cls = "parameter";
          f.state = 1;
        }
      } else if (
        isText(next, ",") ||
        isOp(next, "=") ||
        i + 1 === f.close ||
        (isPunct(next, "[") && isPunct(units[i + 2], "]"))
      ) {
        cls = "parameter";
        f.state = 1;
      } else if (next?.kind === ID) {
        cls = "class-name";
      }
    } else if (f.label) {
      // a case label: its pattern's names stay plain
      if (dotted) cls = call ? "function" : "property-access";
    } else if (call) {
      cls = "function";
    } else if (d.genericCalls && isOp(next, "<") && genericCall(i)) {
      cls = "function";
    } else if (!postfix && f.role === Role.ClassBody && f.decl === 1 && !dotted && declares(i)) {
      cls = "property";
      f.decl = 2;
      f.fields = true;
    } else if (dotted) {
      cls = "property-access";
    } else if (d.methodReferences && isText(prev, "::")) {
      cls = "function";
    } else if (d.methodReferences && postfix && isText(next, "::") && capital(u)) {
      // `T::class`, `T::f` (`x::class`, `x::f` take a value's)
      cls = "class-name";
    } else if (d.arrow !== undefined && isText(next, d.arrow)) {
      cls = "parameter";
    } else if (
      f.role === Role.Call &&
      f.state === 0 &&
      isOp(next, "=") &&
      (d.namedArguments || annotationArguments(f))
    ) {
      cls = "parameter";
    } else if (f.role === Role.Init && start && isOp(next, "=")) {
      cls = "property";
    } else if (f.role === Role.EnumBody && start) {
      cls = "property";
    } else if (
      f.role === Role.Other &&
      f.flag &&
      typeEnd(i - 1) &&
      (isText(next, ",") || i + 1 === f.close)
    ) {
      // `(int a, string b) t`: a tuple's element names
      cls = "property";
    } else if (
      !postfix &&
      ((next?.kind === ID &&
        ((f.role === Role.Block && start) || (f.role === Role.ClassBody && f.decl <= 1))) ||
        (f.role === Role.ClassBody &&
          f.decl <= 1 &&
          (isKeyword(next, "operator") || isKeyword(next, "this"))))
    ) {
      // `T name`: a type Prism misses (it finds those with a capital letter)
      cls = "class-name";
    }
    // (a piece of a name Prism split is no name: its class is dropped, its role kept)
    if (cls !== undefined && !glued(u, host)) u.cls = cls;
    if (f.role === Role.Call) f.state = 1;
    if (!postfix && f.role === Role.ClassBody && cls === "class-name" && f.decl <= 1) f.decl = 1;
  }

  /** `f<T>(`, `f<T> {`: a generic call (its type arguments up to `typeUntil`). */
  function genericCall(i: number): boolean {
    const c = angleClose(units, i + 1, false);
    const after = c >= 0 ? units[c + 1] : undefined;
    if (
      after === undefined ||
      after.nl ||
      !(isPunct(after, "(") || (d.trailingLambdas && isPunct(after, "{")))
    )
      return false;
    typeUntil = c;
    return true;
  }

  function keyword(i: number, u: Unit, f: Frame, next: Unit | undefined): void {
    const k = u.text;
    if (d.modifiers.has(k)) return; // keeps the start
    if (f.start && d.imports.has(k)) {
      f.skip = true;
      return;
    }
    if (d.typeKeywords.has(k)) {
      f.start = false;
      if (f.role === Role.ClassBody && f.decl <= 1) f.decl = 1;
      return;
    }
    f.start = false;
    if (f.role === Role.Params && f.state === 0 && postfix && !d.declKeywords.has(k)) f.state = 1;
    if (d.classKeywords.has(k) && f.pending !== Role.EnumBody) f.pending = Role.ClassBody;
    if (d.enumKeywords.has(k)) f.pending = Role.EnumBody;
    if (d.headerKeywords.has(k)) f.header = d.functionKeywords.has(k) ? 1 : 2;
    if (d.typeNameKeywords.has(k)) {
      f.typeName = true;
      f.alias = k === "typealias";
    }
    if (postfix && d.declKeywords.has(k) && f.role !== Role.Params) f.decl = 1;
    if (postfix && d.typeAfter.has(k)) {
      f.type = Type.One;
      f.angle = 0;
    }
    if (d.caseKeywords.has(k)) f.label = true;
    if (postfix && k === "where") {
      f.type = Type.Heading;
      f.angle = 0;
    }
    if (postfix && f.header === 1 && isOp(next, "<")) {
      // `fun <T : A> f(`
      typeUntil = Math.max(typeUntil, angleClose(units, i + 1, true));
    }
  }

  function paren(i: number, f: Frame): void {
    const close = partner[i]!;
    let role = Role.Other;
    let flag = false;
    const p = prev;
    const p2 = prev2;
    if (close < 0) {
      role = Role.Other;
    } else if (isKeyword(p) && d.paramKeywords.has(p!.text)) {
      role = Role.Params;
    } else if (f.header !== 0 && (postfix || isName(p))) {
      // `fun f(`, `class C(`, `record R(`
      role = Role.Params;
      flag = f.header === 1;
      f.header = 0;
    } else if (postfix && f.role === Role.Params && f.state === 0) {
      // `{ (a, b) -> }`: destructured
      role = Role.Params;
    } else if (d.arrow !== undefined && isText(units[close + 1], d.arrow) && !f.label) {
      // `(a, b) ->`: a lambda's
      role = Role.Params;
    } else if (!postfix && f.role === Role.ClassBody && f.decl === 1 && isName(p)) {
      // `void f(`, `T I.f (`, `C(`: a method's or a constructor's (a type or a name, then `(`)
      role = Role.Params;
    } else if (
      !postfix &&
      isName(p) &&
      (f.role === Role.ClassBody || f.role === Role.Block) &&
      ((typeEnd(i - 2) && !(p2?.type === "generics" && isText(units[i - 3], "."))) ||
        (isKeyword(p2) && d.modifiers.has(p2!.text)) ||
        p2?.type === "annotation" ||
        (p!.flag && f.role === Role.ClassBody) ||
        isKeyword(p2, "operator")) &&
      // a local function has a body (`cond ? f(x) : y` is no declaration)
      (f.role === Role.ClassBody ||
        isPunct(units[close + 1], "{") ||
        isText(units[close + 1], "=>") ||
        isKeyword(units[close + 1], "throws"))
    ) {
      // `void f(`, `public C(`
      role = Role.Params;
    } else if (!postfix && isKeyword(p2, "operator") && f.role === Role.ClassBody) {
      // `operator +(`
      role = Role.Params;
    } else if (callee(p) || (p?.kind === TOKEN && p.type === "annotation")) {
      role = Role.Call;
      flag = isKeyword(p2, "new") || p?.type === "constructor-invocation";
    } else if (
      d.tuples &&
      (f.role === Role.Block || f.role === Role.ClassBody) &&
      f.start &&
      isName(units[close + 1])
    ) {
      // `(int a, string b) t`, `(int a, int b) F()`: a tuple type
      flag = true;
    } else if (d.casts) {
      cast(i, close);
    }
    const fr = frame(role, close);
    fr.flag = flag;
    stack.push(fr);
    if (f.role === Role.ClassBody && f.decl < 3) f.decl = 4;
    if (role === Role.Call) f.state = 1;
    f.start = false;
  }

  /**
   * `(T) x`, `(T[]) x`, `(a.T) x`: a cast's type, when what follows the `)` can only start an
   * operand (a name, a literal, `(`, a keyword but `as`/`is`/`instanceof`, `!`, `~`), as C#'s and
   * Java's grammars decide (`(a) + b`, `(a) - b` are no casts).
   */
  function cast(i: number, close: number): void {
    if (close - i > 8) return;
    // an operand's place: after an operator, `(`, `,`, `return` (not `if (x) y`)
    const p = prev;
    if (
      p !== undefined &&
      !(p.kind === TOKEN && p.type === "operator") &&
      !(
        p.kind !== ID &&
        (p.text === "(" || p.text === "," || p.text === "[" || p.text === ":" || p.text === "?")
      ) &&
      !(
        isKeyword(p) &&
        (p.text === "return" || p.text === "throw" || p.text === "yield" || p.text === "await")
      )
    )
      return;
    for (let k = i + 1; k < close; k++) {
      const u = units[k]!;
      if (
        u.kind === ID
          ? k > i + 1 && !isText(units[k - 1], ".")
          : !(isText(u, ".") && k > i + 1 && k < close - 1 && units[k + 1]!.kind === ID) &&
            !(isPunct(u, "[") && isPunct(units[k + 1], "]")) &&
            !(isPunct(u, "]") && isPunct(units[k - 1], "["))
      )
        return;
    }
    if (units[i + 1]!.kind !== ID && !isText(units[i + 1], ".")) return;
    const after = units[close + 1];
    if (after === undefined) return;
    if (after.kind === TOKEN) {
      const t = after.type;
      if (t === "keyword") {
        if (after.text === "as" || after.text === "is" || after.text === "instanceof") return;
      } else if (t === "operator") {
        if (after.text !== "!" && after.text !== "~") return;
      } else if (t === "punctuation") {
        if (after.text !== "(") return;
      } else if (
        t !== "number" &&
        t !== "string" &&
        t !== "char" &&
        t !== "boolean" &&
        t !== "function" &&
        t !== "class-name" &&
        t !== "constant" &&
        t !== "interpolation-string"
      )
        return;
    } else if (after.kind !== ID) return;
    for (let k = i + 1; k < close; k++) {
      const u = units[k]!;
      if (u.kind === ID && !glued(u, host)) u.cls = "class-name";
    }
  }

  function brace(i: number, f: Frame, justClosed: Frame | undefined): void {
    const close = partner[i]!;
    let role = Role.Block;
    const before = isPunct(prev, ")") && partner[i - 1]! >= 0 ? units[partner[i - 1]! - 1] : prev;
    if (f.pending !== undefined) {
      role = f.pending;
    } else if (
      justClosed !== undefined &&
      justClosed.role === Role.Call &&
      justClosed.flag &&
      isPunct(prev, ")")
    ) {
      role = d.newBody === "class" ? Role.ClassBody : Role.Init;
    } else if (
      d.newBody === "init" &&
      (isKeyword(prev, "new") || prev?.type === "constructor-invocation" || isKeyword(prev, "with"))
    ) {
      role = Role.Init;
    } else if (isKeyword(before) && d.switchKeywords.has(before!.text)) {
      role = Role.Switch;
    } else if (d.braceLambdas && braceLambdaAt(units, partner, i)) {
      role = Role.Params;
    }
    f.pending = undefined;
    f.header = 0;
    f.typeName = false;
    f.start = false;
    const fr = frame(role, close);
    // C#'s switch expressions (`=>`) and Kotlin's `when` start with an arm's pattern; Java's and
    // C#'s switch statements with `case`
    if (role === Role.Switch) fr.label = d.arrow !== "->";
    stack.push(fr);
  }

  function other(i: number, u: Unit, f: Frame, justClosed: Frame | undefined): void {
    const t = u.text;
    if (t === ";") {
      f.start = true;
      f.decl = 0;
      f.fields = false;
      f.pending = undefined;
      f.header = 0;
      f.typeName = false;
      f.label = false;
      // Java's enum constants end with a `;`: members follow
      if (f.role === Role.EnumBody) f.role = Role.ClassBody;
      return;
    }
    if (t === ",") {
      if (f.role === Role.Params || f.role === Role.Call) f.state = 0;
      if (f.fields && (f.decl === 2 || f.decl === 3)) f.decl = 1;
      if (f.role === Role.EnumBody || f.role === Role.Init) f.start = true;
      if (f.role === Role.Switch && d.arrow === "=>") f.label = true;
      return;
    }
    if (t === "=" && u.type === "operator") {
      if (f.role === Role.Params) f.state = 2;
      if (f.decl === 1 || f.decl === 2) f.decl = 3;
      if (f.alias) {
        // `typealias X = T`
        f.type = Type.Annotation;
        f.angle = 0;
        f.alias = false;
      }
      f.start = false;
      f.header = 0;
      return;
    }
    if (f.label && (t === ":" || t === "->" || t === "=>")) {
      f.label = false;
      return;
    }
    if (
      t === "->" &&
      f.role === Role.Params &&
      d.braceLambdas &&
      f.close >= 0 &&
      isPunct(units[partner[f.close]!], "{")
    ) {
      // a brace lambda's parameters end: statements follow
      f.role = Role.Block;
      f.start = true;
      return;
    }
    if (postfix && t === ":") {
      if (f.role === Role.Params && f.state === 1) {
        f.type = Type.Annotation;
      } else if (f.decl === 2) {
        f.type = Type.Annotation;
        f.decl = 3;
      } else if (
        justClosed !== undefined &&
        justClosed.role === Role.Params &&
        justClosed.flag &&
        isPunct(prev, ")")
      ) {
        f.type = Type.Return;
      } else if (f.pending !== undefined) {
        f.type = Type.Heading;
        f.header = 0;
        f.typeName = false;
      } else return;
      f.angle = 0;
      return;
    }
    if (f.role === Role.Params && f.state === 0) return; // `T...`, `T?`, `*`: before the name
    f.typeName = false;
    if (u.kind === TOKEN) {
      if (u.type === "comment" || u.type === "preprocessor") return;
      if (u.type === "function" || u.type === "generic-method" || u.type === "class-name")
        u.flag = f.start;
      if (f.role === Role.ClassBody && !postfix && f.decl <= 1 && typeEnd(i)) {
        f.decl = 1;
        f.start = false;
        return;
      }
    }
    f.start = false;
  }
}
