import { uri } from "../../src/languages/uri";
import { corpus } from "./corpus";
import { PIECES } from "./uri-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "uri", grammar: uri, pieces: PIECES, files: corpus("uri"), cases: 10000 });
