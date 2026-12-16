import { typescript } from "../../src/languages/typescript";
import { files, PIECES } from "./typescript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "typescript",
  grammar: typescript,
  pieces: PIECES,
  files: [...files, ...corpus("typescript")],
  cases: 10000,
});
