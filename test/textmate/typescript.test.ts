// The textmate mode's TypeScript, TSX and JSX (src/textmate/typescript.ts): their scoped tokens
// give the code back whatever the input, they carry the scopes Shiki's grammars give, and the
// time they take grows linearly. Colour parity with Shiki: scripts/textmate/parity.ts.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { scopeTokenizerFor } from "../../src/index";
import { corpus } from "../parity/corpus";
import { randomText, rng } from "../parity/fuzz";
import { PIECES as JSX, TSX_PIECES } from "../parity/jsx-pieces";
import { PIECES as TS } from "../parity/typescript-pieces";

const LANGUAGES: Array<[string, readonly string[]]> = [
  ["typescript", TS],
  ["tsx", TSX_PIECES],
  ["jsx", JSX],
];

describe("scoped tokens give the code back", () => {
  for (const [lang, pieces] of LANGUAGES) {
    const tokenize = scopeTokenizerFor(lang)!;
    it(`${lang}: random code`, () => {
      const random = rng(11);
      for (let k = 0; k < 2000; k++) {
        const code = randomText(random, pieces, 40);
        expect(
          tokenize(code)
            .map((t) => t.content)
            .join(""),
        ).toBe(code);
      }
    });
    it(`${lang}: real files, and their prefixes`, () => {
      for (const file of corpus(lang).slice(0, 40)) {
        const code = fs.readFileSync(file, "utf8");
        for (const cut of [code.length, Math.floor(code.length / 3), Math.floor(code.length / 7)]) {
          const part = code.slice(0, cut);
          expect(
            tokenize(part)
              .map((t) => t.content)
              .join(""),
          ).toBe(part);
        }
      }
    });
  }
});

describe("scopes", () => {
  const scopes = (lang: string, code: string) =>
    scopeTokenizerFor(lang)!(code).map((t) => [t.content, t.scopes.split(" ").slice(1).join(" ")]);
  /** The innermost scope of each piece of text. */
  const last = (lang: string, code: string) =>
    new Map(scopes(lang, code).map(([text, s]) => [text!.trim(), s!.split(" ").at(-1)!]));

  it("typescript: annotations, return types, generics", () => {
    const s = last(
      "typescript",
      "function f<T extends object>(a: T, b?: number): Promise<T[]> { return g<T>(z as T); }\n",
    );
    expect(s.get("function")).toBe("storage.type.function.ts");
    expect(s.get("f")).toBe("entity.name.function.ts");
    expect(s.get("T")).toBe("entity.name.type.ts");
    expect(s.get("extends")).toBe("storage.modifier.ts");
    expect(s.get("object")).toBe("support.type.builtin.ts");
    expect(s.get("a")).toBe("variable.parameter.ts");
    expect(s.get("number")).toBe("support.type.primitive.ts");
    expect(s.get("?")).toBe("keyword.operator.optional.ts");
    expect(s.get("Promise")).toBe("entity.name.type.ts");
    expect(s.get("g")).toBe("entity.name.function.ts");
    expect(s.get("as")).toBe("keyword.control.as.ts");
    const all = scopes("typescript", "let x: Map<string, number[]> = new Map();\n");
    expect(all).toContainEqual([
      ":",
      "meta.var.expr.ts meta.type.annotation.ts keyword.operator.type.annotation.ts",
    ]);
    expect(all).toContainEqual([
      "<",
      "meta.var.expr.ts meta.type.annotation.ts meta.type.parameters.ts punctuation.definition.typeparameters.begin.ts",
    ]);
  });

  it("typescript: declarations", () => {
    const s = last(
      "typescript",
      [
        "export interface P<T> extends Q { readonly a: string; m?(x: T): void; [k: string]: unknown }",
        "type U = { [K in keyof P]?: P[K] } | null;",
        "const enum E { A = 1, B }",
        "namespace N.M { }",
        "@Dec() class C implements I { private readonly f: number = 1; constructor(public g: string) { super(); } }",
        "import type { X } from 'y';",
        "",
      ].join("\n"),
    );
    expect(s.get("interface")).toBe("storage.type.interface.ts");
    expect(s.get("P")).toBe("entity.name.type.ts");
    expect(s.get("Q")).toBe("entity.other.inherited-class.ts");
    expect(s.get("readonly")).toBe("storage.modifier.ts");
    expect(s.get("m")).toBe("entity.name.function.ts");
    expect(s.get("unknown")).toBe("support.type.primitive.ts");
    expect(s.get("type")).toBe("keyword.control.type.ts");
    expect(s.get("U")).toBe("entity.name.type.alias.ts");
    expect(s.get("keyof")).toBe("keyword.operator.expression.keyof.ts");
    expect(s.get("in")).toBe("keyword.operator.expression.in.ts");
    expect(s.get("enum")).toBe("storage.type.enum.ts");
    expect(s.get("E")).toBe("entity.name.type.enum.ts");
    expect(s.get("A")).toBe("variable.other.enummember.ts");
    expect(s.get("namespace")).toBe("storage.type.namespace.ts");
    expect(s.get("N")).toBe("entity.name.type.module.ts");
    expect(s.get("@")).toBe("punctuation.decorator.ts");
    expect(s.get("Dec")).toBe("entity.name.function.ts");
    expect(s.get("implements")).toBe("storage.modifier.ts");
    expect(s.get("I")).toBe("entity.other.inherited-class.ts");
    expect(s.get("private")).toBe("storage.modifier.ts");
    expect(s.get("f")).toBe("variable.object.property.ts");
    expect(s.get("public")).toBe("storage.modifier.ts");
    expect(s.get("X")).toBe("variable.other.readwrite.alias.ts");
  });

  it("tsx: tags, attributes, embedded expressions", () => {
    const code =
      'const A = ({ n }: Props) => <div className="a" onClick={() => go(n)}>{n} &amp; <B.C x /></div>;\n';
    const all = scopes("tsx", code);
    const s = last("tsx", code);
    expect(s.get("n")).toBe("variable.other.readwrite.tsx");
    expect(all).toContainEqual([
      "n",
      "meta.var.expr.tsx meta.parameters.tsx meta.parameter.object-binding-pattern.tsx variable.parameter.tsx",
    ]);
    expect(s.get("div")).toBe("entity.name.tag.tsx");
    expect(s.get("className")).toBe("entity.other.attribute-name.tsx");
    expect(s.get("a")).toBe("string.quoted.double.tsx");
    expect(s.get("go")).toBe("entity.name.function.tsx");
    expect(s.get("&")).toBe("punctuation.definition.entity.tsx");
    expect(s.get("amp")).toBe("constant.character.entity.tsx");
    expect(s.get("B.C")).toBe("support.class.component.tsx");
    expect(s.get("Props")).toBe("entity.name.type.tsx");
    expect(all.find(([t]) => t === "{")?.[1]).toContain("punctuation.definition.binding-pattern");
    expect(all.filter(([t]) => t === "{").at(-1)?.[1]).toContain(
      "punctuation.section.embedded.begin.tsx",
    );
  });

  it("jsx: JavaScript with tags", () => {
    const s = last(
      "jsx",
      "export default function App() { return <ul>{xs.map((x) => <li>{x}</li>)}</ul>; }\n",
    );
    expect(s.get("ul")).toBe("entity.name.tag.js.jsx");
    expect(s.get("map")).toBe("entity.name.function.js.jsx");
    expect(s.get("App")).toBe("entity.name.function.js.jsx");
    expect(
      scopes("jsx", "export default function App() { return x; }\n").find(([t]) => t === "x")?.[1],
    ).toContain("meta.export.default.js.jsx");
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

// Linear time: 4x the text in under 10x the time (as test/growth-helper.ts, with the scoped
// tokenizer). The cases are what the scoper looks ahead on: `<` (type arguments?), `(` (an arrow
// function's parameters?), nesting, long types, unclosed tags.
describe("linear time", () => {
  const CASES: Array<[string, string, string]> = [
    ["typescript", "comparisons", "a < b && c > (d) || e < f;\n"],
    ["typescript", "unclosed type arguments", "f<A<B<C<D, "],
    ["typescript", "nested generics", "type X = A<B<C<D<E<F<G<H>>>>>>>;\n"],
    ["typescript", "ternaries in parentheses", "x = c ? (a) : (b) ? (d) : e;\n"],
    ["typescript", "open parentheses", "((((a: "],
    ["typescript", "object types", "type T = { a: string; b?: number[]; c(x: T): void };\n"],
    [
      "typescript",
      "class members",
      "class A { private x: number = 1; m<T>(a: T): T { return a; } }\n",
    ],
    ["typescript", "unclosed object types", "let a: { b: "],
    ["tsx", "nested tags", "<a b={c}>{d && <e>"],
    ["tsx", "closing tags", "</a>(("],
    ["jsx", "attributes", '<a b="c" d={e} {...f} '],
  ];
  for (const [lang, name, unit] of CASES) {
    const run = scopeTokenizerFor(lang)!;
    it(`${lang}: ${name}`, () => {
      let size = 16_000;
      let small = unit.repeat(Math.ceil(size / unit.length));
      run(small);
      while (cpu(() => run(small)) < 20 && size < 1_000_000) {
        size *= 4;
        small = unit.repeat(Math.ceil(size / unit.length));
      }
      const measure = (n: number) => {
        const s = unit.repeat(Math.ceil(n / unit.length));
        const l = unit.repeat(Math.ceil((n * 4) / unit.length));
        let a = Infinity;
        let b = Infinity;
        for (let i = 0; i < 5; i++) {
          a = Math.min(
            a,
            cpu(() => run(s)),
          );
          b = Math.min(
            b,
            cpu(() => run(l)),
          );
        }
        return [a, b] as const;
      };
      let [a, b] = measure(size);
      if (b / Math.max(a, 0.5) >= 10 && b < 1000) [a, b] = measure(size * 4);
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    }, 60_000);
  }
});
