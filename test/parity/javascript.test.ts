import { javascript, jsdoc } from "../../src/languages/javascript";
import { files, PIECES } from "./javascript-pieces";
import { hasToken, paritySuite } from "./suite";

paritySuite({
  prism: "javascript",
  grammar: javascript,
  also: [["jsdoc", jsdoc]],
  pieces: PIECES,
  // without the tags: inputs with a tagged template are skipped
  languagePieces: PIECES.slice(0, PIECES.indexOf("css`a{}`")),
  files,
  // tagged templates (css`…`, html`…`, …) are highlighted with the embedded language by a hook:
  // left out until those languages are here
  skip: (tokens) => hasToken(tokens, "embedded-code"),
  cases: 10000,
});
