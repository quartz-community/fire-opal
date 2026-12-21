// Rich tokens for Arduino (src/rich/c.ts, C++'s refiner reading the C++ keywords Arduino's grammar
// leaves plain as keywords): the refinements, the cases they must leave alone, that they only add
// to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/arduino-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

const RICH_PIECES = [
  ...PIECES,
  "const int ",
  "static unsigned long ",
  "void blink(int pin) {",
  "File *f",
  "String(n)",
  "class Motor {",
  "struct Reading {",
  "Servo s;",
  "a * b;",
  "{",
  "}",
  "(",
  ")",
];

supersetSuite("arduino", RICH_PIECES, corpus("arduino"));

describe("Arduino refinements", () => {
  const a = (code: string) => refined("arduino", code);
  it("C++'s keywords Arduino leaves plain stay plain, and work as keywords", () => {
    expect(
      a("const int ledPin = 13; static unsigned long last = 0; volatile byte state = LOW;"),
    ).toEqual([]);
    expect(
      params(
        "arduino",
        "void blink(const uint8_t pin, unsigned int times) { digitalWrite(pin, times); }",
      ),
    ).toBe(
      "void blink(const uint8_t [pin], unsigned int [times]) { digitalWrite([pin], [times]); }",
    );
  });
  it("classes, structs, built-in types before a declarator", () => {
    expect(a("class Motor { public: Motor(int pin) : _pin(pin) {} private: int _pin; };")).toEqual([
      "pin:parameter",
      "pin:parameter",
      "_pin:property",
    ]);
    expect(a("struct Reading { float t; float h; };")).toEqual(["t:property", "h:property"]);
    expect(params("arduino", "void draw(File *f, uint16_t x) { f->read(); }")).toBe(
      "void draw(File *[f], uint16_t [x]) { [f]->read(); }",
    );
  });
  it("leaves alone: constructors' arguments, expressions", () => {
    expect(params("arduino", "void f(String s) { path = String(ROOT) + s; }")).toBe(
      "void f(String [s]) { path = String(ROOT) + [s]; }",
    );
    expect(a("x = a * b; y = (a) - b; Serial.begin(9600);")).toEqual(["begin:function"].slice(1));
  });
});

describe("Arduino rich tokens: linear time", () => {
  richGrowth("arduino", {
    "nested parentheses": "f((a, ",
    "parameter uses": "void f(const int a) { g(a); }\n",
    classes: "class A { public: int x; ",
  });
});
