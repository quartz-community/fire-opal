// Rich tokens for C (src/rich/c.ts): the refinements, the cases they must leave alone, that they
// only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/c-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, parameters, casts, bodies. */
const RICH_PIECES = [
  ...PIECES,
  "int f(",
  "static Foo *g(",
  "const char *s, ",
  "size_t n",
  "Foo **p",
  "int a[]",
  "void (*cb)(int)",
  ") {",
  ");",
  "struct S {",
  "union U {",
  "enum E { A, B = 2 }",
  "typedef ",
  "typedef struct {",
  "} T;",
  "int x, *y;",
  "unsigned flags : 3;",
  "Foo x;",
  "Foo *p = q;",
  "a * b;",
  "a & b;",
  "(Foo *) ",
  "(Foo) x",
  "(a) - b",
  "(f)(x)",
  "sizeof(Foo *)",
  "s.x",
  "p->x",
  "{ .x = 1, ",
  ".y = 2 }",
  "case A: ",
  "label: ",
  "goto label;",
  " ? a : b",
  "#define F(a, b) a",
  "P_((int a))",
  "__attribute__((unused))",
  "restrict ",
  "é",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ";",
  ",",
  "=",
  ".",
  "*",
  "->",
  ":",
  // parameters' uses: bodies, prototypes, locals hiding them, `for` heads, `#if` arms, labels
  "int f(int x) {",
  "int g(int x);",
  " x ",
  "x = x + 1;",
  "int x = 1;",
  "for (int x = 0; x < n; x++) ",
  "{ int x; }",
  "goto x;",
  "x: ",
  "s.x",
  "\n#if A\n",
  "\n#else\n",
  "\n#endif\n",
  "}",
  "{",
  // macros around declarations, unnamed parameters, pointers people write as declarations
  "int a UNUSED",
  "char *RESTRICT p",
  "const Foo",
  "WRAPPER(int, f)(",
  "void (__stdcall *cb)(int)",
  "GtkWidget *w;",
  "Foo* p;",
  "a *b;",
  "FOO(x)\n",
  "int x GUARDED_BY(m);",
  'static_assert(sizeof(s.x) == 4, "");',
];

supersetSuite("c", RICH_PIECES, corpus("c"), 10000);

describe("C refinements", () => {
  const c = (code: string) => refined("c", code);
  it("parameters: pointers, arrays, qualifiers, function pointers, prototypes", () => {
    expect(c("int f(const char *s, size_t n, Foo **p, int a[]) { return 0; }")).toEqual([
      "s:parameter",
      "n:parameter",
      "Foo:class-name",
      "p:parameter",
      "a:parameter",
    ]);
    expect(c("void g(void (*cb)(int), int (*fp)(int x));")).toEqual([
      "cb:parameter",
      "fp:parameter",
      "x:parameter",
    ]);
    expect(c("char *strcpy(char *restrict d, const char *restrict s);")).toEqual([
      "d:parameter",
      "s:parameter",
    ]);
    expect(c("int main(int argc, char **argv) {}")).toEqual(["argc:parameter", "argv:parameter"]);
    // a return type Prism leaves plain, a macro's prototype
    expect(c("static Node *new_node(int v) {}")).toEqual(["Node:class-name", "v:parameter"]);
    expect(c("int onig_new P_((int a, char *b));")).toEqual(["a:parameter", "b:parameter"]);
  });
  it("struct and union fields, bit fields, enum constants", () => {
    expect(
      c("struct S { int x, *y; Foo z; unsigned flags : 2; void (*fn)(int); char name[16]; };"),
    ).toEqual([
      "x:property",
      "y:property",
      "Foo:class-name",
      "z:property",
      "flags:property",
      "fn:property",
      "name:property",
    ]);
    expect(c("union U { int i; float f; } u;")).toEqual([
      "U:class-name",
      "i:property",
      "f:property",
    ]);
    expect(c("enum E { A, B = 2, C };")).toEqual(["A:property", "B:property", "C:property"]);
  });
  it("member access, designated initializers", () => {
    expect(c("n = s.len + p->next->v;")).toEqual([
      "len:property-access",
      "next:property-access",
      "v:property-access",
    ]);
    expect(c("struct P p = { .x = 1, .y = q.y };")).toEqual([
      "x:property",
      "y:property",
      "y:property-access",
    ]);
  });
  it("types: typedefs, declarations, known types, casts", () => {
    expect(c("typedef struct { int a; } T;\nT *t = make();")).toEqual([
      "a:property",
      "T:class-name",
      "T:class-name",
    ]);
    expect(c("typedef int (*cmp_fn)(const void *, const void *);\ncmp_fn f;")).toEqual([
      "cmp_fn:class-name",
      "cmp_fn:class-name",
    ]);
    expect(c("Foo x; Foo *p = q; FILE *fp; static Bar *b;")).toEqual([
      "Foo:class-name",
      "Foo:class-name",
      "FILE:class-name",
      "Bar:class-name",
    ]);
    expect(c("x = (Foo *) p; y = (Foo) z; n = sizeof(Foo *);")).toEqual([
      "Foo:class-name",
      "Foo:class-name",
      "Foo:class-name",
    ]);
    // a type declared in the block is known: `T * x;`, `(T) -1`
    expect(c("typedef long T;\nT * x; y = (T) -1;")).toEqual([
      "T:class-name",
      "T:class-name",
      "T:class-name",
    ]);
  });
  it("pointer lists, a macro before a pointer's type", () => {
    expect(c("GtkWidget *entry, *button;\nvoid f(void) { Node **a, *b; }")).toEqual([
      "GtkWidget:class-name",
      "Node:class-name",
    ]);
    // (the macro keeps the type colour tree-sitter gives it)
    expect(c("__give isl_set *isl_set_copy(__keep isl_set *set);")).toEqual([
      "__give:class-name",
      "isl_set:class-name",
      "__keep:class-name",
      "isl_set:class-name",
      "set:parameter",
    ]);
    expect(c("a * b, c; a * b, *c + 1;")).toEqual([]);
  });
  it("leaves alone: products, expressions in parentheses, ternaries, labels, cases, locals", () => {
    expect(c("a * b; a & b; x = a * b;")).toEqual([]);
    // (no references in C: `a & b = c` is no declaration)
    expect(c("a & b = c;")).toEqual([]);
    expect(c("w = (a) - b; v = (a) * b; u = (f)(x); r = (int) q; t = (a) + (b);")).toEqual([]);
    expect(c("x = c ? a : b;")).toEqual([]);
    expect(c("switch (x) { case FOO: break; default: goto out; }\nout: return;")).toEqual([]);
    expect(c("int x = 1, y; for (int i = 0; i < n; i++) total += i;")).toEqual([]);
    // (a prototype lists types: only a K&R definition names its parameters alone)
    expect(c("void h(Foo, Bar);\nint k(a, b) int a; int b; {}")).toEqual([
      "Foo:class-name",
      "Bar:class-name",
    ]);
    // (a macro alone on its line, then a call)
    expect(c('void f(void) {\n  TEST_POINT\n  log(ctx, "%d", size);\n}')).toEqual([]);
    expect(c("x = sizeof(y) + sizeof(struct S);")).toEqual([]);
  });
  it("parameters' uses: in the body, hidden by locals from their declaration to their block's end", () => {
    const p = (code: string) => params("c", code);
    expect(
      p("int f(int a, char *b) {\n  int c = a + 1;\n  return a * c + sizeof(b);\n}\nint d = a;"),
    ).toBe(
      "int f(int [a], char *[b]) {\n  int c = [a] + 1;\n  return [a] * c + sizeof([b]);\n}\nint d = a;",
    );
    expect(p("void f(int a) {\n  a = a + 1;\n  if (a) { int a = 2; a++; }\n  a--;\n}")).toBe(
      "void f(int [a]) {\n  [a] = [a] + 1;\n  if ([a]) { int a = 2; a++; }\n  [a]--;\n}",
    );
    // (a `for` head's names: to the end of its body's block; without braces, of the block around)
    expect(p("void f(int i, int n) {\n  for (int i = 0; i < n; i++) { i; }\n  i;\n}")).toBe(
      "void f(int [i], int [n]) {\n  for (int i = 0; i < [n]; i++) { i; }\n  [i];\n}",
    );
    expect(p("void f(int i, int n) {\n  for (int i = 0; i < n; i++) i++;\n  i;\n}")).toBe(
      "void f(int [i], int [n]) {\n  for (int i = 0; i < [n]; i++) i++;\n  i;\n}",
    );
  });
  it("parameters' uses: not after prototypes, function pointers, members, labels, `goto`", () => {
    const p = (code: string) => params("c", code);
    expect(p("int g(int x);\nint y = x;\nint h(int x) = 1;\nint z = x;")).toBe(
      "int g(int [x]);\nint y = x;\nint h(int [x]) = 1;\nint z = x;",
    );
    expect(
      p("void h(void (*cb)(int z), int n) {\n  cb(n);\n  z;\n  s.n = p->n;\n  goto n;\n}"),
    ).toBe(
      "void h(void (*[cb])(int [z]), int [n]) {\n  cb([n]);\n  z;\n  s.n = p->n;\n  goto n;\n}",
    );
    // (`#if` arms leave a brace without a partner: no body takes the parameters)
    expect(p("int f(int a)\n#if X\n{\n#else\n{\n#endif\n  return a;\n}")).toBe(
      "int f(int [a])\n#if X\n{\n#else\n{\n#endif\n  return a;\n}",
    );
    expect(p("#define F(a) ((a) + 1)\nint f(int a) { return F(a); }")).toBe(
      "#define F(a) ((a) + 1)\nint f(int [a]) { return F([a]); }",
    );
  });
  it("macros after a declarator: attributes, qualifiers, calling conventions", () => {
    expect(
      c("int f(int argc UNUSED, Foo x G_GNUC_UNUSED, char *RESTRICT p) { return argc; }"),
    ).toEqual(["argc:parameter", "Foo:class-name", "x:parameter", "p:parameter", "argc:parameter"]);
    expect(c("void g(void (__stdcall *cb)(void *), void (WINAPI *f)(int x)) { cb(0); }")).toEqual([
      "cb:parameter",
      "f:parameter",
      "x:parameter",
    ]);
    expect(
      c("struct S { int a GUARDED_BY(mu); };\nvoid h(int a) { int b GUARDED_BY(mu) = a; }"),
    ).toEqual(["a:property", "a:parameter", "a:parameter"]);
    // (a prototype through a macro, `(FILE *f)` is no function pointer)
    expect(c("int k P_((int a));\nint m(FILE *f) {}")).toEqual([
      "a:parameter",
      "FILE:class-name",
      "f:parameter",
    ]);
  });
  it("unnamed parameters after a specifier, functions a macro names", () => {
    expect(c("void f(const Foo, char *const argv[], const char *volatile s);")).toEqual([
      "Foo:class-name",
      "argv:parameter",
      "s:parameter",
    ]);
    expect(c("WRAPPER(int, open)(const char *path, int flags) { return flags; }")).toEqual([
      "path:parameter",
      "flags:parameter",
      "flags:parameter",
    ]);
    // (no body: a call; no declarations: a call)
    expect(c("void g(void) { F(a)(b); F(a)(int b); F(a)(b) { } }")).toEqual([]);
  });
  it("pointer declarations as people write them: `T *p;`, `T* p;` (`a * b;`, `a*b;` multiply)", () => {
    expect(c("void f(void) {\n  GtkWidget *w;\n  Foo* p, *q;\n  Node *a[3];\n}")).toEqual([
      "GtkWidget:class-name",
      "Foo:class-name",
      "Node:class-name",
    ]);
    expect(c("void f(void) { a * b; a*b; x = a *b; }")).toEqual([]);
  });
  it("a macro alone on its line ends a statement; `static_assert`'s members", () => {
    expect(c("void f(void) {\n  DEBUG_ONLY(check(a);)\n  Entry *e = find();\n}")).toEqual([
      "Entry:class-name",
    ]);
    // (a function's call continues: `g(x)\n y` is no statement start)
    expect(c("void f(void) {\n  x = g(a)\n    + y;\n}")).toEqual([]);
    expect(c('static_assert(sizeof(old.regs) == sizeof(ctx->regs), "");')).toEqual([
      "regs:property-access",
      "regs:property-access",
    ]);
  });
  it("leaves alone: preprocessor lines, macros' arguments", () => {
    expect(c("#define MAX(a, b) ((a) > (b) ? (a) : (b))\n#include <stdio.h>")).toEqual([]);
    expect(c("int m = MAX(x, y); FOO(int, z); va_arg(ap, int);")).toEqual([]);
    expect(c("#if defined(A) && B\nint x;\n#endif")).toEqual([]);
  });
});

describe("C rich tokens: linear time", () => {
  richGrowth("c", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "int f(int a, ",
    "struct bodies": "struct S { int x, *y; void (*f)(int a); ",
    "function pointers": "int (*f)(int (*g)(",
    casts: "(T *) (T) ",
    declarations: "Foo *p = q; T x; ",
    "pointer lists": "T *a, *",
    designators: "{ .x = { .y = ",
    "parameter uses": "int f(int a, int b) { return a + b; }\n",
    "unclosed bodies": "int f(int a) { a + ",
    "hiding locals": "int f(int a) { { int a = a; ",
    "for heads": "int f(int a) { for (int a = 0; ; ) ",
    prototypes: "int f(int a); a ",
    "macro-named functions": "F(a)(int b) { b ",
    "pointer declarations": "T *a; ",
    "macro statements": "F(x)\n",
  });
});
