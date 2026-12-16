import { sql } from "../../src/languages/sql";
import { PIECES } from "./sql-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "sql", grammar: sql, pieces: PIECES, files: corpus("sql"), cases: 10000 });
