import { typescript } from "../../src/languages/typescript";
import { files, PIECES } from "./typescript-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "typescript", grammar: typescript, pieces: PIECES, files, cases: 10000 });
