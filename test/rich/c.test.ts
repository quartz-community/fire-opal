// Rich tokens for C (src/rich/c.ts): the refinements, the cases they must leave alone, that they
// only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/c-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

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
    expect(c("void h(Foo, Bar);\nint k(a, b) int a; int b; {}")).toEqual([]);
    expect(c("x = sizeof(y) + sizeof(struct S);")).toEqual([]);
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
  });
});
