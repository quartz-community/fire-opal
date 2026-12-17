import { csv } from "../../src/languages/csv";
import { corpus } from "./corpus";
import { PIECES } from "./csv-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "csv", grammar: csv, pieces: PIECES, files: corpus("csv"), cases: 10000 });
