// Rich tokens for Scala (src/rich/scala.ts, src/rich/clike.ts): the refinements, the cases they
// must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/scala-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: definitions, types, lambdas, patterns. */
const RICH_PIECES = [
  ...PIECES,
  "if (a > 1)\n  a\nelse ",
  "1 to n",
  "{ el: (Char, Int) => ",
  "{ x: Int }",
  "package object P {",
  "package a.b {",
  "import a.{B => C, D}\n",
  "1 until n max ",
  "case (i, j) if j == (",
  "case class P[T](x: Int, y: T = null)",
  "object O extends A with B {",
  "trait T[+A] {",
  "enum E { case A, B }",
  "type M = Map[K, V]",
  "def f[A <: B](",
  "def g: Int = ",
  "(implicit c: C[A])",
  "a: Int, ",
  "b: Int => String",
  "): R = ",
  "val x: List[T] = ",
  "var a, b = 0",
  "val Some(v) = ",
  "new java.util.Scanner(",
  "new Foo {",
  "f[T](",
  "x.asInstanceOf[T]",
  "f(n = ",
  "x => ",
  "(a, b) => ",
  "xs.map { y => ",
  "x match { case Some(v: Int) => v\ncase e: E => 0 }",
  "case a +: as => ",
  "xs map (f)",
  "a max b",
  "if (c) f(x)",
  "@throws[E]",
  "import a.b.{C, D}\n",
  's"${a.b} $c"',
  "a < b && c > d",
  "é",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ":",
  ",",
  "=",
  "=>",
  ".",
  "\n",
  "\n  ",
  "a + b",
  "val a = a",
  "case a if a > b => ",
  "a <- xs",
  "{ a => ",
  's"$a ${a}"',
  " else ",
  "} ",
];

supersetSuite("scala", RICH_PIECES, corpus("scala"), 10000);

describe("Scala refinements", () => {
  const sc = (code: string) => refined("scala", code);
  it("definitions: functions, type parameters, parameter lists, return types", () => {
    expect(
      sc('def f[A <: B](a: Int, b: String = "")(implicit c: Ordering[A]): Map[A, Int] = ???'),
    ).toEqual([
      "f:function",
      "A:class-name",
      "B:class-name",
      "a:parameter",
      "b:parameter",
      "c:parameter",
      "Ordering:class-name",
      "A:class-name",
      "Map:class-name",
      "A:class-name",
    ]);
    expect(sc("def k: Seq[T] = Nil\ndef apply(f: A => B): C = ???")).toEqual([
      "k:function",
      "Seq:class-name",
      "T:class-name",
      "apply:function",
      "f:parameter",
      "A:class-name",
      "B:class-name",
      "C:class-name",
    ]);
  });
  it("classes: names, parameters, supertypes, members, aliases, enums", () => {
    expect(
      sc(
        "case class P[T](x: Int, y: T) extends Base(x) with I {\n  val z: List[T] = Nil\n  var a, b = 0\n  def f = { val local = 1 }\n}",
      ),
    ).toEqual([
      "P:class-name",
      "T:class-name",
      "x:parameter",
      "y:parameter",
      "T:class-name",
      "Base:class-name",
      "x:parameter",
      "I:class-name",
      "z:property",
      "List:class-name",
      "T:class-name",
      "a:property",
      "b:property",
      "f:function",
    ]);
    expect(sc("type M = Map[K, V]\nenum Color { case Red, Green }")).toEqual([
      "M:class-name",
      "Map:class-name",
      "K:class-name",
      "V:class-name",
      "Color:class-name",
      "Red:property",
      "Green:property",
    ]);
  });
  it("expressions: calls, lambdas, named arguments, type arguments, instances", () => {
    expect(sc("val r = xs.map(x => x + 1).foldLeft(0)((acc, v) => acc + v)")).toEqual([
      "map:function",
      "x:parameter",
      "x:parameter",
      "foldLeft:function",
      "acc:parameter",
      "v:parameter",
      "acc:parameter",
      "v:parameter",
    ]);
    expect(
      sc("g(n = 1).h\nx.asInstanceOf[Int]\nnew java.util.Scanner(in)\nxs.foreach { y => }"),
    ).toEqual([
      "g:function",
      "n:parameter",
      "h:property-access",
      "asInstanceOf:function",
      "Scanner:class-name",
      "foreach:function",
      "y:parameter",
    ]);
  });
  it("patterns: types and extractors, bindings plain", () => {
    expect(
      sc("x match {\n  case Some(v: Foo) => v\n  case e: Exception => 0\n  case a +: as => 1\n}"),
    ).toEqual(["Some:class-name", "Foo:class-name", "Exception:class-name"]);
  });
  it("leaves alone: infix calls, locals, comparisons, imports, qualifiers", () => {
    expect(sc("val c = a < b && c > d\nval e = xs map f\nval m = a max (b)")).toEqual([]);
    expect(sc("import scala.collection.mutable\nfor (i <- 0 until n) {}")).toEqual([]);
    expect(sc("val s: mutable.Set[T] = ???")).toEqual(["Set:class-name", "T:class-name"]);
    expect(sc("import math.{floor => f, abs}\nval y = 1")).toEqual([]);
  });
  it("package objects and package blocks hold code", () => {
    expect(sc("package object P {\n  val i = 1\n  def f(d: Int) = d\n}")).toEqual([
      "P:class-name",
      "i:property",
      "f:function",
      "d:parameter",
      "d:parameter",
    ]);
    expect(sc("package a.b {\n  class C(x: Int)\n}")).toEqual(["C:class-name", "x:parameter"]);
  });
});

describe("Scala parameter uses", () => {
  const p = (code: string) => params("scala", code);
  it("in methods, one-line and brace bodies, lambdas, guards, interpolations, class bodies", () => {
    expect(p("def f(x: Int, y: Int = 2)(implicit z: Z): Int = x + y + z\nx")).toBe(
      "def f([x]: Int, [y]: Int = 2)(implicit [z]: Z): Int = [x] + [y] + [z]\nx",
    );
    expect(
      p('def g(x: Int) = {\n  xs.foreach { w =>\n    f(w)\n    f(x)\n  }\n  s"$x ${x + 1}"\n}'),
    ).toBe(
      'def g([x]: Int) = {\n  xs.foreach { [w] =>\n    f([w])\n    f([x])\n  }\n  s"$[x] ${[x] + 1}"\n}',
    );
    expect(p("def f(x: Int, f: Int) =\n  if (f > x) 1\n  else\n    x % f")).toBe(
      "def f([x]: Int, [f]: Int) =\n  if ([f] > [x]) 1\n  else\n    [x] % [f]",
    );
    expect(p("def h(n: Int) = v match {\n  case 0 if n > 1 => n\n  case _ => 0\n}")).toBe(
      "def h([n]: Int) = v match {\n  case 0 if [n] > 1 => [n]\n  case _ => 0\n}",
    );
    // (brackets in a guard are its expression's, not the pattern's)
    expect(p("def f(n: Int) = v match {\n  case (i, j) if j == (n * 2) => n\n}")).toBe(
      "def f([n]: Int) = v match {\n  case (i, j) if j == ([n] * 2) => [n]\n}",
    );
    // (an infix method's name is plain, the name after it an operand)
    expect(p("def f(n: Int, a: Int) = (1 until n) ++ (2 until a max n) ++ (0 until g(a))")).toBe(
      "def f([n]: Int, [a]: Int) = (1 until [n]) ++ (2 until [a] max [n]) ++ (0 until g([a]))",
    );
    // (Prism's namespace after `to`, from Java's module directives: one name, wrapped)
    expect(p("def f(n: Int, ys: Seq[Int]) = (1 to n) ++ (0 to ys.size)")).toBe(
      "def f([n]: Int, [ys]: Seq[Int]) = (1 to [n]) ++ (0 to ys.size)",
    );
    // (a brace lambda's typed parameter; `{ x: Int }` ascribes a type)
    expect(p("def f(x: Int) = xs.map { el: (Char, Int) => el._1 + x } ++ { x: Int }")).toBe(
      "def f([x]: Int) = xs.map { [el]: (Char, Int) => [el]._1 + [x] } ++ { x: Int }",
    );
    expect(p("def f(a: Int) =\n  if (a > 1)\n    a\n  else\n    0\na")).toBe(
      "def f([a]: Int) =\n  if ([a] > 1)\n    [a]\n  else\n    0\na",
    );
    expect(p("def f(n: Int) = for (j <- (n + 1) until (n * 2)) yield j")).toBe(
      "def f([n]: Int) = for (j <- ([n] + 1) until ([n] * 2)) yield j",
    );
    expect(p("def f(s: String) = v match {\n  case (c, i) if c != s(i) => s\n}")).toBe(
      "def f([s]: String) = v match {\n  case (c, i) if c != s(i) => [s]\n}",
    );
    expect(p("class C(a: Int) extends B(a) {\n  def f = a\n}")).toBe(
      "class C([a]: Int) extends B([a]) {\n  def f = [a]\n}",
    );
  });
  it("leaves alone: after a lambda's argument, pattern and generator variables, hiding vals", () => {
    expect(p("def f(p: Int) = g((p, q) => p + q, r)")).toBe(
      "def f([p]: Int) = g(([p], [q]) => [p] + [q], r)",
    );
    expect(p("def f(q: Int) = g((p) => p, p)")).toBe("def f([q]: Int) = g(([p]) => [p], p)");
    expect(p("def f(x: Int) = v match {\n  case x if x > 0 => x\n}")).toBe(
      "def f([x]: Int) = v match {\n  case x if x > 0 => x\n}",
    );
    expect(p("def f(i: Int) = for (i <- xs) yield i")).toBe(
      "def f([i]: Int) = for (i <- xs) yield i",
    );
    expect(p("def f(a: Int) = {\n  val a = a + 1\n  g(a)\n}")).toBe(
      "def f([a]: Int) = {\n  val a = [a] + 1\n  g(a)\n}",
    );
  });
});

describe("Scala rich tokens: linear time", () => {
  richGrowth("scala", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "def f(a: List[",
    "class bodies": "class A(x: Int) extends B {\n  val y: T = 1\n  def f(a: Int): R = a.b()\n",
    lambdas: "(a, b) => ",
    generics: "f[A[B[",
    patterns: "x match { case Some(",
    "parameter uses": "def f(a: Int) = {\n  a + a\n",
    "brace lambdas": "xs.map { a => f { b => a + b ",
    guards: "def f(a: Int) = x match {\n  case b if a > b => ",
  });
});
