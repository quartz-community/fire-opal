import { javascript, jsdoc } from "../../src/languages/javascript";
import { files, PIECES } from "./javascript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "javascript",
  grammar: javascript,
  also: [["jsdoc", jsdoc]],
  pieces: PIECES,
  files: [...files, ...corpus("javascript")],
  cases: 10000,
});
