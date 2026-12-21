// HLSL, labelled by tree-sitter-hlsl's syntax tree (built from the revision nvim-treesitter pins;
// it extends tree-sitter-cpp) with C's labeller (scripts/rich-oracle/c.ts). Semantics and registers
// (`: SV_Target`, `: register(b0)`) aren't scored (no colour, and tree-sitter takes one named as
// its parameter for the parameter); a `cbuffer`'s name (tree-sitter: a variable of type `cbuffer`)
// may take the type colour.
import { treeOracle } from "./c";
import { builtWasm } from "./glsl";

const REV = "bab9111922d53d43668fabb61869bec51bbcb915";

export default treeOracle({
  name: "HLSL",
  language: "hlsl",
  wasm: () =>
    builtWasm(
      "hlsl",
      "https://github.com/tree-sitter-grammars/tree-sitter-hlsl",
      REV,
      "4b78f6b5121164ea5c02935864f314fb118ed286d0f4d91582fd91457cb6db2a",
    ),
  reference: `tree-sitter-hlsl ${REV.slice(0, 7)}'s syntax tree`,
  nvim: "hlsl",
  kind(path) {
    for (const s of path) if (s.type === "semantics") return null;
    const id = path.at(-1)!;
    const decl = path.at(-2);
    if (
      decl?.type === "declaration" &&
      id.field === "declarator" &&
      /^[ct]buffer$/.test(decl.node.childForFieldName("type")?.text ?? "")
    )
      return ["cbuffer name", ["function", null]];
    return undefined;
  },
  rows: ["cbuffer name"],
});
