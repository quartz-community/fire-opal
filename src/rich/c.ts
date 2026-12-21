// Rich tokens for C and C++: what Prism's C and C++ grammars leave as plain text. One classifier
// for both, set by a dialect (`cpp` for what C++ adds), and for the languages Prism builds on them:
// Objective-C, GLSL, HLSL, OpenCL C, Arduino (see "Dialects" at the end, "Objective-C" in
// `classify`):
//
//   int f(const char *s, Foo **p, int a[])   s, p, a: parameter;  Foo: class-name
//   { return s[0] + a[1]; }                  s, a: parameter (uses: see "Parameter uses")
//   void (*cb)(int), int (*fp)(int x)        cb, x: parameter (a function pointer's name and its)
//   struct S { int x, *y; Foo z : 3; }       x, y, z: property;  Foo: class-name
//   enum E { A, B = 2 }                      A, B: property
//   s.x, p->x, this->x                       x: property-access
//   { .x = 1 }                               x: property (designated initializers)
//   typedef struct {…} T;  typedef int (*F)(int);   T, F: class-name (and known as types)
//   Foo x;  Foo *p = …;  FILE *f;  (Foo *) p;  (Foo) x   Foo, FILE: class-name
//   std::vector<int> v;  ns::T x               std, ns: class-name (scopes);  vector, T: class-name
//   template <typename T, int N>  [&](int a) {}  auto f() -> T   N, a: parameter;  T: class-name
//   Foo(int x) : x_{x} {}                    x: parameter;  x_: property (brace member init)
//   T *a, *b;  return Foo{1};  throw E{}      T, Foo, E: class-name (pointer lists, brace values)
//   NS_START { … }  T API f(int a)  f() NOEXCEPT {   macros for keywords: declarations go on
//
// Prism already has calls and declared functions (any ASCII `name(`, also `Foo x(1)` and
// member initializers `x(1)`), `struct`/`enum`/`class` names (C++: `typename T` too), C's
// lowercase `*_t` types, C++'s capitalised `A::f(` scopes, base clauses, generic calls, keywords
// and macros. Preprocessor lines stay as they are.
//
// Conservative where C is ambiguous: `a * b;`, `a & b;` and `a < b > c;` might be declarations or
// expressions, so a name before them stays plain unless it is known to be a type (a typedef, a
// struct or class name earlier in the block, a standard type such as `FILE`, `std::string`), the
// declaration has an initializer (`Foo *p = …`: `a * b = c` assigns to no variable) or it is in a
// parameter list, a struct body or after a specifier (`static`, `const`). C++'s `Foo x(a, b)` may
// be a variable: its parentheses are parameters only when they hold declarations or a body
// follows. `(a) b` can only be a cast; `(a) - b`, `(a) * b` and `(a)(b)` need a known type.
// Locals, labels, `case` labels, macros' arguments, unnamed parameters (`f(Foo, Bar)`: types or
// K&R names) and namespace names stay plain.
//
// One pass over the units with a stack of brackets, each knowing what it holds; every lookahead
// is the next unit, a bracket's partner or bounded (`SCAN`): linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
  isText,
  isWord,
  type Lexicon,
  refiner,
  type Refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

/** C or C++, or a language that extends one (see "Dialects" at the end). */
interface Dialect {
  cpp: boolean;
  /** Keywords that are (or start) a type: a name after one is declared. */
  types: ReadonlySet<string>;
  /** Keywords that may come before a declaration's type and keep its start (`static`, `const`). */
  specifiers: ReadonlySet<string>;
  /** Type names Prism leaves plain that every program may use (`FILE`, `string`). */
  known: ReadonlySet<string>;
  /** Keywords whose `(…)` is no code of the declaration (`__attribute__((…))`, GLSL's `layout`). */
  attributes: ReadonlySet<string>;
  /**
   * Words the language's grammar leaves plain that the refiner reads as the keywords they are
   * (Arduino's `const`, `static`, Objective-C's `_Bool`, `__weak`): never coloured. Empty for C
   * and C++.
   */
  words: ReadonlySet<string>;
  /** Templates' arguments `<…>` (C++, HLSL's `Texture2D<float4>`). */
  templates: boolean;
  /** Objective-C: `@interface`, methods, message sends `[a b:c]`, blocks `^(int x) {…}`. */
  objc: boolean;
  /**
   * HLSL: a semantic or register after a declaration or a parameter list (`: SV_Target`), an
   * attribute before a declaration (`[numthreads(8, 8, 1)]`).
   */
  hlsl: boolean;
  /** GLSL and HLSL: interface blocks (GLSL's `uniform Block { … } b;`, HLSL's `cbuffer Name {`). */
  shader: boolean;
  /** A type keyword before `(` makes a value (GLSL's `vec3(1.0)`, Arduino's `String(n)`). */
  constructors: boolean;
}

/** How far the refiner looks for the end of a template's `<…>`. */
const SCAN = 48;

const enum Role {
  /** declarations and statements: the top level, a function's body, a namespace, `for (…)` */
  Block,
  /** a struct's, union's or class's members */
  ClassBody,
  EnumBody,
  /** declared parameters */
  Params,
  /** a call's arguments */
  Call,
  /** an initializer list `{ … }` */
  Init,
  /** anything else (an expression in parentheses, an index, a condition) */
  Other,
}

interface Frame {
  role: Role;
  close: number;
  /** At the start of a statement or a member (after specifiers, a qualifier `a::`). */
  start: boolean;
  /**
   * The declaration: 0 none yet, 1 after its type (a name is declared next), 2 after the declared
   * name, 3 in its value, 4 a function's (no more names). Params: per parameter.
   */
  decl: number;
  /** A specifier (`static`, `const`) started the statement: the next name is a type. */
  spec: boolean;
  /** A `typedef`: the declared names are types. */
  typedef: boolean;
  /** The body the next `{` opens (after `struct`, `enum`, `namespace`). */
  pending: Role | undefined;
  /** In a class's head (`class A final : B`): its name, base classes. */
  header: boolean;
  /** The class's name in its head. */
  head: string;
  /** ClassBody: the class's name (its constructors'). */
  name: string;
  /** A `case`, `default` or statement label: plain up to its `:`. */
  label: boolean;
  /** A constructor's member initializers (`: x(1), y{2}`). */
  init: boolean;
  /** A trailing return type (`-> T`), a `using X = T`'s type: names are types. */
  trailing: boolean;
  /** Right after a parameter list's `)` (and `const`, `noexcept`): `->` starts a return type. */
  afterParams: boolean;
  /** `using X =`: 1 before the `=`; `using a::b;`, `using namespace`: 2, left alone. */
  using: number;
  /** After `new`: the next name is a type. */
  newType: boolean;
  /** The `(` of a function pointer's parameters (`(*f)(`). */
  fnParams: number;
  /** Other: a cast's parentheses (a `{` after them is a compound literal). */
  cast: boolean;
  /** A `{`: where the bindings made in it start (unwound at its end); -1 for other brackets. */
  mark: number;
  /**
   * Parameters just bound (a parameter list closed here): where they start, for the body that
   * takes them (`{`), or -1. Unwound when no body follows (`;`, `,`, `=`).
   */
  bound: number;
  /** Params: the parameters' names, bound when the list closes (if `binds`). */
  names: string[] | undefined;
  /** Params: a definition's, a lambda's or a `catch`'s (not a function pointer's). */
  binds: boolean;
  /** A structured binding's `[a, b]` (C++'s `auto [a, b] = …`): the names are declared. */
  binding: boolean;
  /** A lambda's init-captures (`[y = x]`) that hide a parameter, for its body. */
  captures: string[] | undefined;
  /** A `for (…)`'s head: where its declarations' bindings start. */
  loop: number;
  /** After a `for (…)` that declared names: where they start, for the loop's `{` body to end. */
  body: number;
  /** A `template <int N>`'s value parameters: where they start (to the declaration's end). */
  templ: number;
  /**
   * Params: a declaration's for certain (C++: a name alone is an unnamed parameter's type, `f(Foo,
   * Bar)`; not a macro's `F(a, b)` or a call `A::operator()(x)`).
   */
  sure: boolean;
  /** Block: a namespace's (the top level, `namespace n {`, `extern "C" {`), no function's code. */
  ns: boolean;
  /** Params (`sure`): names alone (unnamed parameters' types), coloured at the end unless `bad`. */
  lone: Unit[] | undefined;
  /** Params: a literal or an operator no declaration has (`F(x, "a")` was a call after all). */
  bad: boolean;
  /** Params: the name taken for the function's type (`MACRO\n f(x, "a")`: no type if `bad`). */
  typeAt: number;
  /** HLSL: after a semantic's `:` (plain to the declaration's end or the body). */
  semantic: boolean;
  /** Objective-C: after a method's header (its `{` is the body that takes the parameters). */
  method: boolean;
  /** Objective-C: a message send's `[…]` (a name after an operand is a selector). */
  message: boolean;
  /** Objective-C: after `@property`: the declared names are properties. */
  property: boolean;
}

function frame(role: Role, close: number): Frame {
  return {
    role,
    close,
    start: role === Role.Block || role === Role.ClassBody || role === Role.EnumBody,
    decl: 0,
    spec: false,
    typedef: false,
    pending: undefined,
    header: false,
    head: "",
    name: "",
    label: false,
    init: false,
    trailing: false,
    afterParams: false,
    using: 0,
    newType: false,
    fnParams: -1,
    cast: false,
    mark: -1,
    bound: -1,
    names: undefined,
    binds: true,
    binding: false,
    captures: undefined,
    loop: -1,
    body: -1,
    templ: -1,
    sure: false,
    ns: false,
    lone: undefined,
    bad: false,
    typeAt: -1,
    semantic: false,
    method: false,
    message: false,
    property: false,
  };
}

// ---- Parameter uses
//
// A name in a function's code that is one of its parameters gets `parameter`, as the declaration
// does: in a definition's body (and its member initializers, `Foo(int x) : x_(x)`), a lambda's
// (its captures `[x]` too), a `catch (E e)`'s. A parameter list's names are bound when it closes
// and handed to the `{` that follows (with a partner: an `#if` arm may leave a brace unpaired);
// `;`, `,`, `=` (a prototype, `= delete`) unwind them, as does any other bracket's end. A function
// pointer's parameters (`void (*cb)(int x)`) bind nothing. A local declared with a parameter's
// name hides it (from its name on) to the end of its block (a `for (int x …)` head's to the end of
// the block around the loop: late, never a wrong colour); so do a structured binding's names
// (`auto [a, b]`) and an init-capture's (`[x = y]`) in the lambda's body. Members (`s.x`, `p->x`,
// `S::x`), designators, labels and `goto`'s target, class bodies, template parameters and
// preprocessor lines (macros' bodies) stay plain; a macro declaring a local
// (`list_for_each_entry(pos, …)`) is a call to the refiner.

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;
const isScope = (u: Unit | undefined): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "double-colon";
/** A type Prism has: a `class-name`, OpenCL's host types, OpenCL C's built-in types. */
const isTypeToken = (u: Unit | undefined): boolean =>
  u !== undefined &&
  u.kind === TOKEN &&
  (u.type === "class-name" ||
    u.type === "type-opencl-host" ||
    u.type === "type-opencl-host-cpp" ||
    u.type === "builtin-type");
/** A function's name Prism has. */
const isFunction = (u: Unit | undefined): boolean =>
  u !== undefined &&
  u.kind === TOKEN &&
  (u.type === "function" || u.type === "generic-function" || u.type === "function-opencl-host");
/** `*`, `&`, `&&`: a declarator's pointer or reference. */
const isPointer = (u: Unit | undefined): boolean =>
  u !== undefined &&
  u.kind === TOKEN &&
  u.type === "operator" &&
  (u.text === "*" || u.text === "&" || u.text === "&&");

/** Qualifiers and calling conventions that are no type of their own (`char *restrict s`). */
const QUALIFIER_WORDS = [
  "restrict",
  "__restrict",
  "__restrict__",
  "__inline",
  "__inline__",
  "__forceinline",
  "__extension__",
  "__cdecl",
  "__stdcall",
  "__fastcall",
];

/** The lengths of `QUALIFIER_WORDS`, as bits (all under 32). */
const QUALIFIER_LENGTHS = QUALIFIER_WORDS.reduce((bits, w) => bits | (1 << w.length), 0);

const NAMED_CASTS: ReadonlySet<string> = new Set([
  "static_cast",
  "dynamic_cast",
  "const_cast",
  "reinterpret_cast",
]);
/** Keywords whose `(…)` holds a type or an expression. */
const SIZEOF: ReadonlySet<string> = new Set([
  "sizeof",
  "alignof",
  "_Alignof",
  "typeof",
  "decltype",
]);
/** Keywords whose `(…)` is no code of the declaration (`__attribute__((…))`). */
const ATTRIBUTES: ReadonlySet<string> = new Set([
  "__attribute__",
  "_Alignas",
  "alignas",
  "_Static_assert",
  "static_assert",
]);
/** Keywords after a parameter list's `)`. */
const AFTER_PARAMS: ReadonlySet<string> = new Set([
  "const",
  "volatile",
  "noexcept",
  "override",
  "final",
  "mutable",
  "throw",
  "try",
  "constexpr",
]);
const ACCESS: ReadonlySet<string> = new Set(["public", "private", "protected"]);

/** A refiner for C or C++. */
function cfamily(d: Dialect): Refiner {
  const lexicon: Lexicon = {
    ascii: asciiIdentifiers(),
    hash: false,
    // comments are spaces; a preprocessor line is left alone
    tokens: {
      comment: TokenKind.Space,
      macro: TokenKind.Space,
    },
  };
  // (the lengths of `d.words`, as bits: all under 32)
  let lengths = 0;
  for (const w of d.words) lengths |= 1 << w.length;
  return refiner(lexicon, (units, partner, host) => classify(d, lengths, units, partner, host));
}

function classify(
  d: Dialect,
  lengths: number,
  units: Unit[],
  partner: Int32Array,
  host: TokenStream,
): void {
  const n = units.length;
  const cpp = d.cpp;
  const tpl = d.templates;
  const objc = d.objc;
  // the words the grammar leaves plain that are keywords (Arduino's `const`): keyword units here,
  // never coloured; Arduino's built-in names before a declarator are types (`File *f`)
  let words: Unit[] | undefined;
  if (lengths !== 0)
    for (let k = 0; k < n; k++) {
      const u = units[k]!;
      if (u.kind === TOKEN && u.type === "builtin") {
        const a = units[k + 1];
        if (a !== undefined && (a.kind === ID || (isPointer(a) && units[k + 2]?.kind === ID)))
          u.type = "class-name";
        continue;
      }
      if (u.kind !== ID || ((lengths >>> (u.end - u.offset)) & 1) === 0) continue;
      const w = identifier(u, host);
      if (!d.words.has(w)) continue;
      u.kind = TOKEN;
      u.type = "keyword";
      u.text = w;
      (words ??= []).push(u);
    }
  const stack: Frame[] = [frame(Role.Block, -1)];
  stack[0]!.ns = true;
  /** Type names declared in this code (`typedef … T;`, `struct S`, `class C`, `using X =`). */
  const declared = new Set<string>();
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** The frame a bracket just closed (for the unit right after it). */
  let closed: Frame | undefined;
  /** `templateClose`: the arguments can only be types (a keyword, `::`, `*>`, a nested `<`). */
  let evidence = false;
  /** `templateClose`: a `,` between the arguments (`a < b, c > d;` is no expression anyone writes). */
  let comma = false;
  scope.clear();

  const set = (u: Unit, cls: string): void => {
    if (!glued(u, host)) u.cls = cls;
  };
  const name = (u: Unit): string =>
    u.kind === ID ? identifier(u, host) : typeof u.text === "string" ? u.text : "";
  /** A name known as a type: declared here, a standard one, C++'s `*_t`. */
  const known = (u: Unit): boolean => {
    const s = name(u);
    return (
      declared.has(s) ||
      d.known.has(s) ||
      (cpp && s.length > 2 && s.endsWith("_t") && s.charCodeAt(0) >= 0x61)
    );
  };
  /** A macro's name: `A`-`Z`, `0`-`9`, `_`, two characters or more. */
  const isMacro = (s: string): boolean => {
    if (s.length < 2) return false;
    for (let k = 0; k < s.length; k++) {
      const c = s.charCodeAt(k);
      if (!((c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f)) return false;
    }
    return true;
  };
  const qualifierWord = (u: Unit): boolean => {
    if (u.kind !== ID || ((QUALIFIER_LENGTHS >>> (u.end - u.offset)) & 1) === 0) return false;
    // (they all start with `_` or `r`)
    const c = (host[u.at] as string).charCodeAt(u.offset);
    if (c !== 0x5f && c !== 0x72) return false;
    for (const w of QUALIFIER_WORDS) if (isWord(u, host, w)) return true;
    return false;
  };
  const isType = (u: Unit | undefined): boolean =>
    u !== undefined &&
    ((u.kind === TOKEN && u.type === "keyword" && d.types.has(u.text)) || isTypeToken(u));

  /**
   * The index of the `>` (or `>>`) that closes the `<` at `i` as template arguments (names,
   * types, `::`, `,`, `*`, `&`, numbers, nested `<…>`, parenthesised function types), within
   * `SCAN` units; -1 otherwise. Sets `evidence` when they can only be types. `header`: template
   * parameters (with `=` defaults).
   */
  const templateClose = (i: number, header: boolean, loose = false): number => {
    let depth = 0;
    evidence = false;
    comma = false;
    for (let k = i; k < n && k < i + SCAN; k++) {
      const u = units[k]!;
      if (u.kind === ID) continue;
      if (u.kind !== TOKEN) return -1;
      const t = u.text;
      const type = u.type;
      if (type === "operator") {
        if (t === "<") {
          if (++depth > 1) evidence = true;
        } else if (t === ">") {
          if (--depth === 0) return k;
        } else if (t === ">>") {
          if (depth === 2) {
            evidence = true;
            return k;
          }
          if (depth < 2) return -1;
          depth -= 2;
        } else if (t === "*" || t === "&" || t === "&&") {
          // `Foo*>`, `T&&,`: a type's (`a < b * c > d` multiplies)
          const after = units[k + 1];
          if (loose && t === "*" && after !== undefined && !isPointer(after)) continue; // `N * 8`
          if (
            after === undefined ||
            !(
              isText(after, ">") ||
              isText(after, ">>") ||
              isText(after, ",") ||
              isText(after, ")") ||
              isPointer(after) ||
              isKeyword(after, "const") ||
              (header && isOp(after, "=")) || // `T * = nullptr`
              (isText(after, ".") && isText(units[k + 2], "."))
            )
          )
            return -1;
          evidence = true;
        } else if (!(
          (header && t === "=") ||
          // `bitset<N / 8>` in a type's place
          (loose && (t === "+" || t === "-" || t === "/" || t === "%"))
        ))
          return -1;
      } else if (type === "punctuation") {
        if (t === ",") {
          if (depth === 1) comma = true;
          continue;
        }
        if (t === "." && isText(units[k + 1], ".") && isText(units[k + 2], ".")) {
          evidence = true;
          k += 2;
        } else if (t === "(" || t === "[") {
          const p = partner[k]!;
          if (p < 0 || p >= i + SCAN) return -1;
          if (p === k + 1 && t === "[") evidence = true; // `T[]`
          k = p;
        } else return -1;
      } else if (type === "double-colon" || isTypeToken(u)) {
        evidence = true;
      } else if (isFunction(u) && isPunct(units[k + 1], "(")) {
        // `function<T()>`, `function<void(int)>`: Prism's `T(` (its parentheses come next)
      } else if (type === "keyword") {
        if (
          d.types.has(t) ||
          d.specifiers.has(t) ||
          t === "typename" ||
          t === "template" ||
          t === "class" ||
          t === "struct" ||
          t === "enum"
        )
          evidence = true;
        else if (t !== "nullptr") return -1;
      } else if (!(type === "number" || type === "boolean" || type === "constant")) return -1;
    }
    return -1;
  };

  /** Template arguments `<…>` from `i` to `c`: their names are types. */
  const typeArguments = (i: number, c: number): void => {
    for (let k = i + 1; k < c; k++) {
      const u = units[k]!;
      if (u.kind === ID && !qualifierWord(u) && !arithmetic(units[k - 1]) && !product(k + 1)) {
        set(u, "class-name");
      }
    }
  };
  /** `+`, `-`, `/`, `%`, `*`: a value's operator (`bitset<N * 8>`: `N` is a value). */
  const arithmetic = (u: Unit | undefined): boolean =>
    u !== undefined &&
    u.kind === TOKEN &&
    u.type === "operator" &&
    (u.text === "+" || u.text === "-" || u.text === "/" || u.text === "%" || u.text === "*");
  /** A `*` at `k` that multiplies (a value follows: `N * 8`, `N * M`), or another arithmetic. */
  const product = (k: number): boolean => {
    const u = units[k];
    if (!arithmetic(u)) return false;
    if (u!.text !== "*") return true;
    const a = units[k + 1];
    return a !== undefined && (a.kind === ID || (a.kind === TOKEN && a.type === "number"));
  };

  /**
   * `template <typename T, int N = 3>` from `i` (`<`) to `c`: T: class-name;  N: parameter. The
   * value parameters' names go to `names`.
   */
  const templateParameters = (i: number, c: number, names: string[]): void => {
    let depth = 0;
    let typed = false;
    let value = false;
    for (let k = i; k <= c; k++) {
      const u = units[k]!;
      const t = u.kind === ID ? "" : u.text;
      if (u.kind !== ID) {
        if (t === "<") depth++;
        else if (t === ">") depth--;
        else if (t === ">>") depth -= 2;
        else if (depth === 1 && t === ",") {
          typed = false;
          value = false;
        } else if (depth === 1 && t === "=") value = true;
        else if (isType(u) || isKeyword(u, "typename") || isKeyword(u, "class")) {
          typed = true;
          if (
            isTypeToken(u) &&
            (isKeyword(units[k - 1], "typename") || isKeyword(units[k - 1], "class"))
          )
            declared.add(u.text);
        }
        continue;
      }
      if (qualifierWord(u)) continue;
      const next = units[k + 1];
      if (depth > 1 || isScope(next) || isOp(next, "<")) set(u, "class-name");
      else if (value) {
        // a default: a type's or a value's
        if (isPointer(next)) set(u, "class-name");
      } else if (
        isText(units[k - 1], ".") ||
        isKeyword(units[k - 1], "typename") ||
        isKeyword(units[k - 1], "class")
      ) {
        // `typename... Ts`, `class T` (Prism has most)
        set(u, "class-name");
        declared.add(name(u));
      } else if (next !== undefined && (next.kind === ID || isPointer(next))) {
        set(u, "class-name");
        typed = true;
      } else if (typed && (isText(next, ",") || k + 1 === c || isOp(next, "="))) {
        set(u, "parameter");
        if (u.cls !== undefined && depth === 1) names.push(name(u));
      }
    }
  };

  /**
   * Whether the `(` at `o` holds declarations rather than a C++ variable's initializer (`Foo
   * x(a, b)`): empty, or starts with a type keyword, a specifier, a type, a known type or `T name`.
   */
  const declarative = (o: number): boolean => {
    const u = units[o + 1];
    if (u === undefined) return false;
    if (o + 1 === partner[o]) return true;
    if (u.kind === ID) {
      if (known(u)) return true;
      // `ns::T x`, `ns::T<A> x`
      let k = o + 1;
      while (k < o + 9 && isScope(units[k + 1]) && units[k + 2]?.kind === ID) k += 2;
      const next = units[k + 1];
      if (next !== undefined && next.kind === ID) return !qualifierWord(next);
      if (cpp && isKeyword(next, "auto")) return true; // `Concept auto x`
      if (!tpl || !isOp(next, "<")) return false;
      const c = templateClose(k + 1, false);
      return c >= 0 && (units[c + 1]?.kind === ID || isPointer(units[c + 1]));
    }
    if (u.kind !== TOKEN) return false;
    if (isType(u)) return true;
    if (u.type === "keyword") return d.specifiers.has(u.text) || u.text === "typename";
    return isText(u, ".") && isText(units[o + 2], ".");
  };
  /** What follows a parameter list's `)` at `c` (a body, `const`, `->`, `: x(1)`). */
  const afterParams = (c: number): boolean => {
    const u = units[c + 1];
    if (u === undefined) return false;
    if (isPunct(u, "{")) return true;
    // `f(…) NOEXCEPT {`: a macro for a keyword
    if (u.kind === ID) return isMacro(name(u)) && isPunct(units[c + 2], "{");
    if (u.kind !== TOKEN) return false;
    if (u.type === "keyword") return AFTER_PARAMS.has(u.text);
    return u.type === "operator" && (u.text === "->" || u.text === ":");
  };
  /** What follows a constructor's parameters in a class body (`;`, `= default`, `{`, `: x(1)`). */
  const constructorEnd = (c: number): boolean => {
    const u = units[c + 1];
    return afterParams(c) || isText(u, ";") || isOp(u, "=");
  };
  /** A place an operand starts (a cast's, a lambda's). */
  const operandPlace = (p: Unit | undefined): boolean => {
    if (p === undefined) return false;
    if (p.kind === ID) return false;
    if (p.kind !== TOKEN) return false;
    if (p.type === "operator") return !(p.text === "++" || p.text === "--");
    if (p.type === "punctuation")
      return p.text === "(" || p.text === "," || p.text === "[" || p.text === "{";
    return (
      p.type === "keyword" &&
      (p.text === "return" || p.text === "co_return" || p.text === "co_yield" || p.text === "throw")
    );
  };

  /**
   * `(T) x`, `(T *) p`, `(const T &) r`, `(ns::T) x`, `(struct S) {…}`: a cast's type. Without a
   * pointer, a specifier or a known type, only when what follows can only start an operand (a
   * name, a literal, `!`, `~`, `{`): `(a) - b`, `(a) * b`, `(f)(x)` are expressions. Whether the
   * parentheses are a cast.
   */
  const cast = (i: number, close: number): boolean => {
    if (close - i > 12 || close <= i + 1 || !(operandPlace(prev) || isText(prev, ";")))
      return false;
    let names = 0;
    let pointer = false;
    let keyword = false;
    let single: Unit | undefined;
    for (let k = i + 1; k < close; k++) {
      const u = units[k]!;
      const before = units[k - 1]!;
      if (u.kind === ID) {
        if (qualifierWord(u)) continue;
        // `(a b)`, `(a * b)` are no types
        if (pointer || (before.kind === ID && !qualifierWord(before))) return false;
        names++;
        single = u;
      } else if (isScope(u)) {
        if (!(units[k + 1]?.kind === ID)) return false;
        names--; // `a::b` is one name
      } else if (isPointer(u)) {
        if (k === i + 1) return false;
        pointer = true;
      } else if (isTypeToken(u)) {
        if (pointer) return false;
        keyword = true;
      } else if (u.kind === TOKEN && u.type === "keyword") {
        if (!(d.types.has(u.text) || d.specifiers.has(u.text))) return false;
        keyword = true;
      } else return false;
    }
    const after = units[close + 1];
    if (after === undefined) return false;
    let operand = false;
    let ambiguous = false; // starts an operand, or continues an expression
    if (after.kind === ID) operand = true;
    else if (after.kind === TOKEN) {
      const t = after.type;
      if (t === "operator")
        ambiguous =
          after.text === "-" || after.text === "+" || after.text === "*" || after.text === "&";
      if (t === "operator") operand = after.text === "!" || after.text === "~";
      else if (t === "punctuation") {
        operand = after.text === "{";
        ambiguous = after.text === "(";
      } else
        operand =
          t === "number" ||
          t === "string" ||
          t === "char" ||
          t === "boolean" ||
          t === "constant" ||
          t === "function" ||
          t === "generic-function" ||
          (t === "keyword" && (after.text === "sizeof" || after.text === "this"));
    }
    if (!operand && !ambiguous) return false;
    if (names <= 0 && !keyword) return false;
    const sure =
      pointer || (keyword && names > 0) || (single !== undefined && names === 1 && known(single));
    if (!sure && (ambiguous || names !== 1)) return names <= 0 && keyword && operand;
    for (let k = i + 1; k < close; k++) {
      const u = units[k]!;
      if (u.kind === ID && !qualifierWord(u)) set(u, "class-name");
    }
    return true;
  };

  /** `sizeof(T *)`, `sizeof(Known)`: a type (`sizeof(x)` stays plain). */
  const sizeofType = (i: number, close: number): void => {
    if (close - i > 8) return;
    let sure = false;
    for (let k = i + 1; k < close; k++) {
      const u = units[k]!;
      if (u.kind === ID) {
        if (qualifierWord(u)) continue;
        if (units[k - 1]!.kind === ID || isPointer(units[k - 1])) return;
        if (known(u)) sure = true;
      } else if (isPointer(u)) {
        if (k === i + 1) return;
        sure = true;
      } else if (isScope(u)) {
        if (units[k + 1]?.kind !== ID) return;
      } else if (
        isType(u) ||
        (u.kind === TOKEN && u.type === "keyword" && d.specifiers.has(u.text))
      ) {
        sure = true;
      } else return;
    }
    if (!sure) return;
    for (let k = i + 1; k < close; k++) {
      const u = units[k]!;
      if (u.kind === ID && !qualifierWord(u)) set(u, "class-name");
    }
  };

  /** Resets a statement's (a member's) state at its end. */
  const reset = (f: Frame): void => {
    unbind(f);
    if (f.templ >= 0) {
      scope.unwind(f.templ);
      f.templ = -1;
    }
    f.captures = undefined;
    f.body = -1;
    f.start = true;
    f.decl = 0;
    f.spec = false;
    f.typedef = false;
    f.pending = undefined;
    f.header = false;
    f.label = false;
    f.init = false;
    f.trailing = false;
    f.afterParams = false;
    f.using = 0;
    f.newType = false;
    f.semantic = false;
    f.property = false;
    f.method = false;
  };

  /** Unwinds the parameters bound in `f` that no body took. */
  function unbind(f: Frame): void {
    if (f.bound >= 0) {
      scope.unwind(f.bound);
      f.bound = -1;
    }
  }
  /** A local's declaration: hides a visible parameter of its name. */
  function hide(u: Unit): void {
    if (scope.size === 0) return;
    const b = scope.lookup(u, host);
    if (b !== undefined) scope.bind(name(u), false, 0);
  }
  /** A plain name in code: a parameter's use, if one is visible (not `::x`, `goto x`). */
  function use(u: Unit): void {
    if (scope.size === 0 || u.cls !== undefined || isScope(prev) || isKeyword(prev, "goto")) return;
    const b = scope.lookup(u, host);
    if (b !== undefined && b.param) set(u, "parameter");
  }

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const t = u.kind === ID ? "" : u.text;
    const justClosed = closed;
    closed = undefined;

    // ---- closing brackets
    if (u.kind === TOKEN && u.type === "punctuation" && (t === ")" || t === "]" || t === "}")) {
      if (partner[i]! >= 0 && stack.length > 1) {
        let popped: Frame;
        do {
          popped = stack.pop()!;
          unbind(popped);
          if (popped.mark >= 0) scope.unwind(popped.mark);
        } while (popped.close !== i && stack.length > 1);
        const parent = stack[stack.length - 1]!;
        closed = popped;
        if (popped.close === i && popped.role === Role.Params) {
          if (!popped.bad) {
            if (popped.lone !== undefined) for (const x of popped.lone) set(x, "class-name");
          } else if (popped.typeAt >= 0) units[popped.typeAt]!.cls = undefined;
        }
        if (
          popped.close === i &&
          popped.role === Role.Params &&
          popped.binds &&
          popped.names !== undefined &&
          parent.role !== Role.Params
        ) {
          // a parameter list: its names are visible from here, for the body that follows
          unbind(parent);
          parent.bound = scope.mark;
          for (const p of popped.names) scope.bind(p, true, 0);
        }
        // a `for (int x …)`'s names: to the end of its `{` body (else of the block around it)
        if (popped.close === i && popped.loop >= 0 && scope.mark > popped.loop)
          parent.body = popped.loop;
        if (t === "}") {
          if (popped.role === Role.ClassBody && popped.name === "@") {
            reset(parent); // Objective-C's instance variables
          } else if (popped.role === Role.ClassBody || popped.role === Role.EnumBody) {
            // `struct {…} s;`: a name may follow
            parent.decl = 1;
            parent.start = false;
            parent.header = false;
          } else if (popped.role === Role.Block && parent.role !== Role.Init) {
            reset(parent);
          }
        } else if (t === ")") {
          parent.afterParams = popped.role === Role.Params;
        }
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- `using a::b;`, `using namespace std;`: left alone
    if (f.using === 2) {
      if (t === ";") reset(f);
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

    if (
      u.nl &&
      justClosed?.role === Role.Call &&
      f.decl === 0 &&
      !f.start &&
      (f.role === Role.Block || f.role === Role.ClassBody) &&
      (u.kind === ID || isTypeToken(u) || isFunction(u)) &&
      isPunct(prev, ")")
    ) {
      // `FOO(x)` alone on its line, a macro for a statement: the next line starts another
      const callee = units[partner[i - 1]! - 1];
      if (isFunction(callee) && callee!.flag && isMacro(callee!.text)) reset(f);
    }
    let to = i;
    if (u.kind === ID) to = ident(i, u, f, next);
    else if (u.kind === TOKEN && u.type === "keyword") to = keyword(i, u, f, next);
    else if (isPunct(u, "(")) to = paren(i, f);
    else if (isPunct(u, "{")) brace(i, f, justClosed);
    else if (isPunct(u, "[")) to = bracket(i, f, justClosed);
    else to = other(i, u, f, next, justClosed);
    if (to !== i) {
      // a span read at once (template arguments, an attribute)
      prev2 = units[to - 1];
      prev = units[to];
      i = to;
    } else {
      prev2 = prev;
      prev = u;
    }
  }

  if (words !== undefined) for (const u of words) u.cls = undefined;

  /** A template's arguments after the name at `i` (when `sure`, or with `evidence`): to skip to. */
  function template(i: number, sure: boolean, after?: (u: Unit | undefined) => boolean): number {
    const c = templateClose(i + 1, false, sure);
    // (`a < b > ::c`, `a < b > {` compare nothing anyone writes: `A<B>::c`, `A<B>{}` are a
    // template's)
    if (
      c < 0 ||
      !(sure || evidence || isScope(units[c + 1]) || isPunct(units[c + 1], "{")) ||
      (after !== undefined && !after(units[c + 1]))
    )
      return -1;
    typeArguments(i + 1, c);
    return c;
  }

  // ---- identifiers
  function ident(i: number, u: Unit, f: Frame, next: Unit | undefined): number {
    if (f.binding) {
      hide(u); // `auto [a, b]`
      return i;
    }
    if (f.semantic) return i; // HLSL's `: SV_Target`, `: register(b0)`
    const dotted = (isText(prev, ".") && !isText(prev2, ".")) || (isOp(prev, "->") && !f.trailing);
    const scoped = isScope(prev);
    f.afterParams = false;
    if (
      f.message &&
      !dotted &&
      endsOperand(prev) &&
      (isText(next, ":") || i + 1 === f.close) &&
      // (`[a b:(T)x]`: a cast's operand)
      !(isPunct(prev, ")") && isText(units[partner[i - 1]! - 1], ":"))
    ) {
      // Objective-C's `[a sel:b sel2:c]`, `[a sel]`: the selector's parts
      set(u, "function");
      return i;
    }
    if (dotted) {
      // `{ .x = 1 }`: a designator; `s.x`, `p->x`: a member
      if (isPunct(prev, ".") && (isPunct(prev2, "{") || isPunct(prev2, ",")) && isOp(next, "="))
        set(u, "property");
      else set(u, isPunct(next, "(") ? "function" : "property-access");
      f.start = false;
      return i;
    }
    if (isPunct(next, "(")) {
      // a call or a declared function Prism misses (a name beyond ASCII)
      set(u, "function");
      u.flag = f.start;
      f.start = false;
      return i;
    }
    if (cpp && isScope(next)) {
      // `std::`, `A::`: a namespace's or a class's (the statement's start is kept)
      set(u, "class-name");
      return i;
    }
    if (f.pending === Role.Block) return i; // a namespace's name
    if (f.header) {
      // `union U`, `struct alignas(8) S`, `class A final : B, C`: the class, its bases
      const macro = f.head !== "" && isMacro(f.head) && (prev!.kind === ID || isTypeToken(prev));
      if (
        (f.head === "" &&
          (isKeyword(prev) || isPunct(prev, ")") || isPunct(prev, "]")) &&
          !isKeyword(prev, "final")) ||
        // `class API A : B {`: a macro before the name
        (macro &&
          (isPunct(next, "{") || isOp(next, ":") || isKeyword(next, "final") || isOp(next, "<")))
      ) {
        set(u, "class-name");
        f.head = name(u);
        declared.add(f.head);
        if (tpl && isOp(next, "<")) return Math.max(i, template(i, true));
        return i;
      }
      if (
        isOp(prev, ":") ||
        isText(prev, ",") ||
        scoped ||
        (isKeyword(prev) && (ACCESS.has(prev!.text) || prev!.text === "virtual"))
      ) {
        set(u, "class-name");
        if (tpl && isOp(next, "<")) return Math.max(i, template(i, true));
        return i;
      }
      // `struct S s`: a declarator follows the type
      f.header = false;
      f.pending = undefined;
    }
    if (f.newType || f.trailing || f.using === 1) {
      // `new T`, `-> T`, `using X = T`
      set(u, "class-name");
      f.newType = false;
      if (f.using === 1 && isOp(next, "=")) declared.add(name(u));
      if (tpl && isOp(next, "<")) return Math.max(i, template(i, true));
      return i;
    }
    if (f.label) {
      f.start = false;
      return i;
    }
    switch (f.role) {
      case Role.Params:
        return parameter(i, u, f, next);
      case Role.ClassBody:
        return member(i, u, f, next);
      case Role.EnumBody:
        if (f.start) {
          set(u, "property");
          f.start = false;
          return i;
        }
        return expression(i, u, f, next, scoped); // a value: `A = is_const<T>::value`
      case Role.Block:
        return statement(i, u, f, next, scoped);
      default:
        return expression(i, u, f, next, scoped);
    }
  }

  /** A name in an expression: plain, but a known template's (`vector<int>{}`, `ns::T<U>()`). */
  function expression(
    i: number,
    u: Unit,
    f: Frame,
    next: Unit | undefined,
    scoped: boolean,
  ): number {
    f.start = false;
    if (
      cpp &&
      f.role === Role.Other &&
      isOp(next, "=") &&
      (isPunct(prev, "[") || isPunct(prev, ",") || isOp(prev, "&")) &&
      units[partner[f.close] ?? -1]?.flag === true
    ) {
      // a lambda's init-capture (`[y = x]`): a name of its body's
      if (scope.size > 0 && scope.lookup(u, host) !== undefined) {
        const around = stack[stack.length - 2];
        if (around !== undefined) (around.captures ??= []).push(name(u));
      }
      return i;
    }
    if (
      cpp &&
      isPunct(next, "{") &&
      // (`[n, i{0}]`: a lambda's capture)
      !(isPunct(units[f.close], "]") && units[partner[f.close] ?? -1]?.flag === true) &&
      (scoped ||
        (operandPlace(prev) &&
          !(isPointer(prev) && (prev2?.kind === ID || isTypeToken(prev2) || isType(prev2))))) &&
      !isMacro(name(u))
    ) {
      // `return Foo{1}`, `throw E{…}`, `{ A{1}, ns::B{x} }`: a type's value (a variable's name
      // takes no braces in an expression; `T *x{p}` declares one)
      set(u, "class-name");
      return i;
    }
    if (tpl && isOp(next, "<")) {
      // (`A<B>::c`: a template's, see `template`)
      const c = template(
        i,
        known(u),
        (a) =>
          (scoped || known(u) || isScope(a) || isPunct(a, "{")) &&
          (isPunct(a, "(") || isPunct(a, "{") || isScope(a) || a?.kind === ID),
      );
      if (c >= 0) {
        set(u, "class-name");
        return c;
      }
    }
    use(u);
    return i;
  }

  /** A name in a parameter list: its type, or the parameter it declares. */
  function parameter(i: number, u: Unit, f: Frame, next: Unit | undefined): number {
    if (f.decl === 3) return expression(i, u, f, next, false);
    if (f.decl === 2 || qualifierWord(u)) return i;
    if (tpl && isOp(next, "<")) {
      const c = template(i, true);
      if (c >= 0) {
        set(u, "class-name");
        f.decl = 1;
        return c;
      }
    }
    const ends =
      isText(next, ",") ||
      i + 1 === f.close ||
      isOp(next, "=") ||
      isPunct(next, "[") ||
      isKeyword(next, "__attribute__") ||
      (d.hlsl && isText(next, ":"));
    if (f.decl === 1 && next?.kind === ID && !qualifierWord(next) && typed(prev)) {
      const k = i + 2;
      if (
        isMacro(name(next)) &&
        !isMacro(name(u)) &&
        (isText(units[k], ",") || k === f.close || isOp(units[k], "=") || isPunct(units[k], "["))
      ) {
        // `int argc UNUSED`, `T x GUARDED_BY(m)`: the parameter, then a macro for an attribute
        set(u, "parameter");
        if (u.cls !== undefined) (f.names ??= []).push(name(u));
        f.decl = 2;
        return i;
      }
      // `T *RESTRICT p`, `T API *p`: a macro for a qualifier (no type after a `*`)
      if (isPointer(prev)) return i;
    }
    if (typeFollowsAt(i)) {
      set(u, "class-name");
      declared.add(name(u));
      f.decl = 1;
    } else if (f.decl === 1 && ends && !onlySpecifiers(i)) {
      set(u, "parameter");
      if (u.cls !== undefined) (f.names ??= []).push(name(u));
      f.decl = 2;
    } else if (
      (f.decl === 1 || (f.decl === 0 && f.sure)) &&
      (isText(next, ",") || i + 1 === f.close || (f.decl === 0 && isOp(next, "=")))
    ) {
      // an unnamed parameter's type: `f(const Foo)`; C++'s `f(Foo, Bar)`, `f(Foo = {})` (at the
      // list's end: `MACRO\n f(x, "a")` calls)
      if (f.decl === 1) set(u, "class-name");
      else (f.lone ??= []).push(u);
      f.decl = 2;
    }
    return i;
  }

  /** A type's before a declarator: a type keyword, a type, a pointer, a template's `>`. */
  function typed(p: Unit | undefined): boolean {
    return (
      p !== undefined &&
      (isType(p) ||
        isPointer(p) ||
        isOp(p, ">") ||
        isOp(p, ">>") ||
        (p.kind === ID && p.cls === "class-name"))
    );
  }

  /** `f(int n)`, `f(a) {` at `k`: a function's name and declared parameters, or a body. */
  function declaredFunction(k: number): boolean {
    if (!isFunction(units[k]) || !isPunct(units[k + 1], "(")) return false;
    const c = partner[k + 1]!;
    return c >= 0 && (afterParams(c) || declarative(k + 1));
  }

  /** `GUARDED_BY(m)` at `k`, after a declarator: a macro for an attribute (`P_((int a))` declares). */
  function attributeMacro(k: number): boolean {
    const m = units[k];
    return (
      isFunction(m) && isMacro(m!.text) && isPunct(units[k + 1], "(") && !isPunct(units[k + 2], "(")
    );
  }

  /** Only specifiers before the name at `i` in its parameter (`const Foo`): it is the type. */
  function onlySpecifiers(i: number): boolean {
    let k = i - 1;
    while (k > i - 5) {
      const p = units[k];
      if (p === undefined || p.kind !== TOKEN) return false;
      if (p.type !== "keyword") return k < i - 1 && (isText(p, ",") || isPunct(p, "("));
      if (!d.specifiers.has(p.text) || isType(p)) return false;
      k--;
    }
    return false;
  }

  /** What follows the name at `i` makes it a type: a name, `*`, `&`, `const`, `...` (a pack). */
  function typeFollowsAt(i: number): boolean {
    const next = units[i + 1];
    if (next === undefined) return false;
    if (isText(next, ".")) return isText(units[i + 2], ".") && isText(units[i + 3], ".");
    return (
      (next.kind === ID && !qualifierWord(next)) ||
      isFunction(next) ||
      (isTypeToken(next) && isScope(units[i + 2])) ||
      isPointer(next) ||
      isKeyword(next, "const") ||
      isKeyword(next, "volatile") ||
      (cpp && (isKeyword(next, "operator") || isKeyword(next, "auto"))) // (`Concept auto x`)
    );
  }

  /** A name in a struct's or class's body: a member's type or the field it declares. */
  function member(i: number, u: Unit, f: Frame, next: Unit | undefined): number {
    f.start = false;
    if (f.init && isPunct(next, "{")) {
      set(u, "property");
      return i;
    }
    if (f.decl === 3 || f.decl === 4) return expression(i, u, f, next, false);
    if (qualifierWord(u)) return i;
    if (f.decl === 0 && isOp(next, ":")) {
      f.label = true; // Qt's `signals:`
      return i;
    }
    if (f.decl <= 1 && tpl && isOp(next, "<")) {
      const c = template(i, true);
      if (c >= 0) {
        set(u, "class-name");
        if (!isScope(units[c + 1])) f.decl = 1;
        return c;
      }
    }
    if (f.decl === 1 && typed(prev) && (isFunction(next) || next?.kind === ID)) {
      if (isMacro(name(u))) return i; // `void CALLBACK f(`: a calling convention
      if (attributeMacro(i + 1)) {
        // `int x GUARDED_BY(m);`: the field, then a macro for an attribute
        if (f.typedef) {
          set(u, "class-name");
          declared.add(name(u));
        } else set(u, "property");
        f.decl = 2;
        return i;
      }
    }
    if (f.decl <= 1 && typeFollowsAt(i)) {
      set(u, "class-name");
      declared.add(name(u));
      f.decl = 1;
    } else if (
      f.decl === 1 &&
      next !== undefined &&
      next.kind !== ID &&
      (next.text === ";" ||
        next.text === "," ||
        next.text === "=" ||
        next.text === "[" ||
        next.text === "{" ||
        next.text === ":")
    ) {
      if (f.typedef) {
        set(u, "class-name");
        declared.add(name(u));
      } else set(u, "property");
      f.decl = 2;
    }
    return i;
  }

  /** A name in a block: a declaration's type (where it can only be one), or plain. */
  function statement(
    i: number,
    u: Unit,
    f: Frame,
    next: Unit | undefined,
    scoped: boolean,
  ): number {
    if (f.init && isPunct(next, "{")) {
      set(u, "property");
      return i;
    }
    if (f.decl === 3 || f.decl === 4) return expression(i, u, f, next, scoped);
    if (qualifierWord(u)) return i;
    const start = f.start || (f.spec && f.decl === 0);
    if (f.typedef) {
      f.start = false;
      if (f.decl <= 1 && tpl && isOp(next, "<")) {
        const c = template(i, true);
        if (c >= 0) {
          set(u, "class-name");
          f.decl = 1;
          return c;
        }
      }
      if (f.decl <= 1 && typeFollowsAt(i)) {
        set(u, "class-name");
        f.decl = 1;
      } else if (f.decl === 1) {
        // the type's name
        set(u, "class-name");
        declared.add(name(u));
        f.decl = 2;
      }
      return i;
    }
    if (f.decl === 1) {
      // the declared name (a local: plain); `int WINAPI f(`, `API T *f(`: a calling convention,
      // a macro before the type
      f.start = false;
      if (tpl && isOp(next, "<")) {
        // `T A<B>::f(`: the declarator's qualifier
        const c = template(i, true, isScope);
        if (c >= 0) {
          set(u, "class-name");
          return c;
        }
      }
      if (
        isPointer(next) &&
        prev !== undefined &&
        prev.kind === ID &&
        prev.cls === "class-name" &&
        pointerDeclaration(i + 1)
      ) {
        // `API T *f(`, `__give T *x = …`: the type is the second name (the macro keeps the type
        // colour, as tree-sitter's)
        set(u, "class-name");
        declared.add(name(u));
        return i;
      }
      if (
        !(
          next !== undefined &&
          (next.kind === ID || isFunction(next) || isPointer(next) || isType(next))
        ) ||
        // `int x GUARDED_BY(m) = 0;`: the variable, then a macro for an attribute
        (attributeMacro(i + 1) && !isMacro(name(u)) && typed(prev))
      ) {
        f.decl = 2;
        f.pending = undefined;
        if (f.property)
          set(u, "property"); // Objective-C's `@property T *name;`
        else hide(u); // a local (`int x = …`): it hides a parameter `x`
      }
      return i;
    }
    if (d.shader && f.spec && f.decl === 0 && isPunct(next, "{") && partner[i + 1]! > i) {
      // GLSL's interface block `uniform Block { … } b;`: its type, its fields
      set(u, "class-name");
      declared.add(name(u));
      f.pending = Role.ClassBody;
      f.start = false;
      return i;
    }
    if (!start || f.decl !== 0) return expression(i, u, f, next, scoped);
    f.start = false;
    if ((isOp(next, ":") || (objc && isPunct(next, ":"))) && !scoped) {
      f.label = true; // a statement's label
      return i;
    }
    if (cpp && isPunct(next, "{") && !scoped && isMacro(name(u))) {
      // `NS_START {`: a macro opening a namespace (`Foo{1};` makes a value: not a macro's name)
      f.pending = Role.Block;
      return i;
    }
    if (tpl && isOp(next, "<")) {
      // `vector<int> v;` (`a < b > c;` compares); `Vec<D> v = x;`, `Vec<D> v{x}`, `A<B> &r = x`
      // declare (`(a < b > c) = x` assigns to no lvalue), and so does `Vec<D> API f(` (two names)
      const end = templateClose(i + 1, false);
      const listed = comma;
      const c = template(
        i,
        scoped ||
          known(u) ||
          f.spec ||
          (end >= 0 &&
            (initialized(end + 1) ||
              (conventionBefore(end + 1) && isFunction(units[end + 2])) ||
              // `auto_ptr<T> f(int n)`, `Vec<T> f(a) {`: a function's declaration
              declaredFunction(end + 1) ||
              // `SmallVector<T, 2> v;` (`a < b, 2 > v` compares for nothing)
              (listed && units[end + 1]?.kind === ID))),
        (a) =>
          a !== undefined &&
          (a.kind === ID ||
            isFunction(a) ||
            isPointer(a) ||
            isScope(a) ||
            // `vector<T> A::f(`: Prism's `A`
            (isTypeToken(a) && isScope(units[end + 2]))),
      );
      if (c >= 0) {
        set(u, "class-name");
        if (isScope(units[c + 1])) f.start = true;
        else f.decl = 1;
        return c;
      }
      return expression(i, u, f, next, scoped);
    }
    if (
      next !== undefined &&
      ((next.kind === ID && !qualifierWord(next)) ||
        isFunction(next) ||
        // `T A::f(`, `T A<B>::f(`: Prism's `A`
        (isTypeToken(next) && (isScope(units[i + 2]) || (tpl && isOp(units[i + 2], "<")))) ||
        isKeyword(next, "const") ||
        isKeyword(next, "volatile") ||
        (cpp && isKeyword(next, "operator")))
    ) {
      // `Foo x`, `Foo f(`, `Foo const *p`, `Foo operator+(`
      set(u, "class-name");
      declared.add(name(u));
      f.decl = 1;
      return i;
    }
    if (isPointer(next)) {
      if (
        known(u) ||
        f.spec ||
        pointerDeclaration(i + 1) ||
        pointerList(i + 1) ||
        pointerAlone(i + 1)
      ) {
        set(u, "class-name");
        declared.add(name(u));
        f.decl = 1;
      } else use(u); // (`x * y;`, `x & 1;` where `x` is a parameter: an expression)
      return i;
    }
    use(u);
    return i;
  }

  /**
   * `Foo *p = …`, `Foo *f(int a)`, `Foo **f(…) {`, C++'s `Foo &r = …`: from the `*` at `k`, a
   * declaration (`a * b;` stays ambiguous; `a * b = c` assigns to no lvalue).
   */
  function pointerDeclaration(k: number): boolean {
    let m = k;
    while (m < k + 4 && (isPointer(units[m]) || isKeyword(units[m], "const"))) m++;
    let target = units[m];
    if (target === undefined) return false;
    if (cpp && isKeyword(target, "operator")) return true; // `T& operator=(`
    // `T *A::f(`, `T &a::B::f(`: a member function's definition
    while (
      cpp &&
      m < k + 12 &&
      (target.kind === ID || isTypeToken(target)) &&
      isScope(units[m + 1])
    )
      target = units[(m += 2)];
    if (target === undefined) return false;
    if (target.kind === ID) return isOp(units[m + 1], "=") && (cpp || !isOp(units[k], "&"));
    if (!isFunction(target) || !isPunct(units[m + 1], "(")) return false;
    const c = partner[m + 1]!;
    return c >= 0 && (isPunct(units[c + 1], "{") || declarative(m + 1));
  }

  /**
   * `T API f(`, `vector<T> CALL f(`: from the name at `k`, a macro (a calling convention, an
   * export) between a declaration's type and its function's name (`HANDLE h(a & b)` declares a
   * variable: nothing before its type).
   */
  function conventionBefore(k: number): boolean {
    const m = units[k];
    if (m === undefined || m.kind !== ID || !isMacro(name(m))) return false;
    const t = units[k - 1];
    return t !== undefined && (t.kind === ID || isType(t) || isOp(t, ">") || isPointer(t));
  }

  /** `T *a, *b;`: from the `*` at `k`, a list of pointers (`a * b, *c;` multiplies for nothing). */
  function pointerList(k: number): boolean {
    let m = k;
    while (m < k + 4 && isOp(units[m], "*")) m++;
    return (
      m > k &&
      units[m]?.kind === ID &&
      isPunct(units[m + 1], ",") &&
      isOp(units[m + 2], "*") &&
      units[m + 3]?.kind === ID &&
      (isText(units[m + 4], ";") ||
        isText(units[m + 4], ",") ||
        isOp(units[m + 4], "=") ||
        isPunct(units[m + 4], "["))
    );
  }

  /**
   * C++'s `x = …`, `x{…}`, `*x = …`, `&x = …` at `k`: after a template's `>`, a declared variable
   * with its initializer (an expression can't assign to `a < b > x`).
   */
  function initialized(k: number): boolean {
    let m = k;
    while (m < k + 4 && (isPointer(units[m]) || isKeyword(units[m], "const"))) m++;
    const target = units[m];
    if (target === undefined || target.kind !== ID) return false;
    const after = units[m + 1];
    return isOp(after, "=") || (isPunct(after, "{") && m === k);
  }

  function keyword(i: number, u: Unit, f: Frame, next: Unit | undefined): number {
    const k = u.text;
    if (!AFTER_PARAMS.has(k)) f.afterParams = false;
    if (objc && k.charCodeAt(0) === 0x40) return at(i, k, f, next);
    if (d.attributes.has(k) && isPunct(next, "(") && partner[i + 1]! > i) {
      // `__attribute__((…))`, `alignas(…)`: no part of the declaration
      const c = partner[i + 1]!;
      if (k === "static_assert" || k === "_Static_assert") {
        // (an assertion's condition is code: members, its parameters' uses)
        for (let m = i + 2; m < c; m++) {
          const x = units[m]!;
          if (x.kind !== ID) continue;
          const before = units[m - 1]!;
          if ((isText(before, ".") && !isText(units[m - 2], ".")) || isOp(before, "->")) {
            if (!isPunct(units[m + 1], "(")) set(x, "property-access");
          } else if (scope.size > 0 && !isScope(before) && !isPunct(units[m + 1], "(")) {
            const b = scope.lookup(x, host);
            if (b !== undefined && b.param) set(x, "parameter");
          }
        }
      }
      return c;
    }
    if (f.role === Role.Params) {
      if (f.decl === 0 && (d.types.has(k) || d.specifiers.has(k) || k === "typename")) f.decl = 1;
      if (k === "struct" || k === "union" || k === "enum" || k === "class") f.header = false;
      return i;
    }
    if (k === "operator") {
      f.start = false;
      return i;
    }
    if (
      k === "typename" &&
      cpp &&
      f.decl === 0 &&
      (f.role === Role.Block || f.role === Role.ClassBody)
    ) {
      // `typename A<T>::type f(`: a type follows (the start is kept)
      f.spec = true;
      return i;
    }
    if (d.specifiers.has(k)) {
      // keeps the start
      f.spec = true;
      if (k === "typedef") f.typedef = true;
      return i;
    }
    if (k === "struct" || k === "union" || k === "class" || k === "enum") {
      if (f.role === Role.Block || f.role === Role.ClassBody) {
        if (!(isKeyword(prev, "enum") && (k === "class" || k === "struct"))) {
          f.pending = k === "enum" ? Role.EnumBody : Role.ClassBody;
          f.header = true;
          f.head = "";
        }
        if (f.decl === 0) f.decl = 1;
      }
      f.start = false;
      return i;
    }
    if (d.shader && (k === "cbuffer" || k === "tbuffer") && next?.kind === ID) {
      // HLSL's `cbuffer Name : register(b0) {`: its names are globals (plain)
      set(next, "class-name");
      declared.add(name(next));
      f.pending = Role.Block;
      f.start = false;
      return i + 1;
    }
    if (k === "namespace") {
      if (isKeyword(prev, "using")) {
        f.using = 2;
        return i;
      }
      f.pending = Role.Block;
      f.start = false;
      return i;
    }
    if (k === "using") {
      f.using = next?.kind === ID && isOp(units[i + 2], "=") ? 1 : 2;
      f.start = false;
      return i;
    }
    if (k === "template") {
      if (isOp(next, "<")) {
        // `template <…>`: the declaration starts after it
        const c = templateClose(i + 1, true);
        if (c >= 0) {
          const names: string[] = [];
          templateParameters(i + 1, c, names);
          if (names.length) {
            // visible to the end of the declaration it starts (its `;`, or its body's `}`)
            if (f.templ < 0) f.templ = scope.mark;
            for (const p of names) scope.bind(p, true, 0);
          }
          return c;
        }
      }
      return i;
    }
    if (k === "new") {
      f.newType = true;
      return i;
    }
    f.newType = false;
    if (NAMED_CASTS.has(k) && isOp(next, "<")) {
      const c = templateClose(i + 1, false);
      if (c >= 0) {
        typeArguments(i + 1, c);
        return c;
      }
      return i;
    }
    if (ACCESS.has(k) && f.role === Role.ClassBody) return i;
    if (k === "case" || k === "default") {
      f.label = !isOp(prev, "=");
      f.start = false;
      return i;
    }
    if (k === "else" || k === "do" || k === "try") {
      f.start = true;
      f.decl = 0;
      return i;
    }
    if (d.types.has(k)) {
      if (
        (f.role === Role.Block || f.role === Role.ClassBody) &&
        f.decl === 0 &&
        !(d.constructors && isPunct(next, "(")) // (`vec3(1.0)` makes a value)
      )
        f.decl = 1;
      f.start = false;
      return i;
    }
    f.start = false;
    return i;
  }

  function paren(i: number, f: Frame): number {
    const close = partner[i]!;
    const p = prev;
    const p2 = prev2;
    let role = Role.Other;
    let isCast = false;
    let binds = true;
    let sure = false;
    /** C's too: a function pointer's, a prototype's (only a definition lists names alone, K&R's). */
    let c = false;
    let typeAt = -1;
    // (a `for`'s or a condition's head holds no function's declaration)
    const holder = (f.role === Role.Block && f.loop < 0) || f.role === Role.ClassBody;
    /** The name before the `(` is a function's, not a macro's (`F(a, b)`: anything). */
    const named = p !== undefined && !isMacro(name(p));
    f.newType = false;
    f.afterParams = false;
    if (f.header) {
      f.header = false;
      f.pending = undefined;
    }
    if (close < 0) {
      role = Role.Other;
    } else if (i === f.fnParams) {
      // `(*f)(int a)`: a function pointer's parameters
      role = Role.Params;
      f.fnParams = -1;
      binds = false;
      sure = true;
      c = true;
    } else if (isKeyword(p, "catch") || isKeyword(p, "@catch")) {
      role = Role.Params;
      sure = true;
    } else if (
      objc &&
      (isOp(p, "^") || (isOp(p2, "^") && (p!.kind === ID || isFunction(p)))) &&
      isPunct(units[close + 1], "{")
    ) {
      // Objective-C's block `^(int x) {…}`, `^BOOL(id obj) {…}`
      role = Role.Params;
      sure = true;
    } else if (cpp && isKeyword(p, "requires") && isPunct(units[close + 1], "{")) {
      // `requires (T t) { t.f(); }`: the requirement's parameters
      role = Role.Params;
      sure = true;
    } else if (f.role === Role.Params && p === units[partner[f.close]!] && close + 1 === f.close) {
      // `int f P_((int a))`: a prototype through a macro
      role = Role.Params;
    } else if (
      isKeyword(p, "for") ||
      // C++'s `if (auto x = f(); x)`, `while (T *p = next())`, `switch (auto k = g(); k)`: a
      // condition may declare (its names last as a `for` head's)
      (cpp &&
        (isKeyword(p, "if") ||
          isKeyword(p, "while") ||
          isKeyword(p, "switch") ||
          (isKeyword(p, "constexpr") && isKeyword(p2, "if"))))
    ) {
      const fr = frame(Role.Block, close);
      fr.loop = scope.mark;
      stack.push(fr);
      f.start = false;
      return i;
    } else if (isKeyword(p) && SIZEOF.has(p!.text)) {
      sizeofType(i, close);
    } else if (
      cpp &&
      (isKeyword(p2, "operator") || isKeyword(units[i - 3], "operator")) &&
      !isKeyword(p, "operator")
    ) {
      // `operator==(`, `operator bool(`, `operator()(`, `operator[](`, `operator"" _x(`: declared
      // after a type, in a class or before a body (`A::operator()(x);` calls one)
      if (
        f.decl !== 3 &&
        ((holder && f.decl === 1) || f.role === Role.ClassBody || afterParams(close))
      ) {
        role = Role.Params;
        f.decl = 4;
        sure = true;
      } else role = Role.Call;
    } else if (cpp && isPunct(p, "]") && partner[i - 1]! >= 0 && units[partner[i - 1]!]!.flag) {
      role = Role.Params; // a lambda's
      sure = true;
    } else if (functionPointer(i, close, f, p)) {
      // `int (*f)(int)`, `void (*cb)(int)`, `void (WINAPI *cb)(int)`: a function pointer's name
      // (Prism's `*_t` stays)
      const id = units[close - 1]!;
      if (id.kind === ID) {
        if (f.role === Role.Params) {
          set(id, "parameter");
          if (id.cls !== undefined) (f.names ??= []).push(name(id));
        } else if (f.typedef) {
          set(id, "class-name");
          declared.add(name(id));
        } else if (f.role === Role.ClassBody || f.property) set(id, "property");
      }
      f.decl = 2;
      if (isPunct(units[close + 1], "(")) f.fnParams = close + 1;
      return close;
    } else if (
      holder &&
      f.decl === 1 &&
      (isFunction(p) ||
        p?.kind === ID ||
        // `void foo_t(`: a name Prism takes for a type (C's `*_t`)
        (isTypeToken(p) && (isType(p2) || isPointer(p2) || p2?.kind === ID))) &&
      !isText(p2, ".") &&
      !isOp(p2, "->") &&
      (!cpp ||
        f.role === Role.ClassBody ||
        declarative(i) ||
        afterParams(close) ||
        conventionBefore(i - 2) ||
        // `static bool f(Foo *p);` (a namespace's variable isn't `a * b`'s)
        (f.ns && pointerParameter(i)))
    ) {
      // `int f(`, `Foo *f(`, `void A::f(` (C++'s `Foo x(a, b)` may be a variable)
      role = Role.Params;
      f.decl = 4;
      sure = named;
      c = isText(units[close + 1], ";");
      // (`TEST_POINT\n log(x, "a");`: a macro, then a call)
      if (p2 !== undefined && p2.kind === ID && p2.cls === "class-name" && p!.nl) typeAt = i - 2;
    } else if (
      f.role === Role.ClassBody &&
      isFunction(p) &&
      f.decl === 0 &&
      ((f.name !== "" && p!.text === f.name) ||
        (p!.flag && declarative(i) && constructorEnd(close)))
    ) {
      // a constructor, a destructor
      role = Role.Params;
      f.decl = 4;
      sure = named;
    } else if (cpp && holder && isFunction(p) && p!.flag && isScope(p2) && afterParams(close)) {
      // `A::A(int x) : …`, `A::f(int x) {`
      role = Role.Params;
      f.decl = 4;
      sure = true;
    } else if (
      holder &&
      f.decl !== 3 &&
      isPunct(p, ")") &&
      partner[i - 1]! >= 0 &&
      isFunction(units[partner[i - 1]! - 1]) &&
      isPunct(units[close + 1], "{") &&
      declarative(i)
    ) {
      // `WRAPPER(int, open)(const char *path, int flags) {`: a function a macro names
      role = Role.Params;
      f.decl = 4;
    } else if (
      p !== undefined &&
      (p.kind === ID ||
        isFunction(p) ||
        isTypeToken(p) ||
        isPunct(p, ")") ||
        isPunct(p, "]") ||
        isOp(p, ">"))
    ) {
      role = Role.Call;
    } else {
      isCast = cast(i, close);
    }
    const fr = frame(role, close);
    fr.cast = isCast;
    fr.binds = binds;
    fr.sure = sure && (cpp || c);
    fr.typeAt = typeAt;
    stack.push(fr);
    f.start = false;
    return i;
  }

  /**
   * `(*f)` at `i` (to `close`), `(WINAPI *f)`, `(__stdcall *f)`: a function pointer's declarator,
   * after a type, in a parameter list or before its parameters (`T (*f)(int)`: Prism takes `T (`
   * for a call).
   */
  function functionPointer(i: number, close: number, f: Frame, p: Unit | undefined): boolean {
    if (!(
      ((f.role === Role.Block && f.loop < 0) ||
        f.role === Role.ClassBody ||
        f.role === Role.Params) &&
      f.decl <= 1 &&
      (f.decl === 1 ||
        f.role === Role.Params ||
        (isFunction(p) && p!.flag && isPunct(units[close + 1], "(")))
    ))
      return false;
    let k = i + 1;
    const c = units[k];
    // a calling convention (then parameters: `(FILE *f)` declares `f`)
    if (
      c !== undefined &&
      c.kind === ID &&
      (qualifierWord(c) || isMacro(name(c))) &&
      isPunct(units[close + 1], "(")
    )
      k++;
    return (
      (isPointer(units[k]) || (objc && isOp(units[k], "^"))) && // (Objective-C's `(^f)`)
      (units[k + 1]?.kind === ID || isTypeToken(units[k + 1])) &&
      k + 2 === close
    );
  }

  /** `(Foo *p, …`, `(ns::Foo &r)` at `o`: a declared parameter (`a * b` multiplies, `a *b` hardly). */
  function pointerParameter(o: number): boolean {
    let k = o + 1;
    while (k < o + 9 && units[k]?.kind === ID && isScope(units[k + 1])) k += 2;
    if (units[k]?.kind !== ID || !isPointer(units[k + 1])) return false;
    let m = k + 1;
    while (m < k + 4 && isPointer(units[m])) m++;
    if (!oneSided(k + 1, m) || units[m]?.kind !== ID) return false;
    const after = units[m + 1];
    return isText(after, ",") || isOp(after, "=") || isPunct(after, "[") || m + 1 === partner[o];
  }

  /**
   * The pointers from `k` to `m` (excluded) between two names touch one of them: `Foo *p`, `Foo*
   * p` declare, as people write them (`a * b`, `a*b` multiply).
   */
  function oneSided(k: number, m: number): boolean {
    const a = units[k - 1]!;
    const b = units[m];
    const left =
      a.kind === ID && a.at + 1 === units[k]!.at && a.end === (host[a.at] as string).length;
    const right =
      b !== undefined && b.kind === ID && b.offset === 0 && b.at === units[m - 1]!.at + 1;
    return left !== right;
  }

  /** `Foo *p;`, `Foo* p, *q;`, `Foo *a[3];`: from the `*` at `k`, a declaration (see `oneSided`). */
  function pointerAlone(k: number): boolean {
    let m = k;
    while (m < k + 4 && isOp(units[m], "*")) m++;
    if (!oneSided(k, m) || units[m]?.kind !== ID) return false;
    const after = units[m + 1];
    return (
      isText(after, ";") ||
      isText(after, ",") ||
      isPunct(after, "[") ||
      (objc && isKeyword(after, "in")) // `for (T *x in xs)`
    );
  }

  // ---- Objective-C
  //
  //   @interface Foo<T> : Bar <P, Q>   Foo, T, Bar, P, Q: class-name (a category `(Cat)` stays plain)
  //   @property (nonatomic) T *name;  T: class-name;  name: property
  //   - (T *)sel:(U)a with:(V *)b {    sel, with: function;  T, U, V: class-name;  a, b: parameter
  //   [obj sel:x with:y], [obj sel]    sel, with: function (a message's selector)
  //   ^(int x) { … }, void (^cb)(int) x: parameter (a block's), cb: as a function pointer's name
  //
  // A message send is a `[…]` where an operand starts (`[a b]` after a name indexes): in it, a
  // name right after an operand is a selector's part when a `:` or the `]` follows (`[a b ? c :
  // d]`: `c` follows `?`). Prism's Objective-C has no `class-name`: struct names, types are ours.

  /** `@interface`, `@property`, `@class`, `@end`, … at `i`: to skip to. */
  function at(i: number, k: string, f: Frame, next: Unit | undefined): number {
    if (
      k === "@interface" ||
      k === "@implementation" ||
      (k === "@protocol" && !isPunct(next, "("))
    ) {
      reset(f);
      const end = header(i);
      if (isPunct(units[end + 1], "{")) {
        f.pending = Role.ClassBody; // instance variables (`@`: no declarator after them)
        f.head = "@";
        f.start = false;
      }
      return end;
    }
    if (k === "@class") {
      // `@class A, B;`
      let m = i + 1;
      for (; m < n && (units[m]!.kind === ID || isText(units[m], ",")); m++) {
        const x = units[m]!;
        if (x.kind === ID) {
          set(x, "class-name");
          declared.add(name(x));
        }
      }
      return m - 1;
    }
    if (k === "@property") {
      // its attributes `(nonatomic, copy)`: plain
      const m = isPunct(next, "(") && partner[i + 1]! > i ? partner[i + 1]! : i;
      reset(f);
      f.property = true;
      f.spec = true;
      return m;
    }
    if (k === "@end" || k === "@try" || k === "@finally") {
      reset(f);
      return i;
    }
    // (`@public`, `@private`, `@protected` keep the start)
    if (!(k === "@public" || k === "@private" || k === "@protected")) f.start = false;
    return i;
  }

  /** `@interface Foo<T> : Bar <P>` from `i`: its names; where it ends. */
  function header(i: number): number {
    let k = i + 1;
    const u = units[k];
    if (u === undefined) return i;
    if (u.kind === ID) {
      set(u, "class-name");
      declared.add(name(u));
    } else if (!isFunction(u)) return i; // (`Foo (Cat)`: Prism's `Foo (`)
    for (let part = 0; part < 4; part++) {
      const a = units[k + 1];
      const b = units[k + 2];
      if (isText(a, ":") && b !== undefined && b.kind === ID) {
        set(b, "class-name"); // the superclass
        k += 2;
      } else if (isPunct(a, "(") && partner[k + 1]! > k) {
        k = partner[k + 1]!; // a category, an extension `()`
      } else if (isOp(a, "<")) {
        const c = angles(k + 1);
        if (c < 0) break;
        k = c;
      } else break;
    }
    return k;
  }

  /** `<P, Q>`, `<ObjectType>` from the `<` at `o`: its names are types; the `>`'s index or -1. */
  function angles(o: number): number {
    let depth = 0;
    for (let m = o; m < n && m < o + SCAN; m++) {
      const u = units[m]!;
      if (u.kind === ID) continue;
      if (isOp(u, "<")) depth++;
      else if (isOp(u, ">")) {
        if (--depth === 0) {
          for (let q = o + 1; q < m; q++) if (units[q]!.kind === ID) set(units[q]!, "class-name");
          return m;
        }
      } else if (!(isText(u, ",") || isOp(u, "*") || isKeyword(u))) return -1;
    }
    return -1;
  }

  /**
   * A method's header `- (T)a:(U)x b:(V)y` from the `-` at `i` to its body's `{` or its `;`: the
   * selector's parts, the types, the parameters (bound for the body). Where it ends.
   */
  function method(i: number, f: Frame): number {
    let k = i + 1;
    const c = partner[k]!;
    if (c < 0) return i;
    methodType(k, c);
    const names: string[] = [];
    let first = true;
    let parts = true;
    for (k = c + 1; k < n; k++) {
      const u = units[k]!;
      if (u.kind === ID) {
        if (!isText(units[k + 1], ":")) {
          if (first) set(u, "function"); // a unary selector
          // (then: macros, `NS_DESIGNATED_INITIALIZER`)
          first = false;
          parts = false;
          continue;
        }
        if (parts) set(u, "function");
        k++;
      } else if (!isText(u, ":")) {
        // `, ...`, a macro's or an attribute's arguments: plain; anything else ends it
        if (isPunct(u, "(") && partner[k]! > k) k = partner[k]!;
        else if (!(isText(u, ",") || isText(u, ".") || isFunction(u) || isKeyword(u))) break;
        continue;
      }
      // after a part's `:`: the parameter's `(type)` and name
      first = false;
      if (!parts) break;
      if (isPunct(units[k + 1], "(")) {
        const e = partner[k + 1]!;
        if (e < 0) break;
        methodType(k + 1, e);
        k = e;
      }
      const x = units[k + 1];
      if (x !== undefined && x.kind === ID && !isText(units[k + 2], ":")) {
        set(x, "parameter");
        if (x.cls !== undefined) names.push(name(x));
        k++;
      }
    }
    unbind(f);
    if (names.length) {
      f.bound = scope.mark;
      for (const p of names) scope.bind(p, true, 0);
    }
    f.method = true;
    f.start = false;
    f.decl = 4;
    return k - 1;
  }

  /**
   * A method's `(T *)`, `(id<P>)`, `(NSArray<NSString *> *)`, `(void (^)(BOOL done))` from `o` to
   * `c`: a name before `*`, `<`, `>`, `,`, `)` or `const` is a type (`done`, after its type, isn't).
   */
  function methodType(o: number, c: number): void {
    for (let k = o + 1; k < c; k++) {
      const u = units[k]!;
      if (u.kind !== ID) continue;
      const p = units[k - 1]!;
      const a = units[k + 1]!;
      if (direction(u) || (p.kind === ID && !direction(p)) || isPointer(p) || isOp(p, "^"))
        continue;
      if (
        (a.kind === ID &&
          !direction(a) &&
          (isText(units[k + 2], ",") || isPunct(units[k + 2], ")"))) ||
        isPointer(a) ||
        isOp(a, "<") ||
        isOp(a, ">") ||
        isText(a, ",") ||
        isPunct(a, ")") ||
        isKeyword(a, "const")
      )
        set(u, "class-name");
    }
  }

  /** `out`, `inout`, `oneway`, `bycopy`, `byref`: a distributed object's qualifier. */
  function direction(u: Unit): boolean {
    return (
      isWord(u, host, "out") ||
      isWord(u, host, "inout") ||
      isWord(u, host, "oneway") ||
      isWord(u, host, "bycopy") ||
      isWord(u, host, "byref")
    );
  }

  /** Whether the `[` at `i` starts a message send (where an operand starts). */
  function message(i: number, justClosed: Frame | undefined): boolean {
    const p = prev;
    if (p === undefined) return true;
    if (p.kind !== TOKEN) return false;
    const t = p.text;
    if (p.type === "keyword") return t !== "self" && t !== "super";
    if (p.type === "operator") return !(t === "@" || t === "++" || t === "--");
    if (p.type !== "punctuation") return false;
    if (t === ")") {
      // a cast's `(T *)[a b]`, `(long)[a b]`, a condition's `if (x) [a b];`
      if (justClosed?.cast) return true;
      const t2 = units[i - 2];
      if (
        isPointer(t2) ||
        isType(t2) ||
        (t2 !== undefined &&
          t2.kind === ID &&
          known(t2) &&
          (isPunct(units[i - 3], "(") || isKeyword(units[i - 3])))
      ) {
        // `(T *)[…]`: a cast (Prism's `T (` aside), its names types
        const o = partner[i - 1]!;
        if (o >= 0 && o > i - 12) {
          for (let k = o + 1; k < i - 1; k++) {
            const x = units[k]!;
            if (x.kind === ID && !isPointer(units[k - 1])) set(x, "class-name");
          }
        }
        return true;
      }
      const o = p === units[i - 1] ? partner[i - 1]! : -1;
      const w = units[o - 1];
      return (
        o > 0 &&
        (isKeyword(w, "if") ||
          isKeyword(w, "while") ||
          isKeyword(w, "for") ||
          isKeyword(w, "switch"))
      );
    }
    return t === "(" || t === "[" || t === "{" || t === "," || t === ";" || t === ":" || t === "}";
  }

  /** What ends an operand: a name, `)`, `]`, `}`, `self`, a literal, `i++` (`p`: `prev`). */
  function endsOperand(p: Unit | undefined): boolean {
    if (p === undefined) return false;
    if (p.kind === ID) return true;
    if (p.kind !== TOKEN) return false;
    const t = p.type;
    if (t === "punctuation") return p.text === ")" || p.text === "]" || p.text === "}"; // (`[^{…} copy]`)
    if (t === "operator" && (p.text === "++" || p.text === "--")) {
      const q = prev2;
      return q !== undefined && (q.kind === ID || isPunct(q, ")") || isPunct(q, "]")); // `i++`
    }
    if (t === "keyword") return p.text === "self" || p.text === "super";
    return t === "string" || t === "number" || t === "char" || t === "constant" || t === "boolean";
  }

  function bracket(i: number, f: Frame, justClosed: Frame | undefined): number {
    const close = partner[i]!;
    if (
      !objc &&
      isPunct(units[i + 1], "[") &&
      close > i &&
      (f.role === Role.Block || f.role === Role.ClassBody || f.role === Role.Params)
    ) {
      // `[[nodiscard]]`: an attribute
      return close;
    }
    if (
      cpp &&
      close > i &&
      (operandPlace(prev) || prev === undefined || f.start) &&
      (isPunct(units[close + 1], "(") ||
        isPunct(units[close + 1], "{") ||
        isKeyword(units[close + 1], "mutable"))
    ) {
      units[i]!.flag = true; // a lambda's captures
    }
    const fr = frame(Role.Other, close);
    if (objc && close > i + 2 && message(i, justClosed)) fr.message = true;
    if (d.hlsl && f.start && f.decl === 0 && (f.role === Role.Block || f.role === Role.ClassBody)) {
      // HLSL's `[numthreads(8, 8, 1)]`, `[unroll]`: an attribute (the statement starts after it)
      stack.push(fr);
      return i;
    }
    if (
      cpp &&
      f.role === Role.Block &&
      f.decl === 1 &&
      (isKeyword(prev, "auto") || (isPointer(prev) && isKeyword(prev2, "auto")))
    )
      fr.binding = true; // `auto [a, b] = …`, `for (auto &[k, v] : m)`
    stack.push(fr);
    if (f.role !== Role.Params) f.start = false;
    return i;
  }

  function brace(i: number, f: Frame, justClosed: Frame | undefined): void {
    const close = partner[i]!;
    let role = Role.Init;
    if (f.pending !== undefined) role = f.pending;
    else if (f.trailing || f.semantic || f.method) role = Role.Block;
    else if (f.init && (isPunct(prev, ")") || isPunct(prev, "}"))) role = Role.Block;
    else if ((f.role === Role.Block || f.role === Role.ClassBody) && f.start) role = Role.Block;
    else if (isPunct(prev, ")")) role = justClosed?.cast ? Role.Init : Role.Block;
    else if (isPunct(prev, "]")) role = Role.Block;
    else if (objc && isOp(prev, "^"))
      role = Role.Block; // a block `^{…}`
    else if (f.bound >= 0 && prev?.kind === ID && isMacro(name(prev)) && isPunct(prev2, ")"))
      role = Role.Block; // `[](auto v) HWY_ATTR {`: a macro for an attribute
    else if (isKeyword(prev) && (AFTER_PARAMS.has(prev!.text) || prev!.text === "else"))
      role = Role.Block;
    else if (prev?.type === "string" && isKeyword(prev2, "extern")) role = Role.Block;
    else if (f.decl === 2 && f.role === Role.ClassBody) role = Role.Init;
    else if (f.decl === 4 && prev?.kind === ID && isMacro(name(prev))) role = Role.Block; // `f(…) NOEXCEPT {`
    const fr = frame(role, close);
    if (role === Role.ClassBody) fr.name = f.head;
    // a namespace's body, `extern "C" {`: declarations
    else if (role === Role.Block && f.ns && (f.pending === Role.Block || prev?.type === "string"))
      fr.ns = true;
    if (close >= 0) fr.mark = scope.mark;
    if (f.bound >= 0) {
      if (role === Role.Block && close >= 0 && !isKeyword(prev2, "extern")) {
        // a function's (a lambda's, a `catch`'s) body: its parameters' scope
        fr.mark = f.bound;
        f.bound = -1;
      } else if (!(role === Role.Init && f.init)) unbind(f);
    }
    if (f.body >= 0) {
      if (role === Role.Block && close >= 0 && isPunct(prev, ")")) fr.mark = f.body;
      f.body = -1;
    }
    if (f.captures !== undefined) {
      if (role === Role.Block && close >= 0) for (const c of f.captures) scope.bind(c, false, 0);
      f.captures = undefined;
    }
    f.pending = undefined;
    f.header = false;
    f.trailing = false;
    f.semantic = false;
    f.method = false;
    f.afterParams = false;
    if (role === Role.Block) f.init = false;
    f.start = false;
    stack.push(fr);
  }

  function other(
    i: number,
    u: Unit,
    f: Frame,
    next: Unit | undefined,
    justClosed: Frame | undefined,
  ): number {
    const t = u.text;
    const after = f.afterParams;
    f.afterParams = false;
    if (u.kind !== TOKEN) {
      f.start = false;
      return i;
    }
    if (objc && t === ":" && f.label) {
      // (Objective-C's `:` is punctuation) the end of a `case` or a label
      f.label = false;
      f.start = true;
      f.decl = 0;
      return i;
    }
    if (objc && u.type === "operator") {
      // `@autoreleasepool {`, `@synchronized (x) {`, `@optional`: the start is kept
      if (t === "@" && next?.kind === ID) return i + 1;
      if (
        (t === "-" || t === "+") &&
        f.role === Role.Block &&
        f.ns &&
        f.start &&
        f.decl === 0 &&
        isPunct(next, "(")
      )
        return method(i, f);
    }
    if (isTypeToken(u)) {
      if (
        isKeyword(prev) &&
        (prev!.text === "struct" ||
          prev!.text === "class" ||
          prev!.text === "union" ||
          prev!.text === "enum" ||
          prev!.text === "typename" ||
          prev!.text === "concept")
      ) {
        declared.add(t);
        if (f.header && f.head === "") f.head = t;
      }
      if (f.header && tpl && isOp(next, "<")) {
        // `struct hash<T> {`: a specialization's arguments
        const c = templateClose(i + 1, false);
        if (c >= 0) {
          typeArguments(i + 1, c);
          return c;
        }
      }
      if (isScope(next)) return i; // a qualifier: the start is kept
      if (
        d.hlsl &&
        f.role === Role.Params &&
        (f.decl === 0 || isKeyword(prev)) &&
        isOp(next, "<")
      ) {
        // `InputPatch<T, 3> patch`
        const c = template(i, true);
        if (c >= 0) {
          f.decl = 1;
          return c;
        }
      }
      if (
        tpl &&
        isOp(next, "<") &&
        ((f.start && f.decl === 0) || f.decl === 1) &&
        (f.role === Role.Block || f.role === Role.ClassBody)
      ) {
        // `Matrix<T>::Matrix(`, `Foo<T> x;`: Prism's class name, its arguments (after the type,
        // the declarator's qualifier: `T A<B>::f(`)
        const first = f.decl === 0;
        const c = template(
          i,
          true,
          (a) => isScope(a) || (first && (a?.kind === ID || isPointer(a))),
        );
        if (c >= 0) {
          if (!isScope(units[c + 1])) {
            f.decl = 1;
            f.start = false;
          }
          return c;
        }
      }
      if (f.newType) f.newType = false;
      else if (f.role === Role.Params ? f.decl === 0 : f.decl === 0 && !f.label) {
        if (f.role !== Role.Other && f.role !== Role.Call && f.role !== Role.Init) f.decl = 1;
      }
      f.start = false;
      return i;
    }
    if (u.type === "double-colon") return i;
    if (isFunction(u)) {
      u.flag = f.start;
      f.start = false;
      f.newType = false;
      return i;
    }
    if (u.type === "base-clause") return i;
    if (f.role === Role.Params) {
      if (t === ",") f.decl = 0;
      else if (t === "=" && u.type === "operator") f.decl = 3;
      else if (d.hlsl && t === ":")
        f.decl = 2; // `uint id : SV_VertexID`
      else if (
        f.decl !== 3 &&
        (u.type === "string" ||
          u.type === "number" ||
          u.type === "char" ||
          (u.type === "operator" && !(t === "*" || t === "&" || t === "&&")))
      )
        f.bad = true;
      return i;
    }
    if (t === ";") {
      reset(f);
      return i;
    }
    if (t === ",") {
      if (!f.init) unbind(f);
      if (f.role === Role.EnumBody) f.start = true;
      if (f.role === Role.Block || f.role === Role.ClassBody) {
        if (f.decl === 2 || f.decl === 3) f.decl = 1;
        f.trailing = false;
      }
      return i;
    }
    if (u.type === "operator") {
      if (t === "=" && !isKeyword(prev, "operator")) {
        unbind(f); // `f(int x) = delete;`
        if (f.decl === 1 || f.decl === 2) f.decl = 3;
        if (f.using === 1) {
          f.using = 0;
          f.trailing = true; // `using X = T`
        } else f.trailing = false;
        f.pending = undefined;
        f.header = false;
        f.start = false;
        return i;
      }
      if (t === ":") {
        if (
          d.hlsl &&
          !f.label &&
          (after || justClosed?.role === Role.Params || f.decl === 2) &&
          (f.role === Role.Block || f.role === Role.ClassBody)
        ) {
          f.semantic = true; // HLSL's `f(…) : SV_Target`, `float4 p : SV_Position;`
          return i;
        }
        if (f.label) {
          f.label = false;
          f.start = true;
          f.decl = 0;
        } else if (
          (after || justClosed?.role === Role.Params) &&
          (f.role === Role.Block || f.role === Role.ClassBody)
        ) {
          f.init = true; // a constructor's member initializers (`A(int x) noexcept : x_{x}`)
        } else if (f.role === Role.ClassBody && f.decl === 2) {
          f.decl = 3; // a bit field's width
        } else if (f.role === Role.ClassBody && isKeyword(prev) && ACCESS.has(prev!.text)) {
          reset(f);
        }
        return i;
      }
      if (t === "->" && (after || justClosed?.role === Role.Params)) {
        f.trailing = true; // `auto f() -> T`, `[](int a) -> T`
        return i;
      }
      if (t === "*" || t === "&" || t === "&&" || t === "^") {
        if (f.header) {
          f.header = false;
          f.pending = undefined;
        }
        f.start = false;
        return i;
      }
      if (t === "~") return i; // `~A()`
    }
    f.start = false;
    return i;
  }
}

/** C's type keywords (Prism's), and those of its standard headers Prism leaves plain. */
const C_TYPES = [
  "_Bool",
  "_Complex",
  "_Imaginary",
  "char",
  "double",
  "float",
  "int",
  "long",
  "short",
  "signed",
  "unsigned",
  "void",
  "typeof",
  "_Atomic",
];
const C_SPECIFIERS = [
  "auto",
  "const",
  "extern",
  "inline",
  "register",
  "static",
  "typedef",
  "volatile",
  "_Noreturn",
  "_Thread_local",
];

const NONE: ReadonlySet<string> = new Set();
/** What a dialect has unless it says otherwise: C's. */
const C_DIALECT = {
  cpp: false,
  templates: false,
  attributes: ATTRIBUTES,
  words: NONE,
  objc: false,
  hlsl: false,
  shader: false,
  constructors: false,
};

export const c = cfamily({
  ...C_DIALECT,
  types: new Set(C_TYPES),
  specifiers: new Set(C_SPECIFIERS),
  known: new Set(["FILE", "DIR", "bool", "va_list", "jmp_buf"]),
});

/** C++'s type keywords (with C's) and specifiers. */
const CPP_TYPES = [
  ...C_TYPES.filter((k) => k !== "typeof"),
  "auto",
  "bool",
  "char8_t",
  "char16_t",
  "char32_t",
  "wchar_t",
  "int8_t",
  "int16_t",
  "int32_t",
  "int64_t",
  "uint8_t",
  "uint16_t",
  "uint32_t",
  "uint64_t",
  "decltype",
];
const CPP_SPECIFIERS = [
  ...C_SPECIFIERS.filter((k) => k !== "auto"),
  "constexpr",
  "consteval",
  "constinit",
  "explicit",
  "friend",
  "mutable",
  "thread_local",
  "virtual",
  "export",
];

export const cpp = cfamily({
  ...C_DIALECT,
  cpp: true,
  templates: true,
  types: new Set(CPP_TYPES),
  specifiers: new Set(CPP_SPECIFIERS),
  known: new Set([
    "FILE",
    "string",
    "wstring",
    "string_view",
    "vector",
    "unordered_map",
    "unordered_set",
    "multimap",
    "multiset",
    "shared_ptr",
    "unique_ptr",
    "weak_ptr",
    "optional",
    "variant",
    "pair",
    "tuple",
    "deque",
    "priority_queue",
    "bitset",
    "initializer_list",
    "ostream",
    "istream",
    "iostream",
    "ifstream",
    "ofstream",
    "fstream",
    "stringstream",
    "istringstream",
    "ostringstream",
  ]),
});

// ---- Dialects: languages Prism extends from C or C++, with their own keywords
//
// GLSL and HLSL (Prism's extend C): their type keywords (`vec3`, `float4x4`), qualifiers that keep
// a declaration's start (`in`, `uniform`, `groupshared`), GLSL's `layout(…)` and interface blocks
// (`uniform Block { … } b;`: Block a type, its fields properties), HLSL's `cbuffer Name {` (its
// names are globals: plain) and semantics (`float4 p : SV_Position`, `f(…) : SV_Target {`: plain).
// OpenCL C: its vector types and address spaces. Arduino (Prism's extends C++ but replaces its
// keywords): C++ with the keywords Arduino's grammar leaves plain read as keywords. Objective-C
// (extends C, replacing its keywords): see "Objective-C" in `classify`.

/** Every combination of `prefixes`, `bases` and `suffixes` (GLSL's `[iu]?sampler2D`). */
function words(prefixes: string[], bases: string[], suffixes: string[] = [""]): string[] {
  const out: string[] = [];
  for (const p of prefixes) for (const b of bases) for (const s of suffixes) out.push(p + b + s);
  return out;
}

/** GLSL's type keywords (Prism's). */
const GLSL_TYPES = [
  "void",
  "bool",
  "int",
  "uint",
  "float",
  "double",
  "half",
  "fixed",
  "long",
  "short",
  "unsigned",
  "atomic_uint",
  ...words(["", "i", "b", "d", "u", "f", "h"], ["vec2", "vec3", "vec4"]),
  ...words(["", "d"], ["mat2", "mat3", "mat4"], ["", "x2", "x3", "x4"]),
  ...words(
    ["", "i", "u"],
    ["sampler", "image"],
    [
      "1D",
      "2D",
      "3D",
      "Cube",
      "CubeArray",
      "2DRect",
      "Buffer",
      "1DArray",
      "2DArray",
      "2DMS",
      "2DMSArray",
    ],
  ),
  "sampler1DShadow",
  "sampler2DShadow",
  "sampler1DArrayShadow",
  "sampler2DArrayShadow",
  "sampler2DRectShadow",
  "sampler3DRect",
  "samplerCubeShadow",
  "samplerCubeArrayShadow",
];

export const glsl = cfamily({
  ...C_DIALECT,
  shader: true,
  constructors: true,
  attributes: new Set([...ATTRIBUTES, "layout"]),
  types: new Set(GLSL_TYPES),
  specifiers: new Set([
    "const",
    "static",
    "extern",
    "inline",
    "noinline",
    "typedef",
    "volatile",
    "restrict",
    "in",
    "out",
    "inout",
    "uniform",
    "buffer",
    "shared",
    "attribute",
    "varying",
    "centroid",
    "flat",
    "smooth",
    "noperspective",
    "invariant",
    "precise",
    "patch",
    "sample",
    "highp",
    "mediump",
    "lowp",
    "precision",
    "coherent",
    "readonly",
    "writeonly",
    "subroutine",
  ]),
  known: NONE,
});

export const hlsl = cfamily({
  ...C_DIALECT,
  hlsl: true,
  templates: true,
  shader: true,
  constructors: true,
  types: new Set([
    "void",
    "char",
    "long",
    "short",
    "signed",
    "unsigned",
    "matrix",
    "vector",
    "string",
    "sampler",
    "texture",
    ...words(
      [
        "bool",
        "double",
        "dword",
        "float",
        "half",
        "int",
        "uint",
        "min10float",
        "min12int",
        "min16float",
        "min16int",
        "min16uint",
      ],
      [""],
      ["", ...words(["1", "2", "3", "4"], [""], ["", "x1", "x2", "x3", "x4"])],
    ),
  ]),
  specifiers: new Set([
    "const",
    "static",
    "extern",
    "inline",
    "typedef",
    "volatile",
    "uniform",
    "shared",
    "groupshared",
    "precise",
    "in",
    "out",
    "inout",
    "nointerpolation",
    "noperspective",
    "linear",
    "centroid",
    "sample",
    "row_major",
    "column_major",
    "snorm",
    "unorm",
    "point",
    "line",
    "triangle",
    "lineadj",
    "triangleadj",
    "export",
  ]),
  known: NONE,
});

export const opencl = cfamily({
  ...C_DIALECT,
  types: new Set([
    ...C_TYPES,
    ...words(
      [
        "bool",
        "char",
        "uchar",
        "int",
        "uint",
        "long",
        "ulong",
        "short",
        "ushort",
        "half",
        "quad",
        "float",
        "double",
      ],
      [""],
      ["", "2", "3", "4", "8", "16"],
    ),
    "complex",
    "imaginary",
  ]),
  specifiers: new Set([
    ...C_SPECIFIERS,
    ...words(
      ["", "__"],
      ["constant", "global", "kernel", "local", "private", "read_only", "read_write", "write_only"],
    ),
    "uniform",
    "packed",
    "restrict",
  ]),
  known: new Set(["FILE", "bool"]),
});

/** C++'s keywords Arduino's grammar leaves plain (it replaces C++'s with its own). */
const ARDUINO_WORDS = [
  "alignas",
  "alignof",
  "asm",
  "auto",
  "char",
  "char16_t",
  "char32_t",
  "char8_t",
  "class",
  "concept",
  "const",
  "const_cast",
  "consteval",
  "constexpr",
  "constinit",
  "decltype",
  "delete",
  "dynamic_cast",
  "enum",
  "explicit",
  "export",
  "extern",
  "final",
  "float",
  "friend",
  "inline",
  "int16_t",
  "int32_t",
  "int64_t",
  "int8_t",
  "mutable",
  "namespace",
  "noexcept",
  "nullptr",
  "operator",
  "override",
  "private",
  "protected",
  "public",
  "register",
  "reinterpret_cast",
  "requires",
  "short",
  "signed",
  "sizeof",
  "static",
  "static_assert",
  "static_cast",
  "struct",
  "template",
  "this",
  "thread_local",
  "typedef",
  "typeid",
  "typename",
  "uint16_t",
  "uint32_t",
  "uint64_t",
  "uint8_t",
  "union",
  "unsigned",
  "using",
  "virtual",
  "volatile",
  "wchar_t",
];

export const arduino = cfamily({
  ...C_DIALECT,
  cpp: true,
  templates: true,
  words: new Set(ARDUINO_WORDS),
  constructors: true,
  types: new Set([...CPP_TYPES, "boolean", "byte", "word", "String", "string"]),
  specifiers: new Set(CPP_SPECIFIERS),
  known: new Set(["size_t"]),
});

/** C's keywords Prism's Objective-C leaves plain, and its ownership and nullability qualifiers. */
const OBJC_WORDS = [
  "_Alignas",
  "_Alignof",
  "_Atomic",
  "_Bool",
  "_Complex",
  "_Generic",
  "_Imaginary",
  "_Noreturn",
  "_Static_assert",
  "_Thread_local",
  "__attribute__",
];
const OBJC_QUALIFIERS = [
  "__weak",
  "__strong",
  "__block",
  "__unsafe_unretained",
  "__autoreleasing",
  "__kindof",
  "__covariant",
  "__contravariant",
  "_Nullable",
  "_Nonnull",
  "_Null_unspecified",
  "__nullable",
  "__nonnull",
  "nullable",
  "nonnull",
  "null_unspecified",
  "null_resettable",
  "IBOutlet",
  "IBInspectable",
  "__bridge",
  "__bridge_transfer",
  "__bridge_retained",
];

export const objectivec = cfamily({
  ...C_DIALECT,
  objc: true,
  templates: true, // (generics: `NSArray<NSString *> *a`, `id<P> x`)
  words: new Set([...OBJC_WORDS, ...OBJC_QUALIFIERS]),
  types: new Set(C_TYPES),
  specifiers: new Set([...C_SPECIFIERS, ...OBJC_QUALIFIERS]),
  known: new Set([
    "FILE",
    "bool",
    "va_list",
    "id",
    "instancetype",
    "BOOL",
    "SEL",
    "IMP",
    "Class",
    "NSInteger",
    "NSUInteger",
    "CGFloat",
  ]),
});
