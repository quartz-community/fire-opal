import { describe } from "vitest";
import { javadoc } from "../../src/languages/javadoc";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./javadoc-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "javadoc",
  grammar: javadoc,
  pieces: PIECES,
  files: corpus("javadoc"),
  cases: 10000,
});

// Prism is quadratic on these (docs/languages/javadoc.md, "Growth"): ours has to stay linear.
describe("JavaDoc: tokenizing time grows linearly", () => {
  growth("javadoc", {
    "unclosed <pre> sections": "<pre>x",
    "unclosed <code> sections": "<code>x ",
    "unclosed tags": "<a ",
    "unclosed tags with an attribute": "<a x=",
    "unclosed attribute values": '<a href="',
    "type parameters without their >": "@param <T",
    "unclosed <tt> sections around {@code": "<tt>{@code ",
  });
});
