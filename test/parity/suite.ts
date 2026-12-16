// A language's parity tests: each matcher against its Prism regex, and the language's tokens
// against Obsidian's on random input and on real files.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { Grammar, Pattern } from "../../src/core/grammar";
import { Token, type TokenStream } from "../../src/core/token";
import { tokenize } from "../../src/core/tokenize";
import {
  compareLanguage,
  comparePattern,
  prismMatch,
  prismPatterns,
  randomText,
  rng,
} from "./fuzz";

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

export function paritySuite(suite: Suite): void {
  const cases = suite.cases ?? 20000;
  const length = suite.length ?? 16;

  for (const [prism, grammar] of [[suite.prism, suite.grammar] as const, ...(suite.also ?? [])]) {
    describe(`${prism}: each matcher finds what its Prism regex finds`, () => {
      for (const [type, value] of Object.entries(grammar)) {
        if (type === "rest" || !value) continue;
        const patterns = (Array.isArray(value) ? value : [value]) as Pattern[];
        patterns.forEach((pattern, j) => {
          it(`${type}[${j}]`, () => {
            // until the regex has matched often enough: a pattern the pieces never reach would
            // pass without being tested
            const random = rng(0x5eed + j * 7919 + type.length);
            const prismPattern = prismPatterns(prism, type)[j]!;
            let hits = 0;
            let n = 0;
            for (; n < cases * 50 && (n < cases || hits < MIN_HITS); n++) {
              const text = randomText(random, suite.pieces, length);
              const from = random() < 0.5 ? 0 : Math.floor(random() * (text.length + 1));
              if (prismMatch(prismPattern, text, from)) hits++;
              const r = comparePattern(pattern, prism, type, j, text, from);
              if (!r.same)
                expect({ text, from, match: r.mine }).toEqual({ text, from, match: r.theirs });
            }
            expect(hits, `${type}[${j}] matched in ${hits} of ${n} inputs`).toBeGreaterThanOrEqual(
              MIN_HITS,
            );
          });
        });
      }
    });
  }

  describe(`${suite.prism}: tokens are Obsidian's`, () => {
    const check = (text: string, label: string, skipped: { n: number }) => {
      if (suite.skip?.(tokenize(text, suite.grammar))) {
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
