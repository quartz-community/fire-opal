// FALSE (Wouter van Oortmerssen's esolang) as Obsidian has it: prism-false.js (no other component
// changes it, no hook). Token types in Obsidian's order: `comment` (`\{[^}]*\}`), `string`
// (`"[^"]*"`, greedy), `character-code` (`'(?:[^\r]|\r\n?)`, alias `number`), `assembler-code`
// (`\d+\``, alias `important`), `number` (`\d+`), `operator` (one of
// `` -!#$%&'*+,./:;=>?@\^_`|~ßø ``), `punctuation` (`[` or `]`), `variable` (`[a-z]`) and
// `non-standard` (one of `()<BDO®`, alias `bold`). No flags, no lookbehinds.
//
// Only `string` is greedy: it is searched again after every match, so it finds its quotes by
// lookup (`nextOccurrence`), not by scanning. The other patterns run on the fragments left
// between tokens; each is a jump to its first character and a short look after it.
import { isDigit } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `\{[^}]*\}`: the first `{`, to the first `}` after it (none: no `{` later has one either). */
const comment: Matcher = (text, from) => {
  const open = nextOccurrence(text, "{", from);
  if (open < 0) return null;
  const close = nextOccurrence(text, "}", open + 1);
  return close < 0 ? null : { index: open, length: close - open + 1 };
};

/** `"[^"]*"`: the first `"` that has another after it, to that one. Line breaks included. */
const string: Matcher = (text, from) => {
  const open = nextOccurrence(text, '"', from);
  if (open < 0) return null;
  const close = nextOccurrence(text, '"', open + 1);
  return close < 0 ? null : { index: open, length: close - open + 1 };
};

/**
 * `'(?:[^\r]|\r\n?)`: a `'` and the code unit after it (a line feed, a lone surrogate, another
 * `'`: anything), or `\r` with the `\n` after it if there is one. A `'` that ends the text has
 * none, and no `'` after it.
 */
const characterCode: Matcher = (text, from) => {
  const q = text.indexOf("'", from);
  if (q < 0 || q + 1 >= text.length) return null;
  if (text.charCodeAt(q + 1) !== 0x0d) return { index: q, length: 2 };
  return { index: q, length: text.charCodeAt(q + 2) === 0x0a ? 3 : 2 };
};

/** The next run of ASCII digits from `from` (it may start at `from` inside a run): [start, end). */
function digitsFrom(text: string, from: number): [number, number] | null {
  const n = text.length;
  let s = from;
  while (s < n && !isDigit(text.charCodeAt(s))) s++;
  if (s >= n) return null;
  let e = s + 1;
  while (e < n && isDigit(text.charCodeAt(e))) e++;
  return [s, e];
}

/**
 * `\d+\``: a run of digits followed by a backtick. The run can't give a digit back to the
 * backtick, so a run not followed by one fails at every start in it: go on after it.
 */
const assemblerCode: Matcher = (text, from) => {
  for (let k = from; ;) {
    const run = digitsFrom(text, k);
    if (!run) return null;
    const [s, e] = run;
    if (text.charCodeAt(e) === 0x60) return { index: s, length: e - s + 1 };
    k = e;
  }
};

/** `\d+`: the first run of digits, whole. */
const number: Matcher = (text, from) => {
  const run = digitsFrom(text, from);
  return run ? { index: run[0], length: run[1] - run[0] } : null;
};

export const falseGrammar: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  "character-code": { match: characterCode, alias: "number" },
  "assembler-code": { match: assemblerCode, alias: "important" },
  number: { match: number },
  operator: { match: oneOf("-!#$%&'*+,./:;=>?@\\^_`|~ßø") },
  punctuation: { match: oneOf("[]") },
  variable: { match: oneOf("abcdefghijklmnopqrstuvwxyz") },
  "non-standard": { match: oneOf("()<BDO®"), alias: "bold" },
};

export const definition: LanguageDefinition = { prism: "false", grammar: falseGrammar };
