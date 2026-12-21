// Opal's own TextMate grammars for languages Shiki has no grammar for (Prism-only languages):
// src/textmate/grammars-src/<name>.tmLanguage.json (MIT, written for Opal), compiled by
// scripts/textmate/gen-local.ts into src/textmate/grammars/<name>.ts, run on the engine. Listed by
// every fence name Prism (and so Obsidian) knows the language by. A grammar that embeds others
// (a template language over HTML) lists them: they're registered with it.
import { Emitter, type ScopedToken } from "./emit";
import { Registry, tokenize, type GrammarData } from "./engine";
import csp from "./grammars/csp";
import git from "./grammars/git";
import hpkp from "./grammars/hpkp";
import hsts from "./grammars/hsts";
import java from "./grammars/java";
import javadoc from "./grammars/javadoc";
import javastacktrace from "./grammars/javastacktrace";
import jsstacktrace from "./grammars/jsstacktrace";
import phpdoc from "./grammars/phpdoc";
import uri from "./grammars/uri";

interface Own {
  /** The grammar, then the grammars it includes. */
  grammars: readonly GrammarData[];
  registry?: Registry;
}

const own = (...grammars: GrammarData[]): Own => ({ grammars });

/** Fence names (Prism's ids and aliases) to the grammars. */
const OWN: Record<string, Own> = {};
for (const [names, entry] of [
  [["git"], own(git)],
  [["javastacktrace"], own(javastacktrace)],
  [["jsstacktrace"], own(jsstacktrace)],
  [["uri", "url"], own(uri)],
  [["javadoc"], own(javadoc, java)],
  [["phpdoc"], own(phpdoc)],
  [["csp"], own(csp)],
  [["hsts"], own(hsts)],
  [["hpkp"], own(hpkp)],
] as const)
  for (const name of names) OWN[name] = entry;

/** Languages with one of Opal's own grammars, by any fence name. */
export function hasOwnGrammar(name: string): boolean {
  return Object.hasOwn(OWN, name.toLowerCase());
}

/** A tokenizer that gives the TextMate scopes of Opal's own grammar for the language, if it has one. */
export function ownScopeTokenizer(name: string): ((text: string) => ScopedToken[]) | undefined {
  const entry = Object.hasOwn(OWN, name.toLowerCase()) ? OWN[name.toLowerCase()]! : undefined;
  if (!entry) return undefined;
  const root = entry.grammars[0]!.scope;
  return (text) => {
    entry.registry ??= new Registry(entry.grammars);
    const out = new Emitter(root);
    tokenize(entry.registry, root, text, out);
    return out.tokens;
  };
}
