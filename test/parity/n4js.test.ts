import { describe } from "vitest";
import { n4js } from "../../src/languages/n4js";
import { growth } from "../growth-helper";
import { PIECES } from "./n4js-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "n4js",
  grammar: n4js,
  pieces: PIECES,
  files: corpus("n4js"),
  cases: 10000,
});

// Prism is quadratic on these (16k characters: `declare` 1.9 s, `'/*'` 0.3 s, `@a"//"` 0.2 s)
describe("N4JS: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("n4js", {
    "a keyword repeated as one word": "declare",
    "strings holding a comment opener": "'/*'",
    "templates holding a comment opener": "`/*",
    "annotations before strings holding a line comment": '@a"//"',
  });
});
