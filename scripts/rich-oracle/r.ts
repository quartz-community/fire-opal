// R, labelled by tree-sitter-r's syntax tree (a pinned release of r-lib's grammar): each
// identifier's row is what the tree says it is (a call, a parameter, a named argument, a `$`
// member, …), and the colour it should have is the one Opal gives that kind in JavaScript and
// Python: calls and member reads the function colour (`function`, `property-access`), parameters
// and named arguments the property colour. nvim-treesitter's highlight query over the same tree
// is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, pinned } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v1.3.0";
const SHA256 = "3e406e27cec05a60ba3281e2da021187200b83d152d9eb0dcf0a731cbfbcc28d";
const wasm = () =>
  pinned(
    `https://github.com/r-lib/tree-sitter-r/releases/download/${TAG}/tree-sitter-r.wasm`,
    `tree-sitter/tree-sitter-r-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** Whether `node` is the callee of a call (`f(…)`, `x$f(…)`, `pkg::f(…)`). */
const callee = (node: Node) =>
  node.parent?.type === "call" && same(node.parent.childForFieldName("function"), node);

const ASSIGN = new Set(["<-", "=", "<<-", ":="]);

/** The identifier's row, and the colours it may have. */
function kind(node: Node): [string, Array<string | null>] {
  const p = node.parent!;
  // `my var`: a name in backticks (left plain)
  if (node.text.startsWith("`")) return ["backticked", [null]];
  if (p.type === "parameter" && same(p.childForFieldName("name"), node))
    return ["parameter decl", P];
  if (p.type === "argument" && same(p.childForFieldName("name"), node))
    return ["named argument", P];
  if (p.type === "call" && same(p.childForFieldName("function"), node)) return ["call", F];
  if (p.type === "namespace_operator") {
    if (same(p.childForFieldName("lhs"), node)) return ["namespace", [null, "function"]];
    return callee(p) ? ["namespace call", F] : ["namespace member", [null, "function"]];
  }
  if (p.type === "extract_operator" && same(p.childForFieldName("rhs"), node))
    return callee(p) ? ["member call", F] : ["member read", ["function", "property"]];
  // `f <- function(…)`, `f = function(…)`
  if (
    p.type === "binary_operator" &&
    same(p.childForFieldName("lhs"), node) &&
    ASSIGN.has(p.childForFieldName("operator")?.type ?? "") &&
    p.childForFieldName("rhs")?.type === "function_definition"
  )
    return ["function decl", F];
  // any other name (a variable, a loop variable, a formula's term): no colour, or the property
  // colour
  return ["other", [null, "property"]];
}

// ---- R's scopes, for the parameters' uses: a function (its parameters, and every variable it
// assigns: braces, `if` and loops have no names of their own). `x <- …` (`=`, `->`) makes `x` a
// variable of the function it is in, from the end of the assignment (the `x` on the right is
// still the one around it), unless the function already has `x` (its own parameter: the same
// variable). `<<-` assigns the `x` around it. A `for`'s variable is the function's too.

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope: (node) => (node.type === "function_definition" ? "function" : undefined),
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (p.type === "binary_operator") {
      const op = p.node.childForFieldName("operator")?.type;
      if (
        ((op === "<-" || op === "=" || op === ":=") && id.field === "lhs") ||
        (op === "->" && id.field === "rhs")
      )
        return { after: p.node, reuse: "scope" };
      return undefined;
    }
    if (p.type === "for_statement" && id.field === "variable") return { reuse: "scope" };
    return undefined;
  },
  ignore(path) {
    const id = path.at(-1)!;
    const p = up(path)!.type;
    return (
      (p === "argument" && id.field === "name") ||
      p === "namespace_operator" ||
      (p === "extract_operator" && id.field === "rhs")
    );
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "R",
  reference: `tree-sitter-r ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("r")).map((file) => ({ file, language: "r" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "r") };
  },
  rows: [
    "function decl",
    "call",
    "namespace call",
    "member call",
    "member read",
    "namespace",
    "namespace member",
    "parameter decl",
    "named argument",
    "parameter use",
    "backticked",
    "other",
  ],
  thresholds: {
    "function decl": 0.95,
    call: 0.99,
    "namespace call": 0.98,
    "member call": 0.98,
    "member read": 0.98,
    "parameter decl": 0.99,
    "named argument": 0.99,
    "parameter use": 0.98,
    // names that aren't any of these keep Obsidian's colour (none): precision
    namespace: 0.99,
    other: 0.99,
  },
};

export default language;
