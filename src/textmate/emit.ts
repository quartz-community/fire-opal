// What the engine writes: pieces of text with a TextMate scope stack, merged when neighbours have
// the same stack.
/** A piece of code and its TextMate scopes: space-separated, outermost (the root) first. */
export interface ScopedToken {
  content: string;
  scopes: string;
}

export class Emitter {
  readonly tokens: ScopedToken[] = [];
  private last: ScopedToken | undefined;
  constructor(readonly root: string) {}

  /** Emits `text` with a whole stack (root included). */
  raw(text: string, stack: string): void {
    if (this.last !== undefined && this.last.scopes === stack) this.last.content += text;
    else this.tokens.push((this.last = { content: text, scopes: stack }));
  }
}
