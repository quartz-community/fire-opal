// Rich tokens for Scala (src/rich/scala.ts, src/rich/clike.ts): the refinements, the cases they
// must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/scala-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: definitions, types, lambdas, patterns. */
const RICH_PIECES = [
  ...PIECES,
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
      "foldLeft:function",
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
  });
});
