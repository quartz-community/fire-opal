// Rich tokens for GLSL (src/rich/c.ts, C's refiner with GLSL's types and qualifiers): the
// refinements, the cases they must leave alone, that they only add to Obsidian's tokens, and
// linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/glsl-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

const RICH_PIECES = [
  ...PIECES,
  "layout(location = 0) ",
  "uniform Block {",
  "} b;",
  "in vec3 p",
  "out float d",
  "vec3 f(",
  ") {",
  "vec3(1.0)",
  "p.xyz",
  "struct Light {",
  "a * b;",
  "{",
  "}",
  "(",
  ")",
];

supersetSuite("glsl", RICH_PIECES, corpus("glsl"));

describe("GLSL refinements", () => {
  const g = (code: string) => refined("glsl", code);
  it("parameters with qualifiers, their uses, swizzles", () => {
    expect(
      params(
        "glsl",
        "float sdf(in vec3 p, out float d, inout Ray r) { d = length(p.xyz); return r.t; }",
      ),
    ).toBe(
      "float sdf(in vec3 [p], out float [d], inout Ray [r]) { [d] = length([p].xyz); return [r].t; }",
    );
    expect(g("vec3 c = col.rgb * light.color;")).toEqual([
      "rgb:property-access",
      "color:property-access",
    ]);
  });
  it("interface blocks, structs, `layout(…)`", () => {
    expect(g("layout(std140, binding = 0) uniform Camera { mat4 view; vec3 eye; } cam;")).toEqual([
      "Camera:class-name",
      "view:property",
      "eye:property",
    ]);
    expect(g("out VS_OUT { vec2 uv; } vs;\nlayout(location = 0) out vec4 color;")).toEqual([
      "VS_OUT:class-name",
      "uv:property",
    ]);
    expect(g("struct Light { vec3 pos; float radius; };\nuniform Light lights[4];")).toEqual([
      "pos:property",
      "radius:property",
      "Light:class-name",
    ]);
  });
  it("leaves alone: constructors' arguments, locals, expressions", () => {
    expect(params("glsl", "vec2 rot(vec2 p) { return mat2(0.8, -0.6, 0.6, 0.8) * p; }")).toBe(
      "vec2 rot(vec2 [p]) { return mat2(0.8, -0.6, 0.6, 0.8) * [p]; }",
    );
    expect(g("vec3 c = vec3(0.0); x = a < b ? c : d; y = (a) * b; a * b;")).toEqual([]);
  });
});

describe("GLSL rich tokens: linear time", () => {
  richGrowth("glsl", {
    "nested parentheses": "vec3(vec3(",
    blocks: "uniform B { vec3 a; ",
    "parameter uses": "float f(in float a) { return a; }\n",
  });
});
