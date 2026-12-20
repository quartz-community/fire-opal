// Rich tokens for Kotlin (src/rich/kotlin.ts, src/rich/clike.ts): the refinements, the cases they
// must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/kotlin-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, types, lambdas, generics. */
const RICH_PIECES = [
  ...PIECES,
  "data: ",
  "::class",
  "class A",
  "data class P(val x: Int, var y: T = 1) : B(x), I {",
  "object O {",
  "enum class E { A, B }",
  "interface I<T> {",
  "typealias F = (Int) -> Unit",
  "fun f(",
  "fun <T : A> T.f(",
  "fun String.g()",
  "a: Int, ",
  "b: List<Map<K, V?>>",
  "c: (Int) -> Unit = {}",
  "): R? {",
  ") = ",
  "val x: T = ",
  "var y = ",
  "lateinit var z: T",
  " as T",
  " as? T",
  " is T",
  "f<T>(",
  "f(name = ",
  "{ a, b -> ",
  "{ a: Int, _ -> ",
  "{ (a, b) -> ",
  "when (x) { is A -> 1\n else -> 2 }",
  "run { ",
  "X::class",
  "a.b",
  "a?.b",
  "import a.b.*\n",
  '"$a ${b.c}"',
  "a < b && c > d",
  "loop@ ",
  "é",
  "(",
  ")",
  "{",
  "}",
  "<",
  ">",
  ":",
  ",",
  "=",
  ".",
  "->",
  "\n",
  "\n    ",
];

supersetSuite("kotlin", RICH_PIECES, corpus("kotlin"), 10000);

describe("Kotlin refinements", () => {
  const kt = (code: string) => refined("kotlin", code);
  it("functions: parameters, types, defaults, generics, receivers, return types", () => {
    expect(kt("fun f(a: Int = 1, vararg b: List<Map<K, V?>>, c: (Int) -> Unit): R? {}")).toEqual([
      "a:parameter",
      "Int:class-name",
      "b:parameter",
      "List:class-name",
      "Map:class-name",
      "K:class-name",
      "V:class-name",
      "c:parameter",
      "Int:class-name",
      "Unit:class-name",
      "R:class-name",
    ]);
    expect(kt("fun <T : Comparable<T>> List<T>.top(n: Int): T = first()")).toEqual([
      "T:class-name",
      "Comparable:class-name",
      "T:class-name",
      "List:class-name",
      "T:class-name",
      "n:parameter",
      "Int:class-name",
      "T:class-name",
    ]);
  });
  it("classes: names, constructor parameters, supertypes, properties, enums, aliases", () => {
    expect(
      kt(
        'data class P<T>(val x: Int, var y: T) : Base(x), I {\n  val name: String = "a"\n  var count = 0\n  fun f() { val local = 1 }\n}',
      ),
    ).toEqual([
      "P:class-name",
      "T:class-name",
      "x:parameter",
      "Int:class-name",
      "y:parameter",
      "T:class-name",
      "I:class-name",
      "name:property",
      "String:class-name",
      "count:property",
    ]);
    expect(kt("class A {\n  companion object {\n    const val MAX = 1\n  }\n}")).toEqual([
      "A:class-name",
      "MAX:property",
    ]);
    expect(kt("enum class Color { RED, GREEN }\ntypealias F = (Int) -> Unit")).toEqual([
      "Color:class-name",
      "RED:property",
      "GREEN:property",
      "F:class-name",
      "Int:class-name",
      "Unit:class-name",
    ]);
  });
  it("lambdas, named arguments, generic calls, casts, references, member access", () => {
    expect(kt("xs.forEach { a, b: Int -> a.go() }\nys.map { it.name }")).toEqual([
      "a:parameter",
      "b:parameter",
      "Int:class-name",
      "name:property-access",
    ]);
    expect(kt('foo(x = 1, name = "a")\nlistOf<String>()\nrun { }')).toEqual([
      "x:parameter",
      "name:parameter",
      "listOf:function",
      "String:class-name",
      "run:function",
    ]);
    expect(kt("val s = x as? String ?: y as Int\nif (o is Foo) {}\nFoo::class.java")).toEqual([
      "String:class-name",
      "Int:class-name",
      "Foo:class-name",
      "Foo:class-name",
      "java:property-access",
    ]);
    expect(kt('val s = "$name ${obj.prop}"\nobj?.prop?.call()')).toEqual([
      "prop:property-access",
      "prop:property-access",
    ]);
  });
  it("leaves alone: comparisons, when arms, locals, labels, imports, infix calls", () => {
    expect(kt("val c = a < b && c > d\nval e = a < b")).toEqual([]);
    expect(kt("when (x) {\n  a -> 1\n  in 1..2 -> 2\n  else -> 3\n}")).toEqual([]);
    expect(
      kt("val (a, b) = pair\nfor (i in 0 until n) {}\nloop@ for (x in xs) break@loop"),
    ).toEqual([]);
    expect(kt("import kotlin.math.*\npackage a.b\nval x = 1")).toEqual([]);
    // (`every { }` is a call; `answers` an infix function's name)
    expect(kt("every { x } returns y\nz answers { }")).toEqual(["every:function"]);
  });
  it("keywords as parameters' names, class literals, receivers", () => {
    // (`data`, `override`: keywords Prism colours; the type after them is a type)
    expect(kt("fun f(override: PathOverride, data: Any, x: Int) = 1")).toEqual([
      "PathOverride:class-name",
      "Any:class-name",
      "x:parameter",
      "Int:class-name",
    ]);
    expect(kt("val c = Foo::class.java\nfun <T> T.g() = 1")).toEqual([
      "Foo:class-name",
      "java:property-access",
      "T:class-name",
      "T:class-name",
    ]);
  });
});

describe("Kotlin rich tokens: linear time", () => {
  richGrowth("kotlin", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "fun f(a: List<",
    "class bodies": "class A(val x: Int) : B() {\n  val y: T = 1\n  fun f(a: Int): R { a.b() }\n",
    lambdas: "{ a, b -> ",
    generics: "f<A<B<",
    comparisons: "a < b && ",
  });
});
