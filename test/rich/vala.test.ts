// Rich tokens for Vala (src/rich/vala.ts, src/rich/clike.ts): the refinements, the cases they must
// leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/vala-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: declarations, generics, lambdas, attributes. */
const RICH_PIECES = [
  ...PIECES,
  "namespace N {",
  "public class A : B, C {",
  "errordomain E { A, b }",
  '[CCode (cname = "x")] ',
  "private int x, y = 1;",
  "Gee.HashMap<string, Item?> m;",
  "public string P { get; set; }",
  "public A (",
  "public A.named (",
  "string? a, ",
  "owned T b",
  "Item[] c",
  ") throws E, F {",
  "(a, b) => ",
  "x => ",
  "catch (Error e) ",
  "Object (name: v);",
  "new T () { p = 1 }",
  "f<string> (",
  "(T) ",
  "a.b",
  "é",
  "(",
  ")",
  "{",
  "}",
  "<",
  ">",
  "[",
  "]",
  ";",
  ",",
  ":",
  "=",
  "} ",
];

supersetSuite("vala", RICH_PIECES, corpus("vala"), 10000);

describe("Vala refinements", () => {
  const vala = (code: string) => refined("vala", code);
  it("types Prism leaves plain: supertypes, generics, errordomains, attributes skipped", () => {
    // (`I`, `E`: Prism's constants)
    expect(vala("public class A : Object, Iface, Jface {}")).toEqual([
      "Iface:class-name",
      "Jface:class-name",
    ]);
    expect(vala("class A { private Gee.HashMap<string, Item?> items; }")).toEqual([
      "Gee:class-name",
      "HashMap:class-name",
      "Item:class-name",
      "items:property",
    ]);
    expect(vala("errordomain LoadError { NOT_FOUND, failed }")).toEqual([
      "LoadError:class-name",
      "failed:property",
    ]);
    expect(vala('class Win { [CCode (cname = "x")] public Win.named (int a) {} }')).toEqual([
      "Win:class-name",
      "a:parameter",
    ]);
  });
  it("parameters, lambdas, named arguments, object initializers, generic calls", () => {
    expect(vala("void f (int a, string? b, owned T c) throws Err, IOError {}")).toEqual([
      "a:parameter",
      "b:parameter",
      "c:parameter",
      "Err:class-name",
      "IOError:class-name",
    ]);
    expect(vala("x.connect ((a, b) => { g (a); });")).toEqual([
      "a:parameter",
      "b:parameter",
      "a:parameter",
    ]);
    expect(
      vala("Object (application: app); var w = new Gtk.Box () { hexpand = true }; f<string> (x);"),
    ).toEqual(["application:parameter", "hexpand:property", "f:function"]);
  });
  it("leaves alone: locals, comparisons, conditional expressions", () => {
    expect(vala("int x = 1; var y = a < b && c > d; z = c ? a : b;")).toEqual([]);
  });
});

describe("Vala parameter uses", () => {
  const p = (code: string) => params("vala", code);
  it("in methods and lambdas, not after them", () => {
    expect(p("void f (int a) { g (a, (b) => a + b); } a;")).toBe(
      "void f (int [a]) { g ([a], ([b]) => [a] + [b]); } a;",
    );
    // (a local of the name hides it)
    expect(p("void f (int a) { int a = 1; g (a); }")).toBe(
      "void f (int [a]) { int a = 1; g (a); }",
    );
  });
});

describe("Vala rich tokens: linear time", () => {
  richGrowth("vala", {
    "nested parentheses": "f ((a, ",
    "unclosed brackets": "void f (int a, ",
    "class bodies": "class A : B { int x; void f (int a) { a.b (); } ",
    "type arguments": "Gee.List<Gee.List<",
    attributes: '[CCode (cname = "x")] ',
    "parameter uses": "void f (int a) { a + a; ",
  });
});
