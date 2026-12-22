// The TextMate mode's scopes for snippets of the main languages (with `\r\n` line ends and
// non-ASCII letters too): exactly Shiki's, character by character (scripts/textmate/check-grammars.ts measures the same on the corpus and fuzz texts).
import { describe, expect, it } from "vitest";
import { opalScopes, shikiScopes } from "./shiki";

const SNIPPETS: Array<[lang: string, code: string, embeds?: string[]]> = [
  ["python", "def f(self, x=1):\n    return len(x)\n"],
  ["javascript", "const a = b.c(1);\n"],
  ["go", 'func f(n int) {\n\tx := fmt.Sprintf("%d", n)\n}\n'],
  [
    "typescript",
    "function f<T extends object>(a: T, b?: number): Promise<T[]> { return g<T>(z as T); }\n",
  ],
  [
    "tsx",
    'const A = ({ n }: Props) => <div className="a" onClick={() => go(n)}>{n} &amp; <B.C x /></div>;\n',
  ],
  ["c", "#if 0\nint x;\n#endif\n#ifdef A // c\nint y;\n#endif\n"],
  [
    "cpp",
    "namespace n {\nclass Foo : public Bar {\npublic:\n  Foo(int x);\n  std::string name() const override;\n};\n}\n",
  ],
  [
    "swift",
    'func greet(to person: String) -> String? { return "hi \\(person)" }\nlet c = items.map { $0 }\n',
  ],
  [
    "markdown",
    "# Title *em*\n\nSome **bold** [link](http://x).\n\n```py\nx = 1\n```\n```lua\nlocal f = 1\n```\n",
    ["python", "lua"],
  ],
  [
    "html",
    '<div class="a">\n<script>let x = 1;</script>\n<style>a { color: red }</style>\n</div>\n',
  ],
  // a one-line `<script>` whose last statement has no `;`: VS Code's grammar (and Shiki) read
  // `</script>&amp;</div` as a JS regex, so the script doesn't end there
  ["html", "<div><script>let a = 1</script>&amp;</div>\n<script>let b = 1;</script> t\n"],
  ["php", '<?php\nfunction f($a) { return "x{$a}"; }\n'],
  ["ruby", 'def f(a)\n  puts "#{a}"\nend\n'],
  ["bash", 'for f in *.txt; do echo "$f"; done\n'],
  ["sql", "SELECT a, COUNT(*) FROM t WHERE b = 'x' GROUP BY a;\n"],
  ["csharp", "public class A { public int X { get; set; } }\n"],
  [
    "java",
    "public class A<T> extends B {\n  /** @param x the {@link A#b(int)} */\n  @Override int f(String[] x) { return new C<>(x).g(0x1FL, 'c'); }\n}\n",
  ],
  [
    "kotlin",
    'fun <T> List<T>.f(a: Map<String, Int>): Unit {\n  val s = "a $x ${y.f()}"\n}\n@Test fun t() {} // c\n',
  ],
  ["json", '{"a": [1, true, null, "x\\n"], "b": {"c": -1.5e3}} // c\n'],
  [
    "css",
    "@media (max-width: 6px) {\n  .a:hover > b::after { color: red !important; margin: calc(1px + 2%) }\n}\n",
  ],
  ["yaml", "key: plain value # c\nn: 1.5\nlist: [a, {b: c}]\nrun: |\n  echo\n- &a !!str x\n"],
  [
    "rust",
    'fn f<T: Clone>(x: &mut T) -> Option<T> {\n    let s = r#"a"#;\n    println!("{}", x);\n    None\n}\n',
  ],
  // `\r\n` line ends, and non-ASCII letters (Oniguruma's Unicode words and boundaries)
  [
    "java",
    "public class Ölfeld { int größe; }\r\nrecord Größe(int ä) {}\r\n😀new B(); x😀instanceof Y\r\n",
  ],
  ["kotlin", "fun größe(ä: Int) = ä\r\nval 𝒶𝒷 = 𝒶 + 1 // 𝒸\r\n😀fun x() {} é class Y\r\n"],
  ["json", '{\r\n  "ä": "ö", "😀": [1, 2],\r\n  "a": tru😀e\r\n}\r\n'],
  ["css", "😀a { color: red }\r\né.b { margin: 0 }\r\n.größe, #ä { x: y }\r\n"],
  ["yaml", "# c\r\ngröße: v\r\nl: |\r\n  text\r\n  more\r\nm: >-\r\n  folded\r\n😀: x # c\r\n"],
  [
    "rust",
    'fn größe(ä: i32) -> i32 { ä }\r\n😀fn x() {} émacro_rules! m { () => {} }\r\nlet s = "a\\\r\n  b";\r\n',
  ],
];

describe("scopes are Shiki's", () => {
  for (const [lang, code, embeds] of SNIPPETS)
    it(lang, async () => {
      expect(await opalScopes(lang, code, embeds)).toEqual(await shikiScopes(lang, code, embeds));
    });
});
