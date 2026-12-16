import { describe, expect, it } from "vitest";
import { scheme } from "../../src/languages/scheme";
import { BUILTINS, KEYWORDS } from "../../src/languages/scheme-words";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { oracle } from "./oracle";
import { PIECES } from "./scheme-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "scheme",
  grammar: scheme,
  pieces: PIECES,
  files: corpus("scheme"),
  cases: 10000,
});

/**
 * Every string an alternation of Prism's regex subset matches (literals, `\x`, `(?:…)`, `|`, `?`
 * after an atom, `[abc]`), in the order the regex tries them.
 */
function expand(src: string): string[] {
  let i = 0;
  const alt = (): string[] => {
    const out = seq();
    while (src[i] === "|") {
      i++;
      out.push(...seq());
    }
    return out;
  };
  const seq = (): string[] => {
    let acc = [""];
    while (i < src.length && src[i] !== "|" && src[i] !== ")") {
      let atom: string[];
      if (src.startsWith("(?:", i)) {
        i += 3;
        atom = alt();
        i++;
      } else if (src[i] === "[") {
        const j = src.indexOf("]", i);
        atom = [...src.slice(i + 1, j)];
        i = j + 1;
      } else if (src[i] === "\\") {
        atom = [src[i + 1]!];
        i += 2;
      } else atom = [src[i++]!];
      if (src[i] === "?") {
        i++;
        atom = [...atom, ""];
      }
      acc = acc.flatMap((a) => atom.map((b) => a + b));
    }
    return acc;
  };
  const words = alt();
  expect(i).toBe(src.length);
  return words;
}

// The keyword and builtin matchers are built from lists: they are every word Obsidian's regexes
// match (each word holds no delimiter, which the matchers rely on).
describe("scheme: the grammar's data is Obsidian's", () => {
  const g = oracle().languages.scheme as Record<string, { pattern: RegExp }>;
  const words = (type: string) => {
    const src = g[type]!.pattern.source;
    const head = "((?:^|[^'`#])[(\\[])(?:";
    const tail = ")(?=[()\\[\\]\\s]|$)";
    expect(src.startsWith(head) && src.endsWith(tail)).toBe(true);
    return expand(src.slice(head.length, -tail.length));
  };
  it("keyword", () => expect(KEYWORDS).toEqual(words("keyword")));
  it("builtin", () => expect(BUILTINS).toEqual(words("builtin")));
  it("no word holds a delimiter", () => {
    for (const w of [...KEYWORDS, ...BUILTINS]) expect(w).toMatch(/^[^()[\]\s]+$/);
  });
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear, and inputs that
// were superlinear in ours (Prism's times in docs/languages/scheme.md, "Growth").
describe("Scheme: tokenizing time grows linearly", () => {
  growth("scheme", {
    // a string swallows the comment that starts inside it, and the comments are matched again
    // after each one: Prism's `.*` runs to the line's end each time (ours looks it up)
    "strings holding a comment opener": '";"',
    "strings holding an escape and a comment opener": '"\\n;"',
    "strings holding a comment opener, then a call": '";"(foo',
    "strings holding a datum comment opener": '"#;("',
    "strings holding a comment opener, then a block comment opener": '";"#|',
    "chars of a quote and a symbol": "#\\\"'",
    "strings holding a char opener": '"#\\"',
    "chars of a semicolon": "#\\;",
    "symbols of a semicolon": "';",
    "line comments holding a bar, then a bar": "; |\n|",
    // unclosed strings whose quotes are escaped (ours skips the quotes a failed scan passed)
    "unclosed strings with escaped quotes": '"\\',
    "a char opener, then a quote": '"#\\',
    // calls whose bracket of the other kind is far or nowhere (ours looks brackets up)
    "calls in parentheses": "(foo ",
    "calls in square brackets": "[foo ",
    "calls of a bar": "(|",
    "calls before a block comment opener": "(a #|",
  });
});
