// Rich tokens for Ruby (src/rich/ruby.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/ruby-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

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
    ]);
    expect(rb("def empty?(list) = list.size.zero?\ndef name=(v)\nend\ndef ==(other)\nend")).toEqual(
      [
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
      "map:property-access",
      "y:parameter",
    ]);
    expect(rb("f = ->(x, y = 2) { x }\ng = -> z { z }")).toEqual([
      "x:parameter",
      "y:parameter",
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
  });
});
