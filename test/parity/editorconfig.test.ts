import { editorconfig } from "../../src/languages/editorconfig";
import { corpus } from "./corpus";
import { PIECES } from "./editorconfig-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "editorconfig",
  grammar: editorconfig,
  pieces: PIECES,
  files: corpus("editorconfig"),
  cases: 10000,
});
