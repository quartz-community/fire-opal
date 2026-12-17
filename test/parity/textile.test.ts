import { describe } from "vitest";
import { textile } from "../../src/languages/textile";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./textile-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "textile",
  grammar: textile,
  pieces: PIECES,
  files: corpus("textile"),
  cases: 10000,
});

// Prism is quadratic on all of these (its regexes scan to the end of the line or the text from
// every opener); ours memoizes or looks the scans up (docs/languages/textile.md has the timings).
describe("textile: tokenizing time grows linearly", () => {
  growth("textile", {
    // inline openers without a close on one long line: each scans to the line's end
    "unclosed inline openers": "_b ",
    "deleted openers followed by a letter": "-a ",
    "closes followed by a letter": "*a*b ",
    // a fragment ends after every inline match: the scans are memoized on the whole text
    "inline matches between unclosed openers": "*a* _b ",
    // modifiers whose `[…]` never closes
    "inline openers before an unclosed [": "*[",
    "link openers before an unclosed [": '"[',
    // an image whose title `(` never closes
    "image titles without )": "!a(",
    // link references without `]`, acronyms without `)`
    "link references without ]": "\n[a",
    "acronyms without )": "AB(",
    // tags whose attributes run to the end of the text (an attribute name takes `<`)
    "tags without >": "<a b",
    "tags without > and comments": "<a b <!--",
    "unclosed attribute values in <style>": '<style><a b="',
    "unclosed attribute values in CDATA": "<![CDATA[<a b='",
    "unclosed attribute values in a doctype": '<!DOCTYPE <a b="',
    "unclosed attribute values in a prolog": '<?<a b="',
  });
});
