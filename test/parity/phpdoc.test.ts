import { phpdoc } from "../../src/languages/phpdoc";
import { PIECES } from "./phpdoc-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "phpdoc",
  grammar: phpdoc,
  pieces: PIECES,
  files: corpus("phpdoc"),
  cases: 10000,
});
