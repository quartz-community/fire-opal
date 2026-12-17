import { keyman } from "../../src/languages/keyman";
import { corpus } from "./corpus";
import { PIECES } from "./keyman-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "keyman",
  grammar: keyman,
  pieces: PIECES,
  files: corpus("keyman"),
  cases: 10000,
});
