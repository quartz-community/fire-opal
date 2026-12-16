import { describe } from "vitest";
import { properties } from "../../src/languages/properties";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./properties-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "properties",
  grammar: properties,
  pieces: PIECES,
  files: corpus("properties"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 16k characters: ~16x, docs/languages/properties.md): a key
// continued over escaped line breaks has a line start after each, and from every one of them
// `value`'s and `key`'s regexes run the key to its end (the end of the text) and fail. Ours goes
// on after a failed key's end (every line start inside it fails alike), so it has to stay linear.
describe("properties: linear where Prism is quadratic", () => {
  growth("properties", {
    "key continued with \\ and \\n": "a\\\n",
    "key continued with \\ and \\r\\n": "a\\\r\n",
    "key continued with \\ and U+2028": "a\\ ",
    "escaped line breaks alone": "\\\n",
  });
});
