import { hpkp } from "../../src/languages/hpkp";
import { corpus } from "./corpus";
import { PIECES } from "./hpkp-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "hpkp", grammar: hpkp, pieces: PIECES, files: corpus("hpkp"), cases: 10000 });
