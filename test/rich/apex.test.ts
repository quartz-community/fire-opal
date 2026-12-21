// Rich tokens for Apex (src/rich/apex.ts, src/rich/clike.ts): the refinements, the cases they must
// leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/apex-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, parameters, generics, queries. */
const RICH_PIECES = [
  ...PIECES,
  "public with sharing class A {",
  "class a implements I, J {",
  "enum E { a, b }",
  "private Integer x, y = 1;",
  "public String name { get; set; }",
  "List<Id> ids;",
  "(Map<Id, Account>) ",
  "List<Account>.class",
  "void f(",
  "public A(",
  "Integer a, ",
  "List<Account> b",
  ") {",
  "catch (DmlException e) ",
  "@AuraEnabled(cacheable=true) ",
  "@A(a=1 b='x') ",
  "switch on x {",
  "when Account a {",
  "when 'a', 'b' {",
  "when else {",
  "[SELECT Id FROM Account WHERE Name = :a]",
  "trigger T on Account (before insert) {",
  "a.b",
  "?.c",
  "f (x)",
  "(T) ",
  "(a) + b",
  "a < b && c > d",
  "é",
  "(",
  ")",
  "{",
  "}",
  "<",
  ">",
  ";",
  ",",
  "=",
  ".",
  "this.a = a;",
  "Integer a = ",
  "for (Account a : xs) ",
  "} ",
];

supersetSuite("apex", RICH_PIECES, corpus("apex"), 10000);

describe("Apex refinements", () => {
  const apex = (code: string) => refined("apex", code);
  it("parameters, fields, properties, enum values", () => {
    expect(apex("public void f(Integer a, List<Account> b, Map<Id, T> c) {}")).toEqual([
      "a:parameter",
      "b:parameter",
      "c:parameter",
    ]);
    expect(
      apex(
        "public class A {\n  private Integer count, total = 1;\n  public String name { get; set; }\n}",
      ),
    ).toEqual(["count:property", "total:property", "name:property"]);
    expect(apex("class A { private static Exception error; }")).toEqual(["error:property"]);
    expect(apex("try {} catch (DmlException e) {}")).toEqual(["e:parameter"]);
    expect(apex("enum Season { WINTER, summer }")).toEqual(["WINTER:property", "summer:property"]);
  });
  it("members, supertypes, type arguments Prism leaves plain", () => {
    expect(apex("acc.Name = rec?.Owner.Email;")).toEqual([
      "Name:property-access",
      "Owner:property-access",
      "Email:property-access",
    ]);
    expect(apex("public class A implements IA, IB, System.Comparable {}")).toEqual([
      "IB:class-name",
      "Comparable:class-name",
    ]);
    // (Prism has the cast `(Map<Id, Account>) y` a `class-name`)
    expect(apex("x = (Map<Id, Account>) y; f(Map<Id, Account>.class);")).toEqual([
      "Id:class-name",
      "Account:class-name",
    ]);
  });
  it("annotation arguments, with or without commas", () => {
    expect(
      apex(
        "@AuraEnabled(cacheable=true)\n@InvocableVariable(required=false label='a' description='b')",
      ),
    ).toEqual([
      "cacheable:parameter",
      "required:parameter",
      "label:parameter",
      "description:parameter",
    ]);
  });
  it("leaves alone: queries, case labels, comparisons, locals", () => {
    expect(apex("List<Account> l = [SELECT Id, Name FROM Account WHERE Name = :n];")).toEqual([]);
    expect(apex("switch on x { when a, b { y(); } when else { z(); } }")).toEqual([]);
    expect(apex("Boolean c = a < b && c > d;\nInteger i = 0;")).toEqual([]);
  });
});

describe("Apex parameter uses", () => {
  const p = (code: string) => params("apex", code);
  it("in methods and constructors, not after them or in queries", () => {
    expect(p("class A { A(Integer x) { this.x = x; g(x + 1); } Integer y = x; }")).toBe(
      "class A { A(Integer [x]) { this.x = [x]; g([x] + 1); } Integer y = x; }",
    );
    expect(p("void f(String n) { Account a = [SELECT Id FROM Account WHERE Name = :n]; }")).toBe(
      "void f(String [n]) { Account a = [SELECT Id FROM Account WHERE Name = :n]; }",
    );
    // (a local of the name hides it)
    expect(p("void f(Integer a) { Integer a = 1; g(a); }")).toBe(
      "void f(Integer [a]) { Integer a = 1; g(a); }",
    );
  });
});

describe("Apex rich tokens: linear time", () => {
  richGrowth("apex", {
    "nested parentheses": "f((a, ",
    "unclosed brackets": "void f(Integer a, ",
    "class bodies": "class A { Integer x, y = 1; void f(Integer a) { a.b(); } ",
    "type arguments": "List<List<",
    casts: "(T) (T) ",
    "parameter uses": "void f(Integer a) { a + a; ",
  });
});
