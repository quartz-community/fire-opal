// Rich tokens for R (src/rich/r.ts): the refinements, the cases they must leave alone, that they
// only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/r-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: functions, calls, arguments, members. */
const RICH_PIECES = [
  ...PIECES,
  "function(",
  "function (x, y = x) ",
  "\\(x) ",
  "f <- function(",
  "f = function(x) ",
  "my.function(",
  "f(",
  "is.na(",
  "pkg::f(",
  "pkg:::g",
  "x$a",
  "x$f(",
  "x@slot",
  "$",
  "@",
  "(n = ",
  "[i, drop = ",
  "[[",
  "]]",
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  ",",
  ";",
  "=",
  "==",
  "<-",
  "<<-",
  "->",
  " ~ ",
  "%>%",
  "for (x in ",
  "if (",
  " else ",
  "`my var`",
  "`",
  "x",
  "x <- x + 1",
  "y",
  ".x",
  "x.5",
  "\n",
  "é",
];

supersetSuite("r", RICH_PIECES, corpus("r"), 10000);

describe("R refinements", () => {
  const r = (code: string) => refined("r", code);
  it("calls: plain, dotted names, a namespace's, a member's", () => {
    expect(r("print(is.na(x))")).toEqual(["print:function", "is.na:function"]);
    expect(r("dplyr::filter(df, a > 1)")).toEqual(["filter:function"]);
    expect(r("rlang:::abort_impl(msg)")).toEqual(["abort_impl:function"]);
    expect(r("obj$run(1); obj@fit (2)")).toEqual(["run:function", "fit:function"]);
    expect(r("compose(f)(x)")).toEqual(["compose:function"]);
  });
  it("functions: names, parameters (`function`, `\\`), defaults", () => {
    expect(r("add <- function(x, y = 1, ...) NULL")).toEqual([
      "add:function",
      "x:parameter",
      "y:parameter",
    ]);
    expect(r("sq = \\(n) NULL")).toEqual(["n:parameter"]);
  });
  it("named arguments, in calls and indexes", () => {
    expect(r("list(a = 1, b = c(d = 2))")).toEqual([
      "list:function",
      "a:parameter",
      "b:parameter",
      "c:function",
      "d:parameter",
    ]);
    expect(r("df[i, drop = FALSE]")).toEqual(["drop:parameter"]);
  });
  it("members: `$` and `@`", () => {
    expect(r("cfg$window$width + obj@slot")).toEqual([
      "window:property-access",
      "width:property-access",
      "slot:property-access",
    ]);
  });
  it("leaves alone: variables, namespaces' data, formulas, backticks, comparisons, strings", () => {
    expect(r("x <- y\ndplyr::starwars\nlm(y ~ x + z)")).toEqual(["lm:function"]);
    expect(r("`my fun`(x)\n`a b` <- 2")).toEqual([]);
    expect(r("if (a == b) c else d\n\"f\"(x) # f(x)\n'x$y'")).toEqual([]);
    // a call's `(` on the next line is no call; `x = 1` in braces assigns
    expect(r("f\n(x)\n{ x = 1 }")).toEqual([]);
  });
  it("names with keywords and numbers in them (Prism's `\\b` sees `.`)", () => {
    expect(r("my.function(x)\nx.5\nis.if(y)")).toEqual([]);
    expect(r("t.é <- 1; é(x)")).toEqual(["é:function"]);
  });
});

describe("R parameter uses", () => {
  const p = (code: string) => params("r", code);
  it("in the function's code and in the functions there; defaults see the parameters", () => {
    expect(p("f <- function(a, b = a * 2) {\n  g <- function() a + b\n  a\n}\na")).toBe(
      "f <- function([a], [b] = [a] * 2) {\n  g <- function() [a] + [b]\n  [a]\n}\na",
    );
    expect(p("sapply(xs, function(x) x$v + 1)\nx")).toBe("sapply(xs, function([x]) [x]$v + 1)\nx");
    expect(p("h <- \\(x)\n  x * 2\nx")).toBe("h <- \\([x])\n  [x] * 2\nx");
  });
  it("an expression's code ends at its bracket's `,`, its end, or a line break", () => {
    expect(p("Map(function(x, y) x + y, x, y)")).toBe("Map(function([x], [y]) [x] + [y], x, y)");
    expect(p("f <- function(x) x +\n  x\nx")).toBe("f <- function([x]) [x] +\n  [x]\nx");
    expect(p("lapply(l, function(x) x); x")).toBe("lapply(l, function([x]) [x]); x");
  });
  it("assignments: the function's own parameter, or a new variable in a function inside", () => {
    expect(p("f <- function(x) {\n  x <- x + 1\n  for (x in 1:3) x\n  x\n}")).toBe(
      "f <- function([x]) {\n  [x] <- [x] + 1\n  for ([x] in 1:3) [x]\n  [x]\n}",
    );
    expect(p("f <- function(x) {\n  g <- function() {\n    x <- x + 1\n    x\n  }\n  x\n}")).toBe(
      "f <- function([x]) {\n  g <- function() {\n    x <- [x] + 1\n    x\n  }\n  [x]\n}",
    );
    expect(p("f <- function(x) {\n  g <- function() {\n    x <<- 0\n    x\n  }\n}")).toBe(
      "f <- function([x]) {\n  g <- function() {\n    [x] <<- 0\n    [x]\n  }\n}",
    );
    expect(p("f <- function(x) function() {\n  for (x in 1:3) print(x)\n  x\n}")).toBe(
      "f <- function([x]) function() {\n  for (x in 1:3) print(x)\n  x\n}",
    );
    expect(p("f <- function(x) function() {\n  1 -> x\n  x\n}")).toBe(
      "f <- function([x]) function() {\n  1 -> x\n  x\n}",
    );
  });
  it("leaves alone: members and namespaces that are no use, names in backticks", () => {
    // (a named argument is a parameter's name: `parameter` too)
    expect(p("f <- function(x, n) g(n = x$n, x::n, `x`)")).toBe(
      "f <- function([x], [n]) g([n] = [x]$n, x::n, `x`)",
    );
  });
});

describe("R: linear time", () => {
  richGrowth("r", {
    "nested calls": "f(a = g(",
    "unclosed brackets": "f(",
    functions: "f <- function(a, b = a) {\n a + b\n}\n",
    "expression functions": "function(x) function(y) x + y\n",
    "parameter uses": "function(x) { g <- function() { x <- x + 1; x }\n",
    members: "a$b$c@d ",
    assignments: "x <- y <- ",
  });
});
