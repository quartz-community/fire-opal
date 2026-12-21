// Groovy and Gradle, labelled by tree-sitter-groovy's syntax tree (murtaza64's, built from the
// revision nvim-treesitter pins: scripts/rich-oracle/new-clike/build.ts): each identifier's row is
// what the tree says it is, and the colour it should have the one Opal gives that kind in
// TypeScript (as Java's oracle): types, calls and member access the function colour, parameters,
// fields, named arguments and map keys the property colour. Gradle's files are Groovy's grammar
// (tokenized as Opal's `gradle`). nvim-treesitter's highlight query over the same tree is scored
// too. The grammar is loose (a command call `f x` and a declaration `T x` look alike; `implements`
// is an error): what it can't parse is left out.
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

const REV = "2a6ddd558b6aa39c5b77d8db9fe9baf817486b2c";
const SHA256 = "b94407a2ae6618b25df75c67eba30df22ae29520df4fa3139ba8cd9542e533d9";
const wasm = () =>
  Promise.resolve(
    sourceWasm("groovy", "https://github.com/murtaza64/tree-sitter-groovy", REV, SHA256),
  );

const F = ["function"];
const P = ["property"];
const IDS = new Set(["identifier"]);
const CALLS = new Set(["function_call", "juxt_function_call"]);
const FUNCTIONS = new Set(["function_definition", "function_declaration"]);

/** A closure that is code of its own (a lambda), not a class's or a function's body. */
const lambda = (node: import("web-tree-sitter").Node) => {
  const p = node.parent;
  return (
    node.type === "closure" &&
    !(
      p &&
      (p.type === "class_definition" || FUNCTIONS.has(p.type)) &&
      node.equals(p.childForFieldName("body")!)
    )
  );
};

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "groovy_import" || t === "groovy_package" || t === "groovy_doc") return undefined;
    if (t === "annotation") return ["annotation", [null, "function"]];
  }
  if (id.field === "name" && p.type === "class_definition") return ["type decl", F];
  if (id.field === "superclass" && (p.type === "class_definition" || p.type === "generic_param"))
    return ["type use", F];
  if (
    id.field === "type" &&
    (p.type === "declaration" || p.type === "parameter" || FUNCTIONS.has(p.type))
  )
    return ["type use", F];
  if (p.type === "type_with_generics" || p.type === "generics" || p.type === "array_type")
    return ["type use", F];
  if (id.field === "function" && FUNCTIONS.has(p.type)) return ["function decl", F];
  if (id.field === "function" && CALLS.has(p.type))
    // (`{ it * 2 }`: the grammar takes `it *2` for a command call)
    return id.node.text === "it" ? undefined : ["call", F];
  // (`this.x`: `this` is no named node)
  if (p.type === "dotted_identifier" && id.node.previousSibling) {
    if (g && CALLS.has(g.type) && p.field === "function") return ["call", F];
    return ["member access", ["property", "function"]];
  }
  if (p.type === "parameter" && id.field === "name") return ["parameter decl", P];
  if (p.type === "map_item" && id.field === "key") {
    // `f(a: 1)`, `apply plugin: 'x'`: a named argument; `[a: 1]`: a map's key (a string)
    if (g?.type === "argument_list") return ["named argument", P];
    return ["map key", [null, "property"]];
  }
  if (
    p.type === "declaration" &&
    id.field === "name" &&
    g?.type === "closure" &&
    path[k - 3]?.type === "class_definition"
  )
    return ["field decl", P];
  // a local variable, a field's use, `it`, a label: no colour, or the property colour
  if (id.node.text === "it" || id.node.text === "this") return undefined;
  return ["other", [null, "property"]];
}

// ---- Groovy's scopes, for the parameters' uses: functions and closures (their parameters; `it`
// when a closure declares none), each closure, and loops. A local is visible after its declaration.

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type) || lambda(node)) return "function";
    if (
      node.type === "closure" ||
      node.type === "for_loop" ||
      node.type === "for_in_loop" ||
      node.type === "try_statement"
    )
      return "block";
    return undefined;
  },
  implicit: (scope) =>
    lambda(scope) && !scope.namedChildren.some((c) => c?.type === "parameter_list") ? ["it"] : [],
  declares(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    if (p.type === "declaration" && id.field === "name") return { after: p.node };
    if (p.type === "for_in_loop" && id.field === "variable") return true;
    return undefined;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Groovy",
  reference: `tree-sitter-groovy @ ${REV.slice(0, 8)}'s syntax tree`,
  inputs: (only) =>
    only
      ? only.map((file) => ({ file, language: file.endsWith(".gradle") ? "gradle" : "groovy" }))
      : [
          ...corpus("groovy").map((file) => ({ file, language: "groovy" })),
          // (some repositories hold their licence's text as `LICENSE*.gradle`: no code)
          ...corpus("gradle")
            .filter((file) => !/\/LICENSE[^/]*\.gradle$/.test(file))
            .map((file) => ({ file, language: "gradle" })),
        ],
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "groovy") };
  },
  rows: [
    "type decl",
    "type use",
    "function decl",
    "call",
    "member access",
    "parameter decl",
    "parameter use",
    "named argument",
    "map key",
    "field decl",
    "annotation",
    "other",
  ],
  // (`other` and `call`: the grammar takes some command calls, `minSdkVersion 21`, for
  // declarations, and some declarations for command calls)
  thresholds: {
    "type use": 0.93,
    call: 0.94,
    "member access": 0.98,
    "parameter decl": 0.97,
    "parameter use": 0.97,
    "named argument": 0.95,
    "field decl": 0.8,
    other: 0.92,
  },
};

export default language;
