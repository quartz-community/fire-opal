// C++, labelled by tree-sitter-cpp's syntax tree (a pinned release) with C's labeller
// (scripts/rich-oracle/c.ts): scopes (`std::`) and template arguments may take the function
// colour or none, a constructor's member initializers the function colour (Prism's, for
// `x(1)`) or the property colour (`x{1}`).
import { oracle } from "./c";

export default oracle(
  "C++",
  "cpp",
  "cpp",
  "v0.23.4",
  "174eb0deb75b2ec7881bcacda9f995648d8e683956e5c2267e69ab6dc503fcbf",
  "cpp",
);
