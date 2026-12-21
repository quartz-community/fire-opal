// Tcl, labelled by tree-sitter-tcl's syntax tree (tree-sitter-grammars' grammar, built from the
// revision nvim-treesitter pins): each word's row is what the tree says it is (a command's name, a
// proc's parameter, an argument, …), and the colour it should have is the one Opal gives that kind
// in other languages: a command's name the function colour (a call), a parameter the property
// colour, other words none. The grammar parses every braced word as a script, data lists too
// (`lappend l {a b}`): a command's name is trusted only at the top level and in the bodies the
// grammar knows (`proc`, `if`, `while`, `foreach`, `try`, `catch`); in another command's braces
// it may be data ("command in braces": plain or the function colour). nvim-treesitter's highlight
// query over the same tree is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import {
  type Label,
  nvimHighlighter,
  type OracleLanguage,
  parser,
  sourceWasm,
  type Step,
} from "./lib";

const REV = "90e87ed495a04fd0bf18db4be12b7033cd7402f6";
const SHA256 = "0b64cc317ba40f69c36dce24f9f251a9b67db7d0ea84b46ef5929deecdbe92ae";
const wasm = () =>
  sourceWasm("tcl", "https://github.com/tree-sitter-grammars/tree-sitter-tcl", REV, SHA256);

const F = ["function"];
const P = ["property"];

/** Nodes whose braced words are scripts for certain. */
const BODIES = new Set([
  "procedure",
  "if",
  "elseif",
  "else",
  "while",
  "foreach",
  "try",
  "finally",
  "catch",
]);

/** Whether the path's braced words are all scripts the grammar knows (no other command's). */
function trusted(path: Step[]): boolean {
  for (let k = path.length - 2; k >= 1; k--) {
    if (path[k]!.type !== "braced_word") continue;
    const p = path[k - 1]!;
    if (!BODIES.has(p.type)) return false;
    if (p.type === "procedure" && path[k]!.field !== "body") return false;
  }
  return true;
}

/** Whether a word is an expression's own (not a command's in `[…]` there: `Priv($w)`). */
function inExpression(path: Step[]): boolean {
  for (let a = path.length - 2; a >= 0; a--) {
    const t = path[a]!.type;
    if (t === "expr") return true;
    if (
      t === "command" ||
      t === "command_substitution" ||
      t === "braced_word" ||
      t === "quoted_word"
    )
      return false;
  }
  return false;
}

function kind(path: Step[], code: string): [string, Array<string | null>] | undefined {
  const k = path.length - 1;
  const id = path[k]!;
  const p = path[k - 1]!;
  // `abs($x)` in an expression: a math function's call (the grammar has a word before `(`)
  if (code[id.node.endIndex] === "(" && inExpression(path)) return ["math function", F];
  if (p.type === "command" && id.field === "name")
    return trusted(path) ? ["command", F] : ["command in braces", [null, "function"]];
  if (p.type === "procedure" && id.field === "name") return ["proc name", F];
  // (`foreach`'s variables are `arguments` too)
  const params = p.type === "arguments" ? path[k - 2] : path[k - 3];
  if (
    params?.type === "procedure" &&
    ((p.type === "argument" && id.field === "name") || p.type === "arguments")
  )
    return ["parameter decl", P];
  // an argument, a list's word: no colour (Prism colours numbers and keywords where it can)
  return trusted(path) ? ["word", [null]] : ["word in braces", [null]];
}

/** The words of a data list's braces (`set l {a b}`): plain. */
function words(node: Node, out: Label[]): void {
  const re = /[A-Za-z_]\w*/g;
  const text = node.text;
  for (let m = re.exec(text); m; m = re.exec(text))
    out.push({
      from: node.startIndex + m.index,
      to: node.startIndex + m.index + m[0].length,
      row: "data word",
      expect: [null],
    });
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "Tcl",
  reference: `tree-sitter-tcl @ ${REV.slice(0, 8)}'s syntax tree`,
  inputs: (only) => (only ?? corpus("tcl")).map((file) => ({ file, language: "tcl" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      const path: Step[] = [];
      let errors = 0;
      for (;;) {
        const node = cursor.currentNode;
        path.push({ node, type: node.type, field: cursor.currentFieldName });
        if (node.type === "ERROR") errors++;
        if (errors === 0 && path.length > 1) {
          if (node.type === "simple_word") {
            const k = kind(path, code);
            if (k) out.push({ from: node.startIndex, to: node.endIndex, row: k[0], expect: k[1] });
          } else if (
            node.type === "braced_word_simple" &&
            path[path.length - 2]!.type !== "braced_word_simple"
          )
            words(node, out);
        }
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
    return { "tree-sitter": await nvimHighlighter(await wasm(), "tcl") };
  },
  rows: [
    "proc name",
    "command",
    "command in braces",
    "math function",
    "parameter decl",
    "word",
    "word in braces",
    "data word",
  ],
  thresholds: {
    // (names with `::` or `.` in them, `ttk::button`, `$w.b`, are left plain)
    command: 0.75,
    "math function": 0.88,
    "parameter decl": 0.9,
    // words that aren't any of these keep Obsidian's colour (none): precision
    word: 0.99,
    "word in braces": 0.99,
    "data word": 0.99,
  },
};

export default language;
