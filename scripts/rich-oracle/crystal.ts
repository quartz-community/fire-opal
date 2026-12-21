// Crystal, labelled by tree-sitter-crystal's syntax tree (crystal-lang-tools', which has no
// release and no nvim-treesitter parser: built from a pinned commit, scripts/rich-oracle/new-clike/
// build.ts): each identifier's and constant's row is what the tree says it is, as Ruby's oracle
// does (Crystal's refiner is Ruby's): calls, methods and constants the function colour,
// parameters the property colour. Type annotations (`x : Int32`) are constants too. No editor
// column: nvim-treesitter has no Crystal parser.
//
// A method's name may end with `?` or `!` (`empty?`); Prism makes that an operator of its own, so
// the label is the name without it.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, type OracleLanguage, parser } from "./lib";
import { sourceWasm } from "./new-clike/build";
import { type ScopeRules, withParameterUses } from "./scopes";

const REV = "ba72bf8fcab6ab4e7fdc4e169eee50a8ce549dfe";
const SHA256 = "b4e054251ac2aa14a393a2a26bda5bc5a0621106e7d4aea5abfe1518757da3bd";
const wasm = () =>
  Promise.resolve(
    sourceWasm("crystal", "https://github.com/crystal-lang-tools/tree-sitter-crystal", REV, SHA256),
  );

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

const PARAMS = new Set(["param", "splat_param", "double_splat_param", "block_param"]);
const TYPE_DECLS = new Set([
  "class_def",
  "struct_def",
  "module_def",
  "enum_def",
  "lib_def",
  "annotation_def",
  "union_def",
  "c_struct_def",
  "alias",
  "type_def",
]);
const FUNCTION_DECLS = new Set(["method_def", "abstract_method_def", "macro_def", "fun_def"]);

/** The node's row, and the colours it may have. */
function kind(node: Node): [string, Array<string | null>] | undefined {
  const p = node.parent!;
  if (PARAMS.has(p.type) && same(p.childForFieldName("name"), node)) {
    const list = p.parent?.parent;
    return [list?.type === "block" ? "block parameter" : "parameter decl", P];
  }
  if (FUNCTION_DECLS.has(p.type) && same(p.childForFieldName("name"), node))
    return ["function decl", F];
  if (node.type === "constant") {
    if (TYPE_DECLS.has(p.type) && same(p.childForFieldName("name"), node)) return ["type decl", F];
    if (p.type === "call" && same(p.childForFieldName("method"), node)) return ["call", F];
    // a class, a module, a type in an annotation or another constant: Prism has the all-caps ones
    return ["constant", ["function", "tag"]];
  }
  if (
    (p.type === "call" || p.type === "implicit_object_call") &&
    same(p.childForFieldName("method"), node)
  ) {
    if (p.type === "implicit_object_call" || p.childForFieldName("receiver")) return ["method", F];
    const args = p.childForFieldName("arguments");
    if (args?.firstChild?.type === "(") return ["call", F];
    if (args || p.childForFieldName("block")) return ["command call", F];
    return ["call", F];
  }
  // `self.x = v`, `obj.x += 1`: a setter's call
  if (
    (p.type === "assign_call" || p.type === "index_call") &&
    same(p.childForFieldName("method"), node)
  )
    return ["method", F];
  if (p.type === "macro_var" || p.type === "global_var" || p.type === "fun_param") return undefined;
  // any other name (a local, a parameter's use, a named tuple's key): no colour, or the property colour
  return ["other", [null, "property"]];
}

// ---- Crystal's scopes (as Ruby's): `def`, `class`, `struct`, `module` and the like see none of
// the names around them (gates); a block or a proc sees them all. An assignment declares a
// variable only if no visible one has the name.

const GATES = new Set([...FUNCTION_DECLS, ...TYPE_DECLS]);
const BLOCKS = new Set(["block", "proc"]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl", "block parameter"]),
  uses: { other: "parameter use" },
  scope: (node) => (GATES.has(node.type) ? "gate" : BLOCKS.has(node.type) ? "block" : undefined),
  declares(path) {
    const id = path.at(-1)!;
    const p = path.at(-2);
    if ((p?.type === "assign" || p?.type === "op_assign") && id.field === "lhs")
      return { reuse: "visible" };
    if (p?.type === "type_declaration" && id.field === "var") return { reuse: "visible" };
    if (p?.type === "rescue" && id.field === "variable") return { reuse: "visible" };
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Crystal",
  reference: `tree-sitter-crystal @ ${REV.slice(0, 8)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("crystal")).map((file) => ({ file, language: "crystal" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      let errors = 0;
      let done = false;
      while (!done) {
        const n = cursor.currentNode;
        if (n.type === "ERROR") errors++;
        if ((n.type === "identifier" || n.type === "constant") && n.parent && errors === 0) {
          const k = kind(n);
          if (k) {
            // (`&.to_s`: the grammar's name has the dot)
            let from = n.startIndex;
            if (code[from] === ".") from++;
            let to = n.endIndex;
            const last = code[to - 1];
            if ((last === "?" || last === "!") && to - 1 > from) to--;
            if (to > from) out.push({ from, to, row: k[0], expect: k[1] });
          }
        }
        if (cursor.gotoFirstChild()) continue;
        for (;;) {
          if (cursor.currentNode.type === "ERROR") errors--;
          if (cursor.gotoNextSibling()) break;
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
  rows: [
    "type decl",
    "constant",
    "function decl",
    "call",
    "command call",
    "method",
    "parameter decl",
    "block parameter",
    "parameter use",
    "other",
  ],
  thresholds: {
    constant: 0.95,
    call: 0.95,
    "command call": 0.97,
    method: 0.97,
    "parameter decl": 0.95,
    "block parameter": 0.97,
    "parameter use": 0.97,
    other: 0.99,
  },
};

export default language;
