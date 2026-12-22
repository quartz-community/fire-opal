// The TextMate mode's scopes for snippets of the main languages: exactly Shiki's, character by
// character (scripts/textmate/check-grammars.ts measures the same on the corpus and fuzz texts).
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
];

describe("scopes are Shiki's", () => {
  for (const [lang, code, embeds] of SNIPPETS)
    it(lang, async () => {
      expect(await opalScopes(lang, code, embeds)).toEqual(await shikiScopes(lang, code, embeds));
    });
});
