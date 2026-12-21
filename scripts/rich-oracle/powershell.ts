// PowerShell, labelled by tree-sitter-powershell's syntax tree (a pinned npm release): each name
// gets the row the tree says it is: a type (each name of a `type_name`, `System.IO.File`), a
// command's name, a command's `-Parameter`, a member read (`$a.Name`), a method call
// (`$a.Trim()`, `[T]::Parse()`), a function's, class's, enum's or method's definition, a
// hashtable's key, a command's other argument, or anything else. Types, commands, members, calls
// and definitions get the function colour (`class-name`, `function`, `property-access`), parameters
// and keys the property colour; arguments and other names stay plain. nvim-treesitter's highlight
// query over the same tree is scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { type Label, nvimHighlighter, type OracleLanguage, parser, pinned } from "./lib";

const VERSION = "0.26.6";
const SHA256 = "9b95cfc95825e2c0a8f764bfeb030318c8a258165f41c413585e29ee3b6c1e19";
const wasm = () =>
  pinned(
    `https://unpkg.com/tree-sitter-powershell@${VERSION}/tree-sitter-powershell.wasm`,
    `tree-sitter/tree-sitter-powershell-${VERSION}.wasm`,
    SHA256,
  );

const F = ["function"];
const P = ["property"];
const NONE = [null];

const NAME = /^[\p{L}_][\p{L}\p{N}_]*$/u;
/** The names in a dotted name or a command's name (`System.IO.File`, `Get-Item`). */
const PIECE = /[\p{L}_][\p{L}\p{N}_]*/gu;

const LABELLED = new Set([
  "simple_name",
  "type_name",
  "command_name",
  "function_name",
  "command_parameter",
  "generic_token",
]);

/** A node's row and colours (`undefined`: not labelled). */
function kind(node: Node): [string, Array<string | null>] | undefined {
  const p = node.parent;
  if (!p) return undefined;
  switch (node.type) {
    case "type_name":
      return ["type", F];
    case "command_name":
      return ["command", F];
    case "function_name":
      return ["function decl", F];
    case "command_parameter":
      return ["parameter", P];
    case "generic_token":
      return p.type === "command_elements" ? ["argument", NONE] : ["other", NONE];
  }
  // simple_name
  if (p.type === "member_name") {
    const g = p.parent;
    if (g?.type === "invokation_expression") return ["method call", F];
    if (g?.type === "member_access") return ["member", F];
    return ["other", NONE];
  }
  if (p.type === "class_statement" || p.type === "enum_statement") return ["type decl", F];
  if (p.type === "class_method_definition") return ["method decl", F];
  if (p.type === "key_expression") return ["hash key", P];
  return ["other", NONE];
}

let parse: ((code: string) => Label[]) | undefined;

const language: OracleLanguage = {
  name: "PowerShell",
  reference: `tree-sitter-powershell ${VERSION}'s syntax tree`,
  inputs: (only) =>
    (only ?? corpus("powershell")).map((file) => ({ file, language: "powershell" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const out: Label[] = [];
      const cursor = tree.walk();
      // every name (iteratively), not in an ERROR
      let errors = 0;
      const path: string[] = [];
      for (;;) {
        const node = cursor.currentNode;
        path.push(node.type);
        if (node.type === "ERROR") errors++;
        if (LABELLED.has(node.type) && errors === 0) {
          const k = kind(node);
          const text = node.text;
          if (k) {
            if (node.type === "command_parameter") {
              // `-Name`, `-Name:`: the name
              const m = /^-([\p{L}_][\p{L}\p{N}_]*)/u.exec(text);
              if (m)
                out.push({
                  from: node.startIndex + 1,
                  to: node.startIndex + 1 + m[1]!.length,
                  row: k[0],
                  expect: k[1],
                });
            } else if (node.type === "type_name") {
              // each name of `System.IO.File`
              for (const m of text.matchAll(PIECE))
                out.push({
                  from: node.startIndex + m.index,
                  to: node.startIndex + m.index + m[0].length,
                  row: k[0],
                  expect: k[1],
                });
            } else if (node.type === "command_name" || node.type === "function_name") {
              // `Get-Item` (Prism's token), `mytool`; not paths (`./build.ps1`)
              if (/^[\p{L}_][\p{L}\p{N}_-]*$/u.test(text))
                out.push({ from: node.startIndex, to: node.endIndex, row: k[0], expect: k[1] });
            } else if (NAME.test(text)) {
              out.push({ from: node.startIndex, to: node.endIndex, row: k[0], expect: k[1] });
            }
          }
        }
        if (cursor.gotoFirstChild()) continue;
        for (;;) {
          if (path.pop() === "ERROR") errors--;
          if (cursor.gotoNextSibling()) break;
          if (!cursor.gotoParent()) {
            cursor.delete();
            tree.delete();
            return out;
          }
        }
      }
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "powershell") };
  },
  rows: [
    "type",
    "command",
    "parameter",
    "member",
    "method call",
    "function decl",
    "type decl",
    "method decl",
    "hash key",
    "argument",
    "other",
  ],
  thresholds: {
    type: 0.98,
    // (its misses: `Verb-Noun` names with a verb Prism doesn't know, `Has-Cmd`, are pieces of
    // Prism's tokens, `-` an operator)
    command: 0.8,
    parameter: 0.97,
    member: 0.95,
    "method call": 0.97,
    "function decl": 0.7,
    "type decl": 0.95,
    "method decl": 0.95,
    "hash key": 0.97,
    // a command's other arguments and other names stay plain: precision
    argument: 0.99,
    other: 0.99,
  },
};

export default language;
