import { graphql } from "../../src/languages/graphql";
import { PIECES } from "./graphql-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "graphql", grammar: graphql, pieces: PIECES, cases: 10000 });
