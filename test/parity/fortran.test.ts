import { fortran } from "../../src/languages/fortran";
import { PIECES } from "./fortran-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "fortran",
  grammar: fortran,
  pieces: PIECES,
  files: corpus("fortran"),
  cases: 10000,
});
