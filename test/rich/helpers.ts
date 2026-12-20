// Shared by every language's rich-token tests (test/rich/<language>.test.ts): the refinements a
// code gets, and the suites every refiner must pass: rich tokens only add to Obsidian's (on random
// input and real files) and stay linear.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { category } from "../../src/category";
import { Token, type TokenStream } from "../../src/core/token";
import { tokenizerFor } from "../../src/languages";
import { RefinedToken, withoutRefinements } from "../../src/rich/index";
import { growth } from "../growth-helper";
import { canonical, randomText, rng } from "../parity/fuzz";

export const textOf = (s: TokenStream): string =>
  s
    .map((t) =>
      typeof t === "string" ? t : typeof t.content === "string" ? t.content : textOf(t.content),
    )
    .join("");

/** Every refinement in a stream, in order, with where it starts. */
export function refinements(
  stream: TokenStream,
): Array<{ at: number; text: string; type: string }> {
  const out: Array<{ at: number; text: string; type: string }> = [];
  let pos = 0;
  const walk = (s: TokenStream) => {
    for (const t of s) {
      if (typeof t === "string") {
        pos += t.length;
      } else if (t instanceof RefinedToken) {
        const text = textOf([t]);
        out.push({ at: pos, text, type: t.type });
        pos += text.length;
      } else if (typeof t.content === "string") pos += t.content.length;
      else walk(t.content);
    }
  };
  walk(stream);
  return out;
}

/** `text:type` for every refinement, in order. */
export function refined(language: string, code: string): string[] {
  return refinements(tokenizerFor(language, { tokens: "rich" })!(code)).map(
    (r) => `${r.text}:${r.type}`,
  );
}

/** Adjacent strings merged (a refinement's removal leaves them so). */
function merged(stream: TokenStream): TokenStream {
  const out: TokenStream = [];
  for (const t of stream) {
    const item =
      typeof t === "string" || typeof t.content === "string"
        ? t
        : new Token(t.type, merged(t.content), t.alias, " ".repeat(t.length));
    if (typeof item === "string" && typeof out[out.length - 1] === "string")
      out[out.length - 1] += item;
    else out.push(item);
  }
  return out;
}

/** Every refinement is an identifier cut out of plain text, or wraps a token Obsidian doesn't colour. */
function refinementsWellFormed(stream: TokenStream): boolean {
  for (const t of stream) {
    if (typeof t === "string") continue;
    if (t instanceof RefinedToken) {
      if (typeof t.content === "string") {
        if (!/^#?[\p{L}_$][\p{L}\p{N}_$‌‍]*$/u.test(t.content) && !/^#?[^\s]+$/.test(t.content))
          return false;
      } else {
        const inner = t.content;
        if (inner.length !== 1 || typeof inner[0] === "string") return false;
        const tok = inner[0]!;
        const classes = [tok.type, ...(tok.alias === undefined ? [] : [tok.alias].flat())];
        if (category(classes) !== undefined) return false;
      }
    } else if (typeof t.content !== "string" && !refinementsWellFormed(t.content)) return false;
  }
  return true;
}

/**
 * Rich tokens only add to Obsidian's: on `cases` random texts of the pieces and on the files,
 * the text is the same, removing the refinements gives the exact tokens, and every refinement is
 * a name cut out of plain text (or wraps an uncoloured token).
 */
export function supersetSuite(
  language: string,
  pieces: readonly string[],
  files: readonly string[],
  cases = 5000,
): void {
  describe(`${language}: rich tokens only add to Obsidian's`, () => {
    const exact = tokenizerFor(language)!;
    const rich = tokenizerFor(language, { tokens: "rich" })!;
    const check = (text: string, label: string) => {
      const r = rich(text);
      expect(textOf(r), label).toBe(text);
      const back = canonical(merged(withoutRefinements(r)));
      const want = canonical(merged(exact(text)));
      if (JSON.stringify(back) !== JSON.stringify(want))
        expect({ [label]: text, tokens: back }).toEqual({ [label]: text, tokens: want });
      expect(refinementsWellFormed(r), label).toBe(true);
    };
    it(`${language}: on random input`, () => {
      const random = rng(7);
      for (let n = 0; n < cases; n++) check(randomText(random, pieces, 32), "text");
    });
    it(`${language}: on real files (${files.length})`, () => {
      for (const f of files) check(fs.readFileSync(f, "utf8"), f);
    }, 120_000);
  });
}

/** Linear time in rich mode: `growth()` (test/growth-helper.ts) with `tokens: "rich"`. */
export function richGrowth(language: string, cases: Record<string, string>): void {
  growth(language, cases, { tokens: "rich" });
}
