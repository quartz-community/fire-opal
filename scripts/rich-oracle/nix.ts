// Nix, labelled by tree-sitter-nix's syntax tree (nix-community's grammar, built from source at the
// revision nvim-treesitter pins): each identifier's row is what the tree says it is (an attribute
// set's key, a select's attribute, a call's function, a lambda's parameter, …), and the colour it
// should have is the one Opal gives that kind in JavaScript: keys and parameters the property
// colour, selects (`property-access`) and calls the function colour. nvim-treesitter's highlight
// query over the same tree is scored too, for comparison with an editor.
//
// Parameters' uses come from a resolver of Nix's own scopes (not scopes.ts: a `let`'s and a
// `rec { }`'s names are visible in all of it, before their bindings too): a lambda's parameters
// (`x:`, `{ a, b ? d, ... }@args:`) are visible in its formals' defaults and its body; a `let`
// and a `rec` set hide the names they bind; `with` hides nothing (Nix's lexical names win over a
// `with`'s), so it changes no parameter's use.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, sourceWasm } from "./lib";

const REPO = "https://github.com/nix-community/tree-sitter-nix";
const REV = "a122db16a4d7886c838f5ecc2183d38e35fdb921";
const SHA256 = "9422fc340d4dcb9dca5eff3324938a62c9ab905e668bc50e9da48238739ff1f9";
const wasm = () => sourceWasm("nix", REPO, REV, SHA256);

const F = ["function"];
const P = ["property"];

/** The names a binding set binds: each binding's first attribute and the inherited names. */
function bound(set: Node | null): string[] {
  const out: string[] = [];
  if (!set) return out;
  for (const b of set.namedChildren) {
    if (!b) continue;
    if (b.type === "binding") {
      const first = b.childForFieldName("attrpath")?.namedChildren[0];
      if (first?.type === "identifier") out.push(first.text);
    } else if (b.type === "inherit" || b.type === "inherit_from") {
      for (const a of b.childForFieldName("attrs")?.namedChildren ?? [])
        if (a?.type === "identifier") out.push(a.text);
    }
  }
  return out;
}

const childOf = (node: Node, type: string) => node.namedChildren.find((c) => c?.type === type);

/** Labels every identifier of the tree; `errors` counts the `ERROR`s around (their names left out). */
function label(root: Node): Label[] {
  const out: Label[] = [];
  const add = (n: Node, row: string, expect: Array<string | null>) =>
    out.push({ from: n.startIndex, to: n.endIndex, row, expect });
  // (iterative: deep trees overflow a recursion) a node, its environment (name -> parameter), and
  // whether it is inside an ERROR
  const stack: Array<[Node, Map<string, boolean>, boolean]> = [[root, new Map(), false]];
  const extend = (env: Map<string, boolean>, names: string[], param: boolean) => {
    if (!names.length) return env;
    const e = new Map(env);
    for (const n of names) e.set(n, param);
    return e;
  };
  while (stack.length) {
    const [node, outer, inError] = stack.pop()!;
    const error = inError || node.type === "ERROR";
    let env = outer;
    const t = node.type;
    if (t === "function_expression") {
      const names: string[] = [];
      const universal = node.childForFieldName("universal");
      if (universal) names.push(universal.text);
      for (const f of node.childForFieldName("formals")?.namedChildren ?? [])
        if (f?.type === "formal") names.push(f.childForFieldName("name")!.text);
      env = extend(env, names, true);
    } else if (t === "let_expression" || t === "rec_attrset_expression") {
      env = extend(env, bound(childOf(node, "binding_set") ?? null), false);
    }
    if (t === "identifier" && !error) {
      const p = node.parent!;
      const pt = p.type;
      if (pt === "formal" || (pt === "function_expression" && node.text !== "")) {
        add(node, "parameter decl", P);
      } else if (pt === "attrpath") {
        const g = p.parent!;
        if (g.type === "binding") {
          const set = g.parent?.parent;
          const first = p.namedChildren[0]?.id === node.id;
          if (set?.type === "let_expression" && first) add(node, "let name", [null]);
          else add(node, "attr key", P);
        } else if (g.type === "select_expression") add(node, "select", F);
        else if (g.type === "has_attr_expression") add(node, "has attr", [null, "function"]);
        else add(node, "other", [null]);
      } else if (pt === "inherited_attrs") {
        add(node, "inherit", [null, "property"]);
      } else if (pt === "variable_expression") {
        const g = p.parent;
        const call = g?.type === "apply_expression" && g.childForFieldName("function")?.id === p.id;
        if (call) add(node, "call", F);
        else if (env.get(node.text) === true) add(node, "parameter use", P);
        else add(node, "other", [null]);
      } else add(node, "other", [null]);
    }
    for (let i = node.childCount - 1; i >= 0; i--) {
      const c = node.child(i);
      if (c) stack.push([c, env, error]);
    }
  }
  return out;
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Nix",
  reference: `tree-sitter-nix ${REV.slice(0, 7)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("nix")).map((file) => ({ file, language: "nix" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = label(tree.rootNode);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "nix") };
  },
  rows: [
    "attr key",
    "let name",
    "select",
    "has attr",
    "inherit",
    "call",
    "parameter decl",
    "parameter use",
    "other",
  ],
  thresholds: {
    "attr key": 0.99,
    select: 0.99,
    call: 0.99,
    "parameter decl": 0.99,
    // (the misses: interpolations Prism's grammar doesn't nest, `"${(f (x: "${x}"))}"`)
    "parameter use": 0.99,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "let name": 0.99,
    inherit: 0.99,
    "has attr": 0.95,
    other: 0.99,
  },
};

export default language;
