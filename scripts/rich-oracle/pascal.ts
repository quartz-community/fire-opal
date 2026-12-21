// Pascal, labelled by tree-sitter-pascal's syntax tree (Isopod's grammar, built from source at the
// release nvim-treesitter pins): each identifier's row is what the tree says it is (a type, a
// call, a parameter, a field, a member, …), and the colour it should have is the one Opal gives
// that kind in JavaScript and Python: types, calls and members the function colour (`class-name`,
// `function`, `property-access`), parameters and fields the property colour. nvim-treesitter's
// highlight query over the same tree is scored too, for comparison with an editor.
//
// Parameters' uses come from a resolver of Pascal's own scopes (not scopes.ts: Pascal's names are
// case-insensitive): a routine's parameters are visible in its declarations and its body (and the
// routines nested there), unless a nested routine's parameter or local declaration of the same
// name hides them; `on E: X do` declares `E` in its handler. In a `with` statement's body a name
// may be a field of the record it opens: a parameter's use there is a row of its own, which may
// stay plain.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, sourceWasm } from "./lib";

const REPO = "https://github.com/Isopod/tree-sitter-pascal";
/** v0.10.3, the tag nvim-treesitter pins. */
const REV = "3a274dce7346b7d5e3238ff7450e0a45c0701d78";
const SHA256 = "a3fc14a7c7e7ceef0d86b0994617fce1d5b907bf516ffaa0cb377a32dec21370";
const wasm = () => sourceWasm("pascal", REPO, REV, SHA256);

const F = ["function"];
const P = ["property"];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** Nodes of a type (an identifier in one is a type's name). */
const TYPES = new Set(["typeref", "typerefTpl", "typerefArgs", "typerefDot", "typerefPtr"]);

/** The identifier's row and colours, but for a parameter's use (decided by the resolver). */
function kind(node: Node): [string, Array<string | null>] {
  const p = node.parent!;
  const g = p.parent;
  const t = p.type;
  const field = (n: Node, name: string) => n.childrenForFieldName(name).some((c) => same(c, node));
  if (t === "moduleName") return ["module", [null]];
  if (t === "declType" && field(p, "name")) return ["type decl", F];
  if (t === "declEnumValue") return ["enum value", [null]];
  if (t === "declField" && field(p, "name")) return ["field decl", P];
  if (t === "declProp" && field(p, "name")) return ["property decl", P];
  if (t === "declProp") return ["property accessor", [null]];
  if (t === "declArg" && field(p, "name")) return ["parameter decl", P];
  if ((t === "declVar" || t === "declConst") && field(p, "name")) return ["variable decl", [null]];
  if (t === "declProc" && field(p, "name")) return ["function decl", F];
  if (t === "genericDot" && g?.type === "declProc") {
    // `procedure TFoo.Bar(…)`: the class, the method
    return field(p, "rhs") && same(g.childForFieldName("name"), p)
      ? ["function decl", F]
      : ["method's class", F];
  }
  if (t === "exceptionHandler") {
    if (field(p, "variable")) return ["variable decl", [null]];
    return ["type", F];
  }
  if (TYPES.has(t) || t === "declClass" || (t === "type" && g?.type !== "declEnum"))
    return ["type", F];
  if (t === "exprCall" && field(p, "entity")) return ["call", F];
  if (t === "inherited") return ["call", F];
  if (t === "statement") return ["call", F];
  if (t === "exprDot" && field(p, "rhs")) {
    if (g?.type === "exprCall" && same(g.childForFieldName("entity"), p)) return ["call", F];
    if (g?.type === "statement") return ["call", F];
    return ["member", ["property", "function"]];
  }
  if (t === "recInitializerField") return ["record field", [null, "property"]];
  if (t === "caseLabel") return ["case label", [null]];
  if (t === "declLabel" || t === "label" || t === "goto") return ["label", [null]];
  return ["other", [null]];
}

const ROUTINE = new Set(["defProc", "lambda"]);

/** The names a routine declares: its parameters, and its local declarations (lower case). */
function declared(node: Node): { params: string[]; locals: string[] } {
  const params: string[] = [];
  const locals: string[] = [];
  const header = node.type === "defProc" ? node.childForFieldName("header") : node;
  for (const args of header?.childrenForFieldName("args") ?? [])
    for (const a of args?.namedChildren ?? [])
      if (a?.type === "declArg")
        for (const n of a.childrenForFieldName("name")) params.push(n.text.toLowerCase());
  for (const local of node.childrenForFieldName("local"))
    for (const d of local?.namedChildren ?? []) {
      if (!d) continue;
      if (d.type === "declVar" || d.type === "declConst" || d.type === "declType")
        for (const n of d.childrenForFieldName("name")) locals.push(n.text.toLowerCase());
      else if (d.type === "defProc" || d.type === "declProc") {
        const name = (d.type === "defProc" ? d.childForFieldName("header") : d)?.childForFieldName(
          "name",
        );
        if (name?.type === "identifier") locals.push(name.text.toLowerCase());
      }
    }
  return { params, locals };
}

/** Labels every identifier outside an ERROR, with the parameters' uses. */
function label(root: Node): Label[] {
  const out: Label[] = [];
  // (iterative: deep trees overflow a recursion) a node, its environment (lower-case name ->
  // parameter), whether it is in a `with`'s body, and whether it is inside an ERROR
  const stack: Array<[Node, Map<string, boolean>, boolean, boolean]> = [
    [root, new Map(), false, false],
  ];
  while (stack.length) {
    const [node, outer, inWith, inError] = stack.pop()!;
    const error = inError || node.type === "ERROR";
    let env = outer;
    let withBody = inWith;
    if (ROUTINE.has(node.type)) {
      const { params, locals } = declared(node);
      env = new Map(env);
      for (const n of params) env.set(n, true);
      for (const n of locals) env.set(n, false);
    } else if (node.type === "exceptionHandler") {
      const v = node.childForFieldName("variable");
      if (v) {
        env = new Map(env);
        env.set(v.text.toLowerCase(), false);
      }
    }
    if (node.type === "identifier" && !error && node.parent) {
      const [row, expect] = kind(node);
      if (row === "other" && env.get(node.text.toLowerCase()) === true)
        out.push({
          from: node.startIndex,
          to: node.endIndex,
          row: inWith ? "parameter use in with" : "parameter use",
          expect: inWith ? [null, "property"] : P,
        });
      else out.push({ from: node.startIndex, to: node.endIndex, row, expect });
    }
    for (let i = node.childCount - 1; i >= 0; i--) {
      const c = node.child(i);
      if (!c) continue;
      // a `with`'s body: its names may be fields
      withBody = inWith || (node.type === "with" && same(node.childForFieldName("body"), c));
      stack.push([c, env, withBody, error]);
    }
  }
  return out;
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Pascal",
  reference: `tree-sitter-pascal ${REV.slice(0, 7)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("pascal")).map((file) => ({ file, language: "pascal" })),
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "pascal") };
  },
  rows: [
    "type decl",
    "type",
    "method's class",
    "function decl",
    "call",
    "member",
    "field decl",
    "property decl",
    "parameter decl",
    "parameter use",
    "parameter use in with",
    "variable decl",
    "enum value",
    "property accessor",
    "record field",
    "case label",
    "label",
    "module",
    "other",
  ],
  thresholds: {
    "type decl": 0.99,
    // (the misses: the grammar's own, a record field's subrange type `hours: 0..23`)
    type: 0.98,
    "method's class": 0.98,
    "function decl": 0.99,
    call: 0.99,
    member: 0.97,
    "field decl": 0.98,
    "parameter decl": 0.98,
    "parameter use": 0.98,
    // names that aren't any of these keep Obsidian's colour (none): precision (the misses: names
    // the grammar mislabels, Extended Pascal's `protected x` parameters, nested records' fields)
    "parameter use in with": 0.99,
    "variable decl": 0.98,
    "enum value": 0.99,
    "property accessor": 0.99,
    "case label": 0.99,
    label: 0.99,
    module: 0.99,
    other: 0.99,
  },
};

export default language;
