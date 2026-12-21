// HCL (Terraform), labelled by tree-sitter-hcl's syntax tree (a pinned release of
// tree-sitter-grammars' grammar): each identifier's row is what the tree says it is (an attribute's
// or an object's key, an attribute access, a call, a for expression's variable, …), and the
// colour it should have is the one Opal gives that kind in JavaScript: keys and the for
// expressions' variables the property colour, attribute accesses (`property-access`) and calls the
// function colour. nvim-treesitter's highlight query for Terraform (which inherits HCL's) over the
// same tree is scored too, for comparison with an editor.
import { corpus } from "../../test/parity/corpus";
import { labelTree, nvimHighlighter, type OracleLanguage, parser, pinned, type Step } from "./lib";
import { type ScopeRules, withParameterUses } from "./scopes";

const TAG = "v1.2.0";
const SHA256 = "2f9acf63e7c263215f283e2cf0f4ebbb9bfa77f58e18fa42b91094be201372a7";
const wasm = () =>
  pinned(
    `https://github.com/tree-sitter-grammars/tree-sitter-hcl/releases/download/${TAG}/tree-sitter-hcl.wasm`,
    `tree-sitter/tree-sitter-hcl-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];

/** Terraform's type keywords (`type = list(string)`): nvim colours them as types. */
const TYPES = new Set(["bool", "string", "number", "any"]);

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const node = path.at(-1)!.node;
  const p = path.at(-2)!;
  switch (p.type) {
    case "block":
      return p.node.firstChild?.id === node.id
        ? ["block type", [null, "keyword"]]
        : ["block label", [null, "keyword"]];
    case "attribute":
      return ["attribute key", P];
    case "get_attr":
      return ["attr access", F];
    case "function_call":
      return ["call", F];
    case "for_intro":
      return ["for variable", P];
    case "variable_expr": {
      const e = path.at(-3);
      const elem = path.at(-4);
      if (e?.field === "key" && elem?.type === "object_elem") return ["object key", P];
      if (TYPES.has(node.text)) return ["type", [null, "function"]];
      return ["other", [null]];
    }
  }
  return ["other", [null]];
}

// ---- HCL's scopes: only a for expression's variables (`[for k, v in m : …]`), visible in its
// body (the expression after `:`, the `=>` value and the `if` condition).

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["for variable"]),
  uses: { other: "for variable use" },
  scope: (node) =>
    node.type === "for_tuple_expr" || node.type === "for_object_expr" ? "block" : undefined,
  declares: () => undefined,
  // (only a variable's names are looked up)
  ignore: (path) => path.at(-2)!.type !== "variable_expr",
};

let parse: ((code: string) => ReturnType<typeof labelTree>) | undefined;

const language: OracleLanguage = {
  name: "HCL",
  reference: `tree-sitter-hcl ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("hcl")).map((file) => ({ file, language: "hcl" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = labelTree(tree, new Set(["identifier"]), kind);
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "terraform") };
  },
  rows: [
    "block type",
    "block label",
    "attribute key",
    "object key",
    "attr access",
    "call",
    "type",
    "for variable",
    "for variable use",
    "other",
  ],
  thresholds: {
    "attr access": 0.99,
    call: 0.99,
    "for variable": 0.99,
    "for variable use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "block type": 0.99,
    type: 0.99,
    other: 0.99,
  },
};

export default language;
