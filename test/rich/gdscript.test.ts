// Rich tokens for GDScript (src/rich/gdscript.ts): the refinements, the cases they must leave
// alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/gdscript-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: headers, bodies, members, node paths. */
const RICH_PIECES = [
  ...PIECES,
  "func f(",
  "func f(a, b: int = 1, c := 2) -> void:",
  "func(x): ",
  "func(",
  "signal s(",
  "\tset(value):",
  "set(",
  "...",
  "...args",
  ":\n\t",
  "\n\t",
  "\n\t\t",
  "\n",
  "\\\n",
  "var ",
  "const ",
  "for ",
  " in ",
  "x",
  "a",
  "Foo",
  "Vector2",
  "MAX",
  "int",
  ".",
  "a.b",
  ".c(",
  "$Node",
  "$A/B",
  "/",
  "%",
  "%Unique",
  "@export ",
  "@",
  "enum E {",
  " is ",
  " is not ",
  "Array[",
  ": ",
  " -> ",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  ":",
  "=",
  ";",
  "é",
];

supersetSuite("gdscript", RICH_PIECES, corpus("gdscript"), 10000);

describe("GDScript refinements", () => {
  const r = (code: string) => refined("gdscript", code);
  it("members: reads after `.`", () => {
    expect(r("var p = $Sprite.position.x + self.size\nvar t = Engine.Type.X")).toEqual([
      "position:property-access",
      "x:property-access",
      "size:property-access",
      "Engine:class-name",
      "Type:property-access",
    ]);
    // (a call is Prism's function)
    expect(r("node.queue_free()")).toEqual([]);
  });
  it("classes: capitalised names, `is`'s types, typed arrays", () => {
    expect(r('if Input.is_action_pressed("x"): pass')).toEqual(["Input:class-name"]);
    expect(r("if a is Node2D and b is not int: pass")).toEqual([
      "Node2D:class-name",
      "int:class-name",
    ]);
    expect(r("var a: Array[int] = []")).toEqual(["int:class-name"]);
    expect(r("for i: int in n: pass")).toEqual(["int:class-name"]);
  });
  it("parameters: functions, lambdas, setters, signals, variadic", () => {
    expect(r("func f(a, b: int = 1, c := 2) -> void: pass")).toEqual([
      "a:parameter",
      "b:parameter",
      "c:parameter",
    ]);
    expect(r("signal hit(damage, source)")).toEqual(["damage:parameter", "source:parameter"]);
    expect(r("var f = func(x): return x")).toEqual(["x:parameter", "x:parameter"]);
    expect(r("var x:\n\tset(value):\n\t\tx = value")).toEqual([
      "value:parameter",
      "value:parameter",
    ]);
    expect(r("func f(...args: Array): pass")).toEqual(["args:parameter", "Array:class-name"]);
  });
  it("leaves alone: annotations, node paths, enum members, declared names, constants, strings", () => {
    expect(r("@export var speed: float = 1.0\n@onready var Label = $UI/Label")).toEqual([]);
    expect(r("var s := %Unique/Path\nvar m = a % Bar")).toEqual(["Bar:class-name"]);
    expect(r('enum State { Idle, Running }\nconst Foo = preload("x")\nclass Bar:')).toEqual([]);
    expect(r('var v = MAX_SPEED + x # Foo.bar\nvar s = "Foo.bar"')).toEqual([]);
    expect(r("if x is relative: pass")).toEqual([]);
  });
});

describe("GDScript parameter uses", () => {
  const p = (code: string) => params("gdscript", code);
  it("in the function's body (its indented lines), defaults see the parameters before", () => {
    expect(p("func f(a, b = a):\n\tif a:\n\t\treturn b\n\treturn a\nfunc g():\n\treturn a")).toBe(
      "func f([a], [b] = [a]):\n\tif [a]:\n\t\treturn [b]\n\treturn [a]\nfunc g():\n\treturn a",
    );
    expect(p("func f(x): return x\nx")).toBe("func f([x]): return [x]\nx");
  });
  it("lambdas see the parameters around them; a body on the header's line ends at `,`", () => {
    expect(p("func f(a):\n\tb.connect(func(x):\n\t\tprint(a, x)\n\t)\n\tx")).toBe(
      "func f([a]):\n\tb.connect(func([x]):\n\t\tprint([a], [x])\n\t)\n\tx",
    );
    expect(p("g(func(x): x, x)")).toBe("g(func([x]): [x], x)");
  });
  it("lines inside a bracket don't end a body; `@` lines do when dedented", () => {
    expect(p("func f(a):\n\tg(1,\n2)\n\treturn a")).toBe("func f([a]):\n\tg(1,\n2)\n\treturn [a]");
    expect(p('func f(a):\n\t@warning_ignore("x")\n\ta\n@export var b = a')).toBe(
      'func f([a]):\n\t@warning_ignore("x")\n\t[a]\n@export var b = a',
    );
  });
  it("`var`, `for` and a pattern's `var` hide a parameter to the body's end", () => {
    expect(p("func f(a, b):\n\tvar a = 1\n\tfor b in c: b\n\treturn a + b")).toBe(
      "func f([a], [b]):\n\tvar a = 1\n\tfor b in c: b\n\treturn a + b",
    );
  });
  it("members and signals' parameters are no uses", () => {
    expect(p("signal s(x)\nfunc f(a):\n\treturn o.a\nx")).toBe(
      "signal s([x])\nfunc f([a]):\n\treturn o.a\nx",
    );
  });
});

describe("GDScript: linear time", () => {
  richGrowth("gdscript", {
    "nested calls": "f(g(",
    "unclosed brackets": "f(",
    functions: "func f(a, b = a):\n\treturn a + b\n",
    "nested bodies": "func f(a):\n\tif a:\n\t\tvar g = func(x):\n\t\t\treturn x + a\n",
    lambdas: "g(func(x): x, ",
    "deep indentation": "\t",
    members: "a.b.c.D ",
    paths: "$A/B/C/",
  });
});
