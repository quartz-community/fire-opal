import { describe, expect, it } from "vitest";
import { php, phpTags } from "../../src/languages/php";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { PIECES } from "./php-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "php", grammar: php, pieces: PIECES, files: corpus("php"), cases: 10000 });

// prism-php.js's placeholder pattern (its before-tokenize hook), as `replace` runs it
const PHP_PATTERN =
  /<\?(?:[^"'/#]|\/(?![*/])|("|')(?:\\[\s\S]|(?!\1)[^\\])*\1|(?:\/\/|#(?!\[))(?:[^?\n\r]|\?(?!>))*(?=$|\?>|[\r\n])|#\[|\/\*(?:[^*]|\*(?!\/))*(?:\*\/|$))*?(?:\?>|$)/g;

function prismTags(code: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  code.replace(PHP_PATTERN, (m: string, _q: string, index: number) => {
    out.push([index, m.length]);
    return m;
  });
  return out;
}

function ourTags(code: string): Array<[number, number]> {
  const find = phpTags();
  const out: Array<[number, number]> = [];
  for (let from = 0; from <= code.length;) {
    const m = find(code, from);
    if (!m) break;
    out.push([m.index, m.length]);
    from = m.length ? m.index + m.length : m.index + 1;
  }
  return out;
}

// Long string bodies, comments, heredocs and attributes: the text index (texts of 256 characters
// or more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "x\n".repeat(40),
  '"' + "a".repeat(70),
  "'" + "a ".repeat(40),
  "`" + "a ".repeat(40),
  '"' + "a ".repeat(40) + '"',
  "'" + "\\'".repeat(40),
  '"' + '\\"'.repeat(40),
  "\\'".repeat(40),
  '\\"'.repeat(40),
  "\\`".repeat(40),
  "'a'".repeat(25),
  "<<<EOT\n" + "line\n".repeat(30),
  "<<<'EOT'\n" + "line\n".repeat(30),
  "<<<A\n" + "a\n".repeat(40) + "A;",
  "#[" + "a ".repeat(40),
  "#[" + "a]".repeat(40),
  "#[A(" + "'x', ".repeat(20) + ")]",
  "/*" + "c".repeat(80),
  "/**" + "\n * @param int $a".repeat(5),
  "<?php " + "$a = 1; ".repeat(12),
  "<?" + "'".repeat(3) + "x".repeat(70),
  '"' + "{$a}".repeat(20) + '"',
  '"' + "$".repeat(70) + '"',
  "1".repeat(70),
];

describe("PHP: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x9a);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, php, "php");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

describe("PHP: the placeholder pattern finds what prism-php.js's does", () => {
  it("on random input", () => {
    const random = rng(0x7f);
    for (let n = 0; n < 20000; n++) {
      const raw = randomText(random, PIECES, 24);
      const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
      expect({ text, tags: ourTags(text) }).toEqual({ text, tags: prismTags(text) });
    }
  });
  it("on long random input", () => {
    const random = rng(0x80);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      while (text.length < 300 + n) text += randomText(random, LONG_PIECES, 24);
      expect({ text, tags: ourTags(text) }).toEqual({ text, tags: prismTags(text) });
    }
  }, 300_000);
});

// Inputs where Prism's tokenizing grows quadratically, or ours did: ours has to stay linear
// (Prism's times in docs/languages/php.md, "Growth").
describe("PHP: tokenizing time grows linearly", () => {
  growth("php", {
    "qualified names after a pipe": "\\A|",
    "qualified names after new": "new A\\",
    // a run of `$` without a name: Prism's `\$+` tries every `$` of the run
    "dollar runs": "$$$",
    // heredoc starts without an end: each scanned the lines to the end
    "heredocs never closed": "<<<A\n#",
    "heredocs after strings": '"<<<A\n',
    "nowdocs never closed": "<<<'A'\n'",
    // attributes whose parts run to the end
    "attributes with comments": "#[/*",
    "attributes with strings": '#["]"]x',
    // placeholders: PHP blocks in strings and markup
    "blocks in strings": "'<?php '",
    "blocks between strings": '?>"<?',
    "blocks in attribute values": '<a b="<?=\'"?>',
  });
});

// Prism's rematch cascades (quadratic in Prism's algorithm itself, see docs/languages/php.md):
// the tokens have to be Prism's at every length.
describe("PHP: rematch cascades give Prism's tokens", () => {
  for (const unit of [
    "\"'",
    '`"',
    "\"'x",
    "/*\"'",
    "#[\"'",
    "\"$a'",
    "\"#[a]'",
    "A\\B |xor",
    // three quotes, interpolations, PHP blocks and heredoc starts between the quotes
    "`'\"",
    "\"{$'",
    "\"{$a'",
    "<?'\"",
    "\"<?php '",
    "<<<A\n\"'",
    "\"<<<A\n'",
    "'<<<A\n\"",
  ]) {
    it(`${JSON.stringify(unit)} repeated`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), php, "php");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
