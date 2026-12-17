import { nand2tetrisHdl } from "../../src/languages/nand2tetris-hdl";
import { PIECES } from "./nand2tetris-hdl-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "nand2tetris-hdl",
  grammar: nand2tetrisHdl,
  pieces: PIECES,
  files: corpus("nand2tetris-hdl"),
  cases: 10000,
});
