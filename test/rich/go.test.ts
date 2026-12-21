// Rich tokens for Go (src/rich/go.ts): the refinements, the cases they must leave alone, that they
// only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/go-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: signatures, types, literals, statements. */
const RICH_PIECES = [
  ...PIECES,
  "func ",
  "func(x int) {",
  "func f(x int) func(y int) {",
  " x := x",
  "x, err := ",
  "err",
  "x",
  "if x := f(); x {",
  "} else {",
  "} else if ",
  "for k, x := range x {",
  "switch x := x.(type) {",
  "case x := <-ch:",
  "goto x",
  "x:\n",
  "var x = x\n",
  "{\n",
  "}\n",
  "func (s *S) ",
  "func f(",
  "func F[T any](",
  "(a, b int, c ...T)",
  "(int, error)",
  " (n int, err error) ",
  "type ",
  "type T ",
  "type A[K comparable, V any] ",
  "type (",
  "var ",
  "var x, y T",
  "const (",
  "struct {",
  "struct{",
  "interface {",
  '\tX, Y int `json:"x"`\n',
  "\tio.Reader\n",
  "~int | ~string",
  "[]",
  "[N]",
  "map[K]V",
  "chan<- ",
  "<-chan ",
  "*",
  "...",
  "pkg.T",
  "x.y",
  ".(",
  ".(type)",
  "T{X: 1}",
  "{{",
  "make(",
  "new(",
  "if ",
  "for ",
  "switch ",
  "case ",
  "default:",
  "L:",
  "_",
  ", ",
  ": ",
  ":=",
  "=",
  "&&\n",
  "[",
  "]",
  "(",
  ")",
  "{",
  "}",
  ";",
  "\n",
  "\n\t",
  "import (",
  "é",
  "éif",
];

supersetSuite("go", RICH_PIECES, corpus("go"), 10000);

describe("Go refinements", () => {
  const go = (code: string) => refined("go", code);
  it("parameters and results: named, grouped, variadic, receivers, unnamed", () => {
    expect(
      go("func (s *Server) Handle(w http.ResponseWriter, a, b int, xs ...T) (n int, err error) {}"),
    ).toEqual([
      "s:parameter",
      "Server:class-name",
      "w:parameter",
      "http:class-name",
      "ResponseWriter:class-name",
      "a:parameter",
      "b:parameter",
      "xs:parameter",
      "T:class-name",
      "n:parameter",
      "err:parameter",
    ]);
    // unnamed: every part is a type (`T[K]` too); `_` is a name that colours nothing
    expect(go("func f(T, pkg.U, V[K]) (R, error) {}")).toEqual([
      "T:class-name",
      "pkg:class-name",
      "U:class-name",
      "V:class-name",
      "K:class-name",
      "R:class-name",
    ]);
    expect(go("func f(_ T, b []byte) R { return nil }")).toEqual([
      "T:class-name",
      "b:parameter",
      "R:class-name",
    ]);
    // function literals and function types
    expect(go("h := func(a int, cb func(T) error) bool { return true }")).toEqual([
      "a:parameter",
      "cb:parameter",
      "T:class-name",
    ]);
  });
  it("generics: type parameters, constraints, instantiations", () => {
    expect(go("func Map[T, U any](xs []T, f func(T) U) []U { return nil }")).toEqual([
      "Map:function",
      "T:class-name",
      "U:class-name",
      "any:class-name",
      "xs:parameter",
      "T:class-name",
      "f:parameter",
      "T:class-name",
      "U:class-name",
      "U:class-name",
    ]);
    expect(go("type Set[K comparable, V ~int | ~string] map[K]V")).toEqual([
      "Set:class-name",
      "K:class-name",
      "comparable:class-name",
      "V:class-name",
      "K:class-name",
      "V:class-name",
    ]);
    // an array type, not type parameters
    expect(go("type Buf [N]byte")).toEqual(["Buf:class-name"]);
  });
  it("declarations: var, const, type, groups", () => {
    expect(go("var x, y T = 1, 2\nvar z = 3\nvar b bytes.Buffer")).toEqual([
      "T:class-name",
      "bytes:class-name",
      "Buffer:class-name",
    ]);
    expect(
      go("const (\n\tA Weekday = iota\n\tB\n)\ntype (\n\tID string\n\tAlias = pkg.T\n)"),
    ).toEqual([
      "Weekday:class-name",
      "ID:class-name",
      "Alias:class-name",
      "pkg:class-name",
      "T:class-name",
    ]);
  });
  it("struct fields, embedded types and tags; interfaces", () => {
    expect(
      go(
        'type P struct {\n\tX, Y float64 `json:"x"`\n\tio.Reader\n\t*Base\n\tNames []string\n\tList[int]\n\tf func() T\n}',
      ),
    ).toEqual([
      "P:class-name",
      "X:property",
      "Y:property",
      "io:class-name",
      "Reader:class-name",
      "Base:class-name",
      "Names:property",
      "List:class-name",
      "f:property",
      "T:class-name",
    ]);
    expect(
      go("type S interface {\n\tfmt.Stringer\n\tRead(p []byte) (n int, err error)\n\tClose() E\n}"),
    ).toEqual([
      "S:class-name",
      "fmt:class-name",
      "Stringer:class-name",
      "p:parameter",
      "n:parameter",
      "err:parameter",
      "E:class-name",
    ]);
  });
  it("composite literals: field keys, elided element types, qualified types", () => {
    expect(go("p := Point{X: 1, Y: s.y}")).toEqual([
      "Point:class-name",
      "X:property",
      "Y:property",
      "y:property-access",
    ]);
    expect(go("r := &pkg.T{Name: v}\nq := []Point{{X: 1}, {Y: 2}}")).toEqual([
      "pkg:class-name",
      "T:class-name",
      "Name:property",
      "Point:class-name",
      "X:property",
      "Y:property",
    ]);
    expect(go('tests := []struct{ name string }{{name: "a"}}')).toEqual([
      "name:property",
      "name:property",
    ]);
  });
  it("selectors, type assertions, type switches, make and new", () => {
    expect(go("a.b.c = x.(Shape)\nch := make(chan Event, 10)\nn := new(Node)")).toEqual([
      "b:property-access",
      "c:property-access",
      "Shape:class-name",
      "Event:class-name",
      "Node:class-name",
    ]);
    expect(go("switch t := x.(type) {\ncase int, *Point:\n\tuse(t.X)\ncase nil:\n}")).toEqual([
      "Point:class-name",
      "X:property-access",
    ]);
  });
  it("leaves alone: map keys, array indexes, headers, labels, imports, strings, comments", () => {
    expect(go('m := map[string]int{k: 1}\na := [...]string{Mon: "m"}')).toEqual([]);
    // a header's `x {` is its block, not a composite literal (Go needs those parenthesized)
    expect(go("if x {\n}\nfor _, t := range tests {\n}\nswitch v {\n}")).toEqual([]);
    expect(go("if a &&\n\tb {\n}")).toEqual([]);
    expect(go("outer:\n\tfor {\n\t\tbreak outer\n\t}")).toEqual([]);
    expect(go('import (\n\t"fmt"\n\th "net/http"\n)\npackage main')).toEqual([]);
    expect(go('s := "a.b T{X: 1}" // x.y\n/* p.q */')).toEqual([]);
  });
  it("leaves alone: names Prism split (its \\w is ASCII-only)", () => {
    expect(go("éif(x)")).toEqual([]);
  });
});

describe("Go parameter uses", () => {
  const p = (code: string) => params("go", code);
  it("in the function's body and its function literals; receivers and named results too", () => {
    expect(
      p(
        "func (s *S) F(a int) (n int) {\n\tn = a + s.x\n\tg := func(b int) int { return a + b }\n\treturn n\n}\na",
      ),
    ).toBe(
      "func ([s] *S) F([a] int) ([n] int) {\n\t[n] = [a] + [s].x\n\tg := func([b] int) int { return [a] + [b] }\n\treturn [n]\n}\na",
    );
    // a result that is a function type
    expect(p("func f(c bool) func(*C) {\n\treturn g(c)\n}")).toBe(
      "func f([c] bool) func(*C) {\n\treturn g([c])\n}",
    );
  });
  it("`:=` reuses a name its scope has (the body's top level), and shadows one in a nested block", () => {
    expect(p("func f(err error) {\n\tx, err := g()\n\treturn err\n}")).toBe(
      "func f([err] error) {\n\tx, [err] := g()\n\treturn [err]\n}",
    );
    expect(
      p("func f(err error) {\n\t{\n\t\tx, err := g()\n\t\treturn err\n\t}\n\treturn err\n}"),
    ).toBe("func f([err] error) {\n\t{\n\t\tx, err := g()\n\t\treturn err\n\t}\n\treturn [err]\n}");
    // the right side is still the parameter
    expect(p("func f(x int) {\n\tif true {\n\t\tx := x + 1\n\t\tg(x)\n\t}\n}")).toBe(
      "func f([x] int) {\n\tif true {\n\t\tx := [x] + 1\n\t\tg(x)\n\t}\n}",
    );
    expect(p("func f(x int) {\n\tfunc() {\n\t\tvar x = x\n\t\tg(x)\n\t}()\n\tg(x)\n}")).toBe(
      "func f([x] int) {\n\tfunc() {\n\t\tvar x = [x]\n\t\tg(x)\n\t}()\n\tg([x])\n}",
    );
  });
  it("headers and cases are scopes: `if x := …` through its `else`s, `for`, `switch`, each `case`", () => {
    expect(
      p("func f(x int) {\n\tif x := g(x); x > 0 {\n\t\th(x)\n\t} else {\n\t\th(x)\n\t}\n\th(x)\n}"),
    ).toBe(
      "func f([x] int) {\n\tif x := g([x]); x > 0 {\n\t\th(x)\n\t} else {\n\t\th(x)\n\t}\n\th([x])\n}",
    );
    expect(
      p("func f(xs []int, i int) {\n\tfor i, x := range xs {\n\t\th(i, x)\n\t}\n\th(i)\n}"),
    ).toBe(
      "func f([xs] []int, [i] int) {\n\tfor i, x := range [xs] {\n\t\th(i, x)\n\t}\n\th([i])\n}",
    );
    expect(
      p("func f(v any) {\n\tswitch v := v.(type) {\n\tcase int:\n\t\th(v)\n\t}\n\th(v)\n}"),
    ).toBe(
      "func f([v] any) {\n\tswitch v := [v].(type) {\n\tcase int:\n\t\th(v)\n\t}\n\th([v])\n}",
    );
    expect(
      p(
        "func f(v int, ch chan int) {\n\tselect {\n\tcase v := <-ch:\n\t\th(v)\n\tdefault:\n\t\th(v)\n\t}\n}",
      ),
    ).toBe(
      "func f([v] int, [ch] chan int) {\n\tselect {\n\tcase v := <-[ch]:\n\t\th(v)\n\tdefault:\n\t\th([v])\n\t}\n}",
    );
    expect(
      p(
        "func f(a int) {\n\tswitch {\n\tcase a > 0:\n\t\ta := 1\n\t\th(a)\n\tcase a < 0:\n\t\th(a)\n\t}\n}",
      ),
    ).toBe(
      "func f([a] int) {\n\tswitch {\n\tcase [a] > 0:\n\t\ta := 1\n\t\th(a)\n\tcase [a] < 0:\n\t\th([a])\n\t}\n}",
    );
  });
  it("leaves alone: function types' and interface methods' parameters, fields, keys, labels", () => {
    expect(p("func f(cb func(x int), x int) {\n\tvar g func(y int)\n\th(x, y)\n}")).toBe(
      "func f([cb] func([x] int), [x] int) {\n\tvar g func([y] int)\n\th([x], y)\n}",
    );
    expect(p("type I interface {\n\tRead(p []byte) int\n}\nfunc f() { g(p) }")).toBe(
      "type I interface {\n\tRead([p] []byte) int\n}\nfunc f() { g(p) }",
    );
    expect(p("func f(x, X int) {\n\tg(T{X: x}, s.x)\nx:\n\tgoto x\n}")).toBe(
      "func f([x], [X] int) {\n\tg(T{X: [x]}, s.x)\nx:\n\tgoto x\n}",
    );
  });
});

describe("Go rich tokens: linear time", () => {
  richGrowth("go", {
    "nested parentheses": "f(a, (b, ",
    "unclosed brackets": "x := []map[K]",
    parameters: "func (s *S) F(a, b int, c ...T) (n int, err error) {\n}\n",
    "long parameter lists": "func f(a, b, c, d T, ",
    literals: "p := T{X: 1, Y: []U{{Z: 2}}}\n",
    structs: "type S struct {\n\tA, B int\n\tio.Reader\n}\n",
    selectors: "a.b.c(",
    "type parameters": "func F[T any, ",
    "parameter uses": "func f(a, b int) {\n\ta, c := a + b\n",
    "nested blocks": "if x := a; x {\n",
    "else chains": "if a {\n} else ",
    cases: "case a:\n\tb := a\n",
    "long declarations": "a, ",
  });
});
