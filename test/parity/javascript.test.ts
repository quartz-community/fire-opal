import { javascript, jsdoc } from "../../src/languages/javascript";
import { files, PIECES } from "./javascript-pieces";
import { hasToken, paritySuite } from "./suite";

paritySuite({
  prism: "javascript",
  grammar: javascript,
  also: [["jsdoc", jsdoc]],
  pieces: PIECES,
  // without the tags: inputs with a tagged template are skipped
  // tagged templates in languages that aren't here yet (GraphQL, SQL) are left out
  languagePieces: PIECES.filter((p) => !/\b(?:gql|graphql|sql)\b/.test(p)),
  files,
  // tagged templates in a language that isn't here yet (gql`…`, sql`…`) keep their
  // embedded-code token (Obsidian highlights them): left out until those languages are here
  skip: (tokens) => hasToken(tokens, "embedded-code"),
  cases: 10000,
});
