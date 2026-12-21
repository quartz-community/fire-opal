// Bash, labelled by tree-sitter-bash's syntax tree (a pinned release): each word that looks like a
// name (letters, digits, `_`, `-`, `.`, `/`, `+`) gets the row the tree says it is: a command's
// name (`command_name`), a function definition's name, an option (a command's argument starting
// with `-` and a letter or digit: nvim-treesitter's `@variable.parameter`, Prism's `parameter`),
// any other argument, or anything else (a `case` pattern, a `for`'s word, an assignment's value,
// a test's operand). Commands and functions get the function colour, options the property
// colour; arguments and other words stay plain (nvim colours every argument as a parameter; Opal
// leaves them alone, as Prism does). nvim-treesitter's highlight query over the same tree is
// scored too, for comparison with an editor.
import type { Node } from "web-tree-sitter";
import { corpus } from "../../test/parity/corpus";
import { labelTree, nvimHighlighter, type OracleLanguage, parser, releaseWasm } from "./lib";

const TAG = "v0.25.1";
const SHA256 = "8292919c88a0f7d3fb31d0cd0253ca5a9531bc1ede82b0537f2c63dd8abe6a7a";
const wasm = () => releaseWasm("bash", TAG, SHA256);

const F = ["function"];
const P = ["property"];
const NONE = [null];

const same = (a: Node | null | undefined, b: Node | null | undefined) =>
  !!a && !!b && a.id === b.id;

/** A word that looks like a name (what the refiner's units are made of). */
const NAME = /^[\p{L}\p{N}_./-][\p{L}\p{N}_./+-]*$/u;
/** An option: a dash or two and a letter or digit (`--name=value`: the label is `--name`). */
const OPTION = /^--?[A-Za-z0-9]/;

let parse: ((code: string) => ReturnType<typeof labelTree>) | undefined;

const language: OracleLanguage = {
  name: "Bash",
  reference: `tree-sitter-bash ${TAG}'s syntax tree`,
  inputs: (only) => (only ?? corpus("bash")).map((file) => ({ file, language: "bash" })),
  async setup() {
    const { parser: p } = await parser(await wasm());
    parse = (code) => {
      const tree = p.parse(code)!;
      const labels = labelTree(tree, new Set(["word"]), (path) => {
        const node = path.at(-1)!.node;
        const parent = path.at(-2)?.node;
        let text = node.text;
        if (OPTION.test(text) && text.includes("=")) text = text.slice(0, text.indexOf("="));
        if (!NAME.test(text) || !parent) return undefined;
        if (parent.type === "command_name") return ["command", F];
        if (parent.type === "function_definition" && same(parent.childForFieldName("name"), node))
          return ["function decl", F];
        if (parent.type === "command" || parent.type === "declaration_command") {
          if (OPTION.test(text)) return ["option", P];
          return ["argument", NONE];
        }
        return ["other", NONE];
      });
      // (an option's label ends at its `=`)
      for (const l of labels) {
        const text = code.slice(l.from, l.to);
        if (l.row === "option" && text.includes("=")) l.to = l.from + text.indexOf("=");
      }
      tree.delete();
      return labels;
    };
  },
  labels: (code) => parse!(code),
  async engines() {
    return { "tree-sitter": await nvimHighlighter(await wasm(), "bash") };
  },
  rows: ["command", "function decl", "option", "argument", "other"],
  thresholds: {
    // (its misses: after a quote Prism pairs wrongly, `"$(cd "$(dirname "$0")")"`, the refiner
    // stops: what follows may be a string's text)
    command: 0.6,
    "function decl": 0.95,
    option: 0.85,
    // arguments and other words stay plain: precision
    argument: 0.995,
    other: 0.995,
  },
};

export default language;
