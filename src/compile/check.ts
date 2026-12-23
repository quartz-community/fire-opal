// A compiled language's scopes against Shiki's (vscode-textmate and Oniguruma) on the same grammar:
// the full scope stack of every non-space character of the texts given, texts made of their lines
// shuffled (with unclosed brackets and quotes) and fuzz input made of the grammar's own literals.
// `fire-opal compile --check` runs it (Shiki an optional peer dependency, passed in: never
// imported here); scripts/textmate/check-local.ts makes its texts the same way. No Node APIs.
import { Languages, type CompiledLanguage } from "../textmate/index";

/** A small seeded PRNG (mulberry32), as test/inputs/fuzz.ts's. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lines of the texts shuffled, with unclosed brackets and quotes. */
export function shuffled(texts: readonly string[]): string[] {
  const r = rng(7);
  const lines = texts.join("\n").split("\n");
  const out: string[] = [];
  if (!texts.length) return out;
  for (let k = 0; k < 20; k++) {
    let t = "";
    for (let j = 0; j < 30; j++)
      t +=
        lines[Math.floor(r() * lines.length)] +
        (r() < 0.2 ? '"([{'[Math.floor(r() * 4)] : "") +
        "\n";
    out.push(t);
  }
  return out;
}

/** Literal pieces of a grammar's regexes (its JSON; keys: which regexes). */
export function rawLiterals(raw: unknown, keys = ["match", "begin", "end", "while"]): string[] {
  const out = new Set<string>();
  const seen = new Set<unknown>();
  const walk = (r: unknown) => {
    if (!r || typeof r !== "object" || seen.has(r)) return;
    seen.add(r);
    for (const k of keys) {
      const s = (r as Record<string, unknown>)[k];
      if (typeof s !== "string") continue;
      const plain = s
        .replace(/\(\?[<!=:>ix-]*/g, " ")
        .replace(/\\[pPk]\{[^}]*\}|\\[gk]<[^>]*>/g, " ");
      for (const m of plain.matchAll(/(?:\\.|[^\\()[\]{}|?*+^$.\s])+/g)) {
        const t = m[0].replace(/\\([^A-Za-z0-9])/g, "$1").replace(/\\[A-Za-z0-9]/g, "");
        if (t && t.length <= 24) out.add(t);
      }
    }
    for (const v of Object.values(r)) walk(v);
  };
  walk(raw);
  return [...out];
}

const GENERIC = [
  ..." ,  ,\t,\n,\n,\n\n,x,foo,Bar,_a1,123,0x1F,1.5e3,\",',`,\"str\",'c',(,),{,},[,],<,>,=,;,.,:,#,//,/*,*/,--,-,+,*,/,\\,@,$,%,&,|,!,?,é,中,😀,->,=>,::,<=,==".split(
    ",",
  ),
  ",",
];

/** Random texts of generic pieces and the grammar's own literals (seeded by the language's id). */
export function fuzzTexts(id: string, raw: unknown): string[] {
  const pieces = [...GENERIC, ...GENERIC, ...rawLiterals(raw)];
  const random = rng(id.split("").reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0);
  const out: string[] = [];
  for (let k = 0; k < 24; k++) {
    let s = "";
    const n = 40 + Math.floor(random() * 160);
    for (let i = 0; i < n; i++) s += pieces[Math.floor(random() * pieces.length)];
    out.push(s);
  }
  return out;
}

/** What the check needs of Shiki (its main module). */
export interface ShikiModule {
  createHighlighter(options: { themes: unknown[]; langs: unknown[] }): Promise<{
    codeToTokensBase(code: string, options: Record<string, unknown>): ShikiToken[][];
    dispose(): void;
  }>;
  bundledLanguages: Record<string, unknown>;
}
interface ShikiToken {
  offset: number;
  explanation?: Array<{ content: string; scopes: Array<{ scopeName: string }> }>;
}

export interface ScopeDifference {
  /** The line's start (up to 80 characters) and the character's column in it. */
  line: string;
  column: number;
  shiki: string;
  fireOpal: string;
}

export interface CheckResult {
  texts: number;
  /** Non-space characters compared, and those with the same scopes. */
  characters: number;
  same: number;
  /** The first differences (up to `maxDifferences`). */
  differences: ScopeDifference[];
}

const THEME = { name: "fire-opal-check", settings: [{ settings: { foreground: "#000000" } }] };

/**
 * The language's scopes against Shiki's on `texts` (with shuffled and fuzz texts added). The
 * languages it embeds are Fire Opal's on one side and Shiki's on the other; where Fire Opal has a
 * grammar of its own for one, a difference inside it can be that grammar's.
 */
export async function checkScopes(
  shiki: ShikiModule,
  raw: Record<string, unknown>,
  language: CompiledLanguage,
  texts: readonly string[],
  { maxDifferences = 3 } = {},
): Promise<CheckResult> {
  const missing = (language.embedded ?? []).filter(
    (e) => !Object.hasOwn(shiki.bundledLanguages, e),
  );
  if (missing.length)
    throw new Error(
      `can't check against Shiki: the grammar includes ${missing.join(", ")}, which Shiki doesn't have`,
    );
  const ours = new Languages(() => "");
  await ours.loadCompiled(language);
  const run = ours.scopeTokenizerFor(language.id)!;
  // (Shiki reads `aliases` as its own)
  const { aliases: _aliases, ...grammar } = raw;
  const hl = await shiki.createHighlighter({
    themes: [THEME],
    langs: [
      ...(language.embedded ?? []),
      { ...grammar, name: language.id, embeddedLangs: [...(language.embedded ?? [])] },
    ],
  });
  const all = [...texts, ...shuffled(texts), ...fuzzTexts(language.id, raw)].map((t) =>
    t.replace(/\r\n?/g, "\n"),
  );
  const result: CheckResult = { texts: all.length, characters: 0, same: 0, differences: [] };
  try {
    for (const code of all) {
      const want: string[] = new Array(code.length).fill("");
      for (const line of hl.codeToTokensBase(code, {
        lang: language.id,
        theme: THEME.name,
        tokenizeTimeLimit: 0,
        includeExplanation: "scopeName",
      }))
        for (const tk of line) {
          let o = tk.offset;
          for (const e of tk.explanation ?? []) {
            want.fill(e.scopes.map((x) => x.scopeName).join(" "), o, o + e.content.length);
            o += e.content.length;
          }
        }
      const mine: string[] = new Array(code.length).fill("");
      let p = 0;
      for (const t of run(code)) {
        mine.fill(t.scopes, p, p + t.content.length);
        p += t.content.length;
      }
      for (let k = 0; k < code.length; k++) {
        if (/\s/.test(code[k]!)) continue;
        result.characters++;
        if (mine[k] === want[k]) result.same++;
        else if (result.differences.length < maxDifferences) {
          const ls = code.lastIndexOf("\n", k - 1) + 1;
          result.differences.push({
            line: code.slice(ls, ls + 80).split("\n")[0]!,
            column: k - ls,
            shiki: want[k]!,
            fireOpal: mine[k]!,
          });
        }
      }
    }
  } finally {
    hl.dispose();
  }
  return result;
}
