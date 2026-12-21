// Opal's own TextMate grammars for languages Shiki has no grammar for (Prism-only languages):
// src/textmate/grammars-src/<name>.tmLanguage.json (MIT, written for Opal), compiled by
// scripts/textmate/gen-local.ts into src/textmate/grammars/<name>.ts, run on the engine. Listed by
// every fence name Prism (and so Obsidian) knows the language by. A grammar that embeds others
// (a template language over HTML) lists them: they're registered with it.
import { Emitter, type ScopedToken } from "./emit";
import { Registry, tokenize, type GrammarData } from "./engine";
import arff from "./grammars/arff";
import asmatmel from "./grammars/asmatmel";
import aspnet from "./grammars/aspnet";
import birb from "./grammars/birb";
import c from "./grammars/c";
import chaiscript from "./grammars/chaiscript";
import concurnas from "./grammars/concurnas";
import cpp from "./grammars/cpp";
import cppMacro from "./grammars/cpp-macro";
import csharp from "./grammars/csharp";
import csp from "./grammars/csp";
import css from "./grammars/css";
import falseGrammar from "./grammars/false";
import fortran from "./grammars/fortran-free-form";
import git from "./grammars/git";
import hpkp from "./grammars/hpkp";
import hsts from "./grammars/hsts";
import html from "./grammars/html";
import ichigojam from "./grammars/ichigojam";
import java from "./grammars/java";
import javadoc from "./grammars/javadoc";
import javascript from "./grammars/javascript";
import javastacktrace from "./grammars/javastacktrace";
import jexl from "./grammars/jexl";
import jsstacktrace from "./grammars/jsstacktrace";
import keepalived from "./grammars/keepalived";
import keyman from "./grammars/keyman";
import kumir from "./grammars/kumir";
import latte from "./grammars/latte";
import mel from "./grammars/mel";
import naniscript from "./grammars/naniscript";
import parigp from "./grammars/parigp";
import parser from "./grammars/parser";
import pcaxis from "./grammars/pcaxis";
import phpdoc from "./grammars/phpdoc";
import pure from "./grammars/pure";
import rip from "./grammars/rip";
import roboconf from "./grammars/roboconf";
import t4vb from "./grammars/t4-vb";
import uorazor from "./grammars/uorazor";
import uri from "./grammars/uri";
import vb from "./grammars/vb";
import xeora from "./grammars/xeora";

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
  [["aspnet"], own(aspnet, html, css, javascript, csharp)],
  [["t4-vb"], own(t4vb, vb)],
  [["latte"], own(latte, html, css, javascript)],
  [["arff"], own(arff)],
  [["asmatmel"], own(asmatmel)],
  [["chaiscript"], own(chaiscript)],
  [["jexl"], own(jexl)],
  [["keepalived"], own(keepalived)],
  [["mel"], own(mel)],
  [["parigp"], own(parigp)],
  [["pure"], own(pure, c, cpp, cppMacro, fortran)],
  [["concurnas", "conc"], own(concurnas)],
  [["naniscript", "nani"], own(naniscript)],
  [["kumir", "kum"], own(kumir)],
  [["keyman"], own(keyman)],
  [["ichigojam"], own(ichigojam)],
  [["pcaxis", "px"], own(pcaxis)],
  [["roboconf"], own(roboconf)],
  [["uorazor"], own(uorazor)],
  [["birb"], own(birb)],
  [["rip"], own(rip)],
  [["false"], own(falseGrammar)],
  [["parser"], own(parser, html, css, javascript)],
  [["xeora", "xeoracube"], own(xeora, html, css, javascript)],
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
