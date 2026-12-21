// Rich tokens for HLSL (src/rich/c.ts, C's refiner with HLSL's types, semantics and templates):
// the refinements, the cases they must leave alone, that they only add to Obsidian's tokens, and
// linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/hlsl-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

const RICH_PIECES = [
  ...PIECES,
  "cbuffer CB : register(b0) {",
  "float4 pos : SV_Position;",
  ") : SV_Target {",
  "uint id : SV_VertexID",
  "[numthreads(8, 8, 1)]",
  "InputPatch<VSOut, 3> ip",
  "Texture2D<float4> t : register(t0);",
  "float4(1, 0, 0, 1)",
  "struct VSOut {",
  "i.uv",
  "{",
  "}",
  "(",
  ")",
  ":",
];

supersetSuite("hlsl", RICH_PIECES, corpus("hlsl"));

describe("HLSL refinements", () => {
  const h = (code: string) => refined("hlsl", code);
  it("structs with semantics, entry points, parameters' uses", () => {
    expect(h("struct VSOut { float4 pos : SV_Position; float2 uv : TEXCOORD0; };")).toEqual([
      "pos:property",
      "uv:property",
    ]);
    expect(
      params(
        "hlsl",
        "float4 PS(VSOut i, uint id : SV_PrimitiveID) : SV_Target { return tex.Sample(s, i.uv) * id; }",
      ),
    ).toBe(
      "float4 PS(VSOut [i], uint [id] : SV_PrimitiveID) : SV_Target { return tex.Sample(s, [i].uv) * [id]; }",
    );
    expect(
      h("[numthreads(8, 8, 1)]\nvoid CS(uint3 tid : SV_DispatchThreadID) { buf[tid.x] = 0; }"),
    ).toEqual(["tid:parameter", "tid:parameter", "x:property-access"]);
  });
  it("`cbuffer`, templates", () => {
    expect(h("cbuffer PerFrame : register(b0) { float4x4 viewProj; float time; };")).toEqual([
      "PerFrame:class-name",
    ]);
    expect(h("RWStructuredBuffer<Particle> buf;\nvoid H(InputPatch<VSOut, 3> ip) {}")).toEqual([
      "Particle:class-name",
      "VSOut:class-name",
      "ip:parameter",
    ]);
  });
  it("leaves alone: semantics, registers, constructors' arguments, expressions", () => {
    expect(h("Texture2D<float4> albedo : register(t0); SamplerState samp : register(s0);")).toEqual(
      [],
    );
    expect(params("hlsl", "float f(float a) { return float(a) + a; }")).toBe(
      "float f(float [a]) { return float([a]) + [a]; }",
    );
    expect(h("x = a ? b : c; [unroll] for (int k = 0; k < 4; k++) { s += k; } a * b;")).toEqual([]);
  });
});

describe("HLSL rich tokens: linear time", () => {
  richGrowth("hlsl", {
    "nested parentheses": "float4(float4(",
    semantics: "float4 f(float4 p : POSITION, ",
    attributes: "[numthreads(1, 1, 1)] ",
    "parameter uses": "float f(float a) : SV_Target { return a; }\n",
  });
});
