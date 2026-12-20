// The rich mode's engine (`tokens: "rich"`), shared by every language's refiner: it turns a code
// stream into units (exact tokens, and the identifiers and characters of the plain text between
// them), pairs the brackets, lets the language's `classify` give units a class, and writes those
// classes back into the stream as `RefinedToken`s. See README.md in this directory for how to
// write a refiner.
//
// The refiner never changes an exact token. It only splits plain text between tokens, and it may
// wrap an exact token that Obsidian leaves uncoloured (TSX's `maybe-class-name`) in a token that
// colours it. Removing every `RefinedToken` (keeping its content) gives the exact stream back.
import { isIdPart, isIdStart, isLineTerminator, isSpace } from "../core/chars";
import { Token, type TokenStream } from "../core/token";
import { category } from "../category";

/** A token the rich mode added: not one of Obsidian's. */
export class RefinedToken extends Token {}

/** Which tokens a code fence gets: Obsidian's exactly, or those plus Opal's refinements. */
export type TokenStyle = "obsidian" | "rich";

/** A language's refiner: adds its refinements to a stream of Obsidian's tokens, in place. */
export type Refiner = (stream: TokenStream) => TokenStream;

/** A unit of plain text that is an identifier. */
export const ID = 0;
/** An exact token. */
export const TOKEN = 1;
/** A character of plain text that is neither a space nor part of an identifier. */
export const OTHER = 2;

export class Unit {
  /** The class the refiner gives it (an identifier gets a token, a token is wrapped in one). */
  cls: string | undefined = undefined;
  /** Free for the language's refiner (JavaScript: a name that declares a function). */
  flag = false;
  constructor(
    public kind: typeof ID | typeof TOKEN | typeof OTHER,
    /** A token's text (if its content is a string), a character; "" for an identifier. */
    public text: string,
    /** The token's type (TOKEN). */
    public type: string,
    public token: Token | undefined,
    /** Where it is: the index of its item in the stream. */
    public at: number,
    /** An identifier: where it starts and ends in its string. */
    public offset: number,
    public end: number,
    /** A line break between this unit and the one before. */
    public nl: boolean,
  ) {}
}

// Units are reused from one code stream to the next (they are only needed while one is refined):
// the refiner makes tens of thousands of them for a long file, and the garbage they would leave
// cost as much as making them.
const pool: Unit[] = [];
let pooled = 0;

function unit(
  kind: typeof ID | typeof TOKEN | typeof OTHER,
  text: string,
  type: string,
  token: Token | undefined,
  at: number,
  offset: number,
  end: number,
  nl: boolean,
): Unit {
  const u = pool[pooled];
  pooled++;
  if (u === undefined) {
    const made = new Unit(kind, text, type, token, at, offset, end, nl);
    pool.push(made);
    return made;
  }
  u.kind = kind;
  u.text = text;
  u.type = type;
  u.token = token;
  u.at = at;
  u.offset = offset;
  u.end = end;
  u.nl = nl;
  u.cls = undefined;
  u.flag = false;
  return u;
}

/** What a language's plain text and tokens are made of, for splitting a stream into units. */
export interface Lexicon {
  /**
   * ASCII characters: bit 1 where one starts an identifier, bit 2 where one continues it. Beyond
   * ASCII, every character from U+00A0 that isn't a space does both (Prism's `\xA0-\uFFFF`).
   */
  ascii: Uint8Array;
  /** `#name` is one identifier (JavaScript's private names). */
  hash: boolean;
  /**
   * What a token of this type is to the units (`TokenKind`). Plain comparisons (`type ===
   * "comment"`): this runs on every token, where a `Set` lookup costs a tenth of the refiner.
   */
  kind: (type: string) => TokenKind;
}

/** What a token is to the units. */
export const enum TokenKind {
  /** A unit of its own: most tokens. */
  Unit,
  /** Like a space (a comment): left out, its line breaks kept. */
  Space,
  /** Like a space, with no line break in it (a line comment): left out. */
  LineSpace,
  /** Its content is code of its own (`interpolation`): refined as a stream of its own. */
  Code,
  /** It holds code tokens but no code of its own (template strings, JSX tags). */
  Holder,
  /** Left out (the delimiters inside a code token: `${`, `}`). */
  Skip,
}

/** An ASCII table for `Lexicon.ascii`: `[A-Za-z_]` start, `[0-9]` continue, and `extra` both. */
export function asciiIdentifiers(extra = ""): Uint8Array {
  const table = new Uint8Array(128);
  for (let c = 0; c < 128; c++) {
    if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f) table[c] = 3;
    else if (c >= 0x30 && c <= 0x39) table[c] = 2;
  }
  for (let k = 0; k < extra.length; k++) table[extra.charCodeAt(k)] = 3;
  return table;
}

/** The text of a token whose content is a string ("" for one with tokens inside). */
export function tokenText(t: Token): string {
  return typeof t.content === "string" ? t.content : "";
}

/** A token's classes: its type and aliases. */
export function classes(t: Token): string[] {
  return t.alias === undefined
    ? [t.type]
    : [t.type, ...(Array.isArray(t.alias) ? t.alias : [t.alias])];
}

/** Whether Obsidian leaves a token uncoloured (it takes its parent's colour). */
export function uncoloured(t: Token): boolean {
  return category(classes(t)) === undefined;
}

function hasLineBreak(s: string): boolean {
  for (let k = 0; k < s.length; k++) if (isLineTerminator(s.charCodeAt(k))) return true;
  return false;
}

/**
 * Splits the plain text of a code stream into units, and queues the code inside its tokens. Code
 * tokens (`interpolation`, JSX's `script`) are refined as code of their own: queued. Their
 * delimiters aren't part of the code. Holders (template strings, JSX tags) hold code tokens but no
 * code of their own; comments are like spaces.
 */
function collect(
  lex: Lexicon,
  stream: TokenStream,
  units: Unit[],
  queue: TokenStream[],
  code: boolean,
): void {
  const ascii = lex.ascii;
  let nl = false;
  for (let i = 0; i < stream.length; i++) {
    const item = stream[i]!;
    if (typeof item === "string") {
      if (!code) continue;
      let k = 0;
      const n = item.length;
      while (k < n) {
        const c = item.charCodeAt(k);
        if (c === 0x20 || c === 0x09) {
          k++;
        } else if (c === 0x0a) {
          nl = true;
          k++;
        } else if (isSpace(c)) {
          if (isLineTerminator(c)) nl = true;
          k++;
        } else if (
          (c < 0x80 ? (ascii[c]! & 1) !== 0 : isIdStart(c)) ||
          (c === 0x23 && lex.hash && k + 1 < n && idStart(ascii, item.charCodeAt(k + 1)))
        ) {
          const start = k;
          k++;
          while (k < n) {
            const d = item.charCodeAt(k);
            if (d < 0x80 ? (ascii[d]! & 2) !== 0 : isIdPart(d)) k++;
            else break;
          }
          units.push(unit(ID, "", "", undefined, i, start, k, nl));
          nl = false;
        } else {
          units.push(unit(OTHER, item[k]!, "", undefined, -1, 0, 0, nl));
          nl = false;
          k++;
        }
      }
      continue;
    }
    const type = item.type;
    const kind = lex.kind(type);
    if (kind === TokenKind.Space) {
      // as a space (with its line breaks)
      if (code && typeof item.content === "string" && hasLineBreak(item.content)) nl = true;
      continue;
    }
    if (kind === TokenKind.LineSpace) continue;
    if (kind === TokenKind.Code && typeof item.content !== "string") {
      queue.push(item.content);
      if (code) units.push(unit(TOKEN, "", type, item, i, 0, 0, nl));
    } else if (kind === TokenKind.Holder && typeof item.content !== "string") {
      collect(lex, item.content, [], queue, false);
      if (code) units.push(unit(TOKEN, "", type, item, i, 0, 0, nl));
    } else if (code && kind !== TokenKind.Skip) {
      const text = tokenText(item);
      if (type === "punctuation") {
        // pair the brackets
        if (text === "(" || text === "[" || text === "{") open.push(units.length);
        else if ((text === ")" || text === "]" || text === "}") && open.length)
          pair(open.pop()!, units.length);
      }
      units.push(unit(TOKEN, text, type, item, i, 0, 0, nl));
    }
    nl = false;
  }
}

function idStart(ascii: Uint8Array, c: number): boolean {
  return c < 0x80 ? (ascii[c]! & 1) !== 0 : isIdStart(c);
}

/**
 * Gives units their classes (`unit.cls`): the language's part. `partner` is each bracket's
 * partner (the index of the unit that closes or opens it, -1 for an unpaired bracket or any
 * other unit); `host` is the stream the units come from (`identifier()` reads a name from it).
 */
export type Classify = (units: Unit[], partner: Int32Array, host: TokenStream) => void;

// Each bracket's partner (see `Classify`), paired by `collect`. Reused like the units: -1
// everywhere between two streams (the pairs are reset after each).
let partner = new Int32Array(1024).fill(-1);
const paired: number[] = [];
const open: number[] = [];

function pair(o: number, c: number): void {
  if (c >= partner.length) {
    const grown = new Int32Array(Math.max(c + 1, partner.length * 2)).fill(-1);
    grown.set(partner);
    partner = grown;
  }
  partner[o] = c;
  partner[c] = o;
  paired.push(o, c);
}

/** A refiner from a language's lexicon and its classifier. */
export function refiner(lex: Lexicon, classify: Classify): Refiner {
  return (stream) => {
    const queue: TokenStream[] = [stream];
    for (let s = queue.pop(); s; s = queue.pop()) {
      const units: Unit[] = [];
      pooled = 0;
      open.length = 0;
      try {
        collect(lex, s, units, queue, true);
        if (units.length) {
          classify(units, partner.subarray(0, units.length), s);
          apply(s, units);
        }
      } finally {
        for (let k = 0; k < paired.length; k++) partner[paired[k]!] = -1;
        paired.length = 0;
      }
    }
    return stream;
  };
}

// ---- helpers for classifiers

/** A punctuation token with this text. */
export const isPunct = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "punctuation" && u.text === text;
/** A token (but a string) or plain character with this text: an operator or punctuation. */
export const isText = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind !== ID && u.text === text && u.type !== "string";
/** A keyword token (with this text). */
export const isKeyword = (u: Unit | undefined, text?: string): boolean =>
  u !== undefined &&
  u.kind === TOKEN &&
  u.type === "keyword" &&
  (text === undefined || u.text === text);

/** An identifier unit's name. */
export function identifier(u: Unit, host: TokenStream): string {
  return (host[u.at] as string).slice(u.offset, u.end);
}

/** Whether an identifier unit is this word (without slicing). */
export function isWord(u: Unit | undefined, host: TokenStream, word: string): boolean {
  return (
    u !== undefined &&
    u.kind === ID &&
    u.end - u.offset === word.length &&
    (host[u.at] as string).startsWith(word, u.offset)
  );
}

/**
 * Whether an identifier unit touches a token that ends (before it) or starts (after it) with an
 * identifier character: part of a name a grammar split (Prism's `\w` and `\b` are ASCII-only, so
 * `éif` is plain `é` and the keyword `if`). Such a piece is no name of its own: leave it.
 */
export function glued(u: Unit, host: TokenStream): boolean {
  if (u.offset === 0 && u.at > 0) {
    const c = edge(host[u.at - 1]!, true);
    if (c >= 0 && isIdPart(c)) return true;
  }
  if (u.end === (host[u.at] as string).length && u.at + 1 < host.length) {
    const c = edge(host[u.at + 1]!, false);
    if (c >= 0 && isIdPart(c)) return true;
  }
  return false;
}

/** The last (or first) character of a token's text; -1 for a string or an empty token. */
function edge(item: string | Token, last: boolean): number {
  if (typeof item === "string") return -1;
  let content = item.content;
  while (typeof content !== "string") {
    if (!content.length) return -1;
    const x = content[last ? content.length - 1 : 0]!;
    content = typeof x === "string" ? x : x.content;
  }
  return content.length ? content.charCodeAt(last ? content.length - 1 : 0) : -1;
}

/** Whether a string is one identifier (`[_$\p{L}][$\w\p{L}]*`, roughly: Prism's `\xA0-\uFFFF`). */
export function isIdText(s: string): boolean {
  if (!s || !isIdStart(s.charCodeAt(0))) return false;
  for (let k = 1; k < s.length; k++) if (!isIdPart(s.charCodeAt(k))) return false;
  return true;
}

/**
 * Writes the classes into the stream the units came from (all of them come from that one stream,
 * in order): splits its strings, wraps its uncoloured tokens. In place, from the end: the items
 * after the first refinement move up by what the refinements add, those before it stay.
 */
function apply(host: TokenStream, units: Unit[]): void {
  // the refined units, and how many items the stream grows by: a string with refinements becomes
  // its refinements and the non-empty text around them
  const refined: number[] = [];
  let extra = 0;
  let at = -1;
  let end = 0;
  let length = 0;
  for (let n = 0; n < units.length; n++) {
    const u = units[n]!;
    if (u.cls === undefined) continue;
    refined.push(n);
    const item = host[u.at]!;
    if (typeof item !== "string") continue;
    if (u.at !== at) {
      if (at >= 0 && end < length) extra++;
      at = u.at;
      end = 0;
      length = item.length;
      extra--; // the string itself
    }
    if (u.offset > end) extra++;
    extra++;
    end = u.end;
  }
  if (!refined.length) return;
  if (at >= 0 && end < length) extra++;

  const old = host.length;
  for (let k = 0; k < extra; k++) host.push("");
  let w = old + extra;
  let r = refined.length - 1;
  const first = units[refined[0]!]!.at;
  for (let i = old - 1; i >= first; i--) {
    const item = host[i]!;
    let u = r >= 0 ? units[refined[r]!]! : undefined;
    if (u === undefined || u.at !== i) {
      host[--w] = item;
    } else if (typeof item === "string") {
      let to = item.length;
      while (u !== undefined && u.at === i) {
        if (u.end < to) host[--w] = item.slice(u.end, to);
        const name = item.slice(u.offset, u.end);
        host[--w] = new RefinedToken(u.cls!, name, undefined, name);
        to = u.offset;
        r--;
        u = r >= 0 ? units[refined[r]!]! : undefined;
      }
      if (to > 0) host[--w] = item.slice(0, to);
    } else {
      host[--w] = new RefinedToken(u.cls!, [item], undefined, " ".repeat(item.length));
      r--;
    }
  }
}

/** The exact stream again: every refinement replaced by its content (for tests). */
export function withoutRefinements(stream: TokenStream): TokenStream {
  const out: TokenStream = [];
  const push = (x: string | Token) => {
    if (typeof x === "string" && typeof out[out.length - 1] === "string") out[out.length - 1] += x;
    else out.push(x);
  };
  for (const item of stream) {
    if (item instanceof RefinedToken) {
      if (typeof item.content === "string") push(item.content);
      else for (const x of withoutRefinements(item.content)) push(x);
    } else if (typeof item !== "string" && typeof item.content !== "string") {
      push(
        new Token(item.type, withoutRefinements(item.content), item.alias, "x".repeat(item.length)),
      );
    } else push(item);
  }
  return out;
}
