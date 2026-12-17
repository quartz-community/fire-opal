// A language's parity tests: each matcher against its Prism regex, and the language's tokens
// against Obsidian's on random input and on real files.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { Grammar, Pattern } from "../../src/core/grammar";
import { Token, type TokenStream } from "../../src/core/token";
import { tokenize } from "../../src/core/tokenize";
import { compareLanguage, mutateSpaces, prismMatch, randomText, rng } from "./fuzz";
import { oracle } from "./oracle";
import { grammarFor, languages, tokenizerFor } from "../../src/languages";

const LANGUAGES = new Set<Grammar>(Object.values(languages));

type Step = [type: string, index: number];

/** The grammars inside `root` (not other languages), each once, with the path to it. */
function insideGrammars(root: Grammar, visit: (grammar: Grammar, path: Step[]) => void): void {
  const seen = new Set<Grammar>([root]);
  const walk = (grammar: Grammar, path: Step[]) => {
    const ownRest = grammar.rest && !LANGUAGES.has(grammar.rest) ? grammar.rest : {};
    for (const [type, value] of Object.entries({ ...grammar, ...ownRest })) {
      if (type === "rest" || !value) continue;
      ((Array.isArray(value) ? value : [value]) as Pattern[]).forEach((pattern, j) => {
        const inside = pattern.inside;
        if (!inside || seen.has(inside) || LANGUAGES.has(inside)) return;
        seen.add(inside);
        visit(inside, [...path, [type, j]]);
        walk(inside, [...path, [type, j]]);
      });
    }
  };
  walk(root, []);
}

/**
 * Each grammar inside a language, with the language it belongs to: the first registered
 * language that has it (a language built on another, as JSX is on markup, reuses its grammars).
 */
const OWNERS = (() => {
  const owners = new Map<Grammar, { prism: string; root: Grammar; path: Step[] }>();
  const done = new Set<Grammar>();
  for (const [prism, root] of Object.entries(languages)) {
    if (done.has(root)) continue;
    done.add(root);
    insideGrammars(root, (grammar, path) => {
      if (!owners.has(grammar)) owners.set(grammar, { prism, root, path });
    });
  }
  return owners;
})();

/** Prism's grammar at `path` in `grammar` (`rest` merged in at each step). */
function prismAt(grammar: unknown, path: Step[]): unknown {
  let g = grammar as Record<string, unknown> | undefined;
  for (const [type, j] of path) {
    const merged = { ...g, ...((g?.rest as object) ?? {}) } as Record<string, unknown>;
    const value = merged[type];
    g = ((Array.isArray(value) ? value[j] : value) as PrismPattern | undefined)?.inside;
  }
  return g;
}

/**
 * Whether two Prism grammars tokenize alike: the same types in the same order, the same regexes
 * and options, and insides alike (a language's copy of another's grammar is a different object).
 */
function prismAlike(a: unknown, b: unknown, pairs = new Map<unknown, unknown>()): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (pairs.get(a) === b) return true;
  pairs.set(a, b);
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = (g: Record<string, unknown>) => Object.keys(g).filter((k) => g[k]);
  if (keys(x).join() !== keys(y).join()) return false;
  for (const type of keys(x)) {
    if (type === "rest") {
      if (!prismAlike(x.rest, y.rest, pairs)) return false;
      continue;
    }
    const list = (v: unknown) =>
      (Array.isArray(v) ? v : [v]).map((p) => (p instanceof RegExp ? { pattern: p } : p)) as Array<
        PrismPattern & { greedy?: boolean; alias?: unknown }
      >;
    const px = list(x[type]);
    const py = list(y[type]);
    if (px.length !== py.length) return false;
    for (let j = 0; j < px.length; j++) {
      const p = px[j]!;
      const q = py[j]!;
      if (
        p.pattern!.source !== q.pattern!.source ||
        p.pattern!.flags.replace("g", "") !== q.pattern!.flags.replace("g", "") ||
        !!p.greedy !== !!q.greedy ||
        !!p.lookbehind !== !!q.lookbehind ||
        JSON.stringify(p.alias) !== JSON.stringify(q.alias) ||
        !!p.inside !== !!q.inside ||
        (p.inside && !prismAlike(p.inside, q.inside, pairs))
      )
        return false;
    }
  }
  return true;
}

/** How often each pattern's regex must match in its fuzz inputs. */
const MIN_HITS = 1000;

export interface Suite {
  /** Prism's name for the language. */
  prism: string;
  grammar: Grammar;
  /** Pieces random input is made of: they should reach every branch of every pattern. */
  pieces: readonly string[];
  /** Pieces for the language-level comparison, if not `pieces`. */
  languagePieces?: readonly string[];
  /** Other grammars whose matchers are compared too: [Prism's name, our grammar]. */
  also?: Array<[string, Grammar]>;
  /** Real files to compare on. */
  files?: readonly string[];
  /** Inputs to leave out of the language-level comparison (counted and reported). */
  skip?: (tokens: TokenStream) => boolean;
  cases?: number;
  /** Most pieces per random input. */
  length?: number;
}

/** Whether a token of `type` is anywhere in `stream`. */
export function hasToken(stream: TokenStream | string, type: string): boolean {
  if (typeof stream === "string") return false;
  return stream.some(
    (t) => t instanceof Token && (t.type === type || hasToken(t.content as TokenStream, type)),
  );
}

interface PrismPattern {
  pattern?: RegExp;
  lookbehind?: boolean;
  inside?: Record<string, unknown>;
}

/**
 * Our patterns paired with Prism's, by type and index, through every `inside` (`rest` merged in
 * as Prism does), each grammar once.
 */
type Pair =
  | { path: string; ours: Pattern; theirs: PrismPattern }
  | { path: string; shared: { prism: string; path: Step[] }; theirs: unknown };

function patternPairs(
  ours: Grammar,
  theirs: unknown,
  root: Grammar = ours,
  path = "",
  seen = new Set<Grammar>(),
): Pair[] {
  // another language has a suite of its own (with pieces for it)
  if (seen.has(ours) || !theirs || (path !== "" && LANGUAGES.has(ours))) return [];
  // a grammar another language owns is tested there: here Prism's has to be the same as that
  // language's
  const owner = path !== "" ? OWNERS.get(ours) : undefined;
  if (owner && owner.root !== root) {
    return [{ path: path.slice(0, -3), shared: owner, theirs }];
  }
  seen.add(ours);
  const out: Pair[] = [];
  const ownRest = ours.rest && !LANGUAGES.has(ours.rest) ? ours.rest : {};
  const mergedOurs: Record<string, unknown> = { ...ours, ...ownRest };
  const t = theirs as Record<string, unknown>;
  const mergedTheirs: Record<string, unknown> = { ...t, ...((t.rest as object) ?? {}) };
  for (const [type, value] of Object.entries(mergedOurs)) {
    if (type === "rest" || !value) continue;
    const list = (Array.isArray(value) ? value : [value]) as Pattern[];
    const other = mergedTheirs[type];
    const otherList = (Array.isArray(other) ? other : [other]).map((p) =>
      p instanceof RegExp ? { pattern: p } : p,
    ) as PrismPattern[];
    list.forEach((pattern, j) => {
      const name = `${path}${type}[${j}]`;
      const prismPattern = otherList[j];
      if (!prismPattern?.pattern) throw new Error(`no Prism pattern for ${name}`);
      out.push({ path: name, ours: pattern, theirs: prismPattern });
      if (pattern.inside)
        out.push(...patternPairs(pattern.inside, prismPattern.inside, root, `${name} > `, seen));
    });
  }
  return out;
}

/**
 * Where a matcher test starts: 0 half the time, otherwise anywhere, or (a fifth of the time)
 * just after a space or punctuation: where a lookbehind that would start before `from` makes
 * the difference.
 */
function randomFrom(random: () => number, text: string): number {
  const r = random();
  if (r < 0.5) return 0;
  const k = Math.floor(random() * (text.length + 1));
  if (r < 0.8) return k;
  for (let i = k; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (!(c >= 0x30 && c <= 0x39) && !(c >= 0x41 && c <= 0x5a) && !(c >= 0x61 && c <= 0x7a))
      return i + 1;
  }
  return k;
}

export function paritySuite(suite: Suite): void {
  const cases = suite.cases ?? 20000;
  const length = suite.length ?? 16;

  for (const [prism, grammar] of [[suite.prism, suite.grammar] as const, ...(suite.also ?? [])]) {
    describe(`${prism}: each matcher finds what its Prism regex finds`, () => {
      // the grammar and Prism's side by side, through every `inside` (each grammar once)
      for (const pair of patternPairs(grammar, oracle().languages[prism])) {
        if ("shared" in pair) {
          const where = pair.shared.path.map(([t, j]) => `${t}[${j}]`).join(" > ");
          it(`${pair.path}: inside, Prism has ${pair.shared.prism}'s ${where}`, () => {
            const theirs = prismAt(oracle().languages[pair.shared.prism], pair.shared.path);
            expect(prismAlike(pair.theirs, theirs)).toBe(true);
          });
          continue;
        }
        const { path, ours, theirs } = pair;
        it(path, () => {
          // until the regex has matched often enough: a pattern the pieces never reach would
          // pass without being tested
          const random = rng(0x5eed + path.length * 7919);
          let hits = 0;
          let n = 0;
          for (; n < cases * 50 && (n < cases || hits < MIN_HITS); n++) {
            // some texts of one or two pieces: patterns anchored to the whole text need them
            const raw = randomText(random, suite.pieces, random() < 0.3 ? 2 : length);
            // a fifth with other whitespace (U+00A0, U+2028, \v, \r\n, …) in place of some spaces
            const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
            // an eighth searched again from other places, in any order: matchers that keep
            // answers per text (last-answer caches, memos) must answer each search alike
            const searches = n % 8 === 0 ? 4 : 1;
            for (let k = 0; k < searches; k++) {
              const from = randomFrom(random, text);
              const expected = prismMatch(theirs, text, from);
              if (expected && k === 0) hits++;
              const mine = ours.match(text, from);
              if (JSON.stringify(mine) !== JSON.stringify(expected))
                expect({ text, from, match: mine }).toEqual({ text, from, match: expected });
            }
          }
          expect(hits, `${path} matched in ${hits} of ${n} inputs`).toBeGreaterThanOrEqual(
            MIN_HITS,
          );
        });
      }
    });
  }

  describe(`${suite.prism}: tokens are Obsidian's`, () => {
    const check = (text: string, label: string, skipped: { n: number }) => {
      const run =
        grammarFor(suite.prism) === suite.grammar
          ? tokenizerFor(suite.prism)!
          : (t: string) => tokenize(t, suite.grammar);
      if (suite.skip?.(run(text))) {
        skipped.n++;
        return;
      }
      const r = compareLanguage(text, suite.grammar, suite.prism);
      if (!r.same)
        expect({ [label]: text, tokens: r.ours }).toEqual({ [label]: text, tokens: r.theirs });
    };

    it("on random input", () => {
      const random = rng(42);
      const skipped = { n: 0 };
      for (let n = 0; n < cases; n++)
        check(
          randomText(random, suite.languagePieces ?? suite.pieces, length * 2),
          "text",
          skipped,
        );
      if (skipped.n) console.log(`${suite.prism}: ${skipped.n} of ${cases} random inputs skipped`);
    });

    it("on random input with other whitespace", () => {
      const random = rng(43);
      const skipped = { n: 0 };
      const pieces = suite.languagePieces ?? suite.pieces;
      for (let n = 0; n < cases / 2; n++)
        check(mutateSpaces(random, randomText(random, pieces, length * 2)), "text", skipped);
    });

    // every other name Prism knows the language by: hooks see the fence's name (`env.language`),
    // so an alias can tokenize differently (markup-templating's placeholders apply to the id only)
    const aliases = Object.keys(languages).filter(
      (n) => n !== suite.prism && languages[n] === suite.grammar,
    );
    if (aliases.length) {
      it(`under its other names (${aliases.join(", ")})`, () => {
        const random = rng(45);
        const pieces = suite.languagePieces ?? suite.pieces;
        for (const alias of aliases) {
          for (let n = 0; n < Math.max(200, cases / 10); n++) {
            const text = randomText(random, pieces, length * 2);
            const r = compareLanguage(text, suite.grammar, alias);
            if (!r.same)
              expect({ alias, text, tokens: r.ours }).toEqual({ alias, text, tokens: r.theirs });
          }
        }
      });
    }

    // long texts: the index and memoized scans only start on texts of 256 characters or more,
    // and record after 64 steps (shorter inputs never reach them)
    it("on long random input", () => {
      const random = rng(44);
      const skipped = { n: 0 };
      const pieces = suite.languagePieces ?? suite.pieces;
      for (let n = 0; n < Math.max(50, cases / 20); n++) {
        let text = "";
        while (text.length < 300 + n * 7) text += randomText(random, pieces, length * 2);
        check(random() < 0.3 ? mutateSpaces(random, text) : text, "text", skipped);
      }
    });

    if (suite.files?.length) {
      it(`on ${suite.files.length} real files`, () => {
        const skipped = { n: 0 };
        for (const f of suite.files!) check(fs.readFileSync(f, "utf8"), f, skipped);
        if (skipped.n)
          console.log(`${suite.prism}: ${skipped.n} of ${suite.files!.length} files skipped`);
      });
    }
  });
}
