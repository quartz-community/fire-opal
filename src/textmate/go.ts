// Go's TextMate scopes, as VS Code's (and Shiki's) Go grammar gives them: the grammar's rules (line
// regexes whose lookaheads decide what a name is), src/textmate/grammars/go.ts, run by the engine.
import type { Emitter } from "./emit";
import { Registry, tokenize } from "./engine";
import go from "./grammars/go";

const registry = new Registry([go]);

export function scanGo(code: string, out: Emitter): void {
  tokenize(registry, "source.go", code, out);
}
