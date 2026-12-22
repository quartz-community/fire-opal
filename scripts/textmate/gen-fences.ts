// Dev-only: which language each fence name embeds, per host grammar (Markdown, MDX, MDC, AsciiDoc),
// as the host's own fence rules decide it: src/textmate/grammars/fences.ts, for `fenceLanguages`.
// A host's fence rules (```` ```python ````, AsciiDoc's `[source,python]` too; in the host's order,
// injections such as markdown-nix's first) are tried with Oniguruma (Shiki's engine, the pinned
// devDependency) on such a line for each
// candidate name: every language name Fire Opal knows and every word in the rules' regexes. The
// first rule that matches decides: the languages it includes (the grammars of the included scopes,
// in order: Markdown's `php` fence includes HTML and PHP; an injection's rules: the language that
// embeds the injection), or none (the host's fence for unknown languages). Run after
// gen-grammar.ts / gen-local.ts.
//   tsx scripts/textmate/gen-fences.ts
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { localGrammars } from "./gen-local";
import { shiki } from "./shiki";
import { ALIASES, BUNDLED, LANGS } from "../../src/textmate/grammars/index";

/** The hosts: languages whose grammars embed others by a fence's info string. */
const HOSTS = ["markdown", "mdx", "mdc", "asciidoc"];
const OUT = path.join(import.meta.dirname, "../../src/textmate/grammars/fences.ts");

const require = createRequire(import.meta.url);
const langsDir = path.resolve(path.dirname(require.resolve("@shikijs/langs/python")), "..");
const grammars = new Map<string, any>();
for (const f of fs.readdirSync(path.join(langsDir, "dist")).sort()) {
  if (!f.endsWith(".mjs") || f === "index.mjs") continue;
  for (const g of (await import(pathToFileURL(path.join(langsDir, "dist", f)).href)).default)
    if (!grammars.has(g.name)) grammars.set(g.name, g);
}
for (const [id, l] of localGrammars()) grammars.set(id, l.grammar);
const shipped = new Set(Object.keys(LANGS));
const byScope = new Map<string, string>();
for (const [id, [scope]] of Object.entries(LANGS)) byScope.set(scope, id);
const PUBLIC = new Set<string>(BUNDLED);

/** The public language a grammar is part of: itself, or one that embeds it. */
function owner(id: string): string | undefined {
  if (PUBLIC.has(id)) return id;
  return [...PUBLIC].find((p) => LANGS[p]![1].includes(id));
}

const FENCE = /`\{3,\}|~\{3,\}|```|~~~/;
/** The lines a block's language is named on: a fence, AsciiDoc's block attributes. */
const LINES = ["```NAME", "[source,NAME]"];

interface FenceRule {
  begin: string;
  /** The languages it embeds (none: a fence for languages the host doesn't know). */
  languages: string[];
}

/** The languages a rule's patterns include (by scope), depth-first. */
function included(rule: any, self: string, out: string[] = []): string[] {
  for (const p of rule.patterns ?? []) {
    const inc: string | undefined = p.include;
    if (inc && !inc.startsWith("#") && !inc.startsWith("$")) {
      const [scope, name] = inc.split("#");
      const id = byScope.get(scope!);
      // the host itself only as a whole grammar (Markdown's ```` ```md ```` fence embeds Markdown);
      // a rule of its own (MDC's include of Markdown's inline rules) is no embedded language
      const language = id && (id !== self || name === undefined) ? owner(id) : undefined;
      if (language && !out.includes(language)) out.push(language);
    }
    included(p, self, out);
  }
  return out;
}

/** A grammar's fence rules in the order its patterns try them (includes followed, once each). */
function fenceRules(id: string, injection = false): FenceRule[] {
  const out: FenceRule[] = [];
  const seen = new Set<any>();
  const visit = (rule: any, grammar: any, gid: string) => {
    if (!rule || typeof rule !== "object" || seen.has(rule)) return;
    seen.add(rule);
    if (typeof rule.include === "string") {
      const inc: string = rule.include;
      if (inc.startsWith("#")) visit(grammar.repository?.[inc.slice(1)], grammar, gid);
      else if (!inc.startsWith("$")) {
        const [scope, name] = inc.split("#");
        const other = byScope.get(scope!);
        const g = other && grammars.get(other);
        // another grammar's rules (MDC includes Markdown's), not an embedded language's
        if (g && HOSTS.includes(other!)) visit(name ? g.repository?.[name] : g, g, other!);
      }
      return;
    }
    if (typeof rule.begin === "string") {
      // a fence, or a block that picks its language by name (AsciiDoc's `[source,python]`)
      const languages = injection ? [owner(id)!] : included(rule, gid);
      if (FENCE.test(rule.begin) || (rule.begin.includes("(?i:(") && languages.length)) {
        out.push({ begin: rule.begin, languages });
        return;
      }
    }
    for (const p of rule.patterns ?? []) visit(p, grammar, gid);
  };
  const g = grammars.get(id)!;
  for (const p of g.patterns ?? []) visit(p, g, id);
  return out;
}

const engine = await shiki.createOnigurumaEngine(import("shiki/wasm"));
const names = new Set<string>([...PUBLIC, ...Object.keys(ALIASES)]);
const tables: Record<string, Record<string, string>> = {};
for (const host of HOSTS) {
  const root = LANGS[host]![0];
  // injections into the host first (theirs are `L:` selectors), then the host's own rules
  const rules: FenceRule[] = [];
  for (const [id, g] of grammars)
    if (
      shipped.has(id) &&
      !HOSTS.includes(id) &&
      typeof g.injectionSelector === "string" &&
      g.injectionSelector.includes(root)
    )
      rules.push(...fenceRules(id, true));
  rules.push(...fenceRules(host));
  // candidate names: every name Fire Opal knows, every word of the rules' regexes (and the word
  // without its last letter where that letter is optional: `py3??`, `html?`)
  const candidates = new Set(names);
  for (const r of rules)
    for (const m of r.begin.replace(/\\([.+#-])/g, "$1").matchAll(/[A-Za-z0-9][\w+#.-]*(\?*)/g)) {
      const word = m[0].replace(/\?+$/, "").toLowerCase();
      candidates.add(word);
      if (m[1]) candidates.add(word.slice(0, -1));
    }
  const scanners = rules.map((r) => engine.createScanner([r.begin]));
  const table: Record<string, string> = {};
  for (const name of [...candidates].sort()) {
    if (!name) continue;
    for (const template of LINES) {
      const line = engine.createString(template.replace("NAME", name) + "\n");
      const k = scanners.findIndex((s) => s.findNextMatchSync(line, 0, 0)?.index === 0);
      const languages = k === -1 ? [] : rules[k]!.languages;
      if (languages.length) {
        table[name] = languages.join("+");
        break;
      }
    }
  }
  tables[host] = table;
  console.log(`${host}: ${rules.length} fence rules, ${Object.keys(table).length} names`);
}

// as language -> names, compactly
const compact: Record<string, Record<string, string>> = {};
for (const [host, table] of Object.entries(tables)) {
  const byLanguage: Record<string, string[]> = {};
  for (const [name, language] of Object.entries(table)) (byLanguage[language] ??= []).push(name);
  compact[host] = Object.fromEntries(
    Object.entries(byLanguage)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([l, ns]) => [l, ns.join(" ")]),
  );
}
fs.writeFileSync(
  OUT,
  `// Generated by scripts/textmate/gen-fences.ts: do not edit.\n` +
    `// Per host language: each language its fence rules embed (several joined by \`+\`), and the\n` +
    `// fence names (lower case, space-separated) that select it.\n` +
    `export const FENCES: Record<string, Record<string, string>> = ${JSON.stringify(compact)};\n`,
);
