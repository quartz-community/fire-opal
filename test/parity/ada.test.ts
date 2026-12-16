import { ada } from "../../src/languages/ada";
import { PIECES } from "./ada-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "ada", grammar: ada, pieces: PIECES, files: corpus("ada"), cases: 10000 });
