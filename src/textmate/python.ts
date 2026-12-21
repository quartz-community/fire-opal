// Python's TextMate scopes, as MagicPython (VS Code's and Shiki's Python grammar) gives them: its
// rules, compiled by scripts/textmate/gen-grammar.ts, followed by the line scanner (strings with
// their format placeholders, f-strings' code, regular expressions in raw strings included).
import { grammar } from "./python-grammar";
import { grammarScanner } from "./tm-scanner";

export const scanPython = grammarScanner(grammar);
