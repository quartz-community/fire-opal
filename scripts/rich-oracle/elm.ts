// Elm, labelled by tree-sitter-elm's syntax tree (elm-tooling's grammar, built from source at the
// revision nvim-treesitter pins): each name's row is what the tree says it is (a function's
// definition or annotation, a call, a record's field, a field access, a parameter, a pattern's
// variable, …), and the colour it should have is the one Opal gives that kind in Haskell and
// JavaScript: functions and calls the function colour, parameters and fields the property
// colour, field reads (`property-access`) the function colour. nvim-treesitter's highlight query
// over the same tree is scored too, for comparison with an editor. Files with a parse error are
// left out (a third of RosettaCode's Elm is Elm 0.18 and older syntax, which the grammar misreads
// also outside its `ERROR`s).
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import {
  type Label,
  labelTree,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REPO = "https://github.com/elm-tooling/tree-sitter-elm";
const REV = "e1e8fea161a1e66f3997855d316be2a43e4e956f";
const SHA256 = "3772cf7b8422025fedc8ee5b50cadba1c739abd530bf718bcbba731dcf1b7c92";
const wasm = () => sourceWasm("elm", REPO, REV, SHA256);

const F = ["function"];
const P = ["property"];

/** Nodes a pattern is made of (looking up from a name to what the pattern belongs to). */
const PATTERNS = new Set([
  "lower_pattern",
  "pattern",
  "tuple_pattern",
  "list_pattern",
  "cons_pattern",
  "union_pattern",
  "record_pattern",
  "anything_pattern",
  "unit_expr",
]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** What a pattern's name belongs to (the node whose pattern it is), if it is in one. */
function patternOwner(path: Step[]): Step | undefined {
  if (up(path)?.type !== "lower_pattern") return undefined;
  for (let k = path.length - 2; k > 0; k--)
    if (!PATTERNS.has(path[k - 1]!.type)) return path[k - 1];
  return undefined;
}

/** Whether a type's top level has an arrow (a function's type). */
const functionType = (t: Node | null) => !!t && t.children.some((c) => c?.type === "arrow");

/** The names a `let`'s or a module's annotations give a function's type. */
const functionSigs = new WeakMap<object, Set<string>>();
function sigs(block: Node): Set<string> {
  const key = block as unknown as object;
  let s = functionSigs.get(key);
  if (s) return s;
  s = new Set();
  for (const c of block.namedChildren)
    if (c?.type === "type_annotation" && functionType(c.childForFieldName("typeExpression")))
      s.add(c.childForFieldName("name")!.text);
  functionSigs.set(key, s);
  return s;
}

/** The name's row, and the colours it may have. */
function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const node = path.at(-1)!.node;
  const p = node.parent!;
  if (node.type === "upper_case_identifier") {
    // a qualified value's module (`List.map`): a part of its name
    return p.type === "value_qid" ? ["qualifier", [null, "function"]] : undefined;
  }
  for (let k = path.length - 2; k >= 0; k--) {
    const t = path[k]!.type;
    if (t === "module_declaration" || t === "import_clause" || t === "exposing_list")
      return ["export or import", [null]];
    if (t === "type_expression" || t === "type_variable" || t === "lower_type_name")
      return p.type === "field_type" && same(p.childForFieldName("name"), node)
        ? ["field decl", P]
        : ["type variable", [null]];
  }
  switch (p.type) {
    case "field_type":
      return ["field decl", P];
    case "field":
      return ["record field", P];
    case "field_access_expr":
    case "field_accessor_function_expr":
      return ["field read", ["function", "property"]];
    case "record_base_identifier":
      return ["other", [null]];
    case "type_annotation":
    case "port_annotation":
      return functionType(p.childForFieldName("typeExpression"))
        ? ["annotation", F]
        : ["annotation (value)", [null]];
    case "function_declaration_left": {
      const decl = p.parent!;
      const params = p.children.some((c) => c?.type !== "lower_case_identifier");
      const body = decl.childForFieldName("body");
      if (params) return ["function decl", F];
      if (
        body?.type === "anonymous_function_expr" ||
        (decl.parent && sigs(decl.parent).has(node.text))
      )
        return ["value decl (function)", F];
      return ["value decl", [null]];
    }
  }
  const owner = patternOwner(path);
  if (owner) {
    if (owner.type === "function_declaration_left" || owner.type === "anonymous_function_expr")
      return ["parameter decl", P];
    return ["pattern variable", [null, "property"]];
  }
  if (p.type === "value_qid") {
    const v = p.parent!;
    const call = v.parent;
    const qualified = p.children.some((c) => c?.type === "upper_case_identifier");
    if (call?.type === "function_call_expr" && same(call.childForFieldName("target"), v))
      return ["call", F];
    return qualified ? ["qualified", [null, "function"]] : ["other", [null]];
  }
  return ["other", [null]];
}

// ---- Elm's scopes, for the parameters' uses: a function's parameters are visible in its body, a
// lambda's in its body, a case branch's pattern in the branch, a `let`'s names in all of it.

const SCOPES: ScopeRules = {
  names: new Set(["lower_case_identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    const t = node.type;
    if (t === "value_declaration" || t === "anonymous_function_expr") return "function";
    if (t === "case_of_branch" || t === "let_in_expr") return "block";
    return undefined;
  },
  declares(path) {
    const p = up(path)!;
    // a `let`'s function or value: in the `let` (out of its own declaration's scope)
    if (p.type === "function_declaration_left") return { out: 1 };
    const owner = patternOwner(path);
    if (!owner) return undefined;
    if (owner.type === "case_of_branch") return true;
    // a `let`'s destructuring `( a, b ) = …`
    if (owner.type === "value_declaration") return { out: 1 };
    return undefined;
  },
  ignore(path) {
    const p = up(path)!;
    if (p.type === "value_qid")
      return p.node.children.some((c) => c?.type === "upper_case_identifier");
    return p.type !== "record_base_identifier";
  },
};

let parse: ((code: string) => Label[]) | undefined;

const NAMES = new Set(["lower_case_identifier", "upper_case_identifier"]);

const language: OracleLanguage = {
  name: "Elm",
  reference: `tree-sitter-elm ${REV.slice(0, 7)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("elm")).map((file) => ({ file, language: "elm" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      // (a file with a parse error: its names' roles are guesses, also outside the `ERROR`)
      if (tree.rootNode.hasError) {
        tree.delete();
        return [];
      }
      const out = labelTree(tree, NAMES, (path) =>
        path.at(-1)!.node.startIndex < path.at(-1)!.node.endIndex ? kind(path) : undefined,
      );
      withParameterUses(tree, out, SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "elm") };
  },
  rows: [
    "function decl",
    "annotation",
    "annotation (value)",
    "value decl (function)",
    "value decl",
    "call",
    "qualifier",
    "qualified",
    "field decl",
    "record field",
    "field read",
    "parameter decl",
    "parameter use",
    "pattern variable",
    "type variable",
    "export or import",
    "other",
  ],
  thresholds: {
    "function decl": 0.99,
    annotation: 0.99,
    "value decl (function)": 0.99,
    call: 0.99,
    "field decl": 0.99,
    "record field": 0.99,
    "field read": 0.99,
    "parameter decl": 0.99,
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "annotation (value)": 0.99,
    "value decl": 0.99,
    "pattern variable": 0.99,
    "type variable": 0.99,
    "export or import": 0.99,
    other: 0.99,
  },
};

export default language;
