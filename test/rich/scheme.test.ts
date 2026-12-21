// Rich tokens for Scheme (src/rich/lisp.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/scheme-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** What the refiner looks at: define, lambda, let, do, quotes. */
const FORMS = [
  "(define (f a . rest) ",
  "(define ((curried a) b) ",
  "(define x ",
  "(lambda (x y) ",
  "(lambda args ",
  "(λ (x) ",
  "(let loop ((i 0)) ",
  "(let* ((x 1) (y x)) ",
  "(letrec ((f (lambda ",
  "(do ((i 0 (+ i 1))) ((= i n)) ",
  "(case-lambda [(x) x] [(x y) ",
  "(cond [(f x) ",
  "(syntax-rules () [(_ x) x]) ",
  "'(a b) ",
  "`(a ,b ,@c) ",
  "#(1 2) ",
  "#\\( ",
  "x ",
  "(",
  ")",
  "[",
  "]",
  " ",
  "\n",
];

supersetSuite("scheme", [...PIECES, ...FORMS], corpus("scheme"), 10000);

describe("Scheme refinements", () => {
  const p = (code: string) => params("scheme", code);
  it("parameters: define's, lambda's (Prism's `lambda-parameter`), and their uses", () => {
    expect(refined("scheme", "(define (f a . rest) (g a rest))")).toEqual([
      "a:parameter",
      "rest:parameter",
      "a:parameter",
      "rest:parameter",
    ]);
    expect(p("(lambda (x y) (+ x y))")).toBe("(lambda ([x y]) (+ [x] [y]))");
    expect(p("(lambda args (apply f args))")).toBe("(lambda [args] (apply f [args]))");
    expect(p("(define ((adder n) x) (+ n x))")).toBe("(define ((adder [n]) [x]) (+ [n] [x]))");
    expect(p("(define (f x) `(x ,x))")).toBe("(define (f [x]) `(x ,[x]))");
  });
  it("leaves alone: locals that hide a parameter, quoted data, macros' templates", () => {
    expect(p("(define (f x) (let ((x (g x))) x) x)")).toBe(
      "(define (f [x]) (let ((x (g [x]))) x) [x])",
    );
    expect(p("(define (f n) (let loop ((n n)) (loop n)))")).toBe(
      "(define (f [n]) (let loop ((n [n])) (loop n)))",
    );
    expect(p("(define (f x) (define x 1) x)")).toBe("(define (f [x]) (define x 1) x)");
    expect(p("(define (f x) '(x) (quote x))")).toBe("(define (f [x]) '(x) (quote x))");
    expect(p("(define (f n) (do ((i n (+ i 1)) (n 0)) ((= i n)) n))")).toBe(
      "(define (f [n]) (do ((i [n] (+ i 1)) (n 0)) ((= i n)) n))",
    );
    expect(p("(define (f x) (syntax-rules () [(_ y) x]))")).toBe(
      "(define (f [x]) (syntax-rules () [(_ y) x]))",
    );
  });
});

describe("Scheme rich tokens: linear time", () => {
  richGrowth("scheme", {
    "nested calls": "(f (g ",
    "unclosed brackets": "(",
    lambdas: "(lambda (a) (lambda (b) (+ a b ",
    bindings: "(let ((x (let ((y ",
    quotes: "'(a `(b ,(c ",
    "parameter uses": "(define (f x) (g x x)) ",
  });
});
