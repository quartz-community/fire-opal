// Rich tokens for PHP (src/rich/php.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/php-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: `::`, named arguments, `implements`. */
const RICH_PIECES = [
  ...PIECES,
  "Foo::",
  "Foo::bar(",
  "$x::",
  "parent::",
  "f(name: ",
  " implements ",
  " extends ",
  "Aa, ",
  "\\Bb\\Cc",
  "Foo ...$a",
  "Bar &$b",
  "(",
  ",",
  "{",
  "<?php ",
  " ?>",
  "é",
];

supersetSuite("php", RICH_PIECES, corpus("php"), 10000);

describe("PHP refinements", () => {
  const php = (code: string) => refined("php", code);
  it("classes before `::` (Prism's `scope` token, wrapped with its `::`)", () => {
    expect(php("<?php Foo::bar(); Config::KEY; Model::class; Ns\\Repo::$cache;")).toEqual([
      "Foo:::class-name",
      "Config:::class-name",
      "Model:::class-name",
      "Ns\\Repo:::class-name",
    ]);
  });
  it("named arguments", () => {
    expect(php("<?php str_pad($s, length: 10, pad_type: STR_PAD_LEFT);")).toEqual([
      "length:parameter",
      "pad_type:parameter",
    ]);
  });
  it("every interface after `implements`, and an interface's bases", () => {
    expect(php("<?php class Cache implements Countable, \\Ns\\Store, Iterator {}")).toEqual([
      "Ns:class-name",
      "Store:class-name",
      "Iterator:class-name",
    ]);
    expect(php("<?php interface Repo extends Reader, Writer {}")).toEqual(["Writer:class-name"]);
  });
  it("types before variadic and by-reference parameters", () => {
    expect(php("<?php function f(Provider ...$ps, Node &$n) {}")).toEqual([
      "Provider:class-name",
      "Node:class-name",
    ]);
  });
  it("PHP in markup", () => {
    expect(php("<p><?= Html::escape($t) ?></p>")).toEqual(["Html:::class-name"]);
  });
  it("leaves alone: self/parent/static, variables, namespaces, use, strings, comments", () => {
    expect(php("<?php self::X; parent::__construct(); static::$y; $obj::create();")).toEqual([]);
    expect(php("<?php namespace App\\Models;\nuse Foo\\Bar;")).toEqual([]);
    expect(php("<?php $s = 'Foo::bar(a: 1)'; // Foo::bar\n$t = [a, b];")).toEqual([]);
    expect(php("<?php $x = $a & $b; f($c, ...$rest);")).toEqual([]);
  });
});

describe("PHP rich tokens: linear time", () => {
  richGrowth("php", {
    scopes: "<?php Foo::bar(name: 1); ",
    "implements lists": "<?php class A implements B, ",
    "markup blocks": "<p><?= Foo::x ?></p>",
  });
});
