import { jsx } from "../../src/languages/jsx";
import { jsFiles, PIECES } from "./jsx-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "jsx", grammar: jsx, pieces: PIECES, files: jsFiles, cases: 10000 });
