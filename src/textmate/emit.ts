// What a language's scoper writes: pieces of text with a TextMate scope stack, merged when
// neighbours have the same stack.
import { CHAR, type Segment, SPACE, TOKEN, WORD } from "./segments";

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

/** A language's scoper: emits every segment's text, in order, with its scopes. */
export type Scoper = (segs: Segment[], out: Emitter) => void;

/**
 * The index of the next segment from `i` that isn't a space or a comment (`segs.length` if none),
 * for every `i`: built once, from the end.
 */
export function nextSignificant(segs: Segment[], isComment: (s: Segment) => boolean): Int32Array {
  const next = new Int32Array(segs.length + 1);
  next[segs.length] = segs.length;
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i]!;
    next[i] = s.kind === SPACE || isComment(s) ? next[i + 1]! : i;
  }
  return next;
}

export const isWordSeg = (s: Segment | undefined): boolean => s !== undefined && s.kind === WORD;
/** Whether a segment's token has this class (`cls` is space-separated: ` type alias `). */
export function has(s: Segment | undefined, cls: string): boolean {
  if (s === undefined || s.cls === "") return false;
  let at = s.cls.indexOf(cls);
  while (at !== -1) {
    if (s.cls.charCodeAt(at - 1) === 32 && s.cls.charCodeAt(at + cls.length) === 32) return true;
    at = s.cls.indexOf(cls, at + 1);
  }
  return false;
}
/** A punctuation or operator segment (token or plain character) with this text. */
export const isSym = (s: Segment | undefined, text: string): boolean =>
  s !== undefined && s.text === text && (s.kind === CHAR || s.kind === TOKEN);

/** Whether a name is all upper case (letters, digits, `_`), with at least one letter. */
export function isCaps(name: string): boolean {
  let letter = false;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c >= 0x41 && c <= 0x5a) letter = true;
    else if (!((c >= 0x30 && c <= 0x39) || c === 0x5f)) return false;
  }
  return letter;
}

export function wordSet(words: string): ReadonlySet<string> {
  return new Set(words.split(" "));
}
