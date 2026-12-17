import { apl } from "../../src/languages/apl";
import { corpus } from "./corpus";
import { PIECES } from "./apl-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "apl", grammar: apl, pieces: PIECES, files: corpus("apl"), cases: 10000 });
