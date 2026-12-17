import { goModule } from "../../src/languages/go-module";
import { PIECES } from "./go-module-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "go-module",
  grammar: goModule,
  pieces: PIECES,
  files: corpus("go-module"),
  cases: 10000,
});
