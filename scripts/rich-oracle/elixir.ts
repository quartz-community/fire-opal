// Elixir, labelled by tree-sitter-elixir's syntax tree (elixir-lang's grammar, built from the
// revision nvim-treesitter pins): each identifier's row is what the tree says it is, and the
// colour it should have is the one Opal gives that kind in Ruby and JavaScript: calls and member
// reads the function colour (`function`, `property-access`), parameters the property colour. The
// grammar has no parameter nodes (`def f(x)` is a call of `def`): the labeller finds them in the
// heads of `def`, `defp`, `defmacro`, … and of `fn` clauses (a pattern's names, not a pin's
// `^x`, a default's value after `\\` or a type after `::`). nvim-treesitter's highlight query
// over the same tree is scored too.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import {
  labelTree,
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";
import { type ScopeRules, up, withParameterUses } from "./scopes";

const REV = "2dbaf8faffd060ae5adf5d7bddcdcd66597b7093";
const SHA256 = "df969f35503064daf8581b5f71dc24b057388f9962e97844e6c1b3713381240a";
const wasm = () =>
  sourceWasm("elixir", "https://github.com/elixir-lang/tree-sitter-elixir", REV, SHA256);

const F = ["function"];
const P = ["property"];

const DEFS = new Set([
  "def",
  "defp",
  "defmacro",
  "defmacrop",
  "defguard",
  "defguardp",
  "defn",
  "defnp",
]);

/** A `def …`'s call node: its head (`f(x)`, `f(x) when …`), or null. */
function head(def: Node): Node | null {
  const args =
    def.childForFieldName("arguments") ?? def.namedChildren.find((c) => c?.type === "arguments");
  let h = args?.namedChild(0) ?? null;
  if (h?.type === "binary_operator" && h.childForFieldName("operator")?.type === "when")
    h = h.childForFieldName("left");
  return h;
}

/** Whether a call node is `def …` (its target one of `DEFS`). */
function isDef(n: Node | undefined): boolean {
  if (n?.type !== "call") return false;
  const t = n.childForFieldName("target");
  return t?.type === "identifier" && DEFS.has(t.text);
}

/**
 * Whether an identifier (by its path) is a name a parameter's pattern binds: walking up through
 * patterns (tuples, lists, maps, `=`, `|`, `<>`, a `::`'s left) to a `def` head's or an `fn`
 * clause's arguments.
 */
function parameter(path: Step[]): boolean {
  for (let k = path.length - 2; k >= 0; k--) {
    const s = path[k]!;
    const child = path[k + 1]!;
    switch (s.type) {
      case "tuple":
      case "list":
      case "map":
      case "map_content":
      case "struct":
      case "bitstring":
      case "keywords":
        continue;
      case "pair":
        if (child.field === "value") continue;
        return false;
      case "binary_operator": {
        const op = s.node.childForFieldName("operator")?.type;
        if (op === "=" || op === "|" || op === "<>" || op === "++" || op === ".." || op === "//")
          continue;
        if ((op === "::" || op === "\\\\" || op === "when") && child.field === "left") continue;
        // (`%{"key" => value}`)
        if (op === "=>" && child.field === "right") continue;
        return false;
      }
      case "arguments": {
        // (`a, b when g ->`: the guard wraps the clause's arguments)
        let p = path[k - 1];
        let up = 1;
        if (
          p?.type === "binary_operator" &&
          p.node.childForFieldName("operator")?.type === "when"
        ) {
          p = path[k - 2];
          up = 2;
        }
        if (p?.type === "stab_clause" && path[k - 1 - up]?.type === "anonymous_function")
          return true;
        if (up === 2) return false;
        // an `fn` clause's head
        if (p?.type === "stab_clause" && path[k - 2]?.type === "anonymous_function") return true;
        // `def f(…)`: the head's arguments
        if (p?.type === "call") {
          const def = path[k - 3]?.type === "call" ? path[k - 3] : path[k - 4];
          if (def && isDef(def.node) && head(def.node)?.id === p.node.id) return true;
          // a macro in a pattern (`doc_cons(x, y)`, a record): its arguments are the pattern's
          if (p.node.childForFieldName("target")?.type === "identifier") {
            k--;
            continue;
          }
        }
        return false;
      }
      default:
        return false;
    }
  }
  return false;
}

function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  const g = path[k - 2];
  if (p.type === "dot" && id.field === "right") {
    if (g?.type === "call" && g.node.namedChildren.some((c) => c?.type === "arguments"))
      return ["call", F];
    const left = p.node.childForFieldName("left");
    if (left?.type === "alias" || left?.type === "atom") return ["remote call", F];
    return ["member read", ["function", "property"]];
  }
  if (p.type === "call" && id.field === "target") {
    if (DEFS.has(id.node.text) || id.node.text === "defmodule") return ["keyword", ["keyword"]];
    const def = path[k - 3];
    if (def && isDef(def.node) && head(def.node)?.id === p.node.id) return ["function decl", F];
    if (
      g?.type === "binary_operator" &&
      isDef(path[k - 4]?.node) &&
      head(path[k - 4]!.node)?.id === p.node.id
    )
      return ["function decl", F];
    return ["local call", F];
  }
  if (p.type === "unary_operator" && p.node.childForFieldName("operator")?.type === "@")
    return ["module attribute", [null, "property", "function"]];
  if (p.type === "unary_operator" && p.node.childForFieldName("operator")?.type === "^")
    return ["other", [null, "property"]];
  if (id.node.text === "_") return ["placeholder", [null, "property"]];
  if (parameter(path)) return ["parameter decl", P];
  return ["other", [null, "property"]];
}

// ---- Elixir's scopes, for the parameters' uses: a `def`'s clause and an `fn`'s clause see their
// parameters; a case's, `receive`'s or `with`'s clause is a block whose pattern binds its names; a
// match `pat = …` binds the pattern's names after it, a `for`'s or `with`'s `pat <- …` likewise.

/** Whether an identifier is in a pattern that binds (`=`'s left, a clause's head, `<-`'s left). */
function binds(path: Step[]): { after?: Node } | undefined {
  for (let k = path.length - 2; k >= 0; k--) {
    const s = path[k]!;
    const child = path[k + 1]!;
    switch (s.type) {
      case "tuple":
      case "list":
      case "map":
      case "map_content":
      case "struct":
      case "bitstring":
      case "keywords":
        continue;
      case "pair":
        if (child.field === "value") continue;
        return undefined;
      case "unary_operator":
        return undefined;
      case "binary_operator": {
        const op = s.node.childForFieldName("operator")?.type;
        if ((op === "=" || op === "<-") && child.field === "left") return { after: s.node };
        if (op === "|" || op === "<>" || op === "++" || op === "=" || op === ".." || op === "//")
          continue;
        if (op === "::" && child.field === "left") continue;
        if (op === "when" && child.field === "left") continue;
        if (op === "=>" && child.field === "right") continue;
        return undefined;
      }
      case "arguments": {
        // a clause's head (`case`, `receive`, `cond`; `p when g`): binds in its clause
        const p = path[k - 1];
        const clause =
          p?.type === "binary_operator" && p.node.childForFieldName("operator")?.type === "when"
            ? path[k - 2]
            : p;
        return clause?.type === "stab_clause" ? {} : undefined;
      }
      default:
        return undefined;
    }
  }
  return undefined;
}

const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (isDef(node)) return "function";
    if (node.type === "stab_clause")
      return node.parent?.type === "anonymous_function" ? "function" : "block";
    if (node.type === "do_block" || node.type === "anonymous_function") return "block";
    return undefined;
  },
  declares(path) {
    const b = binds(path);
    return b === undefined ? undefined : b.after ? { after: b.after } : true;
  },
  ignore(path) {
    const id = path.at(-1)!;
    const p = up(path)!;
    return (
      (p.type === "dot" && id.field === "right") ||
      (p.type === "call" && id.field === "target") ||
      (p.type === "unary_operator" && p.node.childForFieldName("operator")?.type === "@")
    );
  },
};

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Elixir",
  reference: `tree-sitter-elixir @ ${REV.slice(0, 8)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("elixir")).map((file) => ({ file, language: "elixir" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out = withParameterUses(tree, labelTree(tree, SCOPES.names, kind), SCOPES);
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "elixir") };
  },
  rows: [
    "function decl",
    "call",
    "remote call",
    "local call",
    "member read",
    "parameter decl",
    "parameter use",
    "module attribute",
    "placeholder",
    "keyword",
    "other",
  ],
  thresholds: {
    call: 0.98,
    "remote call": 0.98,
    "member read": 0.98,
    "parameter decl": 0.96,
    "parameter use": 0.9,
    // names that aren't any of these keep Obsidian's colour (none): precision
    placeholder: 0.99,
    other: 0.99,
  },
};

export default language;
