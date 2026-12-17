import { actionscript } from "../../src/languages/actionscript";
import { PIECES } from "./actionscript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "actionscript",
  grammar: actionscript,
  pieces: PIECES,
  files: corpus("actionscript"),
  cases: 10000,
});
