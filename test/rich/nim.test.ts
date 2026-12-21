// Rich tokens for Nim (src/rich/nim.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/nim-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: routines, sections, types, blocks. */
const RICH_PIECES = [
  ...PIECES,
  "proc f(",
  "proc f*(",
  "proc f[T](",
  "proc (",
  "proc(",
  "func f: int =",
  "template t(",
  "iterator it(",
  ") =",
  "): int =",
  "): T {.inline.} =",
  "{.",
  ".}",
  "{.inline.}",
  "a, b: int",
  "x: var seq[T]",
  "; ",
  "n = 3",
  "type\n  ",
  "type P = ",
  "P*[T] = object\n    ",
  "ref object of RootObj",
  "Kind = enum\n    ",
  "tuple[a, b: int]",
  "case kind: Kind\n    of ",
  "var\n  ",
  "let x = ",
  "var x: int = ",
  "const ",
  "for i, x in ",
  "except ValueError as e:",
  "do (x: int):",
  "obj.field",
  ".len",
  "echo x",
  "echo $x",
  "doAssert not x",
  "check: ",
  "f(key = 1)",
  "P(x: 1)",
  " is int",
  "cast[int](",
  "import std/[os, strutils]",
  "from x import y",
  "`+`",
  "x*: int",
  "if x: ",
  "  ",
  "    ",
  "\n  ",
  "\n    ",
  ":",
  "=",
  "(",
  ")",
  "[",
  "]",
  ",",
  "x",
  "\n",
];

supersetSuite("nim", RICH_PIECES, corpus("nim"), 10000);

describe("Nim refinements", () => {
  const nim = (code: string) => refined("nim", code);
  it("members, and command calls starting a statement", () => {
    expect(nim("p.x.inc\nresult.add x\necho p.name, 1")).toEqual([
      "x:property-access",
      "inc:property-access",
      "add:property-access",
      "echo:function",
      "name:property-access",
    ]);
    expect(nim('echo "hi"\ndoAssert not ok\necho $n\nrunnableExamples:\n  discard')).toEqual([
      "echo:function",
      "doAssert:function",
      "echo:function",
      "runnableExamples:function",
    ]);
  });
  it("routines: names, parameters, types", () => {
    expect(
      nim("proc dist*(p: Point, q: var seq[T]; n = 3): float {.inline.} =\n  discard"),
    ).toEqual([
      "p:parameter",
      "Point:class-name",
      "q:parameter",
      "seq:class-name",
      "T:class-name",
      "n:parameter",
      "float:class-name",
    ]);
    expect(nim("func area: float = 1.0")).toEqual(["area:function", "float:class-name"]);
    expect(nim("let f = proc (x: int): int = x * 2")).toEqual([
      "x:parameter",
      "int:class-name",
      "int:class-name",
      "x:parameter",
    ]);
  });
  it("type sections: names, objects' fields, tuples, proc types; enums stay plain", () => {
    expect(
      nim(
        "type\n  P*[T] = ref object of RootObj\n    x*, y: T\n    case kind: Kind\n    of kA: v: int\n    else: discard\n  Kind = enum\n    kA, kB\n  Pair = tuple[a, b: int]\n  Cb = proc (x: int): bool",
      ),
    ).toEqual([
      "P:class-name",
      "T:class-name",
      "RootObj:class-name",
      "x:property",
      "y:property",
      "T:class-name",
      "kind:property",
      "Kind:class-name",
      "v:property",
      "int:class-name",
      "Kind:class-name",
      "Pair:class-name",
      "a:property",
      "b:property",
      "int:class-name",
      "Cb:class-name",
      "x:parameter",
      "int:class-name",
      "bool:class-name",
    ]);
  });
  it("keyword arguments, object constructors, `is`, `except`", () => {
    expect(nim("f(key = 1, x == y)\nlet p = Point(x: 1, y: 2)")).toEqual([
      "key:parameter",
      "x:property",
      "y:property",
    ]);
    expect(
      nim("if x is int: discard\ntry: discard\nexcept ValueError, IOError as e: discard"),
    ).toEqual(["int:class-name", "ValueError:class-name", "IOError:class-name"]);
  });
  it("leaves alone: variables, imports, pragmas, enum values, binary operators, labels", () => {
    expect(nim("var\n  a, b: int\n  c = 3\nlet d = a")).toEqual(["int:class-name"]);
    expect(nim("import std/[os, strutils]\nfrom a import b\n{.push raises: [].}")).toEqual([]);
    expect(nim("x = a - 1\ny = a-1\nz = a and (b)\nblock outer:\n  break outer")).toEqual([]);
    expect(nim("let x = (case k\n  of a, b: 1\n  else: 2)")).toEqual([]);
  });
});

describe("Nim parameter uses", () => {
  const p = (code: string) => params("nim", code);
  it("in the routine's body (its line and the lines indented past it) and its closures", () => {
    expect(p("proc f(x: int): int =\n  let g = proc (): int = x\n  x + 1\nx")).toBe(
      "proc f([x]: int): int =\n  let g = proc (): int = [x]\n  [x] + 1\nx",
    );
    expect(p("proc f(x: int): int = x\nx")).toBe("proc f([x]: int): int = [x]\nx");
    expect(p("xs.map(proc (x: int): int = x * 2, x)")).toBe(
      "xs.map(proc ([x]: int): int = [x] * 2, x)",
    );
  });
  it("new variables hide a parameter: `var`, `let`, loops, `except … as`", () => {
    expect(p("proc f(x: int) =\n  let x = x + 1\n  echo x")).toBe(
      "proc f([x]: int) =\n  let x = [x] + 1\n  echo x",
    );
    expect(p("proc f(x: seq[int]) =\n  for x in x:\n    echo x\n  echo x")).toBe(
      "proc f([x]: seq[int]) =\n  for x in [x]:\n    echo x\n  echo [x]",
    );
    expect(p("proc f(e: int) =\n  try: discard\n  except E as e:\n    echo e")).toBe(
      "proc f([e]: int) =\n  try: discard\n  except E as e:\n    echo e",
    );
  });
  it("`do` blocks; fields and keyword arguments' names are no use", () => {
    expect(p("foo(1) do (x: int):\n  echo x\nx")).toBe("foo(1) do ([x]: int):\n  echo [x]\nx");
    expect(p("proc f(n: int) =\n  g(n = o.n)")).toBe("proc f([n]: int) =\n  g([n] = o.n)");
  });
});

describe("Nim: linear time", () => {
  richGrowth("nim", {
    "nested calls": "f(a = g(",
    "unclosed brackets": "f(",
    routines: "proc f(a, b: int): int =\n  a + b\n",
    "nested routines": "proc f(a: int) =\n  ",
    lambdas: "(proc (x: int): int = ",
    types: "seq[Table[",
    tuples: "tuple[a, ",
    sections: "type\n  A = object\n    x: int\n",
    members: "a.b.c ",
    commands: "echo ",
  });
});
