// Dev-only: the compiler (src/compile/grammar.ts) and what the generators add to it: a grammar
// module's source (src/textmate/grammars/<id>.ts) and its sizes for the manifest.
import { gzipSync } from "node:zlib";
import { rawJson } from "../../src/compile/grammar";

export {
  compileGrammar,
  exportsOf,
  rawJson,
  stats,
  wrapQuantifiedLookarounds,
} from "../../src/compile/grammar";

/**
 * A grammar module's source: its rules and regexes as JSON in a string, parsed when first needed
 * (see GrammarData's body). `origin`: the comment's first line (where the grammar comes from).
 */
export function grammarModule(origin: string, scope: string, data: any): string {
  const { rules, regexes, ...head } = data;
  const body = JSON.stringify([rules, regexes]);
  return (
    `// ${origin}: do not edit.\n` +
    `// ${scope}: ${rules.length} rules, ${regexes.length} regexes. The grammar's licence: see licenses.json.\n` +
    `import type { GrammarData } from "../engine";\n\n` +
    `const grammar: GrammarData = {\n  ...${rawJson(JSON.stringify(head))},\n  body: String.raw\`${rawJson(body)}\`,\n};\nexport default grammar;\n`
  );
}

/** A module's sizes for the manifest. */
export const sizes = (src: string) => ({ bytes: src.length, gzip: gzipSync(src).length });
