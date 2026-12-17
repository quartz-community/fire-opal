import { bnf } from "../../src/languages/bnf";
import { PIECES } from "./bnf-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "bnf", grammar: bnf, pieces: PIECES, files: corpus("bnf"), cases: 10000 });
