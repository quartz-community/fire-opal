// C#'s TextMate scopes, as VS Code's (and Shiki's) C# grammar gives them: the grammar's rules
// (src/textmate/grammars/csharp.ts) run by the engine. The grammar decides by lookaheads over the
// line (a type name then a name then `(`: a method; `=`: a field), which the rules carry as they are.
import type { Emitter } from "./emit";
import { Registry, tokenize } from "./engine";
import csharp from "./grammars/csharp";

const registry = new Registry([csharp]);

/** C#'s scopes for `code`, written to `out`. */
export function scanCsharp(code: string, out: Emitter): void {
  tokenize(registry, "source.cs", code, out);
}
