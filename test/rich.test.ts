// Rich tokens (`tokens: "rich"`): the refinements, the cases they must leave alone, and the
// guarantee that they only add to Obsidian's tokens (removing them gives the exact stream).
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { category } from "../src/category";
import { Token, type TokenStream } from "../src/core/token";
import { tokenizerFor } from "../src/languages";
import { RefinedToken, withoutRefinements } from "../src/rich";
import { growth } from "./growth-helper";
import { corpus } from "./parity/corpus";
import { canonical, randomText, rng } from "./parity/fuzz";
import { PIECES as JS_PIECES, files as jsFiles } from "./parity/javascript-pieces";
import { PIECES as JSX_PIECES, TSX_PIECES, tsFiles as tsxFiles } from "./parity/jsx-pieces";
import { PIECES as TS_PIECES, files as tsFiles } from "./parity/typescript-pieces";

const textOf = (s: TokenStream): string =>
  s
    .map((t) =>
      typeof t === "string" ? t : typeof t.content === "string" ? t.content : textOf(t.content),
    )
    .join("");

/** `text:type` for every refinement, in order. */
function refined(language: string, code: string): string[] {
  const out: string[] = [];
  const walk = (s: TokenStream) => {
    for (const t of s) {
      if (typeof t === "string") continue;
      if (t instanceof RefinedToken) out.push(`${textOf([t])}:${t.type}`);
      else if (typeof t.content !== "string") walk(t.content);
    }
  };
  walk(tokenizerFor(language, { tokens: "rich" })!(code));
  return out;
}

/** Adjacent strings merged (a refinement's removal leaves them so). */
function merged(stream: TokenStream): TokenStream {
  const out: TokenStream = [];
  for (const t of stream) {
    const item =
      typeof t === "string" || typeof t.content === "string"
        ? t
        : new Token(t.type, merged(t.content), t.alias, " ".repeat(t.length));
    if (typeof item === "string" && typeof out[out.length - 1] === "string")
      out[out.length - 1] += item;
    else out.push(item);
  }
  return out;
}

/** Every refinement is an identifier cut out of plain text, or wraps a token Obsidian doesn't colour. */
function refinementsWellFormed(stream: TokenStream): boolean {
  for (const t of stream) {
    if (typeof t === "string") continue;
    if (t instanceof RefinedToken) {
      if (typeof t.content === "string") {
        if (!/^#?[\p{L}_$][\p{L}\p{N}_$‌‍]*$/u.test(t.content) && !/^#?[^\s]+$/.test(t.content))
          return false;
      } else {
        const inner = t.content;
        if (inner.length !== 1 || typeof inner[0] === "string") return false;
        const tok = inner[0]!;
        const classes = [tok.type, ...(tok.alias === undefined ? [] : [tok.alias].flat())];
        if (category(classes) !== undefined) return false;
      }
    } else if (typeof t.content !== "string" && !refinementsWellFormed(t.content)) return false;
  }
  return true;
}

const LANGUAGES: Array<[string, readonly string[], string[]]> = [
  ["typescript", TS_PIECES, [...tsFiles, ...corpus("typescript")]],
  ["tsx", TSX_PIECES, tsxFiles],
  ["javascript", JS_PIECES, [...jsFiles, ...corpus("javascript")]],
  ["jsx", JSX_PIECES, []],
];

describe("rich tokens only add to Obsidian's", () => {
  for (const [language, pieces, files] of LANGUAGES) {
    const exact = tokenizerFor(language)!;
    const rich = tokenizerFor(language, { tokens: "rich" })!;
    const check = (text: string, label: string) => {
      const r = rich(text);
      expect(textOf(r), label).toBe(text);
      const back = canonical(merged(withoutRefinements(r)));
      const want = canonical(merged(exact(text)));
      if (JSON.stringify(back) !== JSON.stringify(want))
        expect({ [label]: text, tokens: back }).toEqual({ [label]: text, tokens: want });
      expect(refinementsWellFormed(r), label).toBe(true);
    };
    it(`${language}: on random input`, () => {
      const random = rng(7);
      for (let n = 0; n < 5000; n++) check(randomText(random, pieces, 32), "text");
    });
    it(`${language}: on real files (${files.length})`, () => {
      for (const f of files) check(fs.readFileSync(f, "utf8"), f);
    });
  }
});

describe("TypeScript refinements", () => {
  const ts = (code: string) => refined("typescript", code);
  it("the FullPageLayout interface", () => {
    expect(
      ts(`export interface FullPageLayout {
  head: QuartzComponent // single component
  header: QuartzComponent[] // laid out horizontally
}`),
    ).toEqual([
      "head:property",
      "QuartzComponent:class-name",
      "header:property",
      "QuartzComponent:class-name",
    ]);
  });
  it("type references after `:`, in generics, unions and intersections", () => {
    expect(ts("let x: Map<Foo, Array<Bar | Baz & Qux>>")).toEqual([
      "Map:class-name",
      "Foo:class-name",
      "Bar:class-name",
      "Baz:class-name",
      "Qux:class-name",
    ]);
  });
  it("as, satisfies, extends, implements", () => {
    expect(ts("x as Foo; y satisfies Bar")).toEqual(["Foo:class-name", "Bar:class-name"]);
    expect(ts("class A extends Base implements One, Two {}")).toEqual(["Two:class-name"]);
  });
  it("parameters: plain, optional, default, rest, destructured, arrow", () => {
    expect(ts(`function f(a: Foo, b?: number, c = "x", ...rest: Bar[]) {}`)).toEqual([
      "a:parameter",
      "Foo:class-name",
      "b:parameter",
      "c:parameter",
      "rest:parameter",
      "Bar:class-name",
    ]);
    expect(ts("const g = ({ a, b: c, ...d }: Props) => a")).toEqual([
      "a:parameter",
      "b:property",
      "c:parameter",
      "d:parameter",
      "Props:class-name",
    ]);
    expect(ts("items.map(item => item)")).toEqual(["item:parameter"]);
    expect(ts("const h = async (x: Foo): Promise<Bar> => x")).toEqual([
      "h:function",
      "x:parameter",
      "Foo:class-name",
      "Bar:class-name",
    ]);
  });
  it("object literal keys, function-valued keys, members", () => {
    // `f` is Obsidian's function-variable already
    expect(
      ts("const f = (a: Foo) => a; const g: Fn = async () => 1; const v: Foo = make()"),
    ).toEqual([
      "a:parameter",
      "Foo:class-name",
      "g:function", // (Prism takes `Fn = async () =>` for a function-variable)
      "Foo:class-name",
    ]);
    expect(ts("const o = { a: 1, b: x }")).toEqual(["a:property", "b:property"]);
    expect(ts("const o = { emit: async (ctx): Promise<void> => {} }")).toEqual([
      "emit:function",
      "ctx:parameter",
    ]);
    expect(ts("type T = { k?: string; f?(x: number): void; readonly r: Foo }")).toEqual([
      "k:property",
      "f:function",
      "x:parameter",
      "r:property",
      "Foo:class-name",
    ]);
    expect(ts("class C {\n  private x: Foo = new Foo()\n  y = 1\n  m(p: Bar): void {}\n}")).toEqual(
      ["x:property", "Foo:class-name", "y:property", "p:parameter", "Bar:class-name"],
    );
  });
  it("enums and index signatures", () => {
    expect(ts("enum Color { Red, Green = 1 }")).toEqual([
      "Color:class-name",
      "Red:property",
      "Green:property",
    ]);
    expect(ts("interface M { [key: string]: Foo }")).toEqual(["key:parameter", "Foo:class-name"]);
    expect(ts('type P = {\n  a?: "x" | "y"\n  [key: string]: Foo\n}')).toEqual([
      "a:property",
      "key:parameter",
      "Foo:class-name",
    ]);
  });
  it("property access", () => {
    expect(ts("a.b?.c.d()")).toEqual(["b:property-access", "c:property-access"]);
  });
  it("leaves alone: ternaries, case, labels, spread, ALL_CAPS, capitalised values and calls", () => {
    expect(ts("const v = a ? b : c")).toEqual([]);
    expect(ts("const v = a\n  ? b\n  : c")).toEqual([]);
    expect(ts("switch (x) { case y: break }")).toEqual([]);
    expect(ts("outer: for (;;) {}")).toEqual([]);
    expect(ts("const o = { ...rest, a }")).toEqual([]);
    expect(ts("const A = MAX_SIZE + Foo.bar")).toEqual(["bar:property-access"]);
    expect(ts("const f = Foo(Bar)")).toEqual([]);
    expect(ts("import { A as B } from 'x'; import * as ns from 'y'")).toEqual([]);
  });
  it("leaves string, comment, regex and template contents alone", () => {
    expect(
      ts(`const s = "a: B"; // c: D\nconst r = /e: F/; const t = \`g: \${h.i} j: K\``),
    ).toEqual(["i:property-access"]);
  });
  it("ends a type at a line break", () => {
    expect(ts("let x: Foo\nbar()\nbaz = qux")).toEqual(["Foo:class-name"]);
    expect(ts("type U =\n  | Foo\n  | Bar\nconst y = z")).toEqual([
      "Foo:class-name",
      "Bar:class-name",
    ]);
  });
});

describe("TSX and JavaScript refinements", () => {
  it("TSX: types in type positions only; capitalised values stay as they are", () => {
    expect(refined("tsx", "const C = ({ title }: Props) => <Card title={title} />")).toEqual([
      "title:parameter",
      "Props:class-name",
    ]);
  });
  it("JavaScript: parameters Prism misses (defaults, destructuring, rest)", () => {
    expect(
      refined("javascript", `function f(a = "x", { b, c: d }, ...rest) { return a.b }`),
    ).toEqual(["a:parameter", "b:parameter", "d:parameter", "rest:parameter"]);
  });
  it("JavaScript: no types", () => {
    expect(refined("javascript", "const v = a ? b : c; x: for (;;) {}")).toEqual([]);
  });
  it("the default is Obsidian's tokens exactly", () => {
    const code = "function f(a: Foo) {}";
    expect(canonical(tokenizerFor("typescript")!(code))).toEqual(
      canonical(withoutRefinements(tokenizerFor("typescript", { tokens: "rich" })!(code))),
    );
    expect(
      tokenizerFor("typescript", { tokens: "obsidian" })!(code).some(
        (t) => t instanceof RefinedToken,
      ),
    ).toBe(false);
  });
});

describe("rich tokens: linear time", () => {
  const cases = {
    "nested parentheses": "(a: (b: (c, ",
    "unclosed braces": "{ a: { b: { ",
    angles: "x: Map<Map<",
    "arrow lookahead": "(a): Foo | Bar & ",
    members: "interface I { a?: B; c(d: E): F }\n",
    patterns: "function f({ a, b: [c, { d = 1 }] }: T) {}\n",
    ternaries: "a ? b : c ? d : ",
    "property access": "a.b?.c.",
  };
  growth("typescript", cases, { tokens: "rich" });
  growth("tsx", { ...cases, jsx: "<A b={(c: D) => e.f} /> " }, { tokens: "rich" });
  growth(
    "javascript",
    { parameters: "function f(a = 1, { b }, ...c) {} ", nested: "((a, " },
    { tokens: "rich" },
  );
});
