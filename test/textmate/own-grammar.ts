// Helpers for the tests of Opal's own TextMate grammars (src/textmate/grammars-src/, compiled by
// scripts/textmate/gen-local.ts, loaded through the catalogue like any other grammar): a language's
// tokens through loadLanguages and scopeTokenizerFor, the scopes of a piece of text, linear-time
// checks (test/textmate/linear.ts).
import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { loadLanguages, scopeTokenizerFor, type ScopedToken } from "../../src/textmate";
import { linear } from "./linear";

export function grammarHelpers(name: string) {
  // (the language and those it embeds, loaded before the tests run)
  beforeAll(async () => {
    if (!(await loadLanguages([name])).length) throw new Error(`no grammar for ${name}`);
  });
  let tokenize: ((text: string) => ScopedToken[]) | undefined;
  const run = (code: string): ScopedToken[] => {
    tokenize ??= scopeTokenizerFor(name);
    if (!tokenize) throw new Error(`no scopes for ${name}`);
    return tokenize(code);
  };
  /**
   * The scopes (root left out) of the `nth` occurrence of `text` (whole words unless `whole` is
   * false), which must be one token.
   */
  function scopeOf(code: string, text: string, nth = 0, whole = true): string {
    const word = (i: number) => i >= 0 && i < code.length && /\w/.test(code[i]!);
    let at = -1;
    for (let k = 0; k <= nth; k++) {
      do at = code.indexOf(text, at + 1);
      while (
        at >= 0 &&
        whole &&
        ((/^\w/.test(text) && word(at - 1)) || (/\w$/.test(text) && word(at + text.length)))
      );
      if (at < 0) throw new Error(`no ${text}`);
    }
    let pos = 0;
    for (const t of run(code)) {
      if (pos <= at && at < pos + t.content.length) {
        expect(t.content.trim(), `token at ${JSON.stringify(text)}`).toBe(text);
        return t.scopes.split(" ").slice(1).join(" ");
      }
      pos += t.content.length;
    }
    throw new Error("not covered");
  }
  /** The innermost scope of `text`'s token. */
  const leaf = (code: string, text: string, nth = 0, whole = true) =>
    scopeOf(code, text, nth, whole).split(" ").pop();
  return { run, scopeOf, leaf };
}

/** Every character of the language's test text is in a token, in order. */
export function coversFixture(name: string, file: string) {
  const { run } = grammarHelpers(name);
  it(`the test text ${path.basename(file)}: every character covered`, () => {
    const code = fs.readFileSync(path.join(import.meta.dirname, "fixtures", file), "utf8");
    expect(
      run(code)
        .map((t) => t.content)
        .join(""),
    ).toBe(code);
  });
}

/** Linear time on repeated units (test/textmate/linear.ts). */
export function linearTime(name: string, cases: Record<string, string>) {
  const { run } = grammarHelpers(name);
  describe(`${name} grammar: linear time`, () => linear(run, cases));
}
