// The textmate mode's input: a rich token stream, flattened into segments. A token whose content is
// a string is one segment; plain text (between tokens, or inside a token with nested tokens) is
// split into identifiers, runs of spaces and single other characters, each knowing the classes of
// the token around it.
import { isSpace } from "../core/chars";
import type { Token, TokenStream } from "../core/token";

/** A token's text, whole. */
export const TOKEN = 0;
/** An identifier in plain text. */
export const WORD = 1;
/** A run of spaces (line breaks included) in plain text. */
export const SPACE = 2;
/** Any other character of plain text. */
export const CHAR = 3;

export interface Segment {
  kind: typeof TOKEN | typeof WORD | typeof SPACE | typeof CHAR;
  text: string;
  /** The innermost token's type ("" for plain text outside tokens). */
  type: string;
  /** Its classes: type and aliases, each surrounded by spaces (` method function `), or "". */
  cls: string;
  /** The types of the tokens around it, outermost first, space-separated ("" at the top). */
  outer: string;
}

function classesOf(t: Token): string {
  let s = " " + t.type + " ";
  if (t.alias !== undefined) {
    if (typeof t.alias === "string") s += t.alias + " ";
    else for (const a of t.alias) s += a + " ";
  }
  return s;
}

/** Whether a character (code unit) continues an identifier: `\w`, `$`, or anything from U+0080. */
export function isIdChar(c: number): boolean {
  return (
    (c >= 0x61 && c <= 0x7a) ||
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x30 && c <= 0x39) ||
    c === 0x5f ||
    c === 0x24 ||
    (c >= 0x80 && !isSpace(c))
  );
}

function splitPlain(text: string, type: string, cls: string, outer: string, out: Segment[]): void {
  let i = 0;
  while (i < text.length) {
    const c = text.charCodeAt(i);
    let j = i + 1;
    let kind: Segment["kind"];
    if (isSpace(c)) {
      while (j < text.length && isSpace(text.charCodeAt(j))) j++;
      kind = SPACE;
    } else if (isIdChar(c)) {
      while (j < text.length && isIdChar(text.charCodeAt(j))) j++;
      kind = WORD;
    } else kind = CHAR;
    out.push({ kind, text: text.slice(i, j), type, cls, outer });
    i = j;
  }
}

/** A stream's segments, in order: their texts make the stream's text. */
export function segments(stream: TokenStream): Segment[] {
  const out: Segment[] = [];
  const walk = (items: TokenStream, type: string, cls: string, outer: string) => {
    for (const t of items) {
      if (typeof t === "string") {
        splitPlain(t, type, cls, outer, out);
        continue;
      }
      const tc = classesOf(t);
      if (typeof t.content === "string") {
        if (t.content)
          out.push({
            kind: TOKEN,
            text: t.content,
            type: t.type,
            cls: tc,
            outer: type ? (outer ? outer + " " + type : type) : outer,
          });
      } else walk(t.content, t.type, tc, type ? (outer ? outer + " " + type : type) : outer);
    }
  };
  walk(stream, "", "", "");
  return out;
}
