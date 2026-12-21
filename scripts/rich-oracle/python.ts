// Python, labelled by tree-sitter-python's syntax tree (a pinned release): each identifier's row
// is what the tree says it is (a parameter, a type in an annotation, a base class, a call, an
// attribute, a class field, …), and the colour it should have is the one Opal gives that kind in
// JavaScript and TypeScript: types, calls and functions the function colour (`class-name`,
// `function`, `property-access`), parameters, keyword arguments and fields the property colour,
// attributes either. nvim-treesitter's highlight query over the same tree is scored too, for
// comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";

const TAG = "v0.25.0";
const SHA256 = "16108b50df4ee9a30168794252ab55e7c93bfc5765d7fa0aa3e335752c515f47";

const F = ["function"];
const P = ["property"];

/** Nodes a type, base or exception doesn't reach past (looking up from an identifier). */
const STOP = new Set([
  "argument_list",
  "keyword_argument",
  "block",
  "module",
  "expression_statement",
  "lambda",
  "parameters",
  "default_parameter",
  "typed_default_parameter",
]);

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** The identifier's row, and the colours it may have; undefined to leave it out. */
function kind(node: Node): [string, Array<string | null>] {
  const p = node.parent!;
  const g = p.parent;
  // imports: left alone by the rich tokens
  for (let n: Node | null = p; n; n = n.parent) {
    if (n.type === "import_statement" || n.type === "import_from_statement")
      return ["import", [null, "function"]];
    if (n.type === "block" || n.type === "module") break;
  }
  // f-strings: left alone by the rich tokens
  for (let n: Node | null = p; n; n = n.parent) {
    if (n.type === "interpolation") return ["in f-string", [null]];
    if (n.type === "block" || n.type === "module") break;
  }
  // `case Point(x=0)`: the class
  if (p.type === "dotted_name" && g?.type === "class_pattern") return ["class pattern", F];
  // `case Color.RED`: a value pattern's attributes
  if (p.type === "dotted_name" && !same(p.firstNamedChild, node))
    for (let n: Node | null = g; n; n = n.parent) {
      if (n.type === "case_clause") return ["attribute", ["property", "function"]];
      if (n.type === "block" || n.type === "module") break;
    }
  if (p.type === "keyword_argument" && same(p.childForFieldName("name"), node))
    return ["keyword argument", P];
  const params = (n: Node | null) => n?.type === "parameters" || n?.type === "lambda_parameters";
  if (
    params(p) ||
    ((p.type === "default_parameter" || p.type === "typed_default_parameter") &&
      same(p.childForFieldName("name"), node)) ||
    (p.type === "typed_parameter" && !same(p.childForFieldName("type"), node)) ||
    ((p.type === "list_splat_pattern" || p.type === "dictionary_splat_pattern") &&
      (params(g) || g?.type === "typed_parameter"))
  )
    return ["parameter decl", P];
  if (p.type === "function_definition" && same(p.childForFieldName("name"), node))
    return ["function decl", F];
  if (p.type === "class_definition" && same(p.childForFieldName("name"), node))
    return ["type decl", F];
  if (p.type === "call" && same(p.childForFieldName("function"), node)) return ["call", F];
  if (
    p.type === "attribute" &&
    same(p.childForFieldName("attribute"), node) &&
    g?.type === "call" &&
    same(g.childForFieldName("function"), p)
  )
    return ["call", F];
  // a type (annotation, return type), a base class, an exception
  for (let n: Node = node, up = p; up; n = up, up = up.parent!) {
    if (up.type === "type") return ["type use", F];
    if (up.type === "class_definition") {
      if (same(up.childForFieldName("superclasses"), n)) return ["base class", F];
      break;
    }
    if (up.type === "argument_list" && up.parent?.type === "class_definition")
      return ["base class", F];
    if (up.type === "except_clause") {
      if (same(up.childForFieldName("value"), n)) return ["exception", F];
      break;
    }
    if (up.type === "as_pattern_target" || up.type === "as_pattern_alias") break;
    if (up.type === "as_pattern" && same(up.childForFieldName("alias"), n)) break;
    if (STOP.has(up.type)) break;
  }
  if (p.type === "attribute" && same(p.childForFieldName("attribute"), node))
    return ["attribute", ["property", "function"]];
  // a class field: `x = …`, `x: T = …` directly in a class body
  if (
    p.type === "assignment" &&
    same(p.childForFieldName("left"), node) &&
    g?.type === "expression_statement" &&
    g.parent?.type === "block" &&
    g.parent.parent?.type === "class_definition"
  )
    return ["class field", P];
  // a parameter's use: the property colour (as its declaration); any other name (a variable): no
  // colour, or the property colour
  const use = resolvesToParameter(node);
  if (use === 1) return ["parameter use", P];
  if (use === 2) return ["parameter use in a nested function", P];
  return ["other", [null, "property"]];
}

// ---- Python's scopes, for the parameter uses: a name refers to the innermost function, lambda,
// comprehension or class scope that binds it anywhere (Python's rule: an assignment anywhere in a
// function makes the name its own), skipping class scopes from inside nested functions.

const COMPREHENSIONS = new Set([
  "list_comprehension",
  "set_comprehension",
  "dictionary_comprehension",
  "generator_expression",
]);
const SCOPES = new Set(["function_definition", "lambda", "class_definition", ...COMPREHENSIONS]);
/** Nodes a binding target is made of (`a, (b, *c) = …`). */
const TARGET_PARTS = new Set([
  "pattern_list",
  "tuple_pattern",
  "list_pattern",
  "list_splat_pattern",
  "tuple",
  "list",
  "expression_list",
  "parenthesized_expression",
  "list_splat",
]);

interface ScopeInfo {
  params: Set<string>;
  bound: Set<string>;
  /** `global`/`nonlocal` names: left out (not parameters' uses). */
  declared: Set<string>;
}
const scopes = new Map<number, ScopeInfo>();

/** The scope a node's code is in (its innermost scope node), from the child it is in. */
function scopeOf(node: Node): Node | undefined {
  for (let n: Node = node, up = node.parent; up; n = up, up = up.parent) {
    if (!SCOPES.has(up.type)) continue;
    if (
      up.type === "function_definition" ||
      up.type === "lambda" ||
      up.type === "class_definition"
    ) {
      if (same(up.childForFieldName("body"), n)) return up;
      continue; // a name, a default, an annotation, a decorator, a base: the code around it
    }
    // a comprehension: all but its first iterable
    const first = up.namedChildren.find((c) => c?.type === "for_in_clause");
    if (first && same(first, n) && same(first.childForFieldName("right"), descendantOn(n, node)))
      continue;
    return up;
  }
  return undefined;
}

/** The child of `parent` on the way down to `node`. */
function descendantOn(parent: Node, node: Node): Node | undefined {
  let n: Node | null = node;
  while (n && n.parent && !same(n.parent, parent)) n = n.parent;
  return n ?? undefined;
}

/** Whether an identifier is bound where it is (an assignment's target, `for x`, `as x`, …). */
function isBinding(node: Node): boolean {
  const p = node.parent!;
  if (
    (p.type === "function_definition" || p.type === "class_definition") &&
    same(p.childForFieldName("name"), node)
  )
    return true;
  if (p.type === "named_expression" && same(p.childForFieldName("name"), node)) return true;
  if (p.type === "aliased_import" && same(p.childForFieldName("alias"), node)) return true;
  if (p.type === "dotted_name" && same(p.firstNamedChild, node)) {
    const g = p.parent;
    if (g?.type === "import_statement") return true;
    if (g?.type === "import_from_statement" && !same(g.childForFieldName("module_name"), p))
      return true;
    if (g?.type === "aliased_import") return false;
  }
  if (p.type === "as_pattern_target") return true;
  if (p.type === "as_pattern" && same(p.childForFieldName("alias"), node)) return true;
  if (p.type === "except_clause" && same(p.childForFieldName("alias"), node)) return true;
  if (p.type === "case_pattern" || p.type === "keyword_pattern") return true;
  let t: Node = node;
  while (t.parent && TARGET_PARTS.has(t.parent.type)) t = t.parent;
  const up = t.parent;
  if (!up) return false;
  if (
    (up.type === "assignment" ||
      up.type === "augmented_assignment" ||
      up.type === "for_statement" ||
      up.type === "for_in_clause") &&
    same(up.childForFieldName("left"), t)
  )
    return true;
  if (up.type === "delete_statement") return true;
  return false;
}

/** What a scope binds: its parameters, and every name bound in its own code. */
function infoOf(s: Node): ScopeInfo {
  let info = scopes.get(s.id);
  if (info) return info;
  info = { params: new Set(), bound: new Set(), declared: new Set() };
  scopes.set(s.id, info);
  const params = s.type === "class_definition" ? null : s.childForFieldName("parameters");
  // a parameter's name: `a`, `*a`, `**a`, `a: T`, `*a: T`, `a=1`, `a: T = 1`
  const nameOf = (c: Node | null | undefined): Node | undefined => {
    if (!c) return undefined;
    if (c.type === "identifier") return c;
    if (
      c.type === "typed_parameter" ||
      c.type === "list_splat_pattern" ||
      c.type === "dictionary_splat_pattern"
    )
      return nameOf(c.firstNamedChild);
    return nameOf(c.childForFieldName("name"));
  };
  if (params)
    for (const c of params.namedChildren) {
      const id = nameOf(c);
      if (id) info.params.add(id.text);
    }
  // its own code: the body (a comprehension: all of it), not nested scopes' own code
  const walk = (n: Node) => {
    for (const c of n.namedChildren) {
      if (!c) continue;
      if (c.type === "identifier") {
        if (isBinding(c) && scopeOf(c)?.id === s.id) info!.bound.add(c.text);
        continue;
      }
      if (c.type === "global_statement" || c.type === "nonlocal_statement") {
        for (const x of c.namedChildren) if (x?.type === "identifier") info!.declared.add(x.text);
        continue;
      }
      walk(c);
    }
  };
  if (COMPREHENSIONS.has(s.type)) walk(s);
  else {
    const body = s.childForFieldName("body");
    if (body) walk(body);
    // a function's and class's name binds in the code around it (`scopeOf` sorts that out)
  }
  return info;
}

/**
 * Whether a name (not a declaration) refers to a function's or lambda's parameter: 0 no, 1 yes,
 * 2 yes, from a `def` or `class` body nested in that function (a closure's use).
 */
function resolvesToParameter(node: Node): 0 | 1 | 2 {
  const name = node.text;
  let fromFunction = false;
  let nested = false;
  for (let s = scopeOf(node); s; s = scopeOf(s)) {
    if (s.type === "class_definition" && fromFunction) continue;
    const info = infoOf(s);
    if (info.declared.has(name)) return 0;
    if (info.params.has(name)) return nested ? 2 : 1;
    if (info.bound.has(name)) return 0;
    if (s.type !== "class_definition") fromFunction = true;
    if (s.type === "function_definition" || s.type === "class_definition") nested = true;
  }
  return 0;
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Python",
  reference: `tree-sitter-python ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("python")).map((file) => ({ file, language: "python" })),
  async setup() {
    const { parser: p } = await parser(await releaseWasm("python", TAG, SHA256));
    parse = (code) => {
      const tree = p.parse(code)!;
      scopes.clear();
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
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    const wasm = await releaseWasm("python", TAG, SHA256);
    return { "tree-sitter": await nvimHighlighter(wasm, "python") };
  },
  rows: [
    "type decl",
    "type use",
    "base class",
    "exception",
    "function decl",
    "call",
    "attribute",
    "class field",
    "parameter decl",
    "keyword argument",
    "parameter use",
    "parameter use in a nested function",
    "import",
    "in f-string",
    "class pattern",
    "other",
  ],
  thresholds: {
    "type use": 0.95,
    "base class": 0.95,
    exception: 0.95,
    call: 0.95,
    attribute: 0.95,
    "class field": 0.97,
    "parameter decl": 0.95,
    "keyword argument": 0.95,
    "parameter use": 0.995,
    // (closures: plain where the nested body binds the name, anywhere in it)
    "parameter use in a nested function": 0.95,
    // names that aren't any of these keep Obsidian's colour (none): precision
    other: 0.99,
  },
};

export default language;
