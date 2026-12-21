// Rich tokens for Ruby (src/rich/ruby.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/ruby-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: headers, blocks, lambdas, calls, constants. */
const RICH_PIECES = [
  ...PIECES,
  "def m(",
  "def m ",
  "def m?(",
  "def m=(",
  "def ==(",
  "def self.m ",
  "def [](",
  "def []=(",
  "def x.=~ ",
  "def m a,\n",
  "a, ",
  "b = 1",
  "*r",
  "**o",
  "&blk",
  "k:",
  " do |",
  "{ |",
  "|",
  "||",
  "; ",
  "->(",
  "-> x ",
  "Foo::Bar",
  "::",
  "obj.m",
  "&.",
  ".x",
  "0..n",
  "puts ",
  "x ",
  " ? ",
  " : ",
  ":sym",
  "alias ",
  "while ",
  " do",
  '"#{a.b}"',
  "(",
  ")",
  "{",
  "}",
  "[",
  "]",
  ",",
  "=",
  "\n",
  "é",
  // scopes: what an `end` closes, gates, blocks, endless methods, interpolations
  "def f(x)\n  ",
  "def f(x) = ",
  "end",
  "\nend\n",
  " if ",
  "if ",
  "unless ",
  "until ",
  "while x do\n",
  "case ",
  "begin\n",
  "class A\n",
  "module M\n",
  "class << self\n",
  " do |x; y| ",
  "->(x) do ",
  "x.end",
  "self.class",
  "for i in a do\n",
  "x -1",
  " x ",
  "x y",
  '"#{x}"',
  "return if ",
  "end while ",
  // methods after numbers, commands' blocks and arguments
  "256.times",
  "$1.to_i",
  "1.end",
  "lambda do",
  " ||= ",
  "@xs << ",
  " << ",
  "<<-EOS, ",
  "<<~X",
  "$",
  "$!",
  "f path do",
  "{ _1 ",
  "_2",
  '"#{_1}"',
];

supersetSuite("ruby", RICH_PIECES, corpus("ruby"), 10000);

describe("Ruby refinements", () => {
  const rb = (code: string) => refined("ruby", code);
  it("method parameters: positional, defaults, splats, keywords, blocks, bare", () => {
    expect(rb("def m(a, b = 1, *r, k:, j: 2, **o, &blk)\nend")).toEqual([
      "a:parameter",
      "b:parameter",
      "r:parameter",
      "o:parameter",
      "blk:parameter",
    ]);
    expect(rb("def initialize store, opts = {}\n  store\nend")).toEqual([
      "store:parameter",
      "opts:parameter",
      "store:parameter",
    ]);
    expect(rb("def empty?(list) = list.size.zero?\ndef name=(v)\nend\ndef ==(other)\nend")).toEqual(
      [
        "list:parameter",
        "list:parameter",
        "size:property-access",
        "zero:property-access",
        "v:parameter",
        "other:parameter",
      ],
    );
  });
  it("operator methods' parameters: index operators, singleton operators, bare lists going on", () => {
    expect(rb("def [](key)\nend\ndef []=(*args, value)\nend\ndef self.[](k)\nend")).toEqual([
      "key:parameter",
      "args:parameter",
      "value:parameter",
      "k:parameter",
    ]);
    expect(rb("def pattern.=~ _; true end\ndef o.== other\nend")).toEqual([
      "_:parameter",
      "other:parameter",
    ]);
    expect(rb("def object a, b,\n           c\n  x\nend")).toEqual([
      "a:parameter",
      "b:parameter",
      "c:parameter",
    ]);
    // (an index, an index assignment: no method's)
    expect(rb("x = a[](1)\nb[] = c\nd [1]")).toEqual([]);
  });
  it("block and lambda parameters", () => {
    expect(rb("xs.each_with_index { |(a, b), i; t| a }\nys.map do |y| y end")).toEqual([
      "each_with_index:property-access",
      "a:parameter",
      "b:parameter",
      "i:parameter",
      "t:parameter",
      "a:parameter",
      "map:property-access",
      "y:parameter",
      "y:parameter",
    ]);
    expect(rb("f = ->(x, y = 2) { x }\ng = -> z { z }")).toEqual([
      "x:parameter",
      "y:parameter",
      "x:parameter",
      "z:parameter",
      "z:parameter",
    ]);
  });
  it("constants, scopes and base classes", () => {
    expect(rb("class Repo < ActiveRecord::Base\n  include Comparable\nend")).toEqual([
      "ActiveRecord:class-name",
      "Base:class-name",
      "Comparable:class-name",
    ]);
    expect(rb("rescue IOError, Net::ReadTimeout => e\n  Foo::bar(1)")).toEqual([
      "IOError:class-name",
      "Net:class-name",
      "ReadTimeout:class-name",
      "Foo:class-name",
      "bar:function",
    ]);
  });
  it("method calls: receivers, parentheses, commands, predicates, blocks", () => {
    expect(rb("user&.profile.update(name: n)")).toEqual([
      "profile:property-access",
      "update:function",
    ]);
    expect(rb('attr_reader :name, :age\nputs "hi"\nvalidate! if valid?')).toEqual([
      "attr_reader:function",
      "puts:function",
      "validate:function",
      "valid:function",
    ]);
    expect(rb("loop do\n  sleep 1\nend\nitems = select { |x| x }")).toEqual([
      "loop:function",
      "sleep:function",
      "select:function",
      "x:parameter",
      "x:parameter",
    ]);
    expect(rb('s = "#{user.name}!"')).toEqual(["name:property-access"]);
  });
  it("leaves alone: locals, ternaries, ranges, loops' do, alias, f x do, strings, comments", () => {
    expect(rb("x = y\nz = a ? b :c\nr = (0..n)")).toEqual([]);
    expect(rb("while running do\n  tick\nend\nfor i in list do end")).toEqual([]);
    expect(rb("alias old new_name\nalias_method :a, :b")).toEqual(["alias_method:function"]);
    expect(rb("Dir.chdir path do\nend")).toEqual(["chdir:property-access"]);
    expect(rb("# obj.m(x)\ns = 'Foo::Bar.baz x'\nh = { key: value }")).toEqual([]);
  });
  it("parameters' uses: methods, blocks, lambdas, defaults, interpolations", () => {
    const p = (code: string) => params("ruby", code);
    expect(p('def m(a, b = a, k: 1)\n  x = a + b if k\n  puts "#{a} #{z}"\nend\na + k')).toBe(
      'def m([a], [b] = [a], k: 1)\n  x = [a] + [b] if [k]\n  puts "#{[a]} #{z}"\nend\na + k',
    );
    // a block sees the method's parameters; its own hide them (block-locals as variables)
    expect(p("def m(a, b)\n  [1].each { |a; b| a + b }\n  a + b\nend")).toBe(
      "def m([a], [b])\n  [1].each { |[a]; [b]| [a] + b }\n  [a] + [b]\nend",
    );
    expect(p("xs.map do |x|\n  x * 2\nend\nx")).toBe("xs.map do |[x]|\n  [x] * 2\nend\nx");
    expect(p("f = ->(x, y) { x + y }\ng = -> z do z end\nx + z")).toBe(
      "f = ->([x], [y]) { [x] + [y] }\ng = -> [z] do [z] end\nx + z",
    );
    // (an assignment to a parameter is the parameter; `x = 1` declares nothing that hides it)
    expect(p("def m(x)\n  x = x + 1\n  [x].map { x }\nend")).toBe(
      "def m([x])\n  [x] = [x] + 1\n  [[x]].map { [x] }\nend",
    );
  });
  it("parameters' uses: `def`, `class` and `module` see no names around them", () => {
    const p = (code: string) => params("ruby", code);
    expect(p("def f(x)\n  class B\n    x\n  end\n  x\nend")).toBe(
      "def f([x])\n  class B\n    x\n  end\n  [x]\nend",
    );
    expect(p("def f(x)\n  def g\n    x\n  end\nend")).toBe(
      "def f([x])\n  def g\n    x\n  end\nend",
    );
    expect(p("[1].each do |x|\n  module M\n    x\n  end\nend")).toBe(
      "[1].each do |[x]|\n  module M\n    x\n  end\nend",
    );
  });
  it("parameters' uses: the `end` each construct takes (modifiers, loops' `do`, endless methods)", () => {
    const p = (code: string) => params("ruby", code);
    expect(
      p(
        "class A\n  def f(x)\n    y = 1 if x\n    return unless x\n    x += 1 while x < 3\n  end\n  x\nend",
      ),
    ).toBe(
      "class A\n  def f([x])\n    y = 1 if [x]\n    return unless [x]\n    [x] += 1 while [x] < 3\n  end\n  x\nend",
    );
    expect(p("def f(x)\n  while x do\n    x\n  end\n  for i in x do end\n  x\nend\nx")).toBe(
      "def f([x])\n  while [x] do\n    [x]\n  end\n  for i in [x] do end\n  [x]\nend\nx",
    );
    expect(p("def f(x)\n  begin\n    x\n  end while x\n  x\nend\nx")).toBe(
      "def f([x])\n  begin\n    [x]\n  end while [x]\n  [x]\nend\nx",
    );
    expect(p("def f(x) = x + 1\nx\ndef g(y) =\n  y\ny")).toBe(
      "def f([x]) = [x] + 1\nx\ndef g([y]) =\n  [y]\ny",
    );
    expect(p("def f(r)\n  r.end\n  self.class.name\n  r\nend\nr")).toBe(
      "def f([r])\n  [r].end\n  self.class.name\n  [r]\nend\nr",
    );
    expect(p("def f(x)\n  y = if x then 1 else 2 end\n  x\nend\nx")).toBe(
      "def f([x])\n  y = if [x] then 1 else 2 end\n  [x]\nend\nx",
    );
  });
  it("parameters' uses: a local is a variable, not a call (but `x(1)`, `x y`, `x { }`)", () => {
    const p = (code: string) => params("ruby", code);
    expect(p("def f(x, y)\n  x -1\n  x *y\n  x [1]\n  c ? x :y\nend")).toBe(
      "def f([x], [y])\n  [x] -1\n  [x] *[y]\n  [x] [1]\n  c ? [x] :y\nend",
    );
    expect(rb("def f(x, y)\n  x(1)\n  x (1)\n  x y\n  x { 1 }\n  x do end\n  x?\nend")).toEqual([
      "x:parameter",
      "y:parameter",
      "x:function",
      "x:function",
      "x:function",
      "y:parameter",
      "x:function",
      "x:function",
      "x:function",
    ]);
  });
  it("methods after a number Prism ended with its dot: `256.times`, `$1.to_i`", () => {
    expect(rb("256.times do |i| end\nn = $1.to_i + 1.upto(3)")).toEqual([
      "times:property-access",
      "i:parameter",
      "to_i:property-access",
      "upto:function",
    ]);
    // (a range: `0..n`'s `n` is no method; `1.end` is a method's name, not the method's end)
    expect(params("ruby", "r = (0..n)\ndef f(x)\n  1.end\n  x\nend")).toBe(
      "r = (0..n)\ndef f([x])\n  1.end\n  [x]\nend",
    );
  });
  it("commands: `do` after an assignment or `<<`, global variables, heredocs Prism misses", () => {
    expect(rb("@a ||= lambda do |t| t end\n@filters << lambda do end")).toEqual([
      "lambda:function",
      "t:parameter",
      "t:parameter",
      "lambda:function",
    ]);
    expect(rb("check_cookie $1\nputs $!\nclass_eval <<-RUBY, __FILE__\nRUBY")).toEqual([
      "check_cookie:function",
      "puts:function",
      "class_eval:function",
    ]);
    // (a command before: the block is its; a comparison; `buf <<FOO` may append to a local)
    expect(rb("x = a == lambda do end\nputs a, lambda do end\nbuf <<FOO")).toEqual([
      "puts:function",
    ]);
  });
  it("parameters' uses: a command's argument before its `do`; locals before `<<-`, `$`", () => {
    const p = (code: string) => params("ruby", code);
    expect(p("def f(path, x)\n  Dir.chdir path do end\n  foo x do end\n  x do end\nend")).toBe(
      "def f([path], [x])\n  Dir.chdir [path] do end\n  foo [x] do end\n  x do end\nend",
    );
    // (`x <<-Y` shifts the local; after a `,` the `do` may be `x`'s, in parentheses)
    expect(p("def f(x)\n  x <<-Y\n  g(a, x do end)\nend")).toBe(
      "def f([x])\n  [x] <<-Y\n  g(a, x do end)\nend",
    );
  });
  it("numbered parameters in blocks, and in their interpolations", () => {
    const p = (code: string) => params("ruby", code);
    expect(p('xs.map { _1 * 2 }\nh.each do\n  puts "#{_1}: #{_2}"\nend')).toBe(
      'xs.map { [_1] * 2 }\nh.each do\n  puts "#{[_1]}: #{[_2]}"\nend',
    );
    // (not outside a block, after `.`, called, or `_10`)
    expect(p('_1\n"#{_1}"\nxs.each { o._1; _1(2); _10 }')).toBe(
      '_1\n"#{_1}"\nxs.each { o._1; _1(2); _10 }',
    );
  });
  it("leaves alone: names Prism split (its \\w is ASCII-only)", () => {
    expect(rb("éif(x)")).toEqual([]);
  });
});

describe("Ruby rich tokens: linear time", () => {
  richGrowth("ruby", {
    "nested blocks": "a { |x| b { |y| ",
    "unclosed brackets": "f(",
    parameters: "def m(a, b = 1, *r)\nend\n",
    "bare parameters": "def m a, ",
    "bare parameter lines": "def m a,\n",
    "index operators": "def [](a, ",
    "block parameters": "do |a, ",
    lambdas: "->(x) { ",
    commands: "puts x ",
    chains: "a.b&.c::D",
    "parameter uses": "def m(a, b)\n  a + b\nend\n",
    "unclosed methods": "def m(a)\n  a ",
    "unclosed blocks": "x.each do |a; b| a ",
    "ends without a construct": "{ end ",
    modifiers: "a if b\n",
    "endless methods": "def f(a) = a\n",
    interpolations: 'def f(a)\n "#{a}" ',
    "commands' blocks": "@a ||= lambda do |x| f x do\n",
    "heredoc arguments": "f <<-X, 1.times $1\n",
  });
});
