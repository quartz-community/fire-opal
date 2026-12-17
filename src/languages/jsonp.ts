// JSONP as Obsidian has it: prism-jsonp.js, `Prism.languages.extend('json', ...)` with its own
// `punctuation` (adds `(`, `)`, `;` and `.`), and `function` inserted before `punctuation`.
// `property`, `string`, `comment`, `number`, `operator`, `boolean` and `null` are JSON's patterns
// (extend copies them). Token types in Obsidian's order.
import { isIdPart, isIdStart, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import type { LanguageDefinition } from "./definition";
import { json } from "./json";

const OPEN_PAREN = 0x28;

/**
 * `(?!\s)[_$a-zA-Z\xA0-￿](?:(?!\s)[$\w\xA0-￿])*(?=\s*\()`. The loop takes a whole run
 * of name characters, and giving back never helps (the character after a shorter run is a name
 * character: neither a space nor `(`). Every start inside one run ends where the run ends, so
 * the leftmost start of a run (its first character that can start a name: `1a(` gives `a(`)
 * decides for the whole run; a run that fails is skipped whole.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isIdPart(c)) continue;
    // a run of name characters: its first one that can start a name
    let s = i;
    while (s < n && isIdPart(text.charCodeAt(s)) && !isIdStart(text.charCodeAt(s))) s++;
    let end = s;
    while (end < n && isIdPart(text.charCodeAt(end))) end++;
    if (s < end && text.charCodeAt(skipSpace(text, end)) === OPEN_PAREN)
      return { index: s, length: end - s };
    i = end;
  }
  return null;
};

export const jsonp: Grammar = {
  property: json.property,
  string: json.string,
  comment: json.comment,
  number: json.number,
  function: { match: fn },
  punctuation: { match: oneOf("{}[]();,.") },
  operator: json.operator,
  boolean: json.boolean,
  null: json.null,
};

export const definition: LanguageDefinition = { prism: "jsonp", grammar: jsonp };
