// ERB as Obsidian has it: prism-erb.js (no other component changes it). Under its id the
// markup-templating hooks apply: each `<% … %>` / `<%= … %>` tag becomes a placeholder, the code
// is tokenized as markup, and each tag is put back as an `erb` token tokenized with this grammar
// (see markup-templating.ts): its delimiters, and the code between them as Ruby. ERB has no
// other name, so a fence is always tokenized with the hooks; the grammar alone is what a tag gets.
// Token types in Prism's order; none is greedy.
import { at, isSpace, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";
import { ruby } from "./ruby";

const LF = 0x0a;
const CR = 0x0d;
const EQUALS = 0x3d;

/**
 * `^(\s*)<%=?|%>(?=\s*$)` (lookbehind, no `m`): from the start of the text only, spaces then
 * `<%` (with the `=` if there is one: `=?` is greedy and nothing follows it); else `%>` with
 * only spaces after it to the end, which can only be the last `%>` (a `%>` before it has `%`
 * after it). The first alternative starts at 0, so it wins.
 */
const delimiter: Matcher = (text, from) => {
  if (from === 0) {
    const s = skipSpace(text, 0);
    if (text.startsWith("<%", s)) return { index: s, length: at(text, s + 2) === EQUALS ? 3 : 2 };
  }
  let t = text.length;
  while (t > from && isSpace(text.charCodeAt(t - 1))) t--;
  return t - 2 >= from && text.startsWith("%>", t - 2) ? { index: t - 2, length: 2 } : null;
};

/**
 * `\s*\S[\s\S]*`: from `from` to the end if a non-space follows (the match at `from` is the
 * leftmost), else none.
 */
const code: Matcher = (text, from) =>
  skipSpace(text, from) < text.length ? { index: from, length: text.length - from } : null;

export const erb: Grammar = {
  delimiter: { match: delimiter, alias: "punctuation" },
  ruby: { match: code, alias: "language-ruby", inside: ruby },
};

/** The first element of the ascending `list` that is `p` or more, or -1. */
function firstFrom(list: number[], p: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]! < p) lo = mid + 1;
    else hi = mid;
  }
  return lo < list.length ? list[lo]! : -1;
}

/** Every position of `needle` in `code` (preceded by CR or LF, if `afterLineBreak`). */
function positions(code: string, needle: string, afterLineBreak: boolean): number[] {
  const out: number[] = [];
  for (let k = code.indexOf(needle); k >= 0; k = code.indexOf(needle, k + 1)) {
    if (!afterLineBreak) out.push(k);
    else if (k > 0) {
      const c = code.charCodeAt(k - 1);
      if (c === LF || c === CR) out.push(k - 1);
    }
  }
  return out;
}

/**
 * The tag pattern of prism-erb.js's before-tokenize hook, with the `g` flag:
 * `<%=?(?:[^\r\n]|[\r\n](?!=begin)|[\r\n]=begin\s(?:[^\r\n]|[\r\n](?!=end))*[\r\n]=end)+?%>`.
 *
 * The lazy loop takes one unit at a time and tries `%>` after each (after at least one). A unit
 * is any character but a CR or LF; a CR or LF without `=begin` after it; or a CR or LF with
 * `=begin`, one space and the text up to the first CR or LF (after that space) followed by `=end`,
 * and that `=end` (the inner loop is greedy but stops there, as a CR or LF with `=end` after it is
 * the one thing it can't take; giving back never finds an earlier one). A CR or LF with `=begin`
 * and no such block fails the loop: no tag from this `<%`. So the units are fixed, and from a
 * position the loop reaches the first `%>` before the next CR/LF + `=begin`, else that block's
 * end and on from there.
 *
 * `=?` takes the `=` first; only if that fails does the loop take it as its first unit, which
 * adds one place for `%>`: right after the `=` (`<%=%>`).
 *
 * The positions of `%>`, CR/LF + `=begin` and CR/LF + `=end` are listed once per code, and
 * where the loop goes on from a block is kept, so a `<%` that finds no tag costs a lookup (the
 * regex scans to the end from each).
 */
export function erbTags(): Matcher {
  let source: string | undefined;
  let closes: number[] = [];
  let begins: number[] = [];
  let ends: number[] = [];
  let afterBlock = new Map<number, number>();

  /** The end of the block whose CR or LF is at `b` (`=begin` after it), or -1. */
  const blockEnd = (text: string, b: number): number => {
    if (!isSpace(at(text, b + 7))) return -1;
    const q = firstFrom(ends, b + 8);
    return q < 0 ? -1 : q + 5;
  };

  /** One unit at `u`: its end, or -1. */
  const unit = (text: string, u: number): number => {
    if (u >= text.length) return -1;
    const c = text.charCodeAt(u);
    if ((c === LF || c === CR) && text.startsWith("=begin", u + 1)) return blockEnd(text, u);
    return u + 1;
  };

  /** Where the loop at `p` (units before it already taken) finds `%>`, or -1. */
  const close = (text: string, p: number): number => {
    const chain: number[] = [];
    let result: number;
    for (;;) {
      const c = firstFrom(closes, p);
      const b = firstFrom(begins, p);
      if (c >= 0 && (b < 0 || c < b)) {
        result = c;
        break;
      }
      if (b < 0) {
        result = -1;
        break;
      }
      const known = afterBlock.get(b);
      if (known !== undefined) {
        result = known;
        break;
      }
      chain.push(b);
      const e = blockEnd(text, b);
      if (e < 0) {
        result = -1;
        break;
      }
      p = e;
    }
    for (const b of chain) afterBlock.set(b, result);
    return result;
  };

  return (text, from) => {
    let s = text.indexOf("<%", from);
    if (s < 0) return null;
    if (text !== source) {
      source = text;
      closes = positions(text, "%>", false);
      begins = positions(text, "=begin", true);
      ends = positions(text, "=end", true);
      afterBlock = new Map();
    }
    for (; s >= 0; s = text.indexOf("<%", s + 1)) {
      let e: number;
      if (at(text, s + 2) === EQUALS) {
        const u = unit(text, s + 3);
        e = u < 0 ? -1 : close(text, u);
        if (e < 0 && text.startsWith("%>", s + 3)) e = s + 3;
      } else {
        const u = unit(text, s + 2);
        e = u < 0 ? -1 : close(text, u);
      }
      if (e >= 0) return { index: s, length: e + 2 - s };
    }
    return null;
  };
}

export const definition: LanguageDefinition = {
  prism: "erb",
  grammar: erb,
  tokenize: (text, name) => tokenizeTemplating(text, name, "erb", erb, erbTags),
};
