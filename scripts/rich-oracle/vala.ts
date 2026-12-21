// Vala, labelled by tree-sitter-vala's syntax tree (built from the revision nvim-treesitter pins:
// scripts/rich-oracle/new-clike/build.ts): each identifier's row is what the tree says it is, and
// the colour it should have the one Opal gives that kind in TypeScript (as C#'s oracle): types,
// calls and member access the function colour, parameters, fields, properties, named arguments
// and enum values the property colour. nvim-treesitter's highlight query over the same tree is
// scored too.
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  type Step,
} from "./lib";
import { sourceWasm } from "./new-clike/build";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REV = "dff1b1cf0c80ce625902b90359dbd50be6bfdbde";
const SHA256 = "3ad68b95818f76dfb6b5471bcbad4253ac81236f30ca62d0c51f644cc5f1259d";
const wasm = () =>
  Promise.resolve(sourceWasm("vala", "https://github.com/vala-lang/tree-sitter-vala", REV, SHA256));

const F = ["function"];
const P = ["property"];
const IDS = new Set(["identifier"]);
const TYPE_DECLS = new Set([
  "class_declaration",
  "interface_declaration",
  "struct_declaration",
  "enum_declaration",
  "errordomain_declaration",
  "delegate_declaration",
]);
const FUNCTION_DECLS = new Set([
  "method_declaration",
  "creation_method_declaration",
  "signal_declaration",
  "local_function_declaration",
]);

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  // a symbol `A.B.c` (nested symbols): what holds the outermost one
  let s = k - 1;
  while (s > 0 && path[s]!.type === "symbol") s--;
  const holder = path[s]!;
  const inSymbol = s < k - 1;
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "using_directive" || (t === "namespace_declaration" && inSymbol && a === s))
      return ["namespace", [null, "function"]];
    if (t === "attribute") return ["attribute", [null, "function"]];
  }
  if (inSymbol) {
    // (a symbol's last part names it; `A.B`'s `A` is its namespace or outer type)
    if (holder.type === "type" || holder.type === "unqualified_type") {
      if (TYPE_DECLS.has(path[s - 1]?.type ?? "") && holder.type === "unqualified_type")
        return ["type decl", F];
      return ["type use", F];
    }
    if (TYPE_DECLS.has(holder.type)) return ["type decl", F];
    if (FUNCTION_DECLS.has(holder.type)) return ["function decl", F];
    if (holder.type === "property_declaration") return ["field decl", P];
    return ["other", [null, "property", "function"]];
  }
  if (p.type === "member_access_expression") {
    const object = id.node.previousNamedSibling;
    const call = path[k - 2];
    const callee =
      call?.type === "method_call_expression" && call.node.firstNamedChild?.id === p.node.id;
    if (object) return callee ? ["call", F] : ["member access", ["property", "function"]];
    if (callee) return ["call", F];
    return ["other", [null, "property"]];
  }
  if (p.type === "parameter" || p.type === "lambda_expression" || p.type === "catch_clause")
    return ["parameter decl", P];
  if (p.type === "field_declaration" || p.type === "constant_declaration") return ["field decl", P];
  if (p.type === "argument" && id.node.nextSibling?.type === ":") return ["named argument", P];
  if (p.type === "member_initializer") return ["named argument", P];
  if (p.type === "enum_value" || p.type === "errorcode") return ["enum value", P];
  // a local variable's declaration, a label: no colour, or the property colour
  return ["other", [null, "property"]];
}

// ---- Vala's scopes, for the parameters' uses: methods, constructors, signals' handlers and
// lambdas (their parameters), blocks, loops, `catch`. A local is visible after its declaration.

const FUNCTIONS = new Set([...FUNCTION_DECLS, "lambda_expression", "constructor_declaration"]);
const BLOCKS = new Set([
  "block",
  "for_statement",
  "foreach_statement",
  "catch_clause",
  "switch_section",
]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type)) return "function";
    if (BLOCKS.has(node.type)) return "block";
    return undefined;
  },
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (
      p.type === "assignment" &&
      up(path, 1)?.type === "local_declaration" &&
      id.node.equals(p.node.firstNamedChild!)
    )
      return { after: p.node };
    if (p.type === "foreach_statement" && id.node.nextSibling?.type === "in") return true;
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Vala",
  reference: `tree-sitter-vala @ ${REV.slice(0, 8)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("vala")).map((file) => ({ file, language: "vala" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = withParameterUses(tree, labelTree(tree, IDS, kind), SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "vala") };
  },
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "member access",
    "parameter decl",
    "parameter use",
    "field decl",
    "named argument",
    "enum value",
    "namespace",
    "attribute",
    "other",
  ],
  thresholds: {
    "type use": 0.85,
    "function decl": 0.75,
    "member access": 0.98,
    "parameter decl": 0.97,
    "parameter use": 0.97,
    "field decl": 0.93,
    "named argument": 0.95,
    other: 0.99,
  },
};

export default language;
