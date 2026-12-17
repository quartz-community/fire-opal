import { describe } from "vitest";
import { powerquery } from "../../src/languages/powerquery";
import { growth } from "../growth-helper";
import { PIECES } from "./powerquery-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "powerquery",
  grammar: powerquery,
  pieces: PIECES,
  files: corpus("powerquery"),
  cases: 10000,
});

describe("Power Query: tokenizing time grows linearly", () => {
  growth("powerquery", {
    // `#` keywords without word keywords (and the other way round): one search for each kind
    // ran to the end of the text for every match of the other
    "#date(2020, 1, 1)": "#date(2020, 1, 1)",
    "=>#datetimezone": "=>#datetimezone",
    "x and #y ": "x and #y ",
  });
});
