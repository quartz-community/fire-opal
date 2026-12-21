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
    /** The token's type (TOKEN); the token is `tokenOf(unit, host)`. */
    public type: string,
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
// cost as much as making them. A stream's units are `pool[0]` to `pool[count - 1]`, in order. A unit
// keeps no token, and `apply` lets go of the texts of tokens: the pool lives long, and a unit that
// kept a token would keep the stream's tokens from being collected while they are young (every
// scavenge copied them, and then moved them to the old generation).
const pool: Unit[] = [];

function unit(
  n: number,
  kind: typeof ID | typeof TOKEN | typeof OTHER,
  text: string,
  type: string,
  at: number,
  offset: number,
  end: number,
  nl: boolean,
): void {
  const u = pool[n];
  if (u === undefined) {
    pool.push(new Unit(kind, text, type, at, offset, end, nl));
    return;
  }
  u.kind = kind;
  u.text = text;
  u.type = type;
  u.at = at;
  u.offset = offset;
  u.end = end;
  u.nl = nl;
  u.cls = undefined;
  u.flag = false;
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
   * What a token of these types is to the units (`TokenKind`): `{ comment: TokenKind.Space }`.
   * Every other type is a `TokenKind.Unit`. (Data, not a function: one function per language
   * made the engine's call to it megamorphic where several languages are refined, as in a site's
   * build, and the units took twice as long to collect.)
   */
  tokens: Readonly<Record<string, TokenKind>>;
}

/**
 * A lexicon as the engine reads it: the same shape for every language (so that `collect`'s reads
 * stay monomorphic however many languages are refined), the special token types in an array.
 */
interface Lex {
  ascii: Uint8Array;
  hash: boolean;
  /** The token types that aren't `TokenKind.Unit`, and what each is. */
  types: string[];
  kinds: Uint8Array;
}

function lexOf(lexicon: Lexicon): Lex {
  const types = Object.keys(lexicon.tokens).filter((t) => lexicon.tokens[t] !== TokenKind.Unit);
  return {
    ascii: lexicon.ascii,
    hash: lexicon.hash,
    types,
    kinds: Uint8Array.from(types, (t) => lexicon.tokens[t]!),
  };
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

/** Whether a text has a line break (`indexOf` scans a long comment many times faster than a loop). */
function hasLineBreak(s: string): boolean {
  return (
    s.indexOf("\n") >= 0 ||
    s.indexOf("\r") >= 0 ||
    s.indexOf("\u2028") >= 0 ||
    s.indexOf("\u2029") >= 0
  );
}

/**
 * Splits the plain text of a code stream into units (`pool` from `count` on: returns the count
 * after them), and queues the code inside its tokens. Code tokens (`interpolation`, JSX's
 * `script`) are refined as code of their own: queued. Their delimiters aren't part of the code.
 * Holders (template strings, JSX tags) hold code tokens but no code of their own (`code` false:
 * no units, only the queue); comments are like spaces.
 */
function collect(
  lex: Lex,
  stream: TokenStream,
  count: number,
  queue: TokenStream[],
  code: boolean,
): number {
  const ascii = lex.ascii;
  const hash = lex.hash;
  const types = lex.types;
  const kinds = lex.kinds;
  const special = types.length;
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
        } else if (c < 0x80 ? (ascii[c]! & 1) !== 0 : isIdStart(c)) {
          // (an identifier: no space starts one)
          const start = k;
          k++;
          while (k < n) {
            const d = item.charCodeAt(k);
            if (d < 0x80 ? (ascii[d]! & 2) !== 0 : isIdPart(d)) k++;
            else break;
          }
          unit(count++, ID, "", "", i, start, k, nl);
          nl = false;
        } else if (isSpace(c)) {
          if (isLineTerminator(c)) nl = true;
          k++;
        } else if (c === 0x23 && hash && k + 1 < n && idStart(ascii, item.charCodeAt(k + 1))) {
          const start = k;
          k++;
          while (k < n) {
            const d = item.charCodeAt(k);
            if (d < 0x80 ? (ascii[d]! & 2) !== 0 : isIdPart(d)) k++;
            else break;
          }
          unit(count++, ID, "", "", i, start, k, nl);
          nl = false;
        } else {
          unit(count++, OTHER, item[k]!, "", -1, 0, 0, nl);
          nl = false;
          k++;
        }
      }
      continue;
    }
    const type = item.type;
    let kind = TokenKind.Unit;
    for (let t = 0; t < special; t++) {
      if (types[t] === type) {
        kind = kinds[t]! as TokenKind;
        break;
      }
    }
    if (kind === TokenKind.Space) {
      // as a space (with its line breaks)
      if (code && typeof item.content === "string" && hasLineBreak(item.content)) nl = true;
      continue;
    }
    if (kind === TokenKind.LineSpace) continue;
    const content = item.content;
    if (kind === TokenKind.Code && typeof content !== "string") {
      queue.push(content);
      if (code) unit(count++, TOKEN, "", type, i, 0, 0, nl);
    } else if (kind === TokenKind.Holder && typeof content !== "string") {
      collect(lex, content, count, queue, false);
      if (code) unit(count++, TOKEN, "", type, i, 0, 0, nl);
    } else if (code && kind !== TokenKind.Skip) {
      const text = typeof content === "string" ? content : "";
      if (type === "punctuation" && text.length === 1) {
        // pair the brackets
        const c = text.charCodeAt(0);
        if (c === 0x28 || c === 0x5b || c === 0x7b) open.push(count);
        else if ((c === 0x29 || c === 0x5d || c === 0x7d) && open.length) pair(open.pop()!, count);
      }
      unit(count++, TOKEN, text, type, i, 0, 0, nl);
    }
    nl = false;
  }
  return count;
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
// everywhere between two streams (`partner[0]` to `partner[paired]` are reset after each).
let partner = new Int32Array(1024).fill(-1);
/** The last unit paired in this stream (-1: none). */
let paired = -1;
const open: number[] = [];

function pair(o: number, c: number): void {
  if (c >= partner.length) {
    const grown = new Int32Array(Math.max(c + 1, partner.length * 2)).fill(-1);
    grown.set(partner);
    partner = grown;
  }
  partner[o] = c;
  partner[c] = o;
  paired = c;
}

/** A long stream's units (`SHARED` or more): `pool[0]` to `pool[count - 1]`. */
const shared: Unit[] = [];
const SHARED = 8192;

/** A refiner from a language's lexicon and its classifier. */
export function refiner(lexicon: Lexicon, classify: Classify): Refiner {
  const lex = lexOf(lexicon);
  return (stream) => {
    const queue: TokenStream[] = [stream];
    for (let s = queue.pop(); s; s = queue.pop()) {
      open.length = 0;
      try {
        const count = collect(lex, s, 0, queue, true);
        if (count) {
          // a long stream's in one array, reused (a new one of tens of thousands of units is a
          // large object, slow to make); a short one's in a copy (cutting the long one short to
          // reuse it would shrink it, and the next long stream would grow it again)
          let units = shared;
          if (count < SHARED) units = pool.slice(0, count);
          else {
            for (let k = 0; k < count; k++) units[k] = pool[k]!;
            units.length = count;
          }
          classify(units, partner.subarray(0, count), s);
          apply(s, units);
        }
      } finally {
        if (paired >= 0) partner.fill(-1, 0, paired + 1);
        paired = -1;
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

/** A token unit's token. */
export function tokenOf(u: Unit, host: TokenStream): Token {
  return host[u.at] as Token;
}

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

/**
 * Gives every name in the plain text of a token's content a class (`class-name` for the names in
 * Prism's `generics`, `<int>`): for a token whose content is all one kind of name, so the classifier
 * needs no units of it. In place, before `apply` (which leaves tokens' contents alone). A piece of
 * a name Prism split (`glued`) is left alone; so are nested tokens.
 */
export function nameAll(content: TokenStream, ascii: Uint8Array, cls: string): void {
  const out: TokenStream = [];
  let changed = false;
  for (let i = 0; i < content.length; i++) {
    const item = content[i]!;
    if (typeof item !== "string") {
      out.push(item);
      continue;
    }
    let from = 0;
    let k = 0;
    const n = item.length;
    while (k < n) {
      if (!idStart(ascii, item.charCodeAt(k))) {
        k++;
        continue;
      }
      const start = k;
      k++;
      while (k < n) {
        const d = item.charCodeAt(k);
        if (d < 0x80 ? (ascii[d]! & 2) !== 0 : isIdPart(d)) k++;
        else break;
      }
      // (a piece of a name: a token before or after it ends or starts with a name's character)
      if (start === 0 && i > 0) {
        const c = edge(content[i - 1]!, true);
        if (c >= 0 && isIdPart(c)) continue;
      }
      if (k === n && i + 1 < content.length) {
        const c = edge(content[i + 1]!, false);
        if (c >= 0 && isIdPart(c)) continue;
      }
      if (start > from) out.push(item.slice(from, start));
      const name = item.slice(start, k);
      out.push(new RefinedToken(cls, name, undefined, name));
      from = k;
      changed = true;
    }
    if (from < n) out.push(from === 0 ? item : item.slice(from));
  }
  if (!changed) return;
  content.length = 0;
  for (const x of out) content.push(x);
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
/** `apply`'s refined units (reused). */
let refined = new Int32Array(1024);

function apply(host: TokenStream, units: Unit[]): void {
  // the refined units (`refined[0]` to `refined[count - 1]`), and how many items the stream grows
  // by: a string with refinements becomes its refinements and the non-empty text around them
  if (refined.length < units.length)
    refined = new Int32Array(Math.max(units.length, refined.length * 2));
  let count = 0;
  let extra = 0;
  let at = -1;
  let end = 0;
  let length = 0;
  for (let n = 0; n < units.length; n++) {
    const u = units[n]!;
    if (u.kind === TOKEN) u.text = ""; // (let go of it: see `pool`)
    if (u.cls === undefined) continue;
    refined[count++] = n;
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
  if (count === 0) return;
  if (at >= 0 && end < length) extra++;

  const old = host.length;
  for (let k = 0; k < extra; k++) host.push("");
  let w = old + extra;
  // the refined units from the last: `units[refined[c]]` the next one (c -1: none left)
  let c = count - 1;
  let r = refined[c]!;
  const stop = units[refined[0]!]!.at;
  for (let i = old - 1; i >= stop; i--) {
    const item = host[i]!;
    if (c < 0 || units[r]!.at !== i) {
      host[--w] = item;
      continue;
    }
    if (typeof item === "string") {
      let to = item.length;
      while (c >= 0) {
        const u = units[r]!;
        if (u.at !== i) break;
        if (u.end < to) host[--w] = item.slice(u.end, to);
        const name = item.slice(u.offset, u.end);
        host[--w] = new RefinedToken(u.cls!, name, undefined, name);
        to = u.offset;
        if (--c >= 0) r = refined[c]!;
      }
      if (to > 0) host[--w] = item.slice(0, to);
    } else {
      host[--w] = new RefinedToken(units[r]!.cls!, [item], undefined, " ".repeat(item.length));
      if (--c >= 0) r = refined[c]!;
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
