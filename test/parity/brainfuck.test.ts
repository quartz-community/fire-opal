import { brainfuck } from "../../src/languages/brainfuck";
import { corpus } from "./corpus";
import { PIECES } from "./brainfuck-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "brainfuck",
  grammar: brainfuck,
  pieces: PIECES,
  files: corpus("brainfuck"),
  cases: 10000,
});
