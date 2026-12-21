// Ruby, labelled by tree-sitter-ruby's syntax tree (a pinned release): each identifier's and
// constant's row is what the tree says it is (a parameter, a block parameter, a call with or
// without parentheses, a method called on a receiver, a constant, …), and the colour it should
// have is the one Opal gives that kind in JavaScript and Python: calls, methods and constants the
// function colour (`function`, `property-access`, `class-name`), parameters the property colour.
// nvim-treesitter's highlight query over the same tree is scored too, for comparison with an
// editor.
//
// A method's name may end with `?` or `!` (`empty?`); Prism makes that an operator of its own, so
// the label is the name without it.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const TAG = "v0.23.1";
const SHA256 = "09a96427d7c72f0613ed470cd9812223fc4a91d6a9c025c0235cc6bd59ff96f4";

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** Parameter lists: a method's or a lambda's, and a block's. */
const PARAMS = new Set(["method_parameters", "lambda_parameters"]);
/** Parameters that name themselves in a `name` field. */
const NAMED = new Set([
  "optional_parameter",
  "splat_parameter",
  "hash_splat_parameter",
  "block_parameter",
  "keyword_parameter",
]);

/** The parameter list a parameter's name is in (through destructuring), if it is one. */
function parameterList(node: Node): Node | undefined {
  let p = node.parent;
  if (p && NAMED.has(p.type)) {
    if (!same(p.childForFieldName("name"), node)) return undefined;
    p = p.parent;
  }
  while (p?.type === "destructured_parameter") p = p.parent;
  if (p && (PARAMS.has(p.type) || p.type === "block_parameters")) return p;
  return undefined;
}

/** The node's row, and the colours it may have. */
function kind(node: Node): [string, Array<string | null>] {
  const p = node.parent!;
  const list = parameterList(node);
  if (list) {
    // (a block's local after `;` too)
    return [list.type === "block_parameters" ? "block parameter" : "parameter decl", P];
  }
  if (p.type === "method" || p.type === "singleton_method") {
    if (same(p.childForFieldName("name"), node)) return ["function decl", F];
  }
  if (node.type === "constant") {
    if ((p.type === "class" || p.type === "module") && same(p.childForFieldName("name"), node))
      return ["type decl", F];
    if (p.type === "call" && same(p.childForFieldName("method"), node)) return ["call", F];
    // a class, a module or another constant: Prism has the all-caps ones (`MAX`, `tag`)
    return ["constant", ["function", "tag"]];
  }
  if (p.type === "call" && same(p.childForFieldName("method"), node)) {
    if (p.childForFieldName("receiver")) return ["method", F];
    const args = p.childForFieldName("arguments");
    if (args?.firstChild?.type === "(") return ["call", F];
    if (args) return ["command call", F];
    if (p.childForFieldName("block")) return ["command call", F];
    // `empty?`, `save!`
    return ["call", F];
  }
  if (p.type === "scope_resolution" && same(p.childForFieldName("name"), node))
    return ["method", F];
  // `_1` to `_9` in a block: its numbered parameters (Ruby 2.7; reserved since Ruby 3.0)
  if (node.type === "identifier" && /^_[1-9]$/.test(node.text) && inBlock(node))
    return ["numbered parameter", P];
  // any other name (a local, a parameter's use, a hash key): no colour, or the property colour
  return ["other", [null, "property"]];
}

/** Whether a node is in a block or a lambda (not only in a method, a class or a module). */
function inBlock(node: Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (BLOCKS.has(p.type)) return true;
    if (GATES.has(p.type)) return false;
  }
  return false;
}

// ---- Ruby's scopes, for the parameters' uses: `def`, `class` and `module` see none of the names
// around them (gates); a block or a lambda sees them all. An assignment declares a variable only if
// no visible one has the name (`a = a + 1` assigns the parameter `a`), visible from the assignment
// on (`x = x` is nil in Ruby: no `after`). Block-local names (`|x; y|`) are variables.

const GATES = new Set(["method", "singleton_method", "class", "module", "singleton_class"]);
const BLOCKS = new Set(["block", "do_block", "lambda"]);
/** Nodes an assignment's targets are made of (`a, (b, *c) = …`). */
const TARGETS = new Set([
  "left_assignment_list",
  "destructured_left_assignment",
  "rest_assignment",
]);

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl", "block parameter"]),
  uses: { other: "parameter use" },
  scope: (node) => (GATES.has(node.type) ? "gate" : BLOCKS.has(node.type) ? "block" : undefined),
  notParameter: (path) => path.at(-1)!.field === "locals",
  declares(path) {
    const id = path.at(-1)!;
    if (id.field === "locals") return true;
    let a = path.length - 1;
    while (a > 0 && TARGETS.has(path[a - 1]!.type)) a--;
    const p = path[a - 1];
    const field = path[a]!.field;
    if (
      ((p?.type === "assignment" || p?.type === "operator_assignment") && field === "left") ||
      (p?.type === "for" && field === "pattern") ||
      (a < path.length - 1 && p?.type === "assignment")
    )
      return { reuse: "visible" };
    if (up(path)!.type === "exception_variable") return { reuse: "visible" };
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Ruby",
  reference: `tree-sitter-ruby ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("ruby")).map((file) => ({ file, language: "ruby" })),
  async setup() {
    const { parser: p } = await parser(await releaseWasm("ruby", TAG, SHA256));
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      // every identifier and constant (iteratively: deep trees overflow a recursion)
      let done = false;
      while (!done) {
        const n = cursor.currentNode;
        if ((n.type === "identifier" || n.type === "constant") && n.parent) {
          const [row, expect] = kind(n);
          let to = n.endIndex;
          const last = code[to - 1];
          if ((last === "?" || last === "!") && to - 1 > n.startIndex) to--;
          if (to > n.startIndex) out.push({ from: n.startIndex, to, row, expect });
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
    const wasm = await releaseWasm("ruby", TAG, SHA256);
    return { "tree-sitter": await nvimHighlighter(wasm, "ruby") };
  },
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
    "numbered parameter",
    "other",
  ],
  thresholds: {
    constant: 0.95,
    call: 0.95,
    // (without parentheses: a name followed by an argument on its line, not a bare name)
    "command call": 0.98,
    method: 0.95,
    "parameter decl": 0.99,
    "block parameter": 0.95,
    // (its misses: names after code Prism tokenizes differently, `'%d' % (i)` as a string)
    "parameter use": 0.995,
    "numbered parameter": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision
    other: 0.99,
  },
};

export default language;
