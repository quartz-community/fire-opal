// Rich tokens for JavaScript, TypeScript, JSX and TSX (src/rich/js.ts): the refinements, the cases
// they must leave alone, and the guarantee that they only add to Obsidian's tokens.
import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { RefinedToken, withoutRefinements } from "../../src/rich/index";
import { corpus } from "../parity/corpus";
import { canonical } from "../parity/fuzz";
import { PIECES as JS_PIECES, files as jsFiles } from "../parity/javascript-pieces";
import { PIECES as JSX_PIECES, TSX_PIECES, tsFiles as tsxFiles } from "../parity/jsx-pieces";
import { PIECES as TS_PIECES, files as tsFiles } from "../parity/typescript-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** Pieces for the parameter uses' scopes, on top of the parity pieces. */
const SCOPE_PIECES = [
  "function f(a, b = a) { ",
  "(a) => ",
  "a => ",
  "async (a, { b, c: d }) => { ",
  "const { a, b: [c] } = ",
  "let a = ",
  "var a = ",
  "for (const a of b) ",
  "catch (a) { ",
  "class a { m(b) { ",
  "x = a; ",
  "\n",
  "a.b ",
  "{ a: a, a } ",
  "`${a}` ",
  "a: ",
  "break a;",
  "}",
  ")",
  ";",
  ", ",
  " a ",
];

supersetSuite(
  "typescript",
  [...TS_PIECES, ...SCOPE_PIECES, "(a: T): U => ", ": (a: T) => void"],
  [...tsFiles, ...corpus("typescript")],
);
supersetSuite("tsx", [...TSX_PIECES, ...SCOPE_PIECES, "<A b={a}>{a}</A>"], tsxFiles);
supersetSuite("javascript", [...JS_PIECES, ...SCOPE_PIECES], [...jsFiles, ...corpus("javascript")]);
supersetSuite("jsx", [...JSX_PIECES, ...SCOPE_PIECES, "<A b={a}>{a}</A>"], []);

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
      "a:parameter",
    ]);
    expect(ts("items.map(item => item)")).toEqual(["item:parameter", "item:parameter"]);
    expect(ts("const h = async (x: Foo): Promise<Bar> => x")).toEqual([
      "h:function",
      "x:parameter",
      "Foo:class-name",
      "Bar:class-name",
      "x:parameter",
    ]);
  });
  it("object literal keys, function-valued keys, members", () => {
    // `f` is Obsidian's function-variable already
    expect(
      ts("const f = (a: Foo) => a; const g: Fn = async () => 1; const v: Foo = make()"),
    ).toEqual([
      "a:parameter",
      "Foo:class-name",
      "a:parameter",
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
      "title:parameter",
    ]);
  });
  it("JavaScript: parameters Prism misses (defaults, destructuring, rest)", () => {
    expect(
      refined("javascript", `function f(a = "x", { b, c: d }, ...rest) { return a.b }`),
    ).toEqual(["a:parameter", "b:parameter", "d:parameter", "rest:parameter", "a:parameter"]);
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

describe("parameter uses", () => {
  const ts = (code: string) => params("typescript", code);
  it("in the body, in later defaults, destructured, rest, in closures", () => {
    expect(ts("function f(a: number, b = a, ...r: T[]) { return a + b + r.length }")).toBe(
      "function f([a]: number, [b] = [a], ...[r]: T[]) { return [a] + [b] + [r].length }",
    );
    expect(ts("const g = ({ a, b: c }: P) => a + c")).toBe(
      "const g = ({ [a], b: [c] }: P) => [a] + [c]",
    );
    expect(ts("function f(a) { function g(b) { return () => a + b } }")).toBe(
      "function f([a]) { function g([b]) { return () => [a] + [b] } }",
    );
    expect(ts("class A { constructor(private p: T) { p } m(q) { return q } }")).toBe(
      "class A { constructor(private [p]: T) { [p] } m([q]) { return [q] } }",
    );
    expect(ts("xs.map(x => x * 2).filter((y) => y)")).toBe(
      "xs.map([x] => [x] * 2).filter(([y]) => [y])",
    );
  });
  it("in values: object values, computed keys, ternaries, case, spread", () => {
    expect(ts("function f(a) { return { k: a, [a]: 1, ...a, m: c ? a : a } }")).toBe(
      "function f([a]) { return { k: [a], [[a]]: 1, ...[a], m: c ? [a] : [a] } }",
    );
    expect(ts("function f(a) { switch (x) { case a: break } }")).toBe(
      "function f([a]) { switch (x) { case [a]: break } }",
    );
  });
  it("in types: typeof x, x is T, asserts x", () => {
    expect(ts("function f(x: unknown): x is string { let y: typeof x }")).toBe(
      "function f([x]: unknown): [x] is string { let y: typeof [x] }",
    );
    expect(ts("function f(x: unknown): asserts x {}")).toBe(
      "function f([x]: unknown): asserts [x] {}",
    );
  });
  it("in template strings and JSX", () => {
    expect(ts("function f(n) { return `${n} ${o.n} ${`${n}`}` }")).toBe(
      "function f([n]) { return `${[n]} ${o.n} ${`${[n]}`}` }",
    );
    expect(params("tsx", "const C = ({ t }: P) => <A t={t} u={`${t}`}>{t} t</A>")).toBe(
      "const C = ({ [t] }: P) => <A t={[t]} u={`${[t]}`}>{[t]} t</A>",
    );
    expect(params("jsx", "function F(x) { return <div a={x}>x {x}</div> }")).toBe(
      "function F(x) { return <div a={[x]}>x {[x]}</div> }",
    );
  });
  it("JavaScript's parameter lists Prism already colours", () => {
    expect(
      params("javascript", "function f(a, { b, c: d } = { x: y }, ...e) { a + b + c + d + e + x }"),
    ).toBe("function f(a, { b, c: d } = { x: y }, ...e) { [a] + [b] + c + [d] + [e] + x }");
    expect(params("javascript", "const g = (a, b) => a + b; h = x => x; a")).toBe(
      "const g = (a, b) => [a] + [b]; h = x => [x]; a",
    );
  });
  it("leaves alone: names outside the function, after a concise body, members, keys, labels", () => {
    expect(ts("function f(a) {} a")).toBe("function f([a]) {} a");
    expect(ts("const f = a => a; a")).toBe("const f = [a] => [a]; a");
    expect(ts("const f = a => a, b = a")).toBe("const f = [a] => [a], b = a");
    expect(ts("const f = a => a\na")).toBe("const f = [a] => [a]\na");
    expect(ts("const f = (a) =>\n  a + 1\na")).toBe("const f = ([a]) =>\n  [a] + 1\na");
    expect(ts("function f(a) { o.a; o = { a: 1, a }; a: for (;;) { break a } }")).toBe(
      "function f([a]) { o.a; o = { a: 1, a }; a: for (;;) { break a } }",
    );
    expect(ts("function f(a) { return class { x = a } }")).toBe(
      "function f([a]) { return class { x = a } }",
    );
    expect(ts("declare function f(a: T): void; a")).toBe("declare function f([a]: T): void; a");
    expect(ts("function g(cb: (a: number) => void) { a }")).toBe(
      "function g(cb: ([a]: number) => void) { a }",
    );
    // (a product, not a generator: `f(y)` is a call)
    expect(ts("const z = x * f(y); y")).toBe("const z = x * f(y); y");
  });
  it("leaves alone: names a declaration shadows", () => {
    expect(ts("function f(a) { if (c) { let a = 1; a } a }")).toBe(
      "function f([a]) { if (c) { let a = 1; a } [a] }",
    );
    expect(ts("function f(e) { try {} catch (e) { e } e }")).toBe(
      "function f([e]) { try {} catch ([e]) { e } [e] }",
    );
    expect(ts("function f(a, c) { { const { a: b, c } = o; function a() {} b; c; a } }")).toBe(
      "function f([a], [c]) { { const { a: b, c } = o; function a() {} b; c; a } }",
    );
    // a loop's names stay to the end of the block around it (to be safe)
    expect(ts("function f(x) { for (const x of xs) { x } x }")).toBe(
      "function f([x]) { for (const x of xs) { x } x }",
    );
    // `var` is the parameter itself in its own function, a local of its own in an inner one
    expect(ts("function f(a) { var a; return a }")).toBe("function f([a]) { var a; return [a] }");
    expect(ts("function f(a) { function g() { if (c) { var a } return a } return a }")).toBe(
      "function f([a]) { function g() { if (c) { var a } return a } return a }",
    );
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
    "parameter uses": "function f(a: T) { return a + ",
    closures: "(a) => { (b) => { a + b; ",
  };
  richGrowth("typescript", cases);
  richGrowth("tsx", { ...cases, jsx: "<A b={(c: D) => e.f} /> " });
  richGrowth("javascript", {
    parameters: "function f(a = 1, { b }, ...c) {} ",
    nested: "((a, ",
    "nested functions": "function f(a) { a; ",
    "concise bodies": "a => b => a + b, ",
    shadows: "function f(a) { { let a = a; ",
    // (unclosed `${` nest, and Prism's templates grow with their nesting: closed ones here)
    "template strings": "function f(a) { (b) => `${a} ${b}` + ",
  });
});
