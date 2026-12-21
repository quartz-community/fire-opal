// Racket, labelled by tree-sitter-racket's s-expressions and Racket's special forms (the
// family's labeller: lisp.ts): Scheme's, and `for` clauses', `match` patterns' and keyword
// arguments' names.
import { oracle } from "./lisp";

export default oracle("Racket", "racket", "racket", {
  // (no call row: the heads Prism leaves plain are Scribble's `@f{…}` and `{…}` lists, which
  // the rich tokens leave alone)
  "parameter decl": 0.99,
  "parameter use": 0.99,
  "global name": 0.99,
  "local decl": 0.98,
  pattern: 0.98,
  data: 0.99,
  opaque: 0.99,
  other: 0.99,
});
