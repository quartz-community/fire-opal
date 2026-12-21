// PureScript, labelled by tree-sitter-purescript's syntax tree (postsolar's grammar, built from
// source at the revision nvim-treesitter pins): each name's row is what the tree says it is (a
// function's definition or signature, a call, a record's field, a field access, a parameter, a
// pattern's variable, …), and the colour it should have is the one Opal gives that kind in
// Haskell: functions and calls the function colour, parameters and fields the property colour,
// field reads (`property-access`) the function colour. nvim-treesitter's highlight query over the
// same tree is scored too, for comparison with an editor.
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

const REPO = "https://github.com/postsolar/tree-sitter-purescript";
const REV = "f541f95ffd6852fbbe88636317c613285bc105af";
const SHA256 = "dca8bc5c107d4c886ecad4150dba3e213236c9b13a98fe293d4d2a2ec583f01a";
const wasm = () => sourceWasm("purescript", REPO, REV, SHA256);

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** A pattern's node (looking up from a name to what the pattern belongs to). */
const isPattern = (t: string) => t.startsWith("pat_") || t === "patterns";

/** What a pattern's name belongs to (the node whose pattern it is, and its field there). */
function patternOwner(
  path: Step[],
  from = path.length - 1,
): { owner: Step; field: string | null } | undefined {
  for (let k = from; k > 0; k--)
    if (!isPattern(path[k - 1]!.type)) return { owner: path[k - 1]!, field: path[k]!.field };
  return undefined;
}

/** Whether a pattern's name (in `pat_name`, or a punned field) is a parameter. */
function role(path: Step[], from: number): "parameter" | "pattern" | undefined {
  const o = patternOwner(path, from);
  if (!o) return undefined;
  if (o.owner.type === "exp_lambda") return "parameter";
  if (o.owner.type === "function") return o.field === "patterns" ? "parameter" : "pattern";
  return "pattern";
}

/** Whether a type is a function's (`->` at its top, past `forall`s and constraints). */
function functionType(t: Node | null | undefined): boolean {
  while (t && t.type === "type_infix") {
    const ops = t.children.filter((c) => c?.type === "type_operator").map((c) => c!.text);
    if (ops.some((o) => o === "->" || o === "→")) return true;
    if (!ops.some((o) => o === "=>" || o === "⇒")) return false;
    t = t.namedChildren.at(-1);
  }
  return false;
}

/** The type of a signature (its child after `::`). */
const typeOf = (sig: Node) =>
  sig.namedChildren.find((c) => c && !same(c, sig.childForFieldName("name")));

/** The names a block's signatures give a function's type. */
const functionSigs = new WeakMap<object, Set<string>>();
function sigs(block: Node): Set<string> {
  const key = block as unknown as object;
  let s = functionSigs.get(key);
  if (s) return s;
  s = new Set();
  for (const c of block.namedChildren)
    if (c?.type === "signature" && functionType(typeOf(c)))
      s.add(c.childForFieldName("name")!.text);
  functionSigs.set(key, s);
  return s;
}

/** The name's row, and the colours it may have. */
function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const node = path.at(-1)!.node;
  const t = node.type;
  const p = node.parent!;
  if (t === "module") {
    // a qualified value's module (`M.f`): a part of its name
    return p.type === "qualified_variable" ? ["qualifier", [null, "function"]] : undefined;
  }
  for (let k = path.length - 2; k >= 0; k--) {
    const a = path[k]!.type;
    if (a === "exports" || a === "import") return ["export or import", [null]];
  }
  if (t === "type_variable") return ["type variable", [null]];
  if (t === "instance_name") return ["instance name", [null]];
  if (t === "field_name") {
    switch (p.type) {
      case "row_field":
        return ["field decl", P];
      case "record_field":
      case "record_update":
        return ["record field", P];
      case "pat_field": {
        if (p.namedChildren.length > 1) return ["record field", P];
        const r = role(path, path.length - 2);
        return r === "parameter" ? ["parameter decl", P] : ["punned field", [null, "property"]];
      }
    }
    return ["other field", [null, "property"]];
  }
  // a variable
  if (p.type === "exp_record_access" || p.type === "record_accessor") {
    // (`r.a.b`: every name after a `.`)
    const prev = node.previousSibling;
    if (prev?.type === ".") return ["field read", ["function", "property"]];
  }
  if (p.type === "signature" || p.type === "foreign_import") {
    if (!same(p.childForFieldName("name"), node)) return ["other", [null]];
    return functionType(typeOf(p)) ? ["signature", F] : ["signature (value)", [null]];
  }
  if (p.type === "function" && same(p.childForFieldName("name"), node)) {
    if (p.childForFieldName("patterns")) return ["function decl", F];
    const body = p.childForFieldName("rhs");
    if (body?.type === "exp_lambda" || (p.parent && sigs(p.parent).has(node.text)))
      return ["value decl (function)", F];
    return ["value decl", [null]];
  }
  if (p.type === "pat_name" || p.type === "pat_as") {
    const r = role(path, path.length - 1);
    if (r === "parameter") return ["parameter decl", P];
    if (r === "pattern") return ["pattern variable", [null, "property"]];
  }
  // a call: the function of an application (`f x`, `M.f x`)
  const target = p.type === "qualified_variable" ? p.parent : p;
  if (target?.type === "exp_name") {
    const app = target.parent;
    if (app?.type === "exp_apply" && same(app.namedChildren[0], target)) return ["call", F];
  }
  if (p.type === "qualified_variable") return ["qualified", [null, "function"]];
  return ["other", [null]];
}

// ---- PureScript's scopes, for the parameters' uses: a function's parameters (and its `where`'s
// names) are visible in all of its equation, a lambda's in its body, a case alternative's pattern
// in the alternative, `let`'s names in the `let`, a `do`'s `x <-` in the statements after it.

const SCOPES: ScopeRules = {
  names: new Set(["variable", "field_name"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    const t = node.type;
    if (t === "function" || t === "exp_lambda") return "function";
    if (t === "alt" || t === "exp_let_in" || t === "exp_do" || t === "exp_ado") return "block";
    return undefined;
  },
  declares(path) {
    const step = path.at(-1)!;
    const p = up(path)!;
    if (p.type === "function" && step.field === "name") return { out: 1 };
    if (step.type === "field_name" && (p.type !== "pat_field" || p.node.namedChildren.length > 1))
      return undefined;
    if (p.type !== "pat_name" && p.type !== "pat_as" && p.type !== "pat_field") return undefined;
    const o = patternOwner(path);
    if (!o) return undefined;
    if (o.owner.type === "alt") return true;
    if (o.owner.type === "bind_pattern") return { after: o.owner.node };
    if (o.owner.type === "function") return { out: 1 };
    return true;
  },
  ignore(path) {
    const step = path.at(-1)!;
    const p = up(path)!.type;
    if (step.type === "field_name") return true;
    if (p === "qualified_variable" || p === "signature" || p === "foreign_import") return true;
    if (
      (p === "exp_record_access" || p === "record_accessor") &&
      step.node.previousSibling?.type === "."
    )
      return true;
    for (let k = path.length - 2; k >= 0; k--) {
      const a = path[k]!.type;
      if (a === "exports" || a === "import") return true;
    }
    return false;
  },
};

let parse: ((code: string) => Label[]) | undefined;

const NAMES = new Set(["variable", "field_name", "type_variable", "instance_name", "module"]);

const language: OracleLanguage = {
  name: "PureScript",
  reference: `tree-sitter-purescript ${REV.slice(0, 7)}'s syntax tree`,
  inputs: (only) =>
    (only ?? corpus("purescript")).map((file) => ({ file, language: "purescript" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "purescript") };
  },
  rows: [
    "function decl",
    "signature",
    "signature (value)",
    "value decl (function)",
    "value decl",
    "call",
    "qualifier",
    "qualified",
    "field decl",
    "record field",
    "punned field",
    "other field",
    "field read",
    "parameter decl",
    "parameter use",
    "pattern variable",
    "type variable",
    "instance name",
    "export or import",
    "other",
  ],
  thresholds: {
    "function decl": 0.99,
    signature: 0.99,
    "value decl (function)": 0.99,
    call: 0.99,
    "field decl": 0.99,
    "record field": 0.99,
    "field read": 0.99,
    "parameter decl": 0.99,
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision; the misses are
    // the grammar's (`f :: Partial => …` and `e@(…)` patterns after a Unicode signature it reads as
    // types and patterns)
    "signature (value)": 0.99,
    "value decl": 0.99,
    "pattern variable": 0.97,
    "type variable": 0.98,
    "instance name": 0.99,
    "export or import": 0.99,
    other: 0.98,
  },
};

export default language;
