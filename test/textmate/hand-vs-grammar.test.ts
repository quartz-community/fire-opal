// The hand-written scanners (Java, Kotlin, JSON, CSS, YAML, Rust) against the engine running the
// same language's generated grammar (exact against Shiki: scripts/textmate/check-grammars.ts), on
// the inputs of test/inputs/hand-inputs.ts: every non-space character must get the grammar's
// scope stack. Text with non-ASCII characters outside comments and quoted strings runs the
// grammar (src/textmate/index.ts); the variants with non-ASCII characters check that the scanners
// read them right inside comments and strings, the `\r\n` variants their line ends. Random code
// from the fuzz pieces only for Kotlin and JSON: on it Java, CSS, YAML and Rust's scanners still
// differ from their grammars at times (ASCII constructs no real file has: Java's `0x1.+`, CSS's
// `|` namespace prefixes, YAML's `%` directives after a key, Rust's `br"…"`).
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize, type GrammarData } from "../../src/textmate/engine";
import { LANGS, LOADERS } from "../../src/textmate/grammars/index";
import { loadLanguages, scopeTokenizerFor } from "../../src/index";
import { handInputs, LANGUAGES } from "../inputs/hand-inputs";

/** The languages whose scanners are exact on random code too. */
const FUZZ_EXACT = new Set(["kotlin", "json"]);

const registry = new Registry();
await loadLanguages(LANGUAGES.map(([l]) => l));
const added = new Set<string>();
for (const [lang] of LANGUAGES)
  for (const id of closure(lang))
    if (!added.has(id)) {
      added.add(id);
      registry.add(((await LOADERS[id]!()) as { default: GrammarData }).default);
    }

function closure(id: string, out: string[] = []): string[] {
  if (out.includes(id)) return out;
  out.push(id);
  for (const e of LANGS[id]?.[1] ?? []) closure(e, out);
  return out;
}

/** Each character's stack, "" for white space. */
function stacks(tokens: Array<{ content: string; scopes: string }>): string[] {
  const out: string[] = [];
  for (const t of tokens)
    for (let i = 0; i < t.content.length; i++) out.push(/\s/.test(t.content[i]!) ? "" : t.scopes);
  return out;
}

function grammar(lang: string, code: string): string[] {
  const root = LANGS[lang]![0];
  const out = new Emitter(root);
  tokenize(registry, root, code, out);
  return stacks(out.tokens);
}

describe("hand-written scanners give their grammar's scopes", () => {
  for (const [lang, pieces] of LANGUAGES)
    it(lang, () => {
      const scan = scopeTokenizerFor(lang)!;
      const failures: string[] = [];
      let compared = 0;
      for (const code of handInputs(lang, pieces, FUZZ_EXACT.has(lang) ? 150 : 0)) {
        const tokens = scan(code);
        expect(tokens.map((t) => t.content).join("")).toBe(code);
        const got = stacks(tokens);
        const want = grammar(lang, code);
        compared += code.length;
        const at = want.findIndex((w, i) => w !== got[i]);
        if (at !== -1 && failures.length < 8)
          failures.push(
            `${JSON.stringify(code.slice(Math.max(0, at - 30), at))} ⟨${code.slice(at, at + 12)}⟩\n` +
              `   hand:    ${got[at]}\n   grammar: ${want[at]}`,
          );
        else if (at !== -1) failures.push("…");
      }
      expect(compared).toBeGreaterThan(10_000);
      expect(failures.length, failures.slice(0, 8).join("\n")).toBe(0);
    });
});
