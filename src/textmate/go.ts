// Go's TextMate scopes, as VS Code's (and Shiki's) Go grammar gives them: its rules (line regexes
// whose lookaheads decide what a name is: a type, a parameter, a field, a call), compiled by
// scripts/textmate/gen-grammar.ts, followed by the line scanner.
import { grammar } from "./go-grammar";
import { grammarScanner } from "./tm-scanner";

export const scanGo = grammarScanner(grammar);
