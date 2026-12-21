// C#'s TextMate scopes, as VS Code's (and Shiki's) C# grammar gives them: the grammar's rules
// (compiled by scripts/textmate/gen-grammar.ts into csharp-grammar.ts) run by the engine, which
// follows vscode-textmate. The grammar decides by lookaheads over the line (a type name then a
// name then `(`: a method; `=`: a field), which the rules carry as they are.
import type { Emitter } from "./emit";
import { CSHARP } from "./csharp-grammar";
import { Grammar, runGrammar } from "./engine";

let grammar: Grammar | undefined;

/** C#'s scopes for `code`, written to `out`. */
export function scanCsharp(code: string, out: Emitter): void {
  runGrammar((grammar ??= new Grammar(CSHARP)), code, out);
}
