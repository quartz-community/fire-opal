import { describe } from "vitest";
import { pug } from "../../src/languages/pug";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./pug-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "pug", grammar: pug, pieces: PIECES, files: corpus("pug"), cases: 10000 });

// Inputs where Prism's regexes are quadratic (each line's search scans to the end of the text for
// a `(` or `)`): ours finds the parentheses by lookup. A character outside Latin-1 makes the text
// two-byte, where a missed `indexOf` costs more than native memchr on one-byte text (which hides
// the quadratic scans up to about 256k characters).
describe("pug: linear growth", () => {
  growth("pug", {
    // a tag's attribute group without a `)`: every line's group scanned to the end
    "tags with an unclosed (": "a(あ\n",
    // `&attributes` without a `(`
    "tags with an & and no (": "a&あ\n",
    "script lines with an & and no (": "script&あ\n",
    "script lines with an unclosed (": "script(あ\n",
  });
});
