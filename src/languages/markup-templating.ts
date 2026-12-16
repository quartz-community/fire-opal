// markup-templating as Obsidian has it: prism-markup-templating.js. The language itself is an
// empty grammar (a fence in it is its text). Its two helpers are what the templating languages
// built on it (Handlebars, PHP, EJS, ERB, Django, Twig, Smarty, …) run as before- and
// after-tokenize hooks: each template tag is replaced by a placeholder (`___HANDLEBARS0___`), the
// code is tokenized as markup, and each placeholder is put back as a token of the language,
// tokenized with the language's grammar (and no hooks). Ported step for step.
import type { Grammar, Matcher } from "../core/grammar";
import { Token, type TokenStream } from "../core/token";
import { tokenize } from "../core/tokenize";
import type { LanguageDefinition } from "./definition";
import { markup } from "./markup";

/** Prism's `Prism.languages['markup-templating']`: no token types. */
export const markupTemplating: Grammar = {};

export const definition: LanguageDefinition = {
  prism: "markup-templating",
  grammar: markupTemplating,
  // what Prism's tokenize gives for a grammar without token types (`[""]` for an empty text)
  tokenize: (text) => [text],
};

/** getPlaceholder: `___` + the language id in upper case + the index + `___`. */
export function placeholder(language: string, index: number | string): string {
  return "___" + language.toUpperCase() + index + "___";
}

/** The code with placeholders, and the template tags they stand for, by index (sparse). */
export interface Placeholders {
  code: string;
  /** [index, the tag's text], by ascending index: Object.keys of Prism's sparse `tokenStack`. */
  stack: Array<[index: number, text: string]>;
}

/**
 * buildPlaceholders: `code.replace(pattern, …)` with a global regex, each match (that `filter`
 * accepts, if given) replaced by the placeholder with the first index from the stack's length on
 * whose placeholder doesn't occur in the original code. `find` is the pattern's matcher: it is
 * called with ascending `from` on this one code (it may keep state between calls); an empty
 * match moves the search on by one code unit, as `replace` does.
 */
export function buildPlaceholders(
  code: string,
  language: string,
  find: Matcher,
  filter?: (match: string) => boolean,
): Placeholders {
  const stack: Array<[number, string]> = [];
  let length = 0; // the sparse array's length: the last index + 1
  let taken: Set<string> | undefined; // the indices whose placeholder occurs in the code
  let out = "";
  let copied = 0;
  for (let from = 0; from <= code.length;) {
    const m = find(code, from);
    if (!m) break;
    const text = code.slice(m.index, m.index + m.length);
    from = m.length ? m.index + m.length : m.index + 1;
    if (filter && !filter(text)) continue;
    taken ??= occurringIndices(code, language);
    let i = length;
    while (taken.has(String(i))) i++;
    stack.push([i, text]);
    length = i + 1;
    out += code.slice(copied, m.index) + placeholder(language, i);
    copied = m.index + m.length;
  }
  return { code: out + code.slice(copied), stack };
}

/**
 * The indices `i` for which `code` contains `placeholder(language, i)` (`code.indexOf(…) !== -1`
 * in Prism's loop, one scan for all of them): after each occurrence of `___` + the id, the digits
 * up to the next non-digit, if `___` follows (an index's digits are followed by `_`, so they are
 * the whole run).
 */
function occurringIndices(code: string, language: string): Set<string> {
  const prefix = "___" + language.toUpperCase();
  const found = new Set<string>();
  for (let q = code.indexOf(prefix); q >= 0; q = code.indexOf(prefix, q + 1)) {
    const d = q + prefix.length;
    let e = d;
    while (e < code.length && code.charCodeAt(e) >= 0x30 && code.charCodeAt(e) <= 0x39) e++;
    if (e > d && code.startsWith("___", e)) found.add(code.slice(d, e));
  }
  return found;
}

/**
 * tokenizePlaceholders: walks `tokens` (markup's tokens of the code with placeholders) and puts
 * back each tag, in index order, where its placeholder is first found in a string, or a token's
 * string content, the walk reaches: the text before it, a `language` token (alias
 * `language-<id>`) of the tag tokenized with `grammar`, the text after it (both walked again).
 * The walk stops once every placeholder is placed; one not found in the string it is looked for
 * in waits for the next.
 *
 * Prism's walk recurses into the text after each placeholder (`walkTokens([after])`) and copies
 * each level's result into the level above: a string holding n placeholders costs n levels of
 * recursion and O(n²) copying. Here the placeholders of one string are put back in a loop into
 * one array, with the same result: after a level splices its replacement in, Prism's loop goes on
 * over the elements after the first (it walks them again), deepest level first; that happens
 * here too (`walkFrom` from each level's start, deepest first), and once every placeholder is
 * placed every later step stops at once, as Prism's do.
 */
export function tokenizePlaceholders(
  tokens: TokenStream,
  language: string,
  stack: Placeholders["stack"],
  grammar: Grammar,
): void {
  let j = 0;

  /**
   * `walkTokens([s])` (`own`: with the walk its loop goes on with after the splice) or, for a
   * string or string content the walk is at (not `own`), the replacement it is spliced with
   * (the loop it is in goes on itself).
   */
  const expand = (s: string, own: boolean): TokenStream => {
    const out: TokenStream = [];
    // where each level's replacement starts in `out`: the levels its loop walks again
    const starts: number[] = [];
    let rest = s;
    for (;;) {
      if (j >= stack.length) {
        out.push(rest);
        break;
      }
      const [k, t] = stack[j]!;
      const p = placeholder(language, k);
      const index = rest.indexOf(p);
      if (index < 0) {
        out.push(rest);
        break;
      }
      ++j;
      starts.push(out.length);
      const before = rest.substring(0, index);
      const middle = new Token(language, tokenize(t, grammar), "language-" + language, t);
      const after = rest.substring(index + p.length);
      if (before) for (const x of expand(before, true)) out.push(x);
      out.push(middle);
      if (!after) break;
      rest = after;
    }
    // each level's loop goes on after its first element, the deepest level first (the first,
    // when not `own`, is the caller's loop)
    for (let level = starts.length - 1; level >= (own ? 0 : 1); level--) {
      if (j >= stack.length) break;
      walkFrom(out, starts[level]! + 1);
    }
    return out;
  };

  /**
   * Prism's loop from `from` on, splicing in place: after a string is replaced, the loop goes on
   * over the replacement's elements after the first, then the rest. Here the elements still to
   * visit are a stack (the replacement's on top), and the list is rebuilt once: splicing each
   * replacement in would move the rest of a long list every time.
   */
  const walkFrom = (list: TokenStream, from: number): void => {
    const out: TokenStream = [];
    const pending: TokenStream = []; // a replacement's elements still to visit, the next last
    let i = from;
    for (;;) {
      const token = pending.length ? pending.pop()! : i < list.length ? list[i++]! : undefined;
      if (token === undefined) break;
      // all placeholders are replaced already
      if (j >= stack.length) {
        out.push(token);
        while (pending.length) out.push(pending.pop()!);
        while (i < list.length) out.push(list[i++]!);
        break;
      }
      if (typeof token === "string" || (token.content && typeof token.content === "string")) {
        const s = typeof token === "string" ? token : (token.content as string);
        if (s.indexOf(placeholder(language, stack[j]![0])) >= 0) {
          const replacement = expand(s, false);
          if (typeof token === "string") {
            out.push(replacement[0]!);
            for (let r = replacement.length - 1; r >= 1; r--) pending.push(replacement[r]!);
            continue;
          }
          token.content = replacement;
        }
      } else if (token.content) {
        walkFrom(token.content as TokenStream, 0);
      }
      out.push(token);
    }
    list.length = from;
    for (const x of out) list.push(x);
  };

  walkFrom(tokens, 0);
}

/**
 * A templating language's tokens for a fence named `name`: with the hooks when `name` is the
 * language's id (`env.language`), the grammar alone under its aliases.
 */
export function tokenizeTemplating(
  text: string,
  name: string,
  language: string,
  grammar: Grammar,
  find: () => Matcher,
  filter?: (match: string) => boolean,
): TokenStream {
  if (name !== language) return tokenize(text, grammar);
  const { code, stack } = buildPlaceholders(text, language, find(), filter);
  const tokens = tokenize(code, markup);
  tokenizePlaceholders(tokens, language, stack, grammar);
  return tokens;
}
