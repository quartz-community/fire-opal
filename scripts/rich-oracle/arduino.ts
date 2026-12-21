// Arduino (C++ with Arduino's names), labelled by tree-sitter-arduino's syntax tree (a pinned
// release; it extends tree-sitter-cpp) with C's labeller (scripts/rich-oracle/c.ts).
import { C_THRESHOLDS, treeOracle } from "./c";
import { pinned } from "./lib";

export default treeOracle({
  name: "Arduino",
  language: "arduino",
  wasm: () =>
    pinned(
      "https://github.com/tree-sitter-grammars/tree-sitter-arduino/releases/download/v0.24.0/tree-sitter-arduino.wasm",
      "tree-sitter/tree-sitter-arduino-v0.24.0.wasm",
      "905a6e00a8c6baa9a2159a6a92f844a9baba8eebad5601ab7da8a2ee9713725c",
    ),
  reference: "tree-sitter-arduino v0.24.0's syntax tree",
  nvim: "arduino",
  thresholds: {
    ...C_THRESHOLDS,
    // (its misses: Prism's `generic-function` across `a < 3 && b > (c)`, which Arduino's grammar
    // leaves uncoloured: no name of it is plain text)
    "parameter use": 0.975,
  },
});
