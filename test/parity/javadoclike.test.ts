import { javadoclike } from "../../src/languages/javadoclike";
import { PIECES } from "./javadoclike-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "javadoclike",
  grammar: javadoclike,
  pieces: PIECES,
  files: corpus("javadoclike"),
  cases: 10000,
});
