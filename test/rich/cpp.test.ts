// Rich tokens for C++ (src/rich/c.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/cpp-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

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
  "NS_START {",
  "T API f(",
  ") NOEXCEPT {",
  "Foo{1}",
  "return ",
  "*a, *b;",
  "function<T()> ",
  "<",
  ">",
  ">>",
  "::",
  // parameters' uses: lambdas, captures, structured bindings, range-for, member initializers
  "void f(int x) {",
  "[x, &y, z = x](int k) { ",
  "auto [a, b] = ",
  "for (auto& [k, v] : m) ",
  "Foo(int x) : x_(x), y_{x} {}",
  "template <int N> ",
  "static_assert(N > 0);",
  ") HWY_ATTR {",
  " x ",
  "{",
  "}",
  // conditions that declare, unnamed parameters, operators, macros around declarations
  "if (auto x = f(); x) ",
  "while (T *p = next()) ",
  "switch (auto k = g(); k) ",
  "if constexpr (",
  "void f(Foo, Bar);",
  "A::operator()(x);",
  "T& operator=(const T& o) ",
  "typename A<T>::type ",
  "is_const<T>::value",
  "requires (T t) { t.f(); }",
  "Concept auto x",
  "* = nullptr>",
  "static bool f(Foo* p);",
  "int a UNUSED",
  "int x GUARDED_BY(m);",
  "void CALLBACK f(",
  "auto_ptr<T> f(int n) ",
  "bitset<N * 8> ",
  "SmallVector<T, 2> v;",
  "view<T>{ ",
  "enum { A = B<T>::value };",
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
      "n:parameter",
      "n:parameter",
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
      "x:parameter",
      "b:property",
      "x:parameter",
      "Foo:class-name",
      "o:parameter",
      "x:property-access",
      "o:parameter",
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
  it("macros: namespace openers, calling conventions, keywords after parameters", () => {
    // `NS_START {` opens declarations, not an initializer list
    expect(
      cpp("TOML_NAMESPACE_START\n{\n\tconstexpr bool f(char32_t c) noexcept { return 1; }\n}"),
    ).toEqual(["c:parameter"]);
    // `T API f(`: a macro between the type and the name
    expect(
      cpp("parse_result TOML_CALLCONV parse(std::istream & doc, std::string && path);"),
    ).toEqual([
      "parse_result:class-name",
      "std:class-name",
      "istream:class-name",
      "doc:parameter",
      "std:class-name",
      "string:class-name",
      "path:parameter",
    ]);
    expect(cpp("node_view<node> API at(node & root);")).toEqual([
      "node_view:class-name",
      "node:class-name",
      "node:class-name",
      "root:parameter",
    ]);
    // `f(…) NOEXCEPT {`: a body, and what follows it declares again
    expect(cpp("A::B::B(B &&other) NOEXCEPT\n{\n}\nvoid A::f(uint32_t id) {}")).toEqual([
      "A:class-name",
      "B:class-name",
      "other:parameter",
      "id:parameter",
    ]);
  });
  it("member definitions: template scopes, pointers, function types, initializers after noexcept", () => {
    expect(cpp("template <class T>\nMatrix<T>::Matrix(unsigned int row, T* data) {}")).toEqual([
      "T:class-name",
      "row:parameter",
      "T:class-name",
      "data:parameter",
    ]);
    expect(
      cpp("std::shared_ptr<D> D::Make(Scalar s) {}\nRect* Filter::map(const Rect& in) const {}"),
    ).toEqual([
      "std:class-name",
      "shared_ptr:class-name",
      "D:class-name",
      "Scalar:class-name",
      "s:parameter",
      "Rect:class-name",
      "Rect:class-name",
      "in:parameter",
    ]);
    expect(cpp("class L { explicit L(std::function<T()> f) noexcept : f_{ f } {} };")).toEqual([
      "std:class-name",
      "function:class-name",
      "f:parameter",
      "f_:property",
      "f:parameter",
    ]);
    expect(cpp("template <size_t N, enum alg A = alg::std> struct M {};")).toEqual([
      "size_t:class-name",
      "N:parameter",
      "A:parameter",
      "alg:class-name",
    ]);
  });
  it("brace-initialized values and pointer lists", () => {
    expect(cpp("throw Error{1}; return { Foo{1}, ns::Bar{x} }; f(T{});")).toEqual([
      "Error:class-name",
      "Foo:class-name",
      "ns:class-name",
      "Bar:class-name",
      "T:class-name",
    ]);
    expect(cpp("Widget *a, *b;")).toEqual(["Widget:class-name"]);
    // a lambda's captures, a declaration's name, a macro, a product stay plain
    expect(
      cpp("auto f = [n, i{0}]() {}; void g() { Foo x{1}; } y = RGB{1}; z = a * B{1};"),
    ).toEqual(["Foo:class-name"]);
    expect(cpp("a * b; a * b, c; if (a < f(x) > b) {}")).toEqual([]);
  });
  it("parameters' uses: lambdas, captures, member initializers, `catch`, templates", () => {
    const p = (code: string) => params("cpp", code);
    expect(p("Foo::Foo(int x, int y) : x_(x), y_{y} { use(x); }")).toBe(
      "Foo::Foo(int [x], int [y]) : x_([x]), y_{[y]} { use([x]); }",
    );
    expect(
      p("void f(int v, int w) {\n  auto g = [v, &w, u = v](int k) { return u + v + k; };\n}"),
    ).toBe(
      "void f(int [v], int [w]) {\n  auto g = [[v], &[w], u = [v]](int [k]) { return u + [v] + [k]; };\n}",
    );
    // (an init-capture hides a parameter in the lambda's body)
    expect(p("void f(int v) {\n  auto g = [v = v + 1]() { return v; };\n  v;\n}")).toBe(
      "void f(int [v]) {\n  auto g = [v = [v] + 1]() { return v; };\n  [v];\n}",
    );
    expect(p("void f(int v) {\n  try {} catch (const E &e) { e.what(); v; }\n  e;\n}")).toBe(
      "void f(int [v]) {\n  try {} catch (const E &[e]) { [e].what(); [v]; }\n  e;\n}",
    );
    expect(
      p(
        "template <int N> T f(T (&a)[N]) {\n  static_assert(N > 0);\n  return a[N - 1];\n}\nint g = N;",
      ),
    ).toBe(
      "template <int [N]> T f(T (&[a])[[N]]) {\n  static_assert([N] > 0);\n  return [a][[N] - 1];\n}\nint g = N;",
    );
    expect(p("auto l = [&](auto v) HWY_ATTR { return v; };")).toBe(
      "auto l = [&](auto [v]) HWY_ATTR { return [v]; };",
    );
  });
  it("parameters' uses: hidden by range-for and structured bindings to their block's end", () => {
    const p = (code: string) => params("cpp", code);
    expect(
      p("void f(int k, int v) {\n  for (auto& [k, w] : m) { k; }\n  auto [v, u] = p;\n  k + v;\n}"),
    ).toBe(
      "void f(int [k], int [v]) {\n  for (auto& [k, w] : m) { k; }\n  auto [v, u] = p;\n  [k] + v;\n}",
    );
    expect(p("void f(int x) {\n  for (auto x : xs) { x; }\n  x;\n}")).toBe(
      "void f(int [x]) {\n  for (auto x : xs) { x; }\n  [x];\n}",
    );
  });
  it("parameters' uses: hidden by a condition's declarations (`if (auto x = …; x)`)", () => {
    const p = (code: string) => params("cpp", code);
    expect(
      p(
        "void f(int x, T *p, int n) {\n  if (auto x = g(); x) { use(x); }\n  while (T *p = next()) { p->a(); }\n  switch (auto n = k(); n) {}\n  x + n;\n}",
      ),
    ).toBe(
      "void f(int [x], T *[p], int [n]) {\n  if (auto x = g(); x) { use(x); }\n  while (T *p = next()) { p->a(); }\n  switch (auto n = k(); n) {}\n  [x] + [n];\n}",
    );
    // (without braces, to the end of the block around: late, never a wrong colour)
    expect(p("void f(int x) {\n  if (int x = 3) h(x);\n  x;\n}")).toBe(
      "void f(int [x]) {\n  if (int x = 3) h(x);\n  x;\n}",
    );
    expect(p("void f(int n) {\n  if constexpr (n > 1) { use(n); }\n  while (n--) g(n);\n}")).toBe(
      "void f(int [n]) {\n  if constexpr ([n] > 1) { use([n]); }\n  while ([n]--) g([n]);\n}",
    );
    // (`A::operator()(x)` calls one: `x` is a use)
    expect(p("void f(int k) {\n  if (Cmp::operator()(k, y)) {}\n  z = A::operator()(k);\n}")).toBe(
      "void f(int [k]) {\n  if (Cmp::operator()([k], y)) {}\n  z = A::operator()([k]);\n}",
    );
    expect(p("T& operator=(const T& o) { x = o.x; return *this; }")).toBe(
      "T& operator=(const T& [o]) { x = [o].x; return *this; }",
    );
  });
  it("unnamed parameters, `typename` return types, templates before `::`, concepts", () => {
    expect(
      cpp("class C {\n  void erase(Iter, Iter) noexcept;\n  void g(const Foo, Bar = Bar());\n};"),
    ).toEqual(["Iter:class-name", "Iter:class-name", "Foo:class-name", "Bar:class-name"]);
    expect(
      cpp(
        "template <class T>\ntypename C<T>::size_type\nC<T>::\ncount(node_pointer p) const\n{ return p; }",
      ),
    ).toEqual([
      "T:class-name",
      "size_type:class-name",
      "T:class-name",
      "node_pointer:class-name",
      "p:parameter",
      "p:parameter",
    ]);
    expect(cpp("v = is_const<T>::value && is_pointer<T>::value;")).toEqual([
      "is_const:class-name",
      "T:class-name",
      "is_pointer:class-name",
      "T:class-name",
    ]);
    expect(
      cpp("void f(input_iterator auto first);\nconcept E = requires(T t) { t.eat(); };"),
    ).toEqual([
      "input_iterator:class-name",
      "first:parameter",
      "T:class-name",
      "t:parameter",
      "t:parameter",
    ]);
    expect(cpp("static bool init(Window* window);")).toEqual([
      "Window:class-name",
      "window:parameter",
    ]);
  });
  it("templates before a function's name, values in a type's arguments", () => {
    const p = (code: string) => params("cpp", code);
    expect(p("auto_ptr< Table > make( int n ) { return n; }")).toBe(
      "auto_ptr< Table > make( int [n] ) { return [n]; }",
    );
    expect(cpp("std::bitset<N * 8> f(const std::array<T, N / 2>& a);")).toEqual([
      "std:class-name",
      "bitset:class-name",
      "std:class-name",
      "array:class-name",
      "T:class-name",
      "a:parameter",
    ]);
    // (an expression: `a < b > f(a)` compares)
    expect(p("void g(int a, int b) { x = a < b > f(a); }")).toBe(
      "void g(int [a], int [b]) { x = [a] < [b] > f([a]); }",
    );
  });
  it("templates no expression could be: argument lists, braces after, enum values; casts", () => {
    expect(
      cpp("void f() {\n  SmallVector<Item, 2> items;\n  return view<node>{ get() };\n}"),
    ).toEqual(["SmallVector:class-name", "Item:class-name", "view:class-name", "node:class-name"]);
    expect(cpp("enum { value = is_const<T>::value };\nx = t[s + uint_least32_t{ 1 }];")).toEqual([
      "value:property",
      "is_const:class-name",
      "T:class-name",
      "uint_least32_t:class-name",
    ]);
    expect(cpp("for (int y = 0; (std::size_t)y < n; y++) {}")).toEqual([
      "std:class-name",
      "size_t:class-name",
    ]);
    // (`a < b > c;` compares; a lambda's `[n, i{0}]` captures)
    expect(cpp("a < b > c; auto g = [n, i{0}]() { return i; };")).toEqual([]);
  });
  it("macros around declarators: attributes, calling conventions", () => {
    expect(
      cpp("class C {\n  int a GUARDED_BY(mu);\n  static void CALLBACK OnEvent(int code) {}\n};"),
    ).toEqual(["a:property", "code:parameter"]);
    expect(cpp("void f(int argc UNUSED, char* RESTRICT p);")).toEqual([
      "argc:parameter",
      "p:parameter",
    ]);
    // (macros' arguments in a class: no unnamed parameters)
    expect(cpp("class C {\n  DECLARE_X(int, y);\n  Q_DISABLE_COPY(C)\n};")).toEqual([]);
  });
  it("leaves alone: comparisons, direct initialization, range-for, locals, namespaces", () => {
    // (a namespace's `Foo x(a * b)`: no `Foo* p`)
    expect(cpp("Foo x(a * b); Foo y(a, b); void f() { int n(a *b); }")).toEqual([
      "Foo:class-name",
      "Foo:class-name",
    ]);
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
    "brace values": "f(T{",
    "namespace macros": "NS_START { ",
    "parameter uses": "void f(int a) { g(a); }\n",
    "nested lambdas": "[&](int a) { [a](int b) { a + b + ",
    "structured bindings": "void f(int a) { auto [a, b] = ",
    templates: "template <int N> struct S { int x[N]; ",
    conditions: "void f(int a) { if (auto a = g(); a) ",
    "chained comparisons": "a < b < ",
    "unnamed parameters": "void f(A, ",
    "template values": "std::bitset<N * ",
  });
});
