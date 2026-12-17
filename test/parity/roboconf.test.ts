import { roboconf } from "../../src/languages/roboconf";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./roboconf-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "roboconf",
  grammar: roboconf,
  pieces: PIECES,
  files: corpus("roboconf"),
  cases: 10000,
});

// One run of name characters without `{` or `:` after it: Prism's regexes retry the run from
// each of its starts (quadratic: `a` repeated to 64k characters takes Prism 16 s); ours tries a
// run once.
growth("roboconf", {
  "component and property: a run of name characters": "a",
  "component and property: hyphens": "a-",
  "property: dots": "a.",
});
