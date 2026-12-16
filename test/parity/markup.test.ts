import { markup, xml } from "../../src/languages/markup";
import { files, PIECES } from "./markup-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "markup", grammar: markup, pieces: PIECES, files, cases: 10000 });
paritySuite({ prism: "xml", grammar: xml, pieces: PIECES, files, cases: 5000 });
