import { describe, expect, it } from "vitest";
import { enterTokenize, leaveTokenize } from "../../src/core/textindex";
import { avroIdl } from "../../src/languages/avro-idl";
import { growth } from "../growth-helper";
import { PIECES } from "./avro-idl-pieces";
import { corpus } from "./corpus";
import { compareLanguage, randomText, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "avro-idl",
  grammar: avroIdl,
  pieces: PIECES,
  files: corpus("avro-idl"),
  cases: 10000,
});

// Comments in a long text searched often are answered by a table (built after 64 searches in
// one tokenize): the suite's inputs rarely search that often, so the table is tested here, its
// matcher against the regex from every position and the tokens on comment cascades.
const COMMENT_PIECES = [
  "/*",
  "*/",
  "/*/",
  "*/*",
  "//",
  "///",
  "/",
  "*",
  '"',
  "`",
  "x",
  " ",
  "\n",
  "\r",
  " ",
  '"/*/*',
  "/*`/*",
  "/*//`",
];

describe("avro-idl: comments by table", () => {
  const comment = avroIdl.comment as { match: (t: string, f: number) => unknown };
  const regex = /\/\/.*|\/\*[\s\S]*?\*\//g;

  it("matcher equals the regex from every position", () => {
    const random = rng(2509);
    for (let n = 0; n < 200; n++) {
      let text = "";
      while (text.length < 300 + n * 5) text += randomText(random, COMMENT_PIECES, 32);
      enterTokenize();
      try {
        // the first searches go by searching, the later ones by the table
        for (let from = 0; from <= text.length; from++) {
          regex.lastIndex = from;
          const m = regex.exec(text);
          const expected = m ? { index: m.index, length: m[0].length } : null;
          const mine = comment.match(text, from);
          if (JSON.stringify(mine) !== JSON.stringify(expected))
            expect({ text, from, match: mine }).toEqual({ text, from, match: expected });
        }
      } finally {
        leaveTokenize();
      }
    }
  });

  it("tokens are Obsidian's on comment cascades", () => {
    const random = rng(2510);
    for (let n = 0; n < 60; n++) {
      let text = "";
      while (text.length < 400 + n * 20) text += randomText(random, COMMENT_PIECES, 32);
      const r = compareLanguage(text, avroIdl, "avro-idl");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
    for (const unit of ['"/*/*', "/*`/*", "/*//`", '/*/*"', "`/*/*", "/*/"])
      for (const tail of ["", "*/", "\n", '"', "`"]) {
        const text = unit.repeat(150) + tail;
        const r = compareLanguage(text, avroIdl, "avro-idl");
        if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
  });
});

describe("avro-idl: linear where Prism's rematches are quadratic", () => {
  growth("avro-idl", {
    // strings and backtick identifiers swallow the comments that start inside them, and the
    // comments are searched again after every match (one unclosed `/*`: only `//` is left)
    "strings opening a comment": '"/*',
    "comments opening a string": '/*"',
    "identifiers opening a comment": "`/*",
    "comments opening an identifier": "/*`",
    // a string per pair of quotes, each identifier between them unclosed at the next quote
    "strings and lone backticks": '"`',
    "backticks before strings": '`""',
  });
});
