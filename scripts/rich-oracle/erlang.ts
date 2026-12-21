// Erlang, labelled by tree-sitter-erlang's syntax tree (WhatsApp's grammar, built from its 0.23.0
// release that nvim-treesitter pins): each atom's row is what the tree says it is (a record's
// name, a record's field, a function's reference `f/1`, a module, …), and the colour it should
// have is the one Opal gives that kind in other languages: records the class colour, references
// to functions the function colour (`class-name`, `function`), fields the property colour. Prism
// already colours variables, calls and function names; an atom is a token Obsidian leaves
// uncoloured, which the rich tokens may wrap. nvim-treesitter's highlight query over the same tree
// is scored too.
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";

const REV = "050f27b277519c217b370b25e1977f1fa5da3027";
const SHA256 = "ea5b3b985d2dac9da90cb35fb7b3e8373c06583abc96432c6935d8f8a3284f9c";
const wasm = () =>
  sourceWasm("erlang", "https://github.com/WhatsApp/tree-sitter-erlang", REV, SHA256);

const F = ["function"];
const P = ["property"];

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  if (id.field === "name" && (p.type === "record_name" || p.type === "record_decl"))
    return ["record name", F];
  if (id.field === "name" && p.type === "record_field") return ["record field", P];
  if (id.field === "name" && p.type === "record_field_name")
    return ["record field read", ["function", "property"]];
  if (
    id.field === "fun" &&
    (p.type === "fa" || p.type === "internal_fun" || p.type === "external_fun")
  )
    return ["function reference", F];
  if (p.type === "module" || (id.field === "module" && p.type === "remote_module"))
    return ["module", [null, "function"]];
  if (id.field === "expr" && p.type === "call") return ["call", F];
  if (id.field === "name" && p.type === "function_clause") return ["function decl", F];
  // `f/2` where the grammar sees an attribute's term (`-compile({inline, [f/2]})`): a reference
  if (/^\/\d/.test(source.slice(id.node.endIndex, id.node.endIndex + 2)))
    return ["function reference", F];
  // any other atom: plain (Obsidian has no colour for atoms)
  return ["atom", [null]];
}

let parse: ((code: string) => Label[]) | undefined;
/** The code being labelled. */
let source = "";

const language: OracleLanguage = {
  name: "Erlang",
  reference: `tree-sitter-erlang 0.23.0's syntax tree`,
  inputs: (only) => (only ?? corpus("erlang")).map((file) => ({ file, language: "erlang" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      source = code;
      const tree = p.parse(code)!;
      const out = labelTree(tree, new Set(["atom"]), kind);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "erlang") };
  },
  rows: [
    "function decl",
    "call",
    "function reference",
    "record name",
    "record field",
    "record field read",
    "module",
    "atom",
  ],
  thresholds: {
    "function reference": 0.99,
    "record name": 0.99,
    "record field": 0.99,
    "record field read": 0.98,
    // atoms that aren't any of these keep Obsidian's colour (none): precision
    module: 0.99,
    atom: 0.99,
  },
};

export default language;
