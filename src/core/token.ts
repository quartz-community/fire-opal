/** A token: Prism's `Token`. */
export class Token {
  /** The length of the text the token was made from. */
  readonly length: number;
  constructor(
    readonly type: string,
    readonly content: string | TokenStream,
    readonly alias: string | string[] | undefined,
    matched: string,
  ) {
    this.length = matched.length;
  }
}

/** Strings and tokens, in order: no two strings next to each other, no empty strings. */
export type TokenStream = Array<string | Token>;
