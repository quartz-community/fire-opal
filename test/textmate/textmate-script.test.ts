// The TextMate mode for PHP, Ruby, shell and SQL: scoped tokens give the code back whatever the
// input, a few scopes as Shiki's grammars give them, the fence aliases, and linear time on inputs
// that open constructs without closing them. Colour parity with Shiki: scripts/textmate/parity.ts.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { hasScopes, loadLanguages, scopeTokenizerFor } from "../../src/index";
import { corpus } from "../parity/corpus";
import { randomText, rng } from "../parity/fuzz";
import { PIECES as BASH } from "../parity/bash-pieces";
import { PIECES as PHP } from "../parity/php-pieces";
import { PIECES as RUBY } from "../parity/ruby-pieces";
import { PIECES as SQL } from "../parity/sql-pieces";

await loadLanguages([
  "javascript",
  "typescript",
  "tsx",
  "jsx",
  "python",
  "go",
  "java",
  "kotlin",
  "csharp",
  "json",
  "css",
  "yaml",
  "html",
  "markdown",
  "c",
  "cpp",
  "rust",
  "swift",
  "php",
  "ruby",
  "bash",
  "sql",
]);

const LANGUAGES: Array<[string, readonly string[]]> = [
  ["php", PHP],
  ["ruby", RUBY],
  ["bash", BASH],
  ["sql", SQL],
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

const scopes = (lang: string, code: string) =>
  scopeTokenizerFor(lang)!(code).map((t) => [t.content, t.scopes.split(" ").slice(1).join(" ")]);

describe("scopes", () => {
  it("php", () => {
    const s = scopes(
      "php",
      '<?php\nclass A extends B {\n  public function f(int $x): ?string { return strlen("a $x"); }\n}\n',
    );
    expect(s).toContainEqual(["class", "meta.class.php storage.type.class.php"]);
    expect(s).toContainEqual(["A", "meta.class.php entity.name.type.class.php"]);
    expect(s).toContainEqual(["B", "meta.class.php entity.other.inherited-class.php"]);
    expect(s).toContainEqual([
      "f",
      "meta.class.php meta.class.body.php meta.function.php entity.name.function.php",
    ]);
    expect(s).toContainEqual([
      "int",
      "meta.class.php meta.class.body.php meta.function.php meta.function.parameters.php meta.function.parameter.typehinted.php keyword.other.type.php",
    ]);
    expect(s).toContainEqual([
      "strlen",
      "meta.class.php meta.class.body.php meta.function-call.php support.function.string.php",
    ]);
    expect(s).toContainEqual([
      "x",
      "meta.class.php meta.class.body.php meta.function-call.php string.quoted.double.php variable.other.php",
    ]);
    // Shiki's grammar reads `<?php` as code
    expect(s.slice(0, 3)).toEqual([
      ["<", "keyword.operator.comparison.php"],
      ["?", "keyword.operator.ternary.php"],
      ["php", "constant.other.php"],
    ]);
  });
  it("php: SQL in strings", () => {
    const s = scopes("php", '$q = "SELECT a FROM t WHERE b = $c";\n');
    expect(s).toContainEqual([
      "SELECT",
      "string.quoted.double.sql.php source.sql.embedded.php keyword.other.DML.sql",
    ]);
    expect(s).toContainEqual([
      "c",
      "string.quoted.double.sql.php source.sql.embedded.php variable.other.php",
    ]);
  });
  it("ruby", () => {
    const s = scopes(
      "ruby",
      'def greet(name, *rest)\n  puts "Hi #{name}" if name\nend\nx = :sym\n',
    );
    expect(s).toContainEqual([
      "def",
      "meta.function.method.with-arguments.ruby keyword.control.def.ruby",
    ]);
    expect(s).toContainEqual([
      "greet",
      "meta.function.method.with-arguments.ruby entity.name.function.ruby",
    ]);
    expect(s).toContainEqual([
      "*",
      "meta.function.method.with-arguments.ruby storage.type.variable.ruby",
    ]);
    expect(s).toContainEqual(["puts", "support.function.kernel.ruby"]);
    expect(s).toContainEqual([
      "#{",
      "string.quoted.double.interpolated.ruby meta.embedded.line.ruby punctuation.section.embedded.begin.ruby",
    ]);
    expect(s).toContainEqual(["x", "variable.ruby"]);
    expect(s).toContainEqual(["sym", "constant.language.symbol.ruby"]);
  });
  it("shell", () => {
    const s = scopes("bash", 'export X="$HOME"\nif [ -f x ]; then grep -n foo file; fi\n');
    expect(s).toContainEqual([
      "export",
      "meta.statement.shell meta.expression.assignment.modified.shell storage.modifier.export.shell",
    ]);
    expect(s).toContainEqual(["if", "meta.scope.if-block.shell keyword.control.if.shell"]);
    expect(s).toContainEqual([
      "grep",
      "meta.scope.if-block.shell meta.statement.shell meta.statement.command.shell meta.statement.command.name.shell entity.name.function.call.shell entity.name.command.shell",
    ]);
    expect(s).toContainEqual([
      "n",
      "meta.scope.if-block.shell meta.statement.shell meta.statement.command.shell string.unquoted.argument constant.other.option",
    ]);
    expect(s).toContainEqual([
      "file",
      "meta.scope.if-block.shell meta.statement.shell meta.statement.command.shell meta.argument.shell string.unquoted.argument.shell",
    ]);
  });
  it("shell: the fence aliases", () => {
    const code = "echo $HOME | grep -v x\n";
    for (const alias of ["sh", "shell", "zsh", "shellscript"]) {
      expect(hasScopes(alias)).toBe(true);
      expect(scopeTokenizerFor(alias)!(code)).toEqual(scopeTokenizerFor("bash")!(code));
    }
    expect(scopeTokenizerFor("rb")!("x = 1\n")).toEqual(scopeTokenizerFor("ruby")!("x = 1\n"));
  });
  it("sql", () => {
    const s = scopes(
      "sql",
      "SELECT COUNT(*) AS n FROM users u LEFT OUTER JOIN t ON t.id = u.id -- c\n",
    );
    expect(s).toContainEqual(["SELECT", "keyword.other.DML.sql"]);
    expect(s).toContainEqual(["COUNT", "support.function.aggregate.sql"]);
    expect(s).toContainEqual(["LEFT OUTER JOIN", "keyword.other.DML.sql"]);
    expect(s).toContainEqual(["t", "constant.other.database-name.sql"]);
    expect(s).toContainEqual(["id", "constant.other.table-name.sql"]);
    expect(s).toContainEqual([
      "--",
      "comment.line.double-dash.sql punctuation.definition.comment.sql",
    ]);
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

// Inputs that open constructs without closing them (or nest them): 4x the text in under 10x the
// time (linear is ~4x, quadratic ~16x), as test/growth-helper.ts measures the tokenizers.
const GROWTH: Record<string, Record<string, string>> = {
  php: {
    "`{$` in a string, never closed": '"{$a',
    "heredocs never closed": "<<<A\nx\n",
    "doc comments' tags": "/** @param int|string[] $x\n",
    "calls in calls": "f(g(",
    modifiers: "public static ",
    "blanks between names": "a                 ",
  },
  ruby: {
    "block parameters' bars": "{ |",
    "`def` without parentheses": "def a b ",
    "regex groups": "x = /(",
    "`%w[` nested": "%w[",
    interpolation: '"#{',
    "`if` assignments with parentheses": "if ((((( ",
    "heredocs never closed": "<<~A\n",
  },
  bash: {
    brackets: "[",
    subshells: "$(",
    "double quotes": '"',
    blanks: "a     ",
    "case patterns": "case x in a) ",
    "line continuations": "a \\\n",
    "`if` without `fi`": "if a; then ",
  },
  sql: {
    "block comments never closed": "/*",
    quotes: "'",
    brackets: "[",
    "interpolation in strings": '"#{',
    words: "select a from b where ",
  },
};

for (const [lang, cases] of Object.entries(GROWTH)) {
  describe(`${lang}: scoping time grows linearly`, () => {
    const run = scopeTokenizerFor(lang)!;
    for (const [name, unit] of Object.entries(cases)) {
      it(
        name,
        () => {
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
        },
        120_000,
      );
    }
  });
}
