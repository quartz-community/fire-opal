// Prism's tokenizer (prism-core.js, MIT, see LICENSE-THIRD-PARTY.md), with a matcher function in
// place of each regex. The algorithm is Prism's, step for step: token types are tried in grammar
// order, a pattern that isn't greedy only sees the text no earlier pattern took (one fragment at a
// time, so `^` and lookbehinds see the fragment's start as the start of the text), and a greedy one
// sees the whole text and may swallow tokens found before it, after which the types tried before it
// are tried again on what changed.
import type { Grammar, Pattern } from "./grammar";
import { enterTokenize, leaveTokenize, setFragment } from "./textindex";
import { Token, type TokenStream } from "./token";

interface Node {
  value: string | Token;
  prev: Node | null;
  next: Node | null;
}

interface List {
  head: Node;
  tail: Node;
  length: number;
}

interface Rematch {
  cause: string;
  reach: number;
}

function newList(): List {
  const head: Node = { value: null as unknown as string, prev: null, next: null };
  const tail: Node = { value: null as unknown as string, prev: head, next: null };
  head.next = tail;
  return { head, tail, length: 0 };
}

function addAfter(list: List, node: Node, value: string | Token): Node {
  const next = node.next!;
  const added: Node = { value, prev: node, next };
  node.next = added;
  next.prev = added;
  list.length++;
  return added;
}

/**
 * Removes `count` nodes after `node`. A removed token (one a greedy match swallowed) is dropped
 * from `pending` too: its inside would never be tokenized, and in a rematch cascade the swallowed
 * tokens are quadratic in number (`"""'` repeated: 1.3M at 16k characters, a `Map` maximum size
 * error at 64k).
 */
function removeRange(list: List, node: Node, count: number, pending: Pending): void {
  let next = node.next!;
  let i = 0;
  for (; i < count && next !== list.tail; i++) {
    if (next.value instanceof Token) pending.delete(next.value);
    next = next.next!;
  }
  node.next = next;
  next.prev = node;
  list.length -= i;
}

function toArray(list: List): TokenStream {
  const out: TokenStream = [];
  let node = list.head.next!;
  while (node !== list.tail) {
    out.push(node.value);
    node = node.next!;
  }
  return out;
}

type ResolvedGrammar = Array<[type: string, patterns: Pattern[], causes: string[]]>;

const resolved = new WeakMap<Grammar, ResolvedGrammar>();

/**
 * A grammar's token types in order, with `rest` merged in as Prism does it (Prism moves rest's
 * types into the grammar: a type the grammar has keeps its place and takes rest's patterns, the
 * others are added at the end).
 */
function resolve(grammar: Grammar): ResolvedGrammar {
  let entries = resolved.get(grammar);
  if (entries) return entries;
  const merged: Record<string, Grammar[string]> = {};
  for (const key of Object.keys(grammar)) if (key !== "rest") merged[key] = grammar[key];
  if (grammar.rest) for (const key of Object.keys(grammar.rest)) merged[key] = grammar.rest[key];
  entries = [];
  for (const [type, value] of Object.entries(merged)) {
    if (!value) continue;
    const patterns = (Array.isArray(value) ? value : [value]) as Pattern[];
    entries.push([type, patterns, patterns.map((_, j) => `${type},${j}`)]);
  }
  resolved.set(grammar, entries);
  return entries;
}

/**
 * Continues Prism's tokenizing of `text` from `grammar`'s token type number `firstType` on, given
 * `stream`: the tokens the types before it produced (from a single-pass lexer). Rematches still
 * go over every type, as in Prism.
 */
export function tokenizeFrom(
  text: string,
  grammar: Grammar,
  stream: TokenStream,
  firstType: number,
): TokenStream {
  enterTokenize();
  try {
    return continueTokenizing(text, grammar, stream, firstType);
  } finally {
    leaveTokenize();
  }
}

function continueTokenizing(
  text: string,
  grammar: Grammar,
  stream: TokenStream,
  firstType: number,
): TokenStream {
  const list = newList();
  let node = list.head;
  for (const item of stream) node = addAfter(list, node, item);
  const pending: Pending = new Map();
  matchGrammar(
    text,
    list,
    resolve(grammar),
    list.head,
    0,
    undefined,
    { map: undefined },
    pending,
    firstType,
  );
  return finish(list, pending);
}

/**
 * Tokens whose `inside` grammar is still to run: Prism tokenizes a token's inside as soon as it
 * is made (recursing once per level of nesting); here they wait in a list, so nesting costs no
 * stack. The result is the same: an inside is tokenized on its own text alone, and the order
 * doesn't matter.
 */
type Pending = Map<Token, Grammar>;

function tokenizeInto(text: string, grammar: Grammar, pending: Pending): TokenStream {
  const list = newList();
  addAfter(list, list.head, text);
  matchGrammar(text, list, resolve(grammar), list.head, 0, undefined, { map: undefined }, pending);
  return toArray(list);
}

/**
 * `list` as a stream, after tokenizing the pending insides of the tokens in it (and the insides
 * those make). Only tokens that are still in the stream: a token a later greedy match swallowed
 * was made and queued, but its inside would be thrown away with it (rematch cascades make many).
 */
function finish(list: List, pending: Pending): TokenStream {
  const stream = toArray(list);
  if (pending.size === 0) return stream;
  const work: Array<string | Token> = [...stream];
  for (let item = work.pop(); item !== undefined; item = work.pop()) {
    if (typeof item === "string") continue;
    const inside = pending.get(item);
    if (!inside) continue;
    pending.delete(item);
    const content = tokenizeInto(item.content as string, inside, pending);
    item.content = content;
    for (const t of content) work.push(t);
  }
  return stream;
}

/** Tokenizes `text` with `grammar`: Prism's `Prism.tokenize`. */
export function tokenize(text: string, grammar: Grammar): TokenStream {
  enterTokenize();
  try {
    return tokenizeText(text, grammar);
  } finally {
    leaveTokenize();
  }
}

function tokenizeText(text: string, grammar: Grammar): TokenStream {
  const list = newList();
  addAfter(list, list.head, text);
  const pending: Pending = new Map();
  matchGrammar(text, list, resolve(grammar), list.head, 0, undefined, { map: undefined }, pending);
  return finish(list, pending);
}

/**
 * Where each greedy pattern found nothing in this text: it finds nothing from there on either (a
 * search from a later position tries a subset of the starts), so it isn't searched again. Greedy
 * patterns are searched again after every match that swallows tokens (Prism's rematch), from the
 * match on to the end of the text: without this, a pattern that never matches scans the rest of
 * the text each time.
 */
interface NoMatchFrom {
  /** Made when a greedy pattern first finds nothing (most texts never need it). */
  map: Map<Pattern, number> | undefined;
}

function matchGrammar(
  text: string,
  list: List,
  grammar: ResolvedGrammar,
  startNode: Node,
  startPos: number,
  rematch: Rematch | undefined,
  noMatchFrom: NoMatchFrom,
  pending: Pending,
  firstType = 0,
): void {
  for (let t = firstType; t < grammar.length; t++) {
    const [type, patterns, causes] = grammar[t]!;
    for (let j = 0; j < patterns.length; ++j) {
      if (rematch && rematch.cause === causes[j]) return;

      const pattern = patterns[j]!;
      const { inside, alias } = pattern;
      const greedy = !!pattern.greedy;

      for (
        let currentNode = startNode.next!, pos = startPos;
        currentNode !== list.tail;
        pos += currentNode.value.length, currentNode = currentNode.next!
      ) {
        if (rematch && pos >= rematch.reach) break;

        let str = currentNode.value;

        // Something went terribly wrong (Prism's own guard)
        if (list.length > text.length) return;

        if (str instanceof Token) continue;

        let removeCount = 1;
        let match;

        if (greedy) {
          const none = noMatchFrom.map?.get(pattern);
          if (none !== undefined && pos >= none) break;
          match = pattern.match(text, pos);
          if (!match) (noMatchFrom.map ??= new Map()).set(pattern, Math.min(pos, none ?? pos));
          if (!match || match.index >= text.length) break;

          const from = match.index;
          const to = match.index + match.length;
          let p = pos;

          // find the node that contains the match
          p += currentNode.value.length;
          while (from >= p) {
            currentNode = currentNode.next!;
            p += currentNode.value.length;
          }
          p -= currentNode.value.length;
          pos = p;

          // the match starts inside a token: invalid
          if (currentNode.value instanceof Token) continue;

          // find the last node the match reaches into
          for (
            let k = currentNode;
            k !== list.tail && (p < to || typeof k.value === "string");
            k = k.next!
          ) {
            removeCount++;
            p += k.value.length;
          }
          removeCount--;

          str = text.slice(pos, p);
          match = { index: match.index - pos, length: match.length };
        } else {
          setFragment(str, text, pos);
          match = pattern.match(str, 0);
          if (!match) continue;
        }

        const from = match.index;
        const matchStr = str.slice(from, from + match.length);
        const before = str.slice(0, from);
        const after = str.slice(from + match.length);

        const reach = pos + str.length;
        if (rematch && reach > rematch.reach) rematch.reach = reach;

        let removeFrom = currentNode.prev!;

        if (before) {
          removeFrom = addAfter(list, removeFrom, before);
          pos += before.length;
        }

        removeRange(list, removeFrom, removeCount, pending);

        const wrapped = new Token(type, matchStr, alias, matchStr);
        if (inside) pending.set(wrapped, inside);
        currentNode = addAfter(list, removeFrom, wrapped);

        if (after) addAfter(list, currentNode, after);

        if (removeCount > 1) {
          // a token was swallowed (greedy patterns only): try the earlier types again
          const nestedRematch: Rematch = { cause: causes[j]!, reach };
          matchGrammar(
            text,
            list,
            grammar,
            currentNode.prev!,
            pos,
            nestedRematch,
            noMatchFrom,
            pending,
          );
          if (rematch && nestedRematch.reach > rematch.reach) rematch.reach = nestedRematch.reach;
        }
      }
    }
  }
}
