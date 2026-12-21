// Rich tokens for OpenCL C (src/rich/c.ts, C's refiner with OpenCL's types and address spaces):
// the refinements, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/opencl-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

const RICH_PIECES = [
  ...PIECES,
  "__kernel void f(",
  "__global float *a, ",
  "const uint n",
  ") {",
  "float4 v = ",
  "v.xyz",
  "{",
  "}",
  "(",
  ")",
];

supersetSuite("opencl", RICH_PIECES, corpus("opencl"));

describe("OpenCL refinements", () => {
  it("kernels: address spaces, vector types, built-in types", () => {
    expect(
      params(
        "opencl",
        "__kernel void add(__global const float4 *a, __local float *t, const uint n, image2d_t img) { t[0] = a[n].x; read(img); }",
      ),
    ).toBe(
      "__kernel void add(__global const float4 *[a], __local float *[t], const uint [n], image2d_t [img]) { [t][0] = [a][[n]].x; read([img]); }",
    );
    expect(refined("opencl", "typedef struct { float4 pos; } P;\nP p = q[0]; v.xyz;")).toEqual([
      "pos:property",
      "P:class-name",
      "P:class-name",
      "xyz:property-access",
    ]);
  });
});

describe("OpenCL rich tokens: linear time", () => {
  richGrowth("opencl", {
    "parameter uses": "__kernel void f(__global int *a) { a[0]; }\n",
  });
});
