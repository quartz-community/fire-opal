// Rich tokens for Common Lisp and Emacs Lisp (src/rich/lisp.ts, Prism's `lisp`): the refinements,
// the cases they must leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/lisp-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: forms, lambda lists, bindings, quotes. */
const RICH_PIECES = [
  ...PIECES,
  "(defun f (a &optional (b a)) ",
  "(defmethod m ((x shape) y) ",
  "(lambda (x) ",
  "(let ((x 1) (y x)) ",
  "(let* ((x ",
  "(flet ((g (z) ",
  "(dolist (x xs) ",
  "(do ((i 0 (1+ i))) ((> i n)) ",
  "(loop for x in xs collect ",
  "(cond ((",
  "(case k ((a b) ",
  "(handler-case (f) (error (e) ",
  "(multiple-value-bind (a b) (f) ",
  "(destructuring-bind (a (b c)) ",
  "(with-open-file (s path) ",
  "(declare (ignore x)) ",
  "(defclass c () ((slot :initarg :slot))) ",
  "'(a b) ",
  "`(a ,b ,@c) ",
  "#'(lambda (x) x) ",
  "#'f ",
  "#\\( ",
  "#\\) ",
  "#\\; ",
  "#| x ( |# ",
  "#+sbcl ",
  "pkg:f ",
  "(pkg:f x) ",
  "(f x) ",
  "x ",
  "(",
  ")",
  " ",
  "\n",
  "é",
];

supersetSuite("lisp", RICH_PIECES, corpus("lisp"), 10000);

describe("Common Lisp refinements", () => {
  const lisp = (code: string) => refined("lisp", code);
  const p = (code: string) => params("lisp", code);
  it("calls: a list's head in code (Prism's `car`)", () => {
    expect(lisp("(foo (bar x) 1)")).toEqual(["foo:function", "bar:function"]);
    expect(lisp("(loop for x in xs collect (f x))")).toEqual(["loop:function", "f:function"]);
    expect(lisp("(1+ x)")).toEqual(["1+:function"]);
    // (Prism's keywords stay)
    expect(lisp("(let ((x 1)) (if x (g)))")).toEqual(["g:function"]);
  });
  it("leaves alone: data, bindings, clauses' tests, declarations", () => {
    expect(lisp("'(a b) `(a ,(f b)) #(1 2)")).toEqual(["f:function"]);
    expect(lisp("(let ((x (f)) (y 2)) x)")).toEqual(["f:function"]);
    expect(lisp("(cond (x (f)) ((g) 1))")).toEqual(["f:function", "g:function"]);
    expect(lisp("(case k ((a b) (f)) (otherwise 2))")).toEqual(["case:function", "f:function"]);
    expect(lisp("(declare (type fixnum x))")).toEqual([]);
    expect(lisp("(defclass c (base) ((slot :initarg :slot)))")).toEqual(["defclass:function"]);
    expect(lisp("(dolist (x xs) (print x))")).toEqual(["dolist:function", "print:function"]);
    expect(lisp("(handler-case (f) (error (e) (g e)))")).toEqual([
      "handler-case:function",
      "f:function",
      "g:function",
    ]);
  });
  it("function names and lambda lists without Prism's `defun` token", () => {
    expect(lisp("(defmethod area ((s square) n) (* n s))")).toEqual([
      "defmethod:function",
      "area:function",
      "s:parameter",
      "n:parameter",
      "*:function",
      "n:parameter",
      "s:parameter",
    ]);
    expect(lisp("(flet ((sq (z) (* z z))) (sq 2))")).toEqual([
      "flet:function",
      "sq:function",
      "z:parameter",
      "*:function",
      "z:parameter",
      "z:parameter",
      "sq:function",
    ]);
  });
  it("parameters' uses", () => {
    expect(p("(defun f (a b) (+ a b))")).toBe("(defun f (a b) (+ [a] [b]))");
    expect(p("(lambda (x) (* x x))")).toBe("(lambda (x) (* [x] [x]))");
    // (a default sees the parameters before it; Prism's `varform` names are wrapped)
    expect(p("(defun f (l &optional (n (length l))) n)")).toBe(
      "(defun f (l &optional ([n] (length [l]))) [n])",
    );
    expect(p("(defun f (x) (cond (x 1)))")).toBe("(defun f (x) (cond ([x] 1)))");
  });
  it("parameters' uses: hidden by bindings, absent from data", () => {
    expect(p("(defun f (x) (let ((x (g x))) x) x)")).toBe(
      "(defun f (x) (let ((x (g [x]))) x) [x])",
    );
    expect(p("(defun f (x) (let* ((y x) (x y)) x))")).toBe(
      "(defun f (x) (let* ((y [x]) (x y)) x))",
    );
    expect(p("(defun f (x) (dolist (x xs) x) x)")).toBe("(defun f (x) (dolist (x xs) x) [x])");
    expect(p("(defun f (x) (loop for x in l collect x) x)")).toBe(
      "(defun f (x) (loop for x in l collect x) [x])",
    );
    expect(p("(defun f (x) '(x) `(x ,x))")).toBe("(defun f (x) '(x) `(x ,x))");
    expect(p("(defun f (x) (multiple-value-bind (x y) (g x) x))")).toBe(
      "(defun f (x) (multiple-value-bind (x y) (g [x]) x))",
    );
    expect(p("(defun f (n) (do ((i n (1+ i)) (n 0)) ((> i n)) n))")).toBe(
      "(defun f (n) (do ((i [n] (1+ i)) (n 0)) ((> i n)) n))",
    );
  });
  it("Prism's misreadings: `#\\;`, `#| |#`, `#\\(` keep the lists in step", () => {
    expect(lisp("(f #\\( x) (g)")).toEqual(["f:function", "g:function"]);
    expect(lisp("#| a ( b |#\n(g)")).toEqual(["g:function"]);
    // (the comment Prism found took the `)`: the list ends there all the same)
    expect(lisp("(let ((x #\\;))\n  (g x))")).toEqual(["g:function"]);
  });
});

describe("Common Lisp rich tokens: linear time", () => {
  richGrowth("lisp", {
    "nested calls": "(f (g ",
    "unclosed brackets": "(",
    defuns: "(defun f (a) (lambda (b) (+ a b ",
    bindings: "(let ((x (let ((y ",
    quotes: "'(a `(b ,(c ",
    "parameter uses": "(defun f (x) (g x x)) ",
    loops: "(loop for x in xs collect (loop for y in x do ",
  });
});
