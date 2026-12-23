// A grammar of your own (vscode-textmate's JSON form) compiled into a language Fire Opal loads
// (CompiledLanguage): `fire-opal compile` (src/cli.ts) writes it as a module. Its includes of other
// grammars resolve against Fire Opal's (by scope): those it has are loaded with the language
// (`embedded`), the others are listed (the include matches nothing unless the caller loads a
// language of that scope, as in vscode-textmate). No Node APIs.
import { GRAMMAR_FORMAT } from "../textmate/engine";
import { LANGS, LOADERS } from "../textmate/grammars/index";
import type { CompiledLanguage } from "../textmate/index";
import { compileGrammar, exportsOf } from "./grammar";

export interface CompileOptions {
  /** The language's id (one of its names). */
  id: string;
  /** Its name for people. Default: the grammar's `displayName`, else its `name`. */
  display?: string;
  /** Its other names. Default: the grammar's `aliases`, if it has them. */
  aliases?: readonly string[];
  /** The fire-opal version compiling it (recorded in the language). */
  version: string;
}

export interface CompileResult {
  language: CompiledLanguage;
  /** Regexes that couldn't be translated (each with its rule): the language is incomplete. */
  untranslated: string[];
  /** Includes that match nothing unless the caller loads more (or at all). */
  warnings: string[];
}

/** A language id: lower case, as Fire Opal's (letters, digits and `-+#._`). */
export const ID = /^[a-z0-9][a-z0-9+#._-]*$/;

/** The includes of other grammars in `g`: scope → the rules included (`scope#rule`; "" the whole). */
function includesOf(g: unknown): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const seen = new Set<unknown>();
  const walk = (r: unknown) => {
    if (!r || typeof r !== "object" || seen.has(r)) return;
    seen.add(r);
    if (Array.isArray(r)) return r.forEach(walk);
    const inc = (r as { include?: unknown }).include;
    if (typeof inc === "string" && !inc.startsWith("#") && !inc.startsWith("$")) {
      const hash = inc.indexOf("#");
      const scope = hash < 0 ? inc : inc.slice(0, hash);
      if (!out.has(scope)) out.set(scope, new Set());
      out.get(scope)!.add(hash < 0 ? "" : inc.slice(hash + 1));
    }
    for (const v of Object.values(r)) walk(v);
  };
  walk(g);
  return out;
}

/** Fire Opal's language of a scope, if it has one (the first id with it). */
function idOfScope(scope: string): string | undefined {
  for (const [id, [s]] of Object.entries(LANGS)) if (s === scope) return id;
  return undefined;
}

/** Compiles a grammar (its JSON, parsed) into a language Fire Opal loads. */
export async function compileLanguage(
  grammar: unknown,
  options: CompileOptions,
): Promise<CompileResult> {
  const g = grammar as {
    scopeName?: unknown;
    name?: unknown;
    displayName?: unknown;
    aliases?: unknown;
    patterns?: unknown;
  };
  if (!g || typeof g !== "object" || Array.isArray(g))
    throw new Error("not a TextMate grammar: the JSON isn't an object");
  if (typeof g.scopeName !== "string" || !g.scopeName)
    throw new Error('not a TextMate grammar: it has no "scopeName"');
  if (g.patterns !== undefined && !Array.isArray(g.patterns))
    throw new Error('not a TextMate grammar: its "patterns" isn\'t a list');
  const id = options.id.toLowerCase();
  if (!ID.test(id))
    throw new Error(
      `"${options.id}" can't be a language id (letters, digits and -+#._, starting with a letter or digit)`,
    );
  const own = g.scopeName;

  const { data, failures } = compileGrammar({ ...g, name: id }, exportsOf([g]));

  const warnings: string[] = [];
  const embedded: string[] = [];
  for (const [scope, rules] of includesOf(g)) {
    if (scope === own) continue;
    const target = idOfScope(scope);
    if (target === undefined) {
      warnings.push(
        `includes ${scope}, which Fire Opal has no grammar for: it matches nothing unless a ` +
          `language of that scope is loaded too`,
      );
      continue;
    }
    const exported = (await LOADERS[target]!()).default.exports ?? {};
    const missing = [...rules].filter((r) => r !== "" && !Object.hasOwn(exported, r));
    for (const r of missing)
      warnings.push(
        `includes ${scope}#${r}: Fire Opal's ${target} grammar can't be included at that rule ` +
          `(only the rules its grammars include are), so it matches nothing`,
      );
    if (missing.length < rules.size && !embedded.includes(target)) embedded.push(target);
  }
  if (embedded.length) data.embedded = embedded;

  const aliases = (
    options.aliases ??
    (Array.isArray(g.aliases) ? g.aliases.filter((a) => typeof a === "string") : [])
  )
    .map((a) => a.toLowerCase())
    .filter((a, i, all) => a !== id && all.indexOf(a) === i);
  const display =
    options.display ??
    (typeof g.displayName === "string"
      ? g.displayName
      : typeof g.name === "string"
        ? g.name
        : undefined);

  const { rules, regexes, ...head } = data;
  const language: CompiledLanguage = {
    fireOpalGrammar: GRAMMAR_FORMAT,
    compiledWith: options.version,
    id,
    ...(display ? { display } : {}),
    ...(aliases.length ? { aliases } : {}),
    ...(embedded.length ? { embedded } : {}),
    grammar: { ...head, body: JSON.stringify([rules, regexes]) },
  };
  return { language, untranslated: failures, warnings };
}
