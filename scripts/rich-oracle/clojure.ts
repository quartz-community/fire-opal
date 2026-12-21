// Clojure, labelled by tree-sitter-clojure's s-expressions and Clojure's special forms (the
// family's labeller: lisp.ts): calls, `defn`'s names and parameters (destructuring too) and their
// uses, binding vectors' locals, `^Hint`s and capitalised class names (`String`, `java.util.Date`).
import { oracle } from "./lisp";

export default oracle("Clojure", "clojure", "clojure", {
  // (a call Prism leaves plain: `(f[x])`, a name with a `,` after it)
  call: 0.9,
  "function name": 0.99,
  "parameter decl": 0.99,
  "parameter use": 0.99,
  type: 0.98,
  "global name": 0.98,
  "local decl": 0.99,
  data: 0.99,
  other: 0.99,
});
