// Scheme, labelled by tree-sitter-scheme's s-expressions and Scheme's special forms (the family's
// labeller: lisp.ts): `define`'s and `lambda`'s parameters and their uses, the locals of `let`,
// `do` and internal `define`s that hide them.
import { oracle } from "./lisp";

export default oracle("Scheme", "scheme", "scheme", {
  "parameter decl": 0.98,
  "parameter use": 0.99,
  "global name": 0.99,
  "local decl": 0.98,
  data: 0.99,
  opaque: 0.99,
  other: 0.99,
});
