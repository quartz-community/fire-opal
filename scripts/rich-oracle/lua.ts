// Lua, labelled by tree-sitter-lua's syntax tree (a pinned release of tree-sitter-grammars'
// grammar): each identifier's row is what the tree says it is (a parameter, a call, a field read,
// a table constructor's key, …), and the colour it should have is the one Opal gives that kind in
// JavaScript and Python: calls and field reads the function colour (`function`,
// `property-access`), parameters and keys the property colour. nvim-treesitter's highlight query
// over the same tree is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, pinned } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v0.5.0";
const SHA256 = "df08a1704e504c70b8dba4a3e6f8e0c99a4fb94e1b1693d2969f53141d09f0d4";
const wasm = () =>
  pinned(
    `https://github.com/tree-sitter-grammars/tree-sitter-lua/releases/download/${TAG}/tree-sitter-lua.wasm`,
    `tree-sitter/tree-sitter-lua-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** What a function's name or a call's callee `p` is: a call, a declaration's name, or neither. */
function named(p: Node): "call" | "function decl" | undefined {
  const g = p.parent;
  if (g?.type === "function_call" && same(g.childForFieldName("name"), p)) return "call";
  if (g?.type === "function_declaration" && same(g.childForFieldName("name"), p))
    return "function decl";
  return undefined;
}

/** The identifier's row, and the colours it may have. */
function kind(node: Node): [string, Array<string | null>] {
  const p = node.parent!;
  if (p.type === "parameters") return ["parameter decl", P];
  if (
    (p.type === "function_call" || p.type === "function_declaration") &&
    same(p.childForFieldName("name"), node)
  )
    return [p.type === "function_call" ? "call" : "function decl", F];
  if (p.type === "method_index_expression" && same(p.childForFieldName("method"), node))
    return [named(p) === "function decl" ? "function decl" : "method call", F];
  if (p.type === "dot_index_expression" && same(p.childForFieldName("field"), node)) {
    const role = named(p);
    if (role) return [role, F];
    return ["field read", ["function", "property"]];
  }
  // `{ key = v }`; `{ [key] = v }` computes its key: a variable
  if (
    p.type === "field" &&
    same(p.childForFieldName("name"), node) &&
    node.previousSibling?.type !== "["
  )
    return ["table key", P];
  // any other name (a variable, a table, a loop variable): no colour, or the property colour
  return ["other", [null, "property"]];
}

// ---- Lua's scopes, for the parameters' uses: a function (its parameters), each block, and a
// `for` (its variables). `local x = x` declares `x` after the statement (the `x` on the right is
// the parameter); `local function f` binds `f` around the function, before its body. Only `local`
// declares: `x = 1` assigns (a parameter `x`, or a global). `function t:m()` has `self`.

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (node.type === "function_declaration" || node.type === "function_definition")
      return "function";
    if (node.type === "for_statement" || node.type === "repeat_statement") return "block";
    // (a `repeat` body's locals are visible in its `until`: the `repeat` is their scope)
    if (node.type === "block" && node.parent?.type !== "repeat_statement") return "block";
    return undefined;
  },
  implicit: (scope) =>
    scope.type === "function_declaration" &&
    scope.childForFieldName("name")?.type === "method_index_expression"
      ? ["self"]
      : [],
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (p.type === "variable_list" && id.field === "name") {
      const g = up(path, 1)!;
      if (g.type === "variable_declaration") return { after: g.node };
      if (g.type === "assignment_statement" && up(path, 2)?.type === "variable_declaration")
        return { after: up(path, 2)!.node };
      if (g.type === "for_generic_clause") return { after: g.node };
      return undefined;
    }
    if (p.type === "for_numeric_clause" && id.field === "name") return { after: p.node };
    // `local function f`: in the scope around the function
    if (
      p.type === "function_declaration" &&
      id.field === "name" &&
      p.node.firstChild?.type === "local"
    )
      return { out: 1 };
    return undefined;
  },
  ignore(path) {
    const p = up(path)!.type;
    return p === "attribute" || p === "goto_statement" || p === "label_statement";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Lua",
  reference: `tree-sitter-lua ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("lua")).map((file) => ({ file, language: "lua" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      // every identifier (iteratively: deep trees overflow a recursion)
      let done = false;
      while (!done) {
        const n = cursor.currentNode;
        if (n.type === "identifier" && n.parent) {
          const [row, expect] = kind(n);
          out.push({ from: n.startIndex, to: n.endIndex, row, expect });
        }
        if (cursor.gotoFirstChild()) continue;
        while (!cursor.gotoNextSibling()) {
          if (!cursor.gotoParent()) {
            done = true;
            break;
          }
        }
      }
      cursor.delete();
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "lua") };
  },
  rows: [
    "function decl",
    "call",
    "method call",
    "field read",
    "table key",
    "parameter decl",
    "parameter use",
    "other",
  ],
  thresholds: {
    // (the misses are other languages' code in RosettaCode files, which tree-sitter parses as Lua)
    call: 0.9,
    "method call": 0.95,
    "field read": 0.95,
    "table key": 0.95,
    "parameter decl": 0.95,
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision
    other: 0.99,
  },
};

export default language;
