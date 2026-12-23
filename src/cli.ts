#!/usr/bin/env node
// `fire-opal compile`: a TextMate grammar of your own (.tmLanguage.json) compiled into a module that
// loadLanguages, createHighlighter({ langs }) and loadLanguage take (src/compile/language.ts),
// checked as Fire Opal's own grammars are: every regex translated (else nothing is written), time
// growing linearly (a warning) and, with --check, every character's scopes equal Shiki's
// (src/compile/check.ts; Shiki an optional peer dependency).
import fs from "node:fs";
import path from "node:path";
import { type CheckResult, checkScopes, type ShikiModule } from "./compile/check";
import { shapesOf, slowTexts } from "./compile/growth";
import { compileLanguage } from "./compile/language";
import { Registry } from "./textmate/engine";
import { LANGS, LOADERS } from "./textmate/grammars/index";
import type { CompiledLanguage } from "./textmate/index";

const USAGE = `Usage: fire-opal compile <grammar.tmLanguage.json> --out <module.js|.mjs|.ts|.mts> [options]

Compiles a TextMate grammar into a module for Fire Opal:
  import mylang from "./mylang.js";
  await loadLanguages([mylang]);   // or createHighlighter({ langs: [mylang] })

Options:
  --out <file>        the module to write (.js / .mjs: JavaScript; .ts / .mts: TypeScript)
  --id <id>           the language's id (default: the file's name, before .tmLanguage.json)
  --display <name>    its name for people (default: the grammar's displayName, else its name)
  --alias <name>      another name of it (repeatable; default: the grammar's aliases)
  --check <file>…     compare every character's scopes with Shiki's on these files (and fuzz
                      input made from them); needs shiki (npm install --save-dev shiki)
  --no-growth         skip the check that highlighting time grows linearly
  -h, --help          this help
  -v, --version       fire-opal's version

Recompile after updating fire-opal: a module records the grammar format it was compiled for.`;

class UsageError extends Error {}

interface Args {
  input: string;
  out: string;
  id?: string;
  display?: string;
  aliases: string[];
  check: string[];
  growth: boolean;
}

function parseArgs(argv: string[]): Args | "help" | "version" {
  if (argv.includes("-h") || argv.includes("--help") || argv.length === 0) return "help";
  if (argv[0] === "-v" || argv[0] === "--version") return "version";
  const [command, ...rest] = argv;
  if (command !== "compile") throw new UsageError(`unknown command "${command}"`);
  const args: Partial<Args> & { aliases: string[]; check: string[] } = {
    aliases: [],
    check: [],
    growth: true,
  };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    const value = () => {
      const v = rest[++i];
      if (v === undefined || v.startsWith("--")) throw new UsageError(`${a} needs a value`);
      return v;
    };
    if (a === "--out") args.out = value();
    else if (a === "--id") args.id = value();
    else if (a === "--display") args.display = value();
    else if (a === "--alias") args.aliases.push(value());
    else if (a === "--no-growth") args.growth = false;
    else if (a === "--check") {
      args.check.push(value());
      while (rest[i + 1] !== undefined && !rest[i + 1]!.startsWith("--"))
        args.check.push(rest[++i]!);
    } else if (a.startsWith("-")) throw new UsageError(`unknown option ${a}`);
    else if (args.input === undefined) args.input = a;
    else throw new UsageError(`one grammar at a time (got ${args.input} and ${a})`);
  }
  if (!args.input) throw new UsageError("no grammar given");
  if (!args.out) throw new UsageError("--out <file> is required");
  return args as Args;
}

function version(): string {
  const pkg = new URL("../package.json", import.meta.url);
  return (JSON.parse(fs.readFileSync(pkg, "utf8")) as { version: string }).version;
}

/** The grammar's JSON; an error saying what to do for a file that isn't one. */
function readGrammar(file: string): Record<string, unknown> {
  const base = path.basename(file).toLowerCase();
  if (base.endsWith(".sublime-syntax"))
    throw new Error(
      `${file} is a Sublime Text syntax, not a TextMate grammar: Fire Opal compiles TextMate ` +
        `grammars (.tmLanguage.json)`,
    );
  if (/\.(tmlanguage|plist|ya?ml|cson)$/.test(base) || base.endsWith(".tmlanguage.yaml"))
    throw new Error(
      `${file}: Fire Opal reads grammars as JSON. Convert it first (a plist, YAML or CSON ` +
        `parser gives the same keys as JSON), to ${base.replace(/\.[^.]+$/, "")}.tmLanguage.json`,
    );
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (e) {
    throw new Error(`can't read ${file}: ${(e as Error).message}`);
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`${file} isn't JSON: ${(e as Error).message}`);
  }
}

/** The default id: the file's name before .tmLanguage.json (or .json). */
function idOfFile(file: string): string {
  return path
    .basename(file)
    .replace(/(\.tmLanguage)?\.json$/i, "")
    .toLowerCase();
}

/** The module's source: JavaScript, or TypeScript typed by fire-opal's CompiledLanguage. */
function moduleSource(lang: CompiledLanguage, from: string, out: string): string {
  const head =
    `// Compiled by fire-opal ${lang.compiledWith} (npx fire-opal compile) from ${from}: do not edit.\n` +
    `// Compile it again after updating fire-opal (the module records its grammar format).\n`;
  // ASCII only (\uXXXX for the rest, the readings' marks included): the same in any encoding
  const json = JSON.stringify(lang).replace(
    /[^\x20-\x7e]/g,
    (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
  if (/\.m?ts$/i.test(out))
    return (
      head +
      `import type { CompiledLanguage } from "fire-opal/core";\n\n` +
      `const language: CompiledLanguage = ${json};\nexport default language;\n`
    );
  return head + `export default ${json};\n`;
}

/** A registry with the language and those it embeds (for the growth check). */
async function registryOf(lang: CompiledLanguage): Promise<Registry> {
  const ids: string[] = [];
  const closure = (id: string) => {
    if (ids.includes(id)) return;
    ids.push(id);
    for (const e of LANGS[id]?.[1] ?? []) closure(e);
  };
  for (const e of lang.embedded ?? []) closure(e);
  const reg = new Registry(await Promise.all(ids.map(async (i) => (await LOADERS[i]!()).default)));
  reg.add(lang.grammar, true);
  return reg;
}

const count = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const log = (s: string) => process.stdout.write(s + "\n");
const warn = (s: string) => process.stderr.write("warning: " + s + "\n");

async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args === "help") {
    log(USAGE);
    return 0;
  }
  if (args === "version") {
    log(version());
    return 0;
  }
  if (!/\.(m?js|m?ts)$/i.test(args.out))
    throw new UsageError(`--out ${args.out}: the module's name ends in .js, .mjs, .ts or .mts`);
  const raw = readGrammar(args.input);
  const { language, untranslated, warnings } = await compileLanguage(raw, {
    id: args.id ?? idOfFile(args.input),
    ...(args.display !== undefined ? { display: args.display } : {}),
    ...(args.aliases.length ? { aliases: args.aliases } : {}),
    version: version(),
  });
  if (untranslated.length) {
    process.stderr.write(
      `error: ${count(untranslated.length, "regex", "regexes")} of ${args.input} couldn't be translated to ` +
        `JavaScript, so nothing was written:\n` +
        untranslated.map((f) => "  " + f.slice(0, 300)).join("\n") +
        "\nPlease report it (https://github.com/quartz-community/fire-opal/issues), with the grammar.\n",
    );
    return 1;
  }
  for (const w of warnings) warn(w);

  if (args.growth) {
    const slow = slowTexts(
      await registryOf(language),
      language.grammar.scope,
      shapesOf(language.grammar),
    );
    for (const s of slow)
      warn(
        `highlighting time grows faster than the text on ${JSON.stringify(s.unit.slice(0, 40))} ` +
          `repeated (${s.shape}): ${s.ms.map((v) => v.toFixed(0)).join(" → ")} ms for ` +
          `${s.chars.map((c) => c.toLocaleString("en")).join(" → ")} characters. A regex ` +
          `backtracks on it: long input like it will be slow.`,
      );
  }

  let check: CheckResult | undefined;
  if (args.check.length) {
    let shiki: ShikiModule;
    try {
      shiki = (await import("shiki" as string)) as ShikiModule;
    } catch {
      throw new Error("--check needs Shiki: npm install --save-dev shiki");
    }
    const texts = args.check.map((f) => {
      try {
        return fs.readFileSync(f, "utf8");
      } catch (e) {
        throw new Error(`can't read ${f}: ${(e as Error).message}`);
      }
    });
    check = await checkScopes(shiki, raw, language, texts);
  }

  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  fs.writeFileSync(args.out, moduleSource(language, path.basename(args.input), args.out));
  const [rules, regexes] = JSON.parse(language.grammar.body!) as [unknown[], unknown[]];
  log(
    `${language.id} (${language.grammar.scope}): ${count(rules.length, "rule")}, ${count(regexes.length, "regex", "regexes")} → ${args.out}` +
      (language.embedded?.length ? `; loads ${language.embedded.join(", ")} with it` : ""),
  );
  if (check) {
    const exact = check.same === check.characters;
    log(
      `scopes: ${exact ? "the same as Shiki's" : "DIFFERENT from Shiki's"} on ${check.same} of ` +
        `${check.characters} characters (${check.texts} texts)`,
    );
    for (const d of check.differences)
      log(
        `  ${JSON.stringify(d.line)} @${d.column}\n    shiki      ${d.shiki}\n    fire-opal  ${d.fireOpal}`,
      );
    if (!exact) {
      log(
        "Please report it (https://github.com/quartz-community/fire-opal/issues), with the grammar " +
          "and a text that shows it.",
      );
      return 1;
    }
  }
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    const usage = e instanceof UsageError;
    process.stderr.write(`error: ${(e as Error).message}\n${usage ? "\n" + USAGE + "\n" : ""}`);
    process.exitCode = usage ? 2 : 1;
  },
);
