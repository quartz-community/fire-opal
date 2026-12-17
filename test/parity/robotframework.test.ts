import { robotframework } from "../../src/languages/robotframework";
import { PIECES } from "./robotframework-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "robotframework",
  grammar: robotframework,
  pieces: PIECES,
  files: corpus("robotframework"),
  cases: 10000,
});
