// Rich tokens for Groovy and Gradle (src/rich/groovy.ts, src/rich/clike.ts): the refinements, the
// cases they must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES as GRADLE } from "../parity/gradle-pieces";
import { PIECES } from "../parity/groovy-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** What the refiner looks at: declarations, closures, command calls, named arguments. */
const RICH = [
  "class A extends B implements C, D {",
  "enum E {\n  A, b\n",
  "private int x, y = 1\n",
  "String name\n",
  "List<Map<String, T>> m = ",
  "static Item[] f(",
  "def f(",
  "int a, ",
  "b = 2",
  ") {",
  "{ a, b -> ",
  "{ int a, b = 0 -> ",
  "{ it }",
  "xs.each { ",
  "println x\n",
  "obj.method 'a', key: v\n",
  "apply plugin: 'java', from: x\n",
  "id 'a' version '1' apply false\n",
  "f(name: v)",
  "task copy(type: Copy) {",
  '"${a} $b"',
  "catch (E e) ",
  "(String) ",
  "return x\n",
  "for (x in xs) ",
  "case 'a': ",
  "a.b",
  "?.c",
  "é",
  "(",
  ")",
  "{",
  "}",
  "<",
  ">>",
  "[",
  "]",
  ",",
  ":",
  "=",
  "->",
  "\n",
];

supersetSuite("groovy", [...PIECES, ...RICH], corpus("groovy"), 10000);
supersetSuite("gradle", [...GRADLE, ...RICH], corpus("gradle"), 10000);

describe("Groovy refinements", () => {
  const groovy = (code: string) => refined("groovy", code);
  it("types Prism leaves plain: fields, parameters, generics, arrays, supertypes", () => {
    expect(
      groovy("class A extends B implements C, D {\n  private int x, y = 1\n  String name\n}"),
    ).toEqual(["D:class-name", "x:property", "y:property", "String:class-name", "name:property"]);
    expect(groovy("Map<String, List<Item>> m = [:]")).toEqual([
      "Map:class-name",
      "String:class-name",
      "List:class-name",
      "Item:class-name",
    ]);
    expect(groovy("class A { static Item[] f(Inventory inv, int max = 10) {} }")).toEqual([
      "Item:class-name",
      "Inventory:class-name",
      "inv:parameter",
      "max:parameter",
    ]);
    expect(groovy("enum E {\n  A, b\n  String f() {}\n}")).toEqual([
      "E:class-name",
      "A:property",
      "b:property",
      "String:class-name",
    ]);
  });
  it("closures, command calls, named arguments", () => {
    expect(groovy("xs.each { a, b = 0 -> g(a) }; xs.collect { it * 2 }")).toEqual([
      "each:function",
      "a:parameter",
      "b:parameter",
      "a:parameter",
      "collect:function",
      "it:parameter",
    ]);
    expect(groovy("println x\nlog.info 'a', key: v\nf(name: 1)")).toEqual([
      "println:function",
      "info:function",
      "key:parameter",
      "name:parameter",
    ]);
  });
  it("leaves alone: declarations, assignments, labels, ternaries, map literals", () => {
    expect(groovy("def s = 'a'\nx = y\nouter: for (i in xs) {}")).toEqual([]);
    expect(groovy("def m = [a: 1, b: c ? d : e]")).toEqual([]);
    expect(groovy("switch (x) { case 'a': y(); break }")).toEqual([]);
  });
});

describe("Gradle refinements", () => {
  const gradle = (code: string) => refined("gradle", code);
  it("command calls and chains, named arguments, closures", () => {
    expect(
      gradle(
        "plugins {\n  id 'a' version '1' apply false\n}\napply from: 'b'\ndependencies {\n  implementation project(path: ':c')\n  api 'd'\n}",
      ),
    ).toEqual([
      "id:function",
      "version:function",
      "from:parameter",
      "path:parameter",
      "api:function",
    ]);
  });
  it("Groovy's keywords, plain in Prism's Gradle, are no calls", () => {
    expect(gradle("for (x in xs) { }\nreturn target\nwhile (ok) { }")).toEqual([]);
    expect(gradle("static File f(String a, int n) { final String s = a }")).toEqual([
      "File:class-name",
      "String:class-name",
      "a:parameter",
      "int:class-name",
      "n:parameter",
      "String:class-name",
      "a:parameter",
    ]);
  });
});

describe("Groovy parameter uses", () => {
  const p = (code: string) => params("groovy", code);
  it("in methods, closures and strings, not after them", () => {
    expect(p('def f(a, int b) { "${a}" + b }\na')).toBe(
      'def f([a], int [b]) { "${[a]}" + [b] }\na',
    );
    expect(p("xs.each { v -> g(v, it) }\nys.each { g(it) }")).toBe(
      "xs.each { [v] -> g([v], it) }\nys.each { g([it]) }",
    );
    // (a local of the name hides it)
    expect(p("def f(a) { def a = 1; g(a) }")).toBe("def f([a]) { def a = 1; g(a) }");
  });
});

describe("Groovy rich tokens: linear time", () => {
  richGrowth("groovy", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "def f(int a, ",
    closures: "xs.each { a -> ",
    "type arguments": "List<List<",
    commands: "println x\n",
    "class bodies": "class A { int x\n def f(a) { a.b() } ",
  });
  richGrowth("gradle", {
    blocks: "android { ",
    commands: "id 'a' version '1'\n",
  });
});
