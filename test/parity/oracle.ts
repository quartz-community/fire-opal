// The parity oracle: Prism 1.30.0 with the components Obsidian bundles (obsidian-languages.json).
// Obsidian's reading view highlights code blocks with this Prism and no plugins, so its tokens
// are Obsidian's. scripts/check-oracle.ts confirms it against Obsidian's own prism.min.js.
import { createRequire } from "node:module";
import type { Token as PrismToken, TokenStream as PrismStream } from "prismjs";
import languages from "./obsidian-languages.json" with { type: "json" };

const require = createRequire(import.meta.url);

type PrismLike = typeof import("prismjs");

let prism: PrismLike | undefined;

/** Prism with Obsidian's components loaded (once). */
export function oracle(): PrismLike {
  if (prism) return prism;
  const Prism = require("prismjs") as PrismLike;
  // In the bundle's order, not prismjs' loader's: a component that reads another at load time
  // (javascript's regex literals read `languages.regex`) sees only the ones before it. Obsidian's
  // bundle loads `regex` after `javascript`, so its regex literals have no inner tokens.
  for (const id of languages.loadOrder) require(`prismjs/components/prism-${id}.js`);
  prism = Prism;
  return Prism;
}

/** A token tree as plain data: strings, and [type, aliases, content] for tokens. */
export type Canonical = string | [string, string[], Canonical[]];

export function canonicalPrism(stream: PrismStream | string): Canonical[] {
  const items = typeof stream === "string" ? [stream] : Array.isArray(stream) ? stream : [stream];
  return items.map((item) => {
    if (typeof item === "string") return item;
    const token = item as PrismToken;
    const alias =
      // a null alias (prism-jsx.js's plain text) renders as none, like ours
      token.alias == null ? [] : Array.isArray(token.alias) ? token.alias : [token.alias];
    return [token.type, alias, canonicalPrism(token.content as PrismStream)];
  });
}

/**
 * Obsidian's tokens for `code` in `language` (an id or alias Prism knows), or undefined: Prism's
 * tokens after its before- and after-tokenize hooks, as `Prism.highlight` has them.
 */
export function oracleTokens(code: string, language: string): Canonical[] | undefined {
  const tokens = prismTokens(code, language);
  return tokens === undefined ? undefined : (canonicalPrism(tokens) as Canonical[]);
}

/**
 * Prism's tokens for `code` in `language` with its before- and after-tokenize hooks, as
 * `Prism.highlight` makes them (raw, for timing): what Obsidian does, for comparing speed.
 */
export function prismTokens(code: string, language: string): PrismStream | undefined {
  const Prism = oracle();
  const grammar = Prism.languages[language];
  if (!grammar || typeof grammar !== "object") return undefined;
  const env = { code, grammar, language } as Parameters<typeof Prism.hooks.run>[1] & {
    code: string;
    grammar: typeof grammar;
    language: string;
    tokens?: PrismStream;
  };
  Prism.hooks.run("before-tokenize", env);
  env.tokens = Prism.tokenize(env.code, env.grammar);
  Prism.hooks.run("after-tokenize", env);
  return env.tokens;
}

/** Obsidian's HTML for `code` in `language`: `Prism.highlight`, with its wrap hooks. */
export function oracleHtml(code: string, language: string): string | undefined {
  const Prism = oracle();
  const grammar = Prism.languages[language];
  if (!grammar || typeof grammar !== "object") return undefined;
  return Prism.highlight(code, grammar, language);
}
