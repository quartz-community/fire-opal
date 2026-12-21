// Rich tokens for Racket (src/rich/lisp.ts, Scheme's refinements and Racket's forms): the
// refinements, the cases they must leave alone, that they only add to Obsidian's tokens, and
// linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/racket-pieces";
import { params, richGrowth, supersetSuite } from "./helpers";

/** What the refiner looks at: Scheme's forms, keyword parameters, `for`, `match`, structs. */
const RACKET_FORMS = [
  "(define (f a . rest) ",
  "(lambda (x y) ",
  "(λ (x) ",
  "(let loop ((i 0)) ",
  "(do ((i 0 (+ i 1))) ((= i n)) ",
  "(syntax-rules () [(_ x) x]) ",
  "'(a b) ",
  "`(a ,b ,@c) ",
  "x ",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  " ",
  "\n",
  "(define (f a #:k [b 1]) ",
  "(for/list ([x xs] #:when ",
  "(for*/list ([x xs] [y x]) ",
  "(match x [(list a b) ",
  "[`(h ,y) ",
  "(match-define (list a b) ",
  "(struct pt (x y)) ",
  "#lang racket\n",
];

supersetSuite("racket", [...PIECES, ...RACKET_FORMS], corpus("racket"), 10000);

describe("Racket refinements", () => {
  const p = (code: string) => params("racket", code);
  it("keyword and optional parameters, `for` and `match` locals", () => {
    expect(p("(define (f a #:k [b a]) (g a b))")).toBe("(define (f [a] #:k [b [a]]) (g [a] [b]))");
    expect(p("(define (f x) (for/list ([x x]) x))")).toBe(
      "(define (f [x]) (for/list ([x [x]]) x))",
    );
    expect(p("(define (f x y) (match y [(list x) x] [_ x]))")).toBe(
      "(define (f [x] [y]) (match [y] [(list x) x] [_ [x]]))",
    );
    expect(p("(define (f x y) (match y [`(h ,x) x]))")).toBe(
      "(define (f [x] [y]) (match [y] [`(h ,x) x]))",
    );
  });
});

describe("Racket rich tokens: linear time", () => {
  richGrowth("racket", {
    "nested calls": "(f [g ",
    matches: "(match x [(list a) (match a [b ",
    "parameter uses": "(define (f x) (g x x)) ",
  });
});
