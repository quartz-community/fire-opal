// Python's TextMate scopes, as MagicPython (VS Code's and Shiki's Python grammar) gives them: the
// grammar's rules (src/textmate/grammars/python.ts) run by the engine.
import type { Emitter } from "./emit";
import { Registry, tokenize } from "./engine";
import python from "./grammars/python";

const registry = new Registry([python]);

export function scanPython(code: string, out: Emitter): void {
  tokenize(registry, "source.python", code, out);
}
