// Rich tokens for Rust (src/rich/rust.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/rust-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: signatures, types, literals, closures. */
const RICH_PIECES = [
  ...PIECES,
  "h.union(",
  "fn f(",
  "fn f<T: Tr>(",
  "pub fn new(&self, ",
  "mut x: ",
  "(a, b): (u8, T)",
  "Point { x, y }: Point",
  " -> ",
  "->",
  "where T: Clone ",
  "struct S ",
  "struct S(",
  "struct S<T> {",
  "enum E {",
  "pub x: c_int,",
  "impl<T> Tr for S<T> ",
  "let x: ",
  "const N: ",
  "static mut s: ",
  "type A = ",
  " as *mut c_void",
  " as ",
  "::<",
  "crate::ffi::c_int",
  "S { x: 1, ..d }",
  "s { a: ",
  "|a, b: u8| ",
  "move |x| ",
  "||",
  "x.y",
  ".z(",
  "use a::b as c;",
  "macro_rules! m { ($x:expr) => {} }",
  "<",
  ">",
  ">>",
  ":",
  "::",
  ", ",
  "=",
  ";",
  "[",
  "]",
  "(",
  ")",
  "{",
  "}",
  "_",
  "2b",
  "é",
  "let x = x.trim();",
  "let ",
  "if let Some(x) = ",
  "while let ",
  " && ",
  "match x {",
  " => ",
  " if ",
  "for x in ",
  " in ",
  "|x| ",
  "|x| {",
  "|",
  "x",
  "fn g(x: u8) {",
  "println!(",
  "V3 { x, y }",
  "else ",
  "éif",
  "Add::add",
  "str::parse",
  "std::mem::",
  "Self::",
  "crate::m!(",
  "pub(in crate::a) ",
  "-> T { x }",
  "s { a, ",
];

supersetSuite("rust", RICH_PIECES, corpus("rust"), 10000);

describe("Rust refinements", () => {
  const rs = (code: string) => refined("rust", code);
  it("parameters: patterns, self, mut, tuples, struct patterns; their types", () => {
    expect(
      rs("fn f(&self, mut x: c_int, (a, b): (u8, T), Point { x: px, y }: Point, _: u8) {}"),
    ).toEqual([
      "x:parameter",
      "c_int:class-name",
      "a:parameter",
      "b:parameter",
      "x:property",
      "px:parameter",
      "y:parameter",
    ]);
    // generics with parentheses (`Fn(u8)`) don't open the parameters
    expect(rs("fn apply<F: Fn(u8) -> u8>(f: F, xs: &mut Vec<u8>) where F: Copy {}")).toEqual([
      "f:parameter",
      "xs:parameter",
    ]);
  });
  it("closures: parameters and their types", () => {
    expect(rs("let f = |a: c_int, (b, c)| a + b;\nlet g = move |v| v.len;")).toEqual([
      "a:parameter",
      "c_int:class-name",
      "b:parameter",
      "c:parameter",
      "a:parameter",
      "b:parameter",
      "v:parameter",
      "v:parameter",
      "len:property-access",
    ]);
  });
  it("types written in lower case: let, const, static, returns, aliases, casts, turbofish", () => {
    expect(
      rs(
        "let d: c_int = x as *mut libc::c_void;\nconst MAX: usize = 1;\nstatic mut count: c_long = 0;\nfn f() -> c_int {}\ntype Cb = fn(code: c_int, c_char) -> c_int;\nlet n = size_of::<c_long>() - 1;",
      ),
    ).toEqual([
      "c_int:class-name",
      "c_void:class-name",
      "c_long:class-name",
      "c_int:class-name",
      "code:parameter",
      "c_int:class-name",
      "c_char:class-name",
      "c_int:class-name",
      "c_long:class-name",
    ]);
    // a cast's type ends at its name: `x as f32 * y` multiplies by `y`
    expect(rs("let z = x as f32 * y as f32;")).toEqual([]);
    // paths after `crate::`, `super::`: their last name (Prism's uncoloured token, wrapped)
    expect(rs("fn f(a: *const crate::pthread_attr_t) { crate::memchr(a) }")).toEqual([
      "a:parameter",
      "::pthread_attr_t:class-name",
      "::memchr:function",
      "a:parameter",
    ]);
  });
  it("struct, union and enum fields; impl headers", () => {
    expect(
      rs(
        "pub struct P<T> where T: Copy {\n    pub x: T,\n    pub(crate) raw: c_int,\n}\nstruct Pair(pub u8, c_int);\nenum E { A { r: f64 }, B(c_int), C = 1 }\nimpl dl_info {}",
      ),
    ).toEqual([
      "x:property",
      "raw:property",
      "c_int:class-name",
      "c_int:class-name",
      "r:property",
      "c_int:class-name",
      "dl_info:class-name",
    ]);
  });
  it("struct literals and patterns, field access", () => {
    expect(rs("let p = Point { x, y: 2, ..d };\nlet v = iovec { iov_base: b.ptr };")).toEqual([
      "y:property",
      "iovec:class-name",
      "iov_base:property",
      "ptr:property-access",
    ]);
    expect(rs("match s { Shape::Circle { radius: r } => r, _ => self.size.w }")).toEqual([
      "radius:property",
      "size:property-access",
      "w:property-access",
    ]);
  });
  it("leaves alone: blocks, bindings, paths, use, macros' names, strings, comments", () => {
    expect(rs("if total > 1 { x }\nlet (a, b) = t;\nmatch v { Some(x) => x, None => 0 }")).toEqual(
      [],
    );
    expect(rs('use std::mem::swap as sw;\nlet f = a::b::C;\nprintln!("{}", x);')).toEqual([]);
    expect(rs('let s = "a.b: c"; // x.y: z\n/* p: q */')).toEqual([]);
  });
  it("leaves alone: names Prism split (its \\w is ASCII-only), names after digits", () => {
    expect(rs("éif(x)")).toEqual([]);
    expect(rs("m!(2b (x))")).toEqual([]);
  });
  it("paths' last names not called: functions by reference; macros after `crate::`", () => {
    expect(
      rs(
        "let a = v.map(String::from).fold(0, Add::add);\nlet b = w.map(str::parse).map(std::mem::drop);\nlet c = (Self::helper, crate::a::b, Vec::<u8>::new, <T>::add);",
      ),
    ).toEqual([
      "from:property-access",
      "add:property-access",
      "parse:property-access",
      "drop:property-access",
      "helper:property-access",
      "b:property-access",
      "new:property-access",
      "add:property-access",
    ]);
    expect(rs("crate::bench!(x); self::m!(y); crate::a != b;")).toEqual([
      "::bench:property",
      "::m:property",
    ]);
  });
  it("leaves alone: paths' modules, patterns' paths, `use`, visibilities", () => {
    expect(rs("let x = a::b::C;\nstd::mem::swap(a, b);\nlet y = e::V { z };")).toEqual([]);
    expect(rs("match x { Foo::bar => 1, _ => 2 }\nif let Foo::baz = y {}")).toEqual([]);
    expect(rs("use a::b::c;\npub(in crate::a::b) fn f() {}")).toEqual([]);
  });
  it("a body after a type isn't a struct literal: `-> T { x }`, `where T: C { x }`", () => {
    expect(params("rust", "fn f(t: &T) -> &T { t }\nfn g(x: u8) -> T where T: Copy { x }")).toBe(
      "fn f([t]: &T) -> &T { [t] }\nfn g([x]: u8) -> T where T: Copy { [x] }",
    );
    expect(rs("impl T for u { x }")).toEqual(["u:class-name"]);
  });
  it("a lower-case struct's literal that starts with a shorthand field", () => {
    expect(rs("*e = extents_t { x_bearing, width: 1 };")).toEqual([
      "extents_t:class-name",
      "width:property",
    ]);
    // a block: `{ x }` and `{ x, … }` can't be one after a condition
    expect(rs("if ready { a }")).toEqual([]);
  });
  it("a method named union", () => {
    expect(rs("fn f() { h.union(&mut h2); }\nunion U { a: i32 }")).toEqual(["a:property"]);
  });
});

describe("Rust parameter uses", () => {
  const p = (code: string) => params("rust", code);
  it("in the function's body, its closures and macros' arguments", () => {
    expect(
      p(
        'fn f(a: u8, b: &str) -> u8 {\n    let n = a + 1;\n    println!("{} {a}", b);\n    xs.iter().map(|x| x + a).sum()\n}\na',
      ),
    ).toBe(
      'fn f([a]: u8, [b]: &str) -> u8 {\n    let n = [a] + 1;\n    println!("{} {a}", [b]);\n    xs.iter().map(|[x]| [x] + [a]).sum()\n}\na',
    );
    // closures' own parameters, Prism's and a closure Prism doesn't know (after `=>`)
    expect(
      p(
        "fn f(o: Option<u8>) {\n    let g = |v, w| v + w;\n    match o { Some(_) => |x| x, None => |x| x };\n}",
      ),
    ).toBe(
      "fn f([o]: Option<u8>) {\n    let g = |[v], [w]| [v] + [w];\n    match [o] { Some(_) => |[x]| [x], None => |[x]| [x] };\n}",
    );
  });
  it("a `fn` is a gate: an inner `fn` sees none of its parameters", () => {
    expect(p("fn f(a: u8) {\n    fn g(b: u8) -> u8 { a + b }\n    g(a)\n}")).toBe(
      "fn f([a]: u8) {\n    fn g([b]: u8) -> u8 { a + [b] }\n    g([a])\n}",
    );
  });
  it("`let` hides a parameter after its statement; its right side is still the parameter", () => {
    expect(p("fn f(s: &str) {\n    let s = s.trim();\n    g(s)\n}")).toBe(
      "fn f([s]: &str) {\n    let s = [s].trim();\n    g(s)\n}",
    );
    expect(
      p(
        "fn f(a: u8, b: u8) {\n    { let (a, mut b): (u8, u8) = (b, a); g(a, b); }\n    g(a, b)\n}",
      ),
    ).toBe(
      "fn f([a]: u8, [b]: u8) {\n    { let (a, mut b): (u8, u8) = ([b], [a]); g(a, b); }\n    g([a], [b])\n}",
    );
    expect(p("fn f(p: P) {\n    let P { x, y: a } = p;\n    g(x, a, p)\n}")).toBe(
      "fn f([p]: P) {\n    let P { x, y: a } = [p];\n    g(x, a, [p])\n}",
    );
  });
  it("patterns: `if let`, `while let`, `match` arms (guards are uses), `for`", () => {
    expect(
      p("fn f(x: Option<u8>) {\n    if let Some(x) = x { g(x) } else { g(x) }\n    g(x)\n}"),
    ).toBe(
      "fn f([x]: Option<u8>) {\n    if let Some(x) = [x] { g(x) } else { g(x) }\n    g([x])\n}",
    );
    expect(p("fn f(it: I, v: u8) {\n    while let Some(v) = it.next() { g(v) }\n    g(v)\n}")).toBe(
      "fn f([it]: I, [v]: u8) {\n    while let Some(v) = [it].next() { g(v) }\n    g([v])\n}",
    );
    expect(
      p(
        "fn f(o: Option<u8>, n: u8) -> u8 {\n    match o {\n        Some(n) if n > 0 => n,\n        Some(m) => { m + n }\n        None => n,\n    }\n}",
      ),
    ).toBe(
      "fn f([o]: Option<u8>, [n]: u8) -> u8 {\n    match [o] {\n        Some(n) if n > 0 => n,\n        Some(m) => { m + [n] }\n        None => [n],\n    }\n}",
    );
    expect(p("fn f(xs: V, x: u8) {\n    for x in xs { g(x) }\n    g(x)\n}")).toBe(
      "fn f([xs]: V, [x]: u8) {\n    for x in [xs] { g(x) }\n    g([x])\n}",
    );
  });
  it("leaves alone: shorthand fields, paths, fields, function types' parameters", () => {
    expect(p("fn f(x: u8, y: u8) -> V3 {\n    V3 { x, y: y }\n}")).toBe(
      "fn f([x]: u8, [y]: u8) -> V3 {\n    V3 { x, y: [y] }\n}",
    );
    expect(p("fn f(a: u8, cb: fn(b: u8)) {\n    m::a; s.a; b\n}")).toBe(
      "fn f([a]: u8, [cb]: fn([b]: u8)) {\n    m::a; s.a; b\n}",
    );
    // a trait method's declaration has no body
    expect(p("trait T { fn f(a: u8); }\nfn g() { a }")).toBe(
      "trait T { fn f([a]: u8); }\nfn g() { a }",
    );
  });
});

describe("Rust rich tokens: linear time", () => {
  richGrowth("rust", {
    "nested parentheses": "f(a, (b, ",
    "unclosed brackets": "let x: Vec<HashMap<K, ",
    parameters: "fn f<T: X>(&self, mut a: c_int, (b, c): (T, U)) -> R where T: Y {\n}\n",
    closures: "let f = |a: u8, b| a.x + b;\n",
    literals: "S { x: 1, y: T { z: 2 } };\n",
    structs: "struct S { pub a: c_int, b: Vec<u8> }\n",
    casts: "x as *mut libc::c_void as ",
    turbofish: "f::<Vec<",
    "parameter uses": "fn f(a: u8, b: u8) {\n    let a = a + b;\n",
    "match arms": "match x { Some(a) if a > 0 => ",
    "closure bodies": "|a| |b| a + b, ",
    "unknown closures": "=> |a, ",
    patterns: "let (a, (b, ",
  });
});
