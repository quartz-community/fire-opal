import { sql } from "../../src/languages/sql";
import { PIECES } from "./sql-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "sql", grammar: sql, pieces: PIECES, cases: 10000 });
