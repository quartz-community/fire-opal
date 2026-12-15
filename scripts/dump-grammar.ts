// Prints a language's effective grammar in Obsidian (after every component that modifies it):
// each token type's patterns with regex, flags, greedy, lookbehind, alias and inside.
// Usage: tsx scripts/dump-grammar.ts <language> [depth]
import { oracle } from "../test/parity/oracle";

const [language, depthArg = "1"] = process.argv.slice(2);
const Prism = oracle();
const names = new Map<object, string>();
for (const [k, v] of Object.entries(Prism.languages))
  if (typeof v === "object" && !names.has(v)) names.set(v, k);

function dump(grammar: Record<string, unknown>, indent: string, depth: number) {
  const rest = grammar.rest as Record<string, unknown> | undefined;
  for (const [type, value] of Object.entries(grammar)) {
    if (type === "rest") continue;
    const list = Array.isArray(value) ? value : [value];
    list.forEach((p, j) => {
      const o = (p instanceof RegExp ? { pattern: p } : p) as Record<string, unknown>;
      const re = o.pattern as RegExp | undefined;
      const flags = [o.greedy && "greedy", o.lookbehind && "lookbehind"].filter(Boolean).join(",");
      const alias = o.alias ? ` alias=${JSON.stringify(o.alias)}` : "";
      const inside = o.inside as Record<string, unknown> | undefined;
      const insideName = inside ? (names.get(inside) ?? `{${Object.keys(inside).join(",")}}`) : "";
      console.log(
        `${indent}${type}[${j}] ${re ? `/${re.source}/${re.flags}` : "(none)"} ${flags}${alias}${inside ? ` inside=${insideName}` : ""}`,
      );
      if (inside && !names.has(inside) && depth > 0) dump(inside, `${indent}    `, depth - 1);
    });
  }
  if (rest) console.log(`${indent}rest=${names.get(rest) ?? Object.keys(rest).join(",")}`);
}
dump(Prism.languages[language] as Record<string, unknown>, "", Number(depthArg));
