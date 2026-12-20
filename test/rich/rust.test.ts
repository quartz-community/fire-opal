// Rich tokens for Rust (src/rich/rust.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/rust-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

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
  "éif",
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
    expect(rs('use std::mem::swap as sw;\nlet f = a::b::c;\nprintln!("{}", x);')).toEqual([]);
    expect(rs('let s = "a.b: c"; // x.y: z\n/* p: q */')).toEqual([]);
  });
  it("leaves alone: names Prism split (its \\w is ASCII-only), names after digits", () => {
    expect(rs("éif(x)")).toEqual([]);
    expect(rs("m!(2b (x))")).toEqual([]);
  });
  it("a method named union", () => {
    expect(rs("fn f() { h.union(&mut h2); }\nunion U { a: i32 }")).toEqual(["a:property"]);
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
  });
});
