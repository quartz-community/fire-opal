// Inputs where Prism's tokenizing grows quadratically: ours has to stay linear (4x the text
// in well under 8x the time; quadratic is ~16x). scripts/growth.ts searches for new ones.
import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../src/languages";

const CASES: Record<string, string> = {
  // each string swallows a comment to the end of the line, and each swallow re-runs the
  // comment patterns over the rest (Prism's rematch)
  "strings with //": '"//"; ',
  "strings then an unclosed /*": '"/*',
  // each regex attempt scans to the end of the line
  "unclosed regex classes": "(/[",
  "escaped slashes": "]\\/**",
  // what may follow a regex: spaces and comments, scanned again from each attempt
  "block comments after regex-like text": ">*//*",
  // every later quote escaped: each quote's string scanned to the end of the line
  "strings whose quotes are escaped": '"instanceof\\',
};

const time = (f: () => unknown) => {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const s = performance.now();
    f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
};

const CSS_CASES: Record<string, string> = {
  // a selector can start after any space and runs to a `{`: without one, each scanned to the end
  "selectors without a {": "a > b",
  "dashes and spaces": "- ",
  "a line break before a name": "\né",
  // an at-rule runs to a `;` or `{`: without one, each `@` scanned to the end
  "at-rules without an end": "x1@",
  // Prism is linear on these: a match at every unit must not cost a pass over the rest
  "a selector at every unit": "+{",
  "an at-rule at every unit": "@a;",
};

const MARKUP_CASES: Record<string, string> = {
  // an attribute name can hold `<`: without a `>`, every `<` started a tag scanning to the end
  "tags without a >": "<a ",
  "prologs without ?>": "<? ",
  "comments without -->": " [ x ]<!--",
  "CDATA without ]]>": "  <![CDATA[",
  // without a `>`, every doctype scanned its body (and internal subset) to the end
  "doctypes without a >": "<!DOCTYPE x",
  "internal subsets without a ]": "<!DOCTYPE x[",
  "comments in internal subsets without -->": "<!DOCTYPE x[<!--",
};

const TYPESCRIPT_CASES: Record<string, string> = {
  // each generic call is a greedy match whose rematch runs the regex pattern over the rest:
  // with no regex literal there, each run crossed the rest of the text
  "generic calls before regex-like text": "f<T>(/a\\/b/",
  // every later backtick escaped: each backtick's template scanned to the end (in the
  // single-pass stage, whose memos need the tokenize the engine opens)
  "templates whose backticks are escaped": "\\`_",
};

const GRAPHQL_CASES: Record<string, string> = {
  // each comment runs to the end of the line, a string swallows it, and the rematch runs the
  // comment pattern again on the rest: the line end has to be a lookup (Prism is linear here)
  "comments swallowed by strings": '"""d"""#user(id: $id) {',
};

function growth(language: string, cases: Record<string, string>) {
  const run = tokenizerFor(language)!;
  for (const [name, unit] of Object.entries(cases)) {
    it(
      name,
      () => {
        const small = unit.repeat(Math.ceil(16_000 / unit.length));
        const large = unit.repeat(Math.ceil(64_000 / unit.length));
        run(small); // warm up
        const a = time(() => run(small));
        const b = time(() => run(large));
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(8);
      },
      30_000,
    );
  }
}

describe("JavaScript: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("javascript", CASES);
});

describe("CSS: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("css", CSS_CASES);
});

describe("markup: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("markup", MARKUP_CASES);
});

describe("GraphQL: tokenizing time grows linearly", () => {
  growth("graphql", GRAPHQL_CASES);
});

describe("TypeScript: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("typescript", TYPESCRIPT_CASES);
});
