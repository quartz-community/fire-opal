// C, labelled by tree-sitter-c's syntax tree (a pinned release): each identifier's row is what the
// tree says it is (a type, a parameter, a field, a member access, a call, a local, …), and the
// colour it should have is the one Opal gives that kind in TypeScript: types, calls and member
// access the function colour (`class-name`, `function`, `property-access`), parameters, fields,
// designators and enum constants the property colour, locals and labels none. Identifiers on
// preprocessor lines aren't scored (the rich tokens leave them alone). nvim-treesitter's
// highlight query over the same tree is scored too, for comparison with an editor.
//
// C++ (scripts/rich-oracle/cpp.ts) uses the same labeller over tree-sitter-cpp's tree.
import type { Node, Tree } from "web-tree-sitter";
import fs from "node:fs";
import { corpus } from "../../test/parity/corpus";
import {
  type Engine,
  labelTree,
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  pinned,
  type Step,
} from "./lib";
import { type ScopeKind, type ScopeRules, up, withParameterUses } from "./scopes";

const F = ["function"];
const P = ["property"];
const PLAIN = [null];
const IDS = new Set([
  "identifier",
  "type_identifier",
  "field_identifier",
  "statement_identifier",
  "namespace_identifier",
]);
/** Preprocessor lines: their names aren't scored. */
const PREPROCESSOR = new Set([
  "preproc_def",
  "preproc_function_def",
  "preproc_call",
  "preproc_include",
  "preproc_defined",
]);
/** `#if X` … `#endif`: the condition is a preprocessor line's, the rest is code. */
const PREPROCESSOR_CONDITIONS = new Set([
  "preproc_if",
  "preproc_ifdef",
  "preproc_elif",
  "preproc_elifdef",
]);
/** Declarators around a declared name: `*x`, `x[3]`, `(x)`, `x = 1`, `&x`, `x(int)`. */
const DECLARATORS = new Set([
  "pointer_declarator",
  "array_declarator",
  "parenthesized_declarator",
  "init_declarator",
  "reference_declarator",
  "variadic_declarator",
  "function_declarator",
  "attributed_declarator",
  "qualified_identifier",
  "destructor_name",
  "template_function",
  "abstract_function_declarator",
]);
const TYPE_DECLS = new Set([
  "struct_specifier",
  "union_specifier",
  "enum_specifier",
  "class_specifier",
  "alias_declaration",
  "concept_definition",
]);
const PARAMETERS = new Set([
  "parameter_declaration",
  "optional_parameter_declaration",
  "variadic_parameter_declaration",
]);
const TYPE_PARAMETERS = new Set([
  "type_parameter_declaration",
  "optional_type_parameter_declaration",
  "variadic_type_parameter_declaration",
  "template_template_parameter_declaration",
]);
const VARIABLES = new Set([
  "declaration",
  "for_range_loop",
  "condition_clause",
  "init_statement",
  "structured_binding_declarator",
  "catch_clause",
]);

/** A macro's name, by convention. */
const MACRO = /^[A-Z][A-Z0-9_]+$/;

/** The row of an identifier from its path in tree-sitter-c's (or -cpp's) syntax tree. */
export function kind(path: Step[]): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  // (a name tree-sitter inserted to recover from an error)
  if (id.node.startIndex === id.node.endIndex) return undefined;
  for (let a = k - 1; a >= 0; a--) {
    const t = path[a]!.type;
    if (PREPROCESSOR.has(t)) return undefined;
    if (PREPROCESSOR_CONDITIONS.has(t)) {
      const f = path[a + 1]!.field;
      if (f === "condition" || f === "name") return undefined;
    }
    if (t === "template_argument_list") return ["template argument", [...F, null]];
    // `class API A : B { … }` (a macro before the name): tree-sitter takes it for a function
    // whose body holds statements; its members' roles are guesses
    if (t === "function_definition") {
      const type = path[a]!.node.childForFieldName("type")?.type;
      if (type === "class_specifier" || type === "struct_specifier" || type === "union_specifier")
        return undefined;
    }
    // `bool a HB_UNUSED`: tree-sitter-cpp makes `a HB_UNUSED` a qualified name with a missing `::`
    if (t === "qualified_identifier" && path[a]!.node.hasError) return undefined;
    if (
      t === "attribute_declaration" ||
      t === "attribute_specifier" ||
      t === "ms_declspec_modifier"
    )
      return undefined;
    if (
      t === "using_declaration" ||
      t === "namespace_alias_definition" ||
      (t === "namespace_definition" && path[a + 1]!.field === "name")
    )
      return ["namespace", [...F, null]];
  }
  if (id.type === "namespace_identifier") return ["scope", [...F, null]];
  if (id.type === "statement_identifier") return ["label", PLAIN];
  const p = path[k - 1]!;
  if (id.type === "type_identifier") {
    if (id.field === "name" && TYPE_DECLS.has(p.type)) return ["type decl", F];
    if (TYPE_PARAMETERS.has(p.type)) return ["type decl", F];
    // `typedef … T;`: up through the declarators
    let a = k - 1;
    while (a > 0 && DECLARATORS.has(path[a]!.type)) a--;
    if (path[a]!.type === "type_definition" && path[a + 1]!.field === "declarator")
      return ["typedef name", F];
    return ["type use", F];
  }
  if (id.type === "field_identifier") {
    if (p.type === "field_expression" && id.field === "field")
      return ["field access", ["property", "function"]];
    if (p.type === "template_method" && path[k - 2]?.type === "field_expression")
      return ["field access", ["property", "function"]];
    if (p.type === "field_designator") return ["designator", P];
    if (p.type === "field_initializer") return ["member init", ["function", "property"]];
  }
  // a call: `f(`, `ns::f(`, `f<T>(`
  let e = k;
  while (
    e > 1 &&
    (path[e - 1]!.type === "qualified_identifier" || path[e - 1]!.type === "template_function") &&
    path[e]!.field === "name"
  )
    e--;
  if (path[e - 1]!.type === "call_expression" && path[e]!.field === "function") return ["call", F];
  if (p.type === "enumerator" && id.field === "name") return ["enum constant", P];
  // `int a UNUSED`, `T *p HB_UNUSED`: tree-sitter takes the macro after the name (an attribute)
  // for the declared name, and the name for an error (unlabelled): no row
  if (
    id.field === "declarator" &&
    id.node.previousSibling?.type === "ERROR" &&
    MACRO.test(id.node.text)
  )
    return undefined;
  // a declared name: up through its declarators to what declares it
  let a = k;
  let fn = false;
  let paren = false;
  while (a > 0 && DECLARATORS.has(path[a - 1]!.type)) {
    const up = path[a - 1]!;
    const via = path[a]!.field;
    // (an array's size, a default value: no part of the name)
    if (!(
      via === "declarator" ||
      via === "name" ||
      up.type === "parenthesized_declarator" ||
      up.type === "reference_declarator" ||
      up.type === "variadic_declarator" ||
      up.type === "destructor_name"
    ))
      break;
    if (up.type === "function_declarator" && path[a]!.field === "declarator" && !paren) fn = true;
    if (up.type === "parenthesized_declarator") paren = true;
    if (up.type === "qualified_identifier" && path[a]!.field !== "name") break;
    if (up.type === "init_declarator" && path[a]!.field !== "declarator") break;
    a--;
  }
  const owner = path[a - 1];
  const field = path[a]!.field;
  if (a < k || field === "declarator") {
    if (owner !== undefined && PARAMETERS.has(owner.type)) return ["parameter decl", P];
    if (fn && (owner?.type === "function_definition" || owner?.type === "declaration"))
      return ["function decl", F];
    if (owner?.type === "field_declaration") return fn ? ["function decl", F] : ["field decl", P];
    if (owner?.type === "function_definition") return ["function decl", F];
    if (owner !== undefined && VARIABLES.has(owner.type)) return ["variable decl", PLAIN];
  }
  if (id.type === "field_identifier") return ["other member", [null, "property", "function"]];
  // a local variable's or a field's use, a capture: no colour
  return ["other", PLAIN];
}

// ---- C's and C++'s scopes, for the parameters' uses: a function's definition and a lambda (their
// parameters), blocks, loops, `if`/`switch` (C++'s init statements), `catch`. A prototype's, a
// function pointer's or a function type's parameter list is a scope of its own: its names name
// nothing. A variable (the labeller's "variable decl") is visible from its declarator on (C's
// rule: `int x = x;` is the new `x`). A qualified name (`S::x`) is a member, not a variable.

const FUNCTIONS = new Set(["function_definition", "lambda_expression", "requires_expression"]);
const BLOCKS = new Set([
  "compound_statement",
  "for_statement",
  "for_range_loop",
  "if_statement",
  "while_statement",
  "switch_statement",
  "catch_clause",
]);
/** Declarators a definition's function declarator may be inside (`int *f(int a)`). */
const AROUND = new Set([
  "pointer_declarator",
  "reference_declarator",
  "parenthesized_declarator",
  "attributed_declarator",
]);

/** Whether a parameter list is a function definition's or a lambda's (their scope has it). */
function ownParameters(list: import("web-tree-sitter").Node): boolean {
  const d = list.parent;
  if (d?.type === "abstract_function_declarator") return d.parent?.type === "lambda_expression";
  if (d?.type !== "function_declarator")
    return list.parent?.type === "catch_clause" || list.parent?.type === "requires_expression";
  let n = d;
  while (n.parent && AROUND.has(n.parent.type)) n = n.parent;
  return n.parent?.type === "function_definition";
}

export const SCOPES: ScopeRules = {
  names: new Set(["identifier"]),
  parameterRows: new Set(["parameter decl"]),
  uses: { other: "parameter use" },
  scope(node) {
    if (FUNCTIONS.has(node.type)) return "function";
    if (BLOCKS.has(node.type)) return "block";
    if (node.type === "parameter_list" && !ownParameters(node)) return "block";
    return undefined;
  },
  declares: (path) => kind(path)?.[0] === "variable decl",
  ignore: (path) => up(path)!.type === "qualified_identifier",
};

/**
 * In a file tree-sitter can't parse whole, the resolver leaves the names in an error alone (a
 * parameter declared there binds nothing), and a declaration around an error may hold a function
 * whose parameters it takes for a function type's (`M(…) T f(int a) {`: `f(int a)` a parameter of
 * `M`'s): an "other" name that a name in an error or a parameter has is undecided (row
 * "unresolved": no colour or the parameter's).
 */
function unresolved(tree: Tree, labels: Label[]): void {
  const code = tree.rootNode.text;
  const names = new Set<string>();
  for (const e of tree.rootNode.descendantsOfType("ERROR"))
    for (const id of e?.descendantsOfType("identifier") ?? []) if (id) names.add(id.text);
  for (const l of labels) if (l.row === "parameter decl") names.add(code.slice(l.from, l.to));
  for (const l of labels)
    if (l.row === "other" && names.has(code.slice(l.from, l.to)))
      [l.row, l.expect] = ["unresolved", [null, "property"]];
}

/** C++ in a C file (headers): tree-sitter-c can't label it. */
const CPP = /::|\btemplate\s*<|\bnamespace\s|\bclass\s+\w+\s*[:{]/;

/** An oracle for C or C++ from a tree-sitter grammar's pinned release. */
export function oracle(
  name: string,
  language: string,
  grammar: string,
  tag: string,
  sha256: string,
  nvim: string,
): OracleLanguage {
  const wasm = () =>
    pinned(
      `https://github.com/tree-sitter/tree-sitter-${grammar}/releases/download/${tag}/tree-sitter-${grammar}.wasm`,
      `tree-sitter/tree-sitter-${grammar}-${tag}.wasm`,
      sha256,
    );
  return treeOracle({
    name,
    language,
    wasm,
    reference: `tree-sitter-${grammar} ${tag}'s syntax tree`,
    nvim,
  });
}

/** What a language that extends C or C++ changes in their oracle (scripts/rich-oracle/glsl.ts, …). */
export interface Extension {
  name: string;
  /** The Opal language its files are tokenized as. */
  language: string;
  /** The grammar's wasm (fetched or built, pinned). */
  wasm: () => Promise<string>;
  reference: string;
  /** nvim-treesitter's query; none: no editor column. */
  nvim?: string;
  /** The row of an identifier before C's labeller (`undefined`: C's; `null`: no row). */
  kind?: (path: Step[]) => [string, Array<string | null>] | null | undefined;
  /** Identifier node types besides C's. */
  ids?: string[];
  /** Only files tree-sitter parses whole are scored (its error recovery mislabels whole methods). */
  clean?: boolean;
  /** Files of the corpus in another language (HLSL and Metal in a GLSL project's tree). */
  skip?: (file: string) => boolean;
  /** The scope a node opens besides C's (Objective-C's methods, blocks); null: none. */
  scope?: (node: Node) => ScopeKind | null | undefined;
  /** Rows besides C's (at the start). */
  rows?: string[];
  thresholds?: Record<string, number>;
}

/** The rich tokens' lowest shares (C's, C++'s, and their dialects' unless they say otherwise). */
export const C_THRESHOLDS: Record<string, number> = {
  // (most misses: tree-sitter's, macros it takes for types: `API int f(`, `TEST(A, B)`;
  // `a<b> c;`, `a *b;` stay ambiguous)
  "type use": 0.88,
  "field access": 0.99,
  "field decl": 0.97,
  "parameter decl": 0.99,
  // (its misses: parameters the refiner doesn't declare, Prism's `generic-function` across
  // `a < b; … operator>(`)
  "parameter use": 0.995,
  designator: 0.95,
  label: 0.995,
  "variable decl": 0.995,
  other: 0.995,
};

/** An oracle for C, C++ or a language that extends them, from its tree-sitter grammar's tree. */
export function treeOracle(x: Extension): OracleLanguage {
  const { language } = x;
  const ids = x.ids ? new Set([...IDS, ...x.ids]) : IDS;
  const extra = x.kind;
  const label: typeof kind = extra
    ? (path) => {
        const k = extra(path);
        return k === null ? undefined : (k ?? kind(path));
      }
    : kind;
  const scope = x.scope;
  const scopes: ScopeRules = extra
    ? {
        ...SCOPES,
        scope: scope
          ? (node) => {
              const k = scope(node);
              return k === null ? undefined : (k ?? SCOPES.scope(node));
            }
          : SCOPES.scope,
        declares: (path) => label(path)?.[0] === "variable decl",
      }
    : SCOPES;
  let parse: ((code: string) => Label[]) | undefined;
  return {
    name: x.name,
    reference: x.reference,
    inputs: (only) =>
      (only ?? corpus(language))
        .filter((file) => language !== "c" || !CPP.test(fs.readFileSync(file, "utf8")))
        .filter((file) => only !== undefined || !x.skip?.(file))
        .map((file) => ({ file, language })),
    async setup() {
      const { parser: p } = await parser(await x.wasm());
      parse = (code) => {
        const tree = p.parse(code)!;
        if (x.clean && tree.rootNode.hasError) {
          tree.delete();
          return [];
        }
        const out = withParameterUses(tree, labelTree(tree, ids, label), scopes);
        if (tree.rootNode.hasError) unresolved(tree, out);
        tree.delete();
        return out;
      };
    },
    labels: (code) => parse!(code),
    async engines(): Promise<Record<string, Engine>> {
      if (x.nvim === undefined) return {};
      return { "tree-sitter": await nvimHighlighter(await x.wasm(), x.nvim) };
    },
    rows: [
      ...(x.rows ?? []),
      "type decl",
      "typedef name",
      "type use",
      "template argument",
      "scope",
      "namespace",
      "function decl",
      "call",
      "field access",
      "field decl",
      "designator",
      "enum constant",
      "member init",
      "parameter decl",
      "parameter use",
      "unresolved",
      "other member",
      "label",
      "variable decl",
      "other",
    ],
    thresholds: x.thresholds ?? C_THRESHOLDS,
  };
}

export default oracle(
  "C",
  "c",
  "c",
  "v0.24.2",
  "83e8d7902b9d7f8c7c5cd4bd9acb5c7eb5faf42c09f85546b183964d3b5f48f9",
  "c",
);
