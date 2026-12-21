// What a language's scoper writes: pieces of text with a TextMate scope stack, merged when
// neighbours have the same stack.
/** A piece of code and its TextMate scopes: space-separated, outermost (the root) first. */
export interface ScopedToken {
  content: string;
  scopes: string;
}

export class Emitter {
  readonly tokens: ScopedToken[] = [];
  /** The meta scopes around what is emitted now (space-separated, "" for none). */
  meta = "";
  private last: ScopedToken | undefined;
  constructor(readonly root: string) {}

  /** Emits `text` with `scope` (one or more scopes, "" for none) inside the current meta scopes. */
  emit(text: string, scope = ""): void {
    if (!text) return;
    // the stacks are few: cache them by meta scopes and scope (no string built per token)
    let byScope = this.stacks.get(this.meta);
    if (byScope === undefined) this.stacks.set(this.meta, (byScope = new Map()));
    let stack = byScope.get(scope);
    if (stack === undefined) {
      stack = this.root;
      if (this.meta) stack += " " + this.meta;
      if (scope) stack += " " + scope;
      byScope.set(scope, stack);
    }
    this.raw(text, stack);
  }

  private readonly stacks = new Map<string, Map<string, string>>();

  /** Emits `text` with a whole stack (root included). */
  raw(text: string, stack: string): void {
    if (this.last !== undefined && this.last.scopes === stack) this.last.content += text;
    else this.tokens.push((this.last = { content: text, scopes: stack }));
  }

  /** Spaces get the meta scopes around them, and nothing else (no theme colours a space). */
  space(text: string): void {
    this.emit(text);
  }
}

export function wordSet(words: string): ReadonlySet<string> {
  return new Set(words.split(" "));
}
