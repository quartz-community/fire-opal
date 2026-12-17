import { describe, expect, it } from "vitest";
import { arduino } from "../../src/languages/arduino";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./arduino-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "arduino",
  grammar: arduino,
  pieces: PIECES,
  files: corpus("arduino"),
  cases: 10000,
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than 64
// steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "Serial ".repeat(20),
  '"' + "a".repeat(70),
  "'" + "\\'".repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c\\\n".repeat(80),
  "\n#define X " + "HIGH\\\n".repeat(40),
  'R"(' + "r".repeat(80),
  "class A : " + "b ".repeat(80),
  "f<" + "String, ".repeat(20),
];

describe("Arduino: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xa4d1);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, arduino, "arduino");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear: C++'s (unclosed
// raw strings by lookup, base clauses memoized), through Arduino's grammar objects
// (docs/languages/arduino.md, "Growth").
describe("Arduino: tokenizing time grows linearly", () => {
  growth("arduino", {
    "unclosed raw strings": 'R"(',
    "base clauses without an end": "class a : ",
    "base clauses with Arduino words": "class A : Serial, HIGH ",
    "strings holding a line comment, then a constant": '"//"; HIGH',
    "generic functions never closed": "f<String, ",
  });
});

// Prism's own rematch cascades (C's char/string family and chars against C++'s greedy numbers,
// docs/languages/cpp.md), with Arduino words around them: quadratic in both, so only the tokens
// are checked.
const CASCADES = [
  "Serial'\"",
  "Serial.println(\"a'",
  "#define F HIGH'\"'",
  "1E'5",
  '"it\'s"',
  "'R\"--(",
  ".'5f<String>(42",
];

describe("Arduino: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), arduino, "arduino");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
