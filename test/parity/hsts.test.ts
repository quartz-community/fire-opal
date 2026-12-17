import { hsts } from "../../src/languages/hsts";
import { corpus } from "./corpus";
import { PIECES } from "./hsts-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "hsts",
  grammar: hsts,
  pieces: PIECES,
  files: corpus("hsts"),
  cases: 10000,
});
