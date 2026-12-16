import { css } from "../../src/languages/css";
import { files, PIECES } from "./css-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "css", grammar: css, pieces: PIECES, files, cases: 10000 });
