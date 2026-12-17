import { mizar } from "../../src/languages/mizar";
import { PIECES } from "./mizar-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "mizar",
  grammar: mizar,
  pieces: PIECES,
  files: corpus("mizar"),
  cases: 10000,
});
