// Rich tokens for C++ (src/rich/c.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/cpp-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at (C's and C++'s: scopes, templates, classes). */
const RICH_PIECES = [
  ...PIECES,
  "int f(",
  "const char *s, ",
  "Foo **p",
  "void (*cb)(int)",
  ") {",
  ");",
  "struct S {",
  "int x, *y;",
  "unsigned flags : 3;",
  "Foo *p = q;",
  "a * b;",
  "(Foo *) ",
  "(a) - b",
  "s.x",
  "p->x",
  "{ .x = 1, ",
  "case A: ",
  "label: ",
  " ? a : b",
  "#define F(a, b) a",
  "é",
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ";",
  ",",
  "=",
  ".",
  "*",
  "&",
  "->",
  ":",
  "std::",
  "ns::T x;",
  "vector<int> ",
  "std::map<K, V*> m;",
  "vector<vector<int>> ",
  "template <typename T, int N = 3> ",
  "class A : public B {",
  "class API A {",
  "public:",
  "A(int x) : x_{x}, y(x) {}",
  "A::A(int x) : ",
  "void A::f(const T& a) const ",
  "auto f() -> T ",
  "[&](int a) ",
  "[] { }",
  "[[nodiscard]] ",
  "for (auto& x : xs) ",
  "this->x",
  "new T",
  "static_cast<T*>(x)",
  "operator==(",
  "operator()(",
  "using X = T;",
  "using namespace std;",
  "namespace n {",
  "Foo f(a, b);",
  "a < b > c;",
  "Vec<D> v = ",
  "Foo& r = ",
  "a < b && c > d",
  "T&& ",
  "...",
  "<",
  ">",
  ">>",
  "::",
];

supersetSuite("cpp", RICH_PIECES, corpus("cpp"), 10000);

describe("C++ refinements", () => {
  const cpp = (code: string) => refined("cpp", code);
  it("scopes and templates in type positions", () => {
    expect(cpp("std::vector<int> v; std::map<std::string, Foo*> m;")).toEqual([
      "std:class-name",
      "vector:class-name",
      "std:class-name",
      "map:class-name",
      "std:class-name",
      "string:class-name",
      "Foo:class-name",
    ]);
    expect(cpp("ns::Type x; vector<vector<int>> grid; std::cout << p.first;")).toEqual([
      "ns:class-name",
      "Type:class-name",
      "vector:class-name",
      "vector:class-name",
      "std:class-name",
      "first:property-access",
    ]);
    expect(cpp("using Vec = std::vector<double>;\nVec * v;")).toEqual([
      "Vec:class-name",
      "std:class-name",
      "vector:class-name",
      "Vec:class-name",
    ]);
  });
  it("parameters: references, templates, lambdas, operators, trailing return types", () => {
    expect(
      cpp("void f(const std::string& s, std::vector<int>&& v, Args&&... args, T* p = nullptr);"),
    ).toEqual([
      "std:class-name",
      "string:class-name",
      "s:parameter",
      "std:class-name",
      "vector:class-name",
      "v:parameter",
      "Args:class-name",
      "args:parameter",
      "T:class-name",
      "p:parameter",
    ]);
    expect(cpp("auto l = [&](int a, const auto& b) { return a + b.x; };")).toEqual([
      "a:parameter",
      "b:parameter",
      "x:property-access",
    ]);
    expect(cpp("auto f(int a) -> std::vector<T> { return {}; }")).toEqual([
      "a:parameter",
      "std:class-name",
      "vector:class-name",
      "T:class-name",
    ]);
    expect(cpp("bool operator==(const A& o) const; T& operator[](size_t i);")).toEqual([
      "A:class-name",
      "o:parameter",
      "T:class-name",
      "size_t:class-name",
      "i:parameter",
    ]);
    expect(cpp("template <typename T, int N = 3, typename... Ts> struct S {};")).toEqual([
      "N:parameter",
      "Ts:class-name",
    ]);
  });
  it("classes: members, access sections, constructors and member initializers", () => {
    expect(
      cpp(
        'class Box : public Base {\npublic:\n  Box(int n) : size_{n}, cap(n) {}\n  int size() const { return size_; }\nprivate:\n  int size_, cap;\n  std::string name = "x";\n  Node *next{nullptr};\n};',
      ),
    ).toEqual([
      "n:parameter",
      "size_:property",
      "size_:property",
      "cap:property",
      "std:class-name",
      "string:class-name",
      "name:property",
      "Node:class-name",
      "next:property",
    ]);
    expect(
      cpp("Foo::Foo(int x) : a(x), b{x} {}\nvoid Foo::bar(const Foo& o) const { this->x = o.x; }"),
    ).toEqual([
      "x:parameter",
      "b:property",
      "Foo:class-name",
      "o:parameter",
      "x:property-access",
      "x:property-access",
    ]);
    // (Prism has `API_EXPORT` for the class's name)
    expect(cpp("class API_EXPORT Widget : public QObject { int w; };")).toEqual([
      "Widget:class-name",
      "QObject:class-name",
      "w:property",
    ]);
    expect(cpp("enum class Color : uint8_t { Red, Green };")).toEqual([
      "Red:property",
      "Green:property",
    ]);
  });
  it("new, casts, known templates in expressions", () => {
    expect(cpp("auto r = new Bar; auto z = new ns::Baz(1); x = (Foo *) p;")).toEqual([
      "Bar:class-name",
      "ns:class-name",
      "Foo:class-name",
    ]);
    expect(cpp("auto v = std::vector<int>{1, 2}; grid(n, vector<int>{m});")).toEqual([
      "std:class-name",
      "vector:class-name",
      "vector:class-name",
    ]);
  });
  it("declarations with an initializer: templates, references", () => {
    expect(cpp("Vec<D> v = w; Small<T, 2> xs{1}; ImGuiIO& io = Get(); Box<T> *p = q;")).toEqual([
      "Vec:class-name",
      "D:class-name",
      "Small:class-name",
      "T:class-name",
      "ImGuiIO:class-name",
      "Box:class-name",
      "T:class-name",
    ]);
  });
  it("leaves alone: comparisons, direct initialization, range-for, locals, namespaces", () => {
    expect(cpp("a < b > c; x = a < b && c > d; if (i < n && j > m) {}")).toEqual([]);
    expect(cpp("a < b > c == d; a & b; x & y == z;")).toEqual([]);
    expect(cpp("int x(5); Foo f(a, b); std::string t(10, 'x');")).toEqual([
      "Foo:class-name",
      "std:class-name",
      "string:class-name",
    ]);
    expect(cpp("for (auto& x : xs) { total += x; }")).toEqual([]);
    expect(cpp("namespace foo { int bar; }\nusing namespace std;\nusing std::cout;")).toEqual([]);
    expect(cpp("auto [a, b] = p; x = c ? a : b; Q_OBJECT")).toEqual([]);
  });
});

describe("C++ rich tokens: linear time", () => {
  richGrowth("cpp", {
    "nested templates": "std::vector<",
    "unclosed brackets": "void f(const std::string& a, ",
    "class bodies": "class A : public B { public: A(int x) : x_{x} {} int y; ",
    lambdas: "[&](int a) { ",
    scopes: "a::b::",
    comparisons: "a < b && c > ",
  });
});
