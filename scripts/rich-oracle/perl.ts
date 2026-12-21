// Perl, labelled by tree-sitter-perl's syntax tree (a pinned release): each bareword's row is what
// the tree says it is (a call, a builtin's call, a method, a class invocant, a package, a hash
// key, a label, …), and the colour it should have is the one Opal gives that kind in JavaScript
// and Python: calls, methods and classes the function colour (`function`, `class-name`). Hash keys,
// labels, filehandles and the words of heredocs and `__DATA__` stay plain. A qualified name
// (`Foo::Bar::baz`) is labelled by segment: a call's or a method's last segment is the call, its
// package plain or the function colour. Variables are Prism's (`$x`, `@a`, `%h`): not labelled.
// nvim-treesitter's highlight query over the same tree is scored too, for comparison with an
// editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, pinned, type Step } from "./lib";

const TAG = "v2.1.4";
const SHA256 = "2e2e2d1c5a2267907f425df0151b2c72a32e661d1a1d0e424e20e4729b67beb5";
const wasm = () =>
  pinned(
    `https://github.com/tree-sitter-perl/tree-sitter-perl/releases/download/${TAG}/tree-sitter-perl.wasm`,
    `tree-sitter/tree-sitter-perl-${TAG}.wasm`,
    SHA256,
  );

const F = ["function"];

/** Each `::`-separated segment of a node's text: [from, to]. */
function segments(node: Node): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const text = node.text;
  let from = 0;
  for (;;) {
    const k = text.indexOf("::", from);
    const to = k < 0 ? text.length : k;
    if (to > from) out.push([node.startIndex + from, node.startIndex + to]);
    if (k < 0) return out;
    from = k + 2;
  }
}

/** Labels a name by segment: the last one `last`, the others `rest`. */
function qualified(
  out: Label[],
  node: Node,
  last: [string, Array<string | null>],
  rest: [string, Array<string | null>],
): void {
  const segs = segments(node);
  segs.forEach(([from, to], i) => {
    const [row, expect] = i === segs.length - 1 ? last : rest;
    out.push({ from, to, row, expect });
  });
}

const CALLS = new Set(["function_call_expression", "ambiguous_function_call_expression"]);
const BUILTINS = new Set(["func0op_call_expression", "func1op_call_expression"]);

/**
 * Labels the last node of a path (from the root). The parent comes from the path: `node.parent`
 * walks down from the root in tree-sitter, and overflows the wasm's stack on a deep tree.
 */
function label(path: Step[], out: Label[]): void {
  const { node, field } = path[path.length - 1]!;
  const up = path[path.length - 2];
  if (!up) return;
  const p = up.node;
  const t = node.type;
  if (t === "function" && CALLS.has(p.type)) {
    qualified(out, node, ["call", F], ["call's package", [null, "function"]]);
    return;
  }
  if (field === "function" && BUILTINS.has(p.type)) {
    out.push({ from: node.startIndex, to: node.endIndex, row: "builtin call", expect: F });
    return;
  }
  if (
    (p.type === "map_grep_expression" || p.type === "sort_expression") &&
    node.startIndex === p.startIndex
  ) {
    out.push({ from: node.startIndex, to: node.endIndex, row: "builtin call", expect: F });
    return;
  }
  if (t === "method") {
    qualified(out, node, ["method call", F], ["call's package", [null, "function"]]);
    return;
  }
  if (t === "bareword" && field === "invocant") {
    qualified(out, node, ["class invocant", F], ["class invocant", F]);
    return;
  }
  if (t === "package" && (p.type === "package_statement" || p.type === "class_statement")) {
    qualified(out, node, ["package decl", F], ["package decl", F]);
    return;
  }
  if (t === "package" || (t === "bareword" && p.type === "require_expression")) {
    qualified(out, node, ["use module", [null, "function"]], ["use module", [null, "function"]]);
    return;
  }
  if (
    t === "bareword" &&
    p.type === "relational_expression" &&
    field === "right" &&
    p.childForFieldName("operator")?.text === "isa"
  ) {
    qualified(out, node, ["type use", F], ["type use", F]);
    return;
  }
  if (
    t === "bareword" &&
    field === "name" &&
    (p.type === "subroutine_declaration_statement" || p.type === "method_declaration_statement")
  ) {
    out.push({ from: node.startIndex, to: node.endIndex, row: "function decl", expect: F });
    return;
  }
  if (t === "autoquoted_bareword") {
    out.push({ from: node.startIndex, to: node.endIndex, row: "hash key", expect: [null] });
    return;
  }
  if (t === "label" || (t === "identifier" && p.type === "statement_label")) {
    out.push({ from: node.startIndex, to: node.endIndex, row: "label", expect: [null] });
    return;
  }
  if (t === "filehandle" && p.type === "indirect_object") {
    out.push({ from: node.startIndex, to: node.endIndex, row: "filehandle", expect: [null] });
    return;
  }
  if (t === "bareword") {
    qualified(out, node, ["other bareword", [null]], ["other bareword", [null]]);
    return;
  }
  if (t === "heredoc_content" || t === "data_section") {
    // the words of a heredoc, `__DATA__`'s data: plain or the string colour
    const text = node.text;
    const re = /[A-Za-z_]\w*/g;
    for (let m = re.exec(text); m; m = re.exec(text))
      out.push({
        from: node.startIndex + m.index,
        to: node.startIndex + m.index + m[0].length,
        row: t === "heredoc_content" ? "heredoc word" : "data word",
        expect: [null, "string", "comment"],
      });
  }
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Perl",
  reference: `tree-sitter-perl ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("perl")).map((file) => ({ file, language: "perl" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      let errors = 0;
      const path: Step[] = [];
      for (;;) {
        const node = cursor.currentNode;
        path.push({ node, type: node.type, field: cursor.currentFieldName });
        if (node.type === "ERROR") errors++;
        if (errors === 0) label(path, out);
        if (cursor.gotoFirstChild()) continue;
        let done = false;
        for (;;) {
          if (path.pop()!.type === "ERROR") errors--;
          if (cursor.gotoNextSibling()) break;
          if (!cursor.gotoParent()) {
            done = true;
            break;
          }
        }
        if (done) break;
      }
      cursor.delete();
      tree.delete();
      return out;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "perl") };
  },
  rows: [
    "function decl",
    "call",
    "builtin call",
    "method call",
    "call's package",
    "class invocant",
    "package decl",
    "type use",
    "use module",
    "hash key",
    "label",
    "filehandle",
    "other bareword",
    "heredoc word",
    "data word",
  ],
  thresholds: {
    call: 0.75,
    "builtin call": 0.97,
    "method call": 0.96,
    "class invocant": 0.96,
    "package decl": 0.97,
    // names that aren't any of these keep Obsidian's colour (none): precision
    "call's package": 0.99,
    "use module": 0.99,
    "hash key": 0.99,
    label: 0.99,
    filehandle: 0.99,
    "other bareword": 0.99,
    "heredoc word": 0.99,
    "data word": 0.99,
  },
};

export default language;
