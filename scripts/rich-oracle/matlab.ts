// MATLAB, labelled by tree-sitter-matlab's syntax tree (acristoffers' grammar, built from the
// revision nvim-treesitter pins): each identifier's row is what the tree says it is (a parameter,
// a field, a command, a function handle, a class's property, …), and the colour it should have is
// the one Opal gives that kind in Python and JavaScript: calls, commands, handles and field reads
// the function colour (`function`, `property-access`), parameters and properties the property
// colour. A name before `(` is a call or an index (`a(i)`): Prism colours both as calls. The words
// of double-quoted strings and of a `...` continuation's comment must stay plain (Prism's MATLAB
// grammar knows neither). nvim-treesitter's highlight query over the same tree is scored too.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import {
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REV = "04fc94a9e317dc012e209b9370ec753e69c89834";
const SHA256 = "ead279a06e79d95472074fdc6b396432c1654a1d9d73c6ec8135893aef7fcda3";
const wasm = () =>
  sourceWasm("matlab", "https://github.com/acristoffers/tree-sitter-matlab", REV, SHA256);

const F = ["function"];
const P = ["property"];

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  if (id.type === "command_name") return ["command", F];
  if (p.type === "function_arguments" || (p.type === "arguments" && g?.type === "lambda"))
    return ["parameter decl", P];
  if (p.type === "function_output" || p.type === "multioutput_variable")
    return ["function output", [null, "property"]];
  if (p.type === "function_definition" && id.field === "name") return ["function decl", F];
  if (p.type === "function_call" && id.field === "name") return ["call or index", F];
  if (p.type === "field_expression" && id.field === "field")
    return ["field read", ["function", "property"]];
  if (p.type === "handle_operator") return ["function handle", F];
  if (p.type === "class_definition" && id.field === "name") return ["class decl", F];
  if (p.type === "property" && id.field === "name") return ["property decl", P];
  if (p.type === "property_name") return ["superclass", [null, "function"]];
  if (p.type === "attribute" || p.type === "attributes") return ["attribute", [null]];
  return ["other", [null, "property"]];
}

// ---- MATLAB's scopes, for the parameters' uses: functions (their parameters and every variable
// they assign: blocks have no names of their own) and anonymous functions. A nested function
// shares its parent's variables: assigning a name visible there is that variable.

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope: (node) =>
    node.type === "function_definition" || node.type === "lambda" ? "function" : undefined,
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (
      (p.type === "assignment" && id.field === "left") ||
      p.type === "iterator" ||
      p.type === "function_output" ||
      p.type === "multioutput_variable"
    )
      return { reuse: "visible" };
    return undefined;
  },
  ignore(path) {
    const id = path.at(-1)!;
    const p = up(path)!.type;
    return (
      (p === "field_expression" && id.field === "field") ||
      (p === "function_definition" && id.field === "name") ||
      p === "property" ||
      p === "property_name" ||
      p === "attribute"
    );
  },
};

/** The words of a node's text (double-quoted strings, a continuation's comment). */
function words(node: Node, row: string, expect: Array<string | null>, out: Label[]): void {
  const re = /[A-Za-z_]\w*/g;
  const text = node.text;
  for (let m = re.exec(text); m; m = re.exec(text))
    out.push({
      from: node.startIndex + m.index,
      to: node.startIndex + m.index + m[0].length,
      row,
      expect,
    });
}

const NAMES = new Set(["identifier", "command_name", "string", "line_continuation"]);

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "MATLAB",
  reference: `tree-sitter-matlab @ ${REV.slice(0, 8)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("matlab")).map((file) => ({ file, language: "matlab" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      const path: Step[] = [];
      let errors = 0;
      for (;;) {
        const node = cursor.currentNode;
        path.push({ node, type: node.type, field: cursor.currentFieldName });
        if (node.type === "ERROR") errors++;
        if (NAMES.has(node.type) && errors === 0 && path.length > 1) {
          if (node.type === "string") {
            if (node.text.startsWith('"')) words(node, "string word", [null, "string"], out);
          } else if (node.type === "line_continuation")
            words(node, "continuation comment", [null, "comment"], out);
          else {
            const k = kind(path);
            if (k) out.push({ from: node.startIndex, to: node.endIndex, row: k[0], expect: k[1] });
          }
        }
        if (cursor.gotoFirstChild()) continue;
        let done = false;
        for (;;) {
          if (path.pop()!.type === "ERROR") errors--;
          if (cursor.gotoNextSibling()) break;
          if (!cursor.gotoParent()) {
            done = true;
            break;
          }
        }
        if (done) break;
      }
      cursor.delete();
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "matlab") };
  },
  rows: [
    "function decl",
    "call or index",
    "command",
    "function handle",
    "field read",
    "parameter decl",
    "parameter use",
    "function output",
    "class decl",
    "property decl",
    "superclass",
    "attribute",
    "string word",
    "continuation comment",
    "other",
  ],
  thresholds: {
    // (commands without arguments, `clc`, `figure`, read as variables: plain)
    command: 0.45,
    "function handle": 0.95,
    "field read": 0.98,
    "parameter decl": 0.99,
    "parameter use": 0.98,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "function output": 0.97,
    "string word": 0.99,
    other: 0.99,
  },
};

export default language;
