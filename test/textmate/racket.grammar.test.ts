// Opal's own Racket grammar (src/textmate/grammars-src/racket.tmLanguage.json, compiled by
// scripts/textmate/gen-local.ts): the scopes it gives the reader's syntax and common forms, and
// linear time on long and unclosed input.
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import grammar from "../../src/textmate/grammars/racket";

const reg = new Registry([grammar]);
const ROOT = "source.racket";

function tokens(code: string) {
  const out = new Emitter(ROOT);
  tokenize(reg, ROOT, code, out);
  return out.tokens;
}

/** The scopes (root left out) at the start of the `n`th occurrence of `needle` in `code`. */
function scopeOf(code: string, needle: string, n = 0): string {
  let at = -1;
  for (let i = 0; i <= n; i++) at = code.indexOf(needle, at + 1);
  if (at < 0) throw new Error(`no ${needle}`);
  let p = 0;
  for (const t of tokens(code)) {
    if (at >= p && at < p + t.content.length) return t.scopes.split(" ").slice(1).join(" ");
    p += t.content.length;
  }
  throw new Error("not reached");
}
const last = (code: string, needle: string, n = 0) => scopeOf(code, needle, n).split(" ").pop();

describe("racket grammar", () => {
  it("#lang and comments", () => {
    const code = "#lang racket/base\n; line\n#| a #| nested |# b |#\n#;(gone (too)) kept\n";
    expect(last(code, "#lang")).toBe("keyword.control.directive.lang.racket");
    expect(last(code, "racket/base")).toBe("entity.name.namespace.racket");
    expect(last(code, "line")).toBe("comment.line.semicolon.racket");
    expect(scopeOf(code, " b ")).toBe("comment.block.racket");
    expect(scopeOf(code, "too")).toBe("comment.block.datum.racket");
    expect(scopeOf(code, "kept")).toBe("");
  });

  it("strings, byte strings, regexps, here strings, characters", () => {
    const code =
      '(list "a\\tb ~a" #"bytes" #rx"^a+$" #px"\\\\d" #\\space #\\a #\\u03BB)\n' +
      '(define h #<<END\nsome "text"\nEND\n)';
    expect(last(code, "\\t")).toBe("constant.character.escape.racket");
    expect(last(code, "~a")).toBe("constant.other.placeholder.racket");
    expect(last(code, "bytes")).toBe("string.quoted.double.byte.racket");
    expect(last(code, "^a+$")).toBe("string.regexp.racket");
    expect(last(code, "space")).toBe("constant.character.racket");
    expect(last(code, "u03BB")).toBe("constant.character.racket");
    expect(last(code, "some")).toBe("string.unquoted.heredoc.racket");
    expect(last(code, "END", 1)).toBe("constant.other.heredoc-delimiter.racket");
  });

  it("numbers, booleans, keywords, symbols", () => {
    const code = "(f 42 -1.5e10 1/3 #x1F #b101 #e1.5 +inf.0 1+2i #t #false #:key 'sym x1 1+ 'a.b)";
    for (const n of ["42", "-1.5e10", "1/3", "#x1F", "#b101", "#e1.5", "+inf.0", "1+2i"])
      expect(last(code, n), n).toMatch(/^constant\.numeric\./);
    expect(last(code, "#t")).toBe("constant.language.boolean.racket");
    expect(last(code, "#false")).toBe("constant.language.boolean.racket");
    expect(last(code, "#:key")).toBe("constant.other.keyword.racket");
    expect(last(code, "sym")).toBe("constant.other.symbol.racket");
    // not numbers: symbols that start with digits or signs
    expect(scopeOf(code, "x1 ")).toBe("");
    expect(scopeOf(code, "1+ ")).toBe("");
  });

  it("definitions: functions, parameters, variables, structs, macros", () => {
    const code = [
      '(define (greet name #:greeting [greeting "Hi"] . rest) (displayln name))',
      "(define ((adder n) m) (+ n m))",
      "(define pi-ish 3.14)",
      "(define-values (q r) (quotient/remainder 7 2))",
      "(struct point3d point ([z #:mutable] w) #:transparent)",
      "(define-syntax-rule (swap! a b) (void))",
      "(let loop ([i 0]) (loop (add1 i)))",
      "(lambda (x [y 1]) x)",
      "(λ args args)",
      "(case-lambda [(x) x] [(x y) y])",
    ].join("\n");
    expect(last(code, "define")).toBe("storage.type.function.racket");
    expect(last(code, "greet")).toBe("entity.name.function.racket");
    expect(last(code, "name")).toBe("variable.parameter.racket");
    expect(last(code, "#:greeting")).toBe("constant.other.keyword.racket");
    expect(last(code, "greeting", 1)).toBe("variable.parameter.racket");
    expect(last(code, "rest")).toBe("variable.parameter.racket");
    expect(last(code, "displayln")).toBe("support.function.racket");
    expect(last(code, "adder")).toBe("entity.name.function.racket");
    expect(last(code, "n)")).toBe("variable.parameter.racket");
    expect(last(code, "m)")).toBe("variable.parameter.racket");
    expect(last(code, "pi-ish")).toBe("entity.name.variable.racket");
    expect(last(code, "q ")).toBe("entity.name.variable.racket");
    expect(last(code, "point3d")).toBe("entity.name.type.struct.racket");
    expect(last(code, "point ")).toBe("entity.other.inherited-class.racket");
    expect(last(code, "z ")).toBe("variable.other.member.racket");
    expect(last(code, "w)")).toBe("variable.other.member.racket");
    expect(last(code, "swap!")).toBe("entity.name.function.macro.racket");
    expect(last(code, "loop")).toBe("entity.name.function.racket");
    expect(last(code, "x [")).toBe("variable.parameter.racket");
    expect(last(code, "y 1")).toBe("variable.parameter.racket");
    expect(last(code, "args")).toBe("variable.parameter.racket");
    expect(last(code, "x)", 1)).toBe("variable.parameter.racket");
  });

  it("special forms, built-ins and calls", () => {
    const code = "(cond [(null? xs) (my-fn xs)] [else (for/list ([x xs]) x)])";
    expect(last(code, "cond")).toBe("keyword.control.racket");
    expect(last(code, "null?")).toBe("support.function.racket");
    expect(last(code, "my-fn")).toBe("entity.name.function.racket");
    expect(last(code, "else")).toBe("keyword.control.racket");
    expect(last(code, "for/list")).toBe("keyword.control.racket");
    // a built-in's name inside a longer symbol isn't one
    expect(scopeOf("(f list-of-things)", "list-of-things")).toBe("");
  });

  it("quoted data and unquote", () => {
    const code = '\'(define x (1 "s")) `(a ,(car xs) ,@ys)';
    expect(scopeOf(code, "define")).toBe("meta.quoted.list.racket");
    expect(last(code, "1")).toBe("constant.numeric.decimal.racket");
    expect(last(code, "car")).toBe("support.function.racket");
    expect(last(code, ",@")).toBe("punctuation.definition.unquote.racket");
  });
});

describe("racket grammar: linear time", () => {
  const cpu = (f: () => void) => {
    const t = performance.now();
    f();
    return performance.now() - t;
  };
  const CASES: Array<[string, string]> = [
    ["nested lists", "(define (f x) (let ([y (g x 1)]) "],
    ["unclosed strings and comments", '(f "a\\" #| b ; '],
    ["long numbers and symbols", "1111111111111111111111x 12345678901234567890 a-b-c-d-e-f-g? "],
    ["quotes", "'(a `(b ,(c ,@'d #(1 2) "],
    ["datum comments", "#;(a [b {c "],
  ];
  for (const [what, unit] of CASES)
    it(what, () => {
      const run = (code: string) => tokenize(reg, ROOT, code, new Emitter(ROOT));
      const small = unit.repeat(Math.ceil(20_000 / unit.length));
      const large = unit.repeat(Math.ceil(80_000 / unit.length));
      run(small);
      let a = Infinity;
      let b = Infinity;
      for (let i = 0; i < 5; i++) {
        a = Math.min(
          a,
          cpu(() => run(small)),
        );
        b = Math.min(
          b,
          cpu(() => run(large)),
        );
      }
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    });
});
