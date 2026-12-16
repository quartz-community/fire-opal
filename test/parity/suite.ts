// A language's parity tests: each matcher against its Prism regex, and the language's tokens
// against Obsidian's on random input and on real files.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { Grammar, Pattern } from "../../src/core/grammar";
import { Token, type TokenStream } from "../../src/core/token";
import { tokenize } from "../../src/core/tokenize";
import { compareLanguage, prismMatch, randomText, rng } from "./fuzz";
import { oracle } from "./oracle";
import { grammarFor, languages, tokenizerFor } from "../../src/languages";

const LANGUAGES = new Set<Grammar>(Object.values(languages));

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
function patternPairs(
  ours: Grammar,
  theirs: unknown,
  path = "",
  seen = new Set<Grammar>(),
): Array<{ path: string; ours: Pattern; theirs: PrismPattern }> {
  // another language has a suite of its own (with pieces for it)
  if (seen.has(ours) || !theirs || (path !== "" && LANGUAGES.has(ours))) return [];
  seen.add(ours);
  const out: Array<{ path: string; ours: Pattern; theirs: PrismPattern }> = [];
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
        out.push(...patternPairs(pattern.inside, prismPattern.inside, `${name} > `, seen));
    });
  }
  return out;
}

export function paritySuite(suite: Suite): void {
  const cases = suite.cases ?? 20000;
  const length = suite.length ?? 16;

  for (const [prism, grammar] of [[suite.prism, suite.grammar] as const, ...(suite.also ?? [])]) {
    describe(`${prism}: each matcher finds what its Prism regex finds`, () => {
      // the grammar and Prism's side by side, through every `inside` (each grammar once)
      for (const { path, ours, theirs } of patternPairs(grammar, oracle().languages[prism])) {
        it(path, () => {
          // until the regex has matched often enough: a pattern the pieces never reach would
          // pass without being tested
          const random = rng(0x5eed + path.length * 7919);
          let hits = 0;
          let n = 0;
          for (; n < cases * 50 && (n < cases || hits < MIN_HITS); n++) {
            // some texts of one or two pieces: patterns anchored to the whole text need them
            const text = randomText(random, suite.pieces, random() < 0.3 ? 2 : length);
            const from = random() < 0.5 ? 0 : Math.floor(random() * (text.length + 1));
            const expected = prismMatch(theirs, text, from);
            if (expected) hits++;
            const mine = ours.match(text, from);
            if (JSON.stringify(mine) !== JSON.stringify(expected))
              expect({ text, from, match: mine }).toEqual({ text, from, match: expected });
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
