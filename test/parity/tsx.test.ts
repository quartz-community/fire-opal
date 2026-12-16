import { tsx } from "../../src/languages/jsx";
import { TSX_PIECES, tsFiles } from "./jsx-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "tsx", grammar: tsx, pieces: TSX_PIECES, files: tsFiles, cases: 10000 });
