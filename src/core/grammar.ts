/**
 * A match a {@link Matcher} found: where the token starts and how long it is, both after the
 * pattern's lookbehind (Prism's first capture group, which is matched but not part of the token).
 */
export interface Match {
  index: number;
  length: number;
}

/**
 * Finds the leftmost match in `text` that starts at `from` or later, exactly as Prism's pattern
 * would with `lastIndex = from`: the same index, the same length, the same lookbehind. A matcher
 * may read `text` before `from` where its regex could (a lookbehind group, `\b`).
 */
export type Matcher = (text: string, from: number) => Match | null;

/** One pattern of a token type, as in a Prism grammar, with a matcher in place of the regex. */
export interface Pattern {
  match: Matcher;
  /** Prism's `greedy`: matched against the whole text, across tokens already found. */
  greedy?: boolean;
  alias?: string | string[];
  /** The grammar the token's text is tokenized with. */
  inside?: Grammar;
}

/**
 * A grammar: token types in the order Prism tries them. `rest` is merged in, as in Prism.
 * Grammars refer to each other by object, so a language can be inside itself.
 */
export interface Grammar {
  [type: string]: Pattern | Pattern[] | Grammar | undefined;
  rest?: Grammar;
}
