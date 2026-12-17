import { describe } from "vitest";
import { xquery } from "../../src/languages/xquery";
import { growth } from "../growth-helper";
import { PIECES } from "./xquery-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "xquery",
  grammar: xquery,
  pieces: PIECES,
  files: corpus("xquery"),
  cases: 10000,
});

describe("xquery: tokenizing time grows linearly", () => {
  // docs/languages/xquery.md, "Growth": the input the growth search reported (linear when
  // measured again) and the rematch cascades probed by hand where Prism is quadratic
  growth("xquery", {
    "unclosed tags with expressions after keywords": 'empty least<a b="{$x}">',
    "strings and unclosed tags": '"<a ',
    "unclosed tags with a quote in the attributes": '<a "',
    "extensions without #)": "(#",
    "prologs without ?> and strings": '<?"',
    "strings and comments without :)": '"(:',
    "quotes inside braces in attribute values": '<a b="{"}',
    "doctypes without > and strings": '<!DOCTYPE "',
  });
});
