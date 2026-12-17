import { gedcom } from "../../src/languages/gedcom";
import { corpus } from "./corpus";
import { PIECES } from "./gedcom-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "gedcom",
  grammar: gedcom,
  pieces: PIECES,
  files: corpus("gedcom"),
  cases: 10000,
});
