// SQL, labelled by tree-sitter-sql's syntax tree (derekstride's grammar, built from source at the
// revision nvim-treesitter pins): each identifier's row is what the tree says it is (a table or
// another object a statement names, a call, a column, a column's definition, an alias, …), and
// the colour it should have is the one Opal gives that kind in JavaScript: tables (nvim's types)
// and calls the function colour, column definitions the property colour, `t.col`'s column the
// function colour (`property-access`, or the property colour nvim gives every column). Bare
// columns and aliases may stay plain. nvim-treesitter's highlight query over the same tree is
// scored too, for comparison with an editor.
//
// RosettaCode's SQL is many dialects (T-SQL, PL/SQL, MySQL, SQLite, Postgres, …), a third of
// which the grammar doesn't parse: a file with a parse error is left out whole (its roles would be
// guesses, and the rest of its tree too, around the error).
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";

const REPO = "https://github.com/derekstride/tree-sitter-sql";
const REV = "df94628d6880d4850573bd8e632959b118c457de";
const SHA256 = "54e0118f55739883e5ecea141eb44278ecf77ecace63e2fab80971ed14647165";
const wasm = () => sourceWasm("sql", REPO, REV, SHA256);

const F = ["function"];
const P = ["property"];

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const step = path.at(-1)!;
  const p = path.at(-2)!;
  if (p.type === "object_reference") {
    const g = path.at(-3)!;
    if (step.field !== "name") return ["schema", [null, "function"]];
    if (g.type === "invocation" && p.field !== "unit") return ["call", F];
    if (g.type === "field" || g.type === "all_fields") return ["qualifier", [null, "function"]];
    if (p.field === "unit" || g.type === "set_statement") return ["other", [null]];
    // a function's types (`f(anyarray) returns anyarray`)
    if (p.field === "custom_type") return ["type", [null, "function"]];
    // `COMMENT ON COLUMN t.c`: the column
    if (p.node.namedChildren.some((c) => c?.type === "object_reference"))
      return ["qualified column", ["function", "property"]];
    return ["table", F];
  }
  if (p.type === "field" && step.field === "name")
    return p.node.namedChildren.some((c) => c?.type === "object_reference")
      ? ["qualified column", ["function", "property"]]
      : ["column", [null, "property"]];
  if (p.type === "column_definition" && step.field === "name") return ["column def", P];
  if (p.type === "column") return ["column", [null, "property"]];
  if (step.field === "alias") return ["alias", [null]];
  if (p.type === "cte")
    return p.node.namedChildren.find((c) => c?.type === "identifier")?.id === step.node.id
      ? ["cte", F]
      : ["column", [null, "property"]];
  return ["other", [null]];
}

let parse: ((code: string) => ReturnType<typeof labelTree>) | undefined;

const language: OracleLanguage = {
  name: "SQL",
  reference: `tree-sitter-sql ${REV.slice(0, 7)}'s syntax tree (files with parse errors left out)`,
  inputs: (only) => (only ?? corpus("sql")).map((file) => ({ file, language: "sql" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = tree.rootNode.hasError ? [] : labelTree(tree, new Set(["identifier"]), kind);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "sql") };
  },
  rows: [
    "table",
    "cte",
    "type",
    "schema",
    "call",
    "qualifier",
    "qualified column",
    "column",
    "column def",
    "alias",
    "other",
  ],
  thresholds: {
    table: 0.99,
    cte: 0.95,
    call: 0.99,
    "qualified column": 0.99,
    "column def": 0.95,
    // names that aren't any of these keep Obsidian's colour (none), or may: precision
    qualifier: 0.99,
    column: 0.99,
    alias: 0.98,
    other: 0.95,
  },
};

export default language;
