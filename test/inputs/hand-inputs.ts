// Inputs for comparing the hand-written scanners with their grammars (hand-vs-grammar.test.ts):
// snippets where Unicode words and boundaries matter, corpus samples and random code, each also
// with `\r\n` line ends and with non-ASCII and astral letters and emoji put in.
import fs from "node:fs";
import { corpus } from "./corpus";
import { randomText, rng } from "./fuzz";
import { PIECES as CSS } from "./css-pieces";
import { PIECES as JAVA } from "./java-pieces";
import { PIECES as JSON_ } from "./json-pieces";
import { PIECES as KOTLIN } from "./kotlin-pieces";
import { PIECES as RUST } from "./rust-pieces";
import { PIECES as YAML } from "./yaml-pieces";

export const LANGUAGES: Array<[string, readonly string[]]> = [
  ["java", JAVA],
  ["kotlin", KOTLIN],
  ["json", JSON_],
  ["css", CSS],
  ["yaml", YAML],
  ["rust", RUST],
];

/** Hand-written snippets where Unicode words and boundaries matter. */
const SNIPPETS: Record<string, string[]> = {
  java: [
    "public class Ölfeld { int größe; }",
    "record Größe(int ä) {}\npublic record Punkt(int x, int y) implements Comparable<Punkt> {}",
    "😀class A {} 😀new B(); é.class; x😀instanceof Y",
    "interface Ω { void ü(); } enum Ä { A, B }",
    "public record P<T extends A>(T x, int[] y) implements A, B<C> {\n  P { x = 1; }\n}",
    "record R(int a) // c\n  implements X\n{ static int f() { return 1; } }\nrecord\nS(int b) {}",
  ],
  kotlin: [
    "fun größe(ä: Int) = ä\nclass Ölfeld { val 𝒶 = 1 }",
    "val 𝒶𝒷 = 𝒶 + 1 // 𝒸\nfun 😀() {}",
    "😀fun x() {} é class Y // comment\r\nval z = 1",
  ],
  json: ['{"ä": "ö", "😀": [1, 2], "k": "\\u00e9"}\r\n', '{\r\n  "a": tru😀e\r\n}'],
  css: [
    "😀a { color: red }\né.b { margin: 0 }\n.größe, #ä { x: y }",
    "@media (min-width: 1px) { 😀p { a: b } }\r\n/* c */\r\na:hover { c: d }",
  ],
  yaml: [
    "# c\r\nk: v\r\nl: |\r\n  text\r\n  more\r\nm: >-\r\n  folded\r\n",
    "größe: 1\nä: [a, b]\n😀: x # c\n- é\n",
  ],
  rust: [
    "fn größe(ä: i32) -> i32 { ä }\nstruct Größe { 𝒶: u8 }",
    '😀fn x() {} émacro_rules! m { () => {} }\nlet s = "a\\\r\n  b";\r\n',
    "impl Ölfeld for Größe { fn ö(&self) {} }\n// c\r\nconst Ä: u8 = 1;",
  ],
};

export const NON_ASCII = ["é", "ö", "Ä", "ß", "Ω", "𝒶", "😀", "\u00a0", "中"];

/** The inputs for a language: snippets, corpus samples, random code; each also with changes. */
export function handInputs(lang: string, pieces: readonly string[], randoms = 150): string[] {
  const random = rng(11);
  const base = [...(SNIPPETS[lang] ?? [])];
  let budget = 60_000;
  for (const file of corpus(lang)) {
    if (budget <= 0) break;
    let code: string;
    try {
      code = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    code = code.slice(0, 4000);
    base.push(code);
    budget -= code.length;
  }
  for (let k = 0; k < randoms; k++) base.push(randomText(random, pieces, 20));
  const out: string[] = [];
  for (const s of base) {
    out.push(s, s.replace(/\r?\n/g, "\r\n"));
    // a non-ASCII character before words, inside them, at random places
    const ch = NON_ASCII[Math.floor(random() * NON_ASCII.length)]!;
    out.push(
      ch + s,
      s.replace(/(^|[^\w])([a-z])/g, (_, a, b) => a + (random() < 0.2 ? ch : "") + b),
    );
    out.push(s.replace(/[aeo]/g, (c) => (random() < 0.3 ? { a: "ä", e: "𝒶", o: "ö" }[c]! : c)));
  }
  return out;
}
