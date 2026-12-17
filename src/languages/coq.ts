// Coq as Obsidian has it: prism-coq.js (no other component changes it, no hook). Token types in
// Obsidian's order. `string` and the first `attribute` pattern are greedy; `comment` isn't.
import { at, isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const LPAREN = 0x28;
const RPAREN = 0x29;
const STAR = 0x2a;
const DQUOTE = 0x22;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

// --- comments ---

/** Nesting levels of comments the regex has (`<self>` replaced twice, then `[]`). */
const COMMENT_DEPTH = 4;

/**
 * `\(\*(?:[^(*]|\((?!\*)|\*(?!\))|<nested>)*\*\)` at `q` (a `(*`): the end, or -1. Each
 * alternative takes different characters and a nested comment has one way to match, so the regex
 * can't backtrack into another match: the first `*)` at depth 0 ends it, and an opener past the
 * fourth level (`[]` there) or the end of the text fails it. The scan from a position at a
 * depth doesn't depend on where it started: memoized (state: position and depth), on the text
 * this one is a fragment of (an end past the fragment's is no match in it).
 */
function commentEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "coq-comment"), (q + 2 + offset) * COMMENT_DEPTH, (state) => {
    let k = Math.floor(state / COMMENT_DEPTH);
    const depth = (state % COMMENT_DEPTH) + 1;
    for (; k < n; k++) {
      const c = root.charCodeAt(k);
      if (c === STAR) {
        if (k + 1 < n && root.charCodeAt(k + 1) === RPAREN) {
          if (depth === 1) return { done: k + 2 };
          return (k + 2) * COMMENT_DEPTH + depth - 2;
        }
      } else if (c === LPAREN) {
        if (k + 1 < n && root.charCodeAt(k + 1) === STAR) {
          if (depth === COMMENT_DEPTH) return { done: -1 };
          return (k + 2) * COMMENT_DEPTH + depth;
        }
      }
    }
    return { done: -1 };
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/** The comment (not greedy): the first `(*` whose comment closes. */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "(*", from); q >= 0; q = nextOccurrence(text, "(*", q + 1)) {
    const end = commentEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// --- strings ---

/**
 * `"(?:[^"]|"")*"(?!")` at `q` (a `"`): the end, or -1. The loop takes doubled quotes, so it
 * stops at the first quote not followed by another, where `"(?!")` holds. Without one (the end
 * of the text), giving back can't help: each earlier stop is before a non-quote or a doubled
 * quote, where the lookahead fails. Where the scan ends doesn't depend on where it started:
 * memoized, on the text this one is a fragment of.
 */
function stringEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "coq-string"), q + 1 + offset, (k) => {
    for (; k < n; k++) {
      if (root.charCodeAt(k) !== DQUOTE) continue;
      if (k + 1 < n && root.charCodeAt(k + 1) === DQUOTE) return k + 2;
      return { done: k + 1 };
    }
    return { done: -1 };
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/** The string (greedy). */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// --- attributes ---

/**
 * `#\[(?:[^\[\]("]|"…"(?!")|\((?!\*)|<comment>)*\]` at `q` (a `#[`): the end, or -1. A
 * `"` can only start a string and `(*` only a comment, each with one way to match, and no
 * alternative takes `]`: the first `]` outside strings and comments ends it; a `[`, a string
 * or comment that doesn't close, or the end of the text fails it (giving back stops before a
 * character the loop took, never a `]`). Where the scan ends doesn't depend on where it started
 * (a `#[` inside a comment, `(* #[ *)` repeated, is scanned again from every `#[` before it):
 * memoized, on the text this one is a fragment of.
 */
function attributeEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "coq-attribute"), q + 2 + offset, (k) => {
    for (; k < n; k++) {
      const c = root.charCodeAt(k);
      if (c === RBRACKET) return { done: k + 1 };
      if (c === LBRACKET) return { done: -1 };
      if (c === DQUOTE) {
        const end = stringEnd(root, k);
        return end < 0 ? { done: -1 } : end;
      }
      if (c === LPAREN && k + 1 < n && root.charCodeAt(k + 1) === STAR) {
        const end = commentEnd(root, k);
        return end < 0 ? { done: -1 } : end;
      }
    }
    return { done: -1 };
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/** The attribute (greedy): the first `#[` whose attribute closes. */
const attribute: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#[", from); q >= 0; q = nextOccurrence(text, "#[", q + 1)) {
    const end = attributeEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `=` */
const equals: Matcher = (text, from) => {
  const i = text.indexOf("=", from);
  return i < 0 ? null : { index: i, length: 1 };
};

/** `^#\[|\]$|[,()]` (no `m` flag: the fragment's start and end) */
const attributePunctuation: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (i === 0 && c === 0x23 && at(text, 1) === LBRACKET) return { index: 0, length: 2 };
    if (c === RBRACKET && i === n - 1) return { index: i, length: 1 };
    if (c === 0x2c || c === LPAREN || c === RPAREN) return { index: i, length: 1 };
  }
  return null;
};

// --- words ---

const ATTRIBUTE_WORDS = [
  "Cumulative",
  "Global",
  "Local",
  "Monomorphic",
  "NonCumulative",
  "Polymorphic",
  "Private",
  "Program",
];

const KEYWORDS = [
  "Abort About Add Admit Admitted All Arguments As Assumptions Axiom Axioms Back BackTo",
  "Backtrace BinOp BinOpSpec BinRel Bind Blacklist Canonical Case Cd Check Class Classes",
  "Close CoFixpoint CoInductive Coercion Coercions Collection Combined Compute Conjecture",
  "Conjectures Constant Constants Constraint Constructors Context Corollary Create CstOp",
  "Custom Cut Debug Declare Defined Definition Delimit Dependencies Dependent Derive Diffs",
  "Drop Elimination End Entry Equality Eval Example Existential Existentials Existing",
  "Export Extern Extraction Fact Fail Field File Firstorder Fixpoint Flags Focus From",
  "Funclass Function Functional GC Generalizable Goal Grab Grammar Graph Guarded Haskell",
  "Heap Hide Hint HintDb Hints Hypotheses Hypothesis IF Identity Immediate Implicit",
  "Implicits Import Include Induction Inductive Infix Info Initial InjTyp Inline Inspect",
  "Instance Instances Intro Intros Inversion Inversion_clear JSON Language Left Lemma Let",
  "Lia Libraries Library Load LoadPath Locate Ltac Ltac2 ML Match Method Minimality Module",
  "Modules Morphism Next NoInline Notation Number OCaml Obligation Obligations Opaque Open",
  "Optimize Parameter Parameters Parametric Path Paths Prenex Preterm Primitive Print",
  "Profile Projections Proof Prop PropBinOp PropOp PropUOp Property Proposition Pwd Qed",
  "Quit Rec Record Recursive Redirect Reduction Register Relation Remark Remove Require",
  "Reserved Reset Resolve Restart Rewrite Right Ring Rings SProp Saturate Save Scheme Scope",
  "Scopes Search SearchHead SearchPattern SearchRewrite Section Separate Set Setoid Show",
  "Signatures Solve Solver Sort Sortclass Sorted Spec Step Strategies Strategy String",
  "Structure SubClass Subgraph SuchThat Tactic Term TestCompile Theorem Time Timeout To",
  "Transparent Type Typeclasses Types Typing UnOp UnOpSpec Undelimit Undo Unfocus Unfocused",
  "Unfold Universe Universes Unshelve Variable Variables Variant Verbose View Visibility",
  "Zify _ apply as at by cofix else end exists exists2 fix for forall fun if in let match",
  "measure move removed return struct then using wf where with",
]
  .join(" ")
  .split(" ");

/**
 * `\b(?:a|b|…)\b`: every word of `list` is word characters only, so one with `\b` on both sides
 * is the whole run of word characters there. The run is looked up: only one word can be the run,
 * so the list's order can't matter. Runs of another first character or a greater length are
 * skipped without looking up.
 */
function wordSet(list: readonly string[]): Matcher {
  const set = new Set(list);
  const first = new Uint8Array(128);
  let longest = 0;
  for (const w of list) {
    first[w.charCodeAt(0)] = 1;
    longest = Math.max(longest, w.length);
  }
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      let e = i + 1;
      while (e < n && isWord(text.charCodeAt(e))) e++;
      // a run that started before `i` (before `from`) has no `\b` at `i`
      if (first[c] && e - i <= longest && !isWord(at(text, i - 1)) && set.has(text.slice(i, e)))
        return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

// --- numbers ---

/** `[0-9a-f]` with the `i` flag */
function isHex(c: number): boolean {
  const l = lower(c);
  return isDigit(c) || (l >= 0x61 && l <= 0x66);
}
const isHexOrUnderscore = (c: number) => isHex(c) || c === 0x5f;
const isDigitOrUnderscore = (c: number) => isDigit(c) || c === 0x5f;

/** The end of the run of characters `ok` accepts from `i`. */
function runOf(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `L[+-]?\d[\d_]*` at `i` (`L` the exponent letter, lower case; `i` flag): the end, or -1.
 * A sign without a digit after it fails (without the sign, `\d` is tried at the sign).
 */
function exponentEnd(text: string, i: number, letter: number): number {
  if (lower(at(text, i)) !== letter) return -1;
  let j = i + 1;
  const s = at(text, j);
  if (s === 0x2b || s === 0x2d) j++;
  if (!isDigit(at(text, j))) return -1;
  return runOf(text, j + 1, isDigitOrUnderscore);
}

/**
 * A number's alternative from `body` (the end of its first run): `(?:\.R+)?(?:E)?\b`. Every run
 * is of word characters, so giving back inside one leaves no `\b`, `.` or exponent letter:
 * the choices are the optional parts, tried in the regex's order (fraction and exponent,
 * fraction, exponent, neither), each needing `\b` at its end.
 */
function numberTail(
  text: string,
  body: number,
  fraction: (c: number) => boolean,
  letter: number,
): number {
  if (at(text, body) === 0x2e && fraction(at(text, body + 1))) {
    const f = runOf(text, body + 2, fraction);
    const e = exponentEnd(text, f, letter);
    if (e >= 0 && isBoundary(text, e)) return e;
    if (isBoundary(text, f)) return f;
  }
  const e = exponentEnd(text, body, letter);
  if (e >= 0 && isBoundary(text, e)) return e;
  return isBoundary(text, body) ? body : -1;
}

/**
 * `\b(?:0x[a-f0-9][a-f0-9_]*(?:\.[a-f0-9_]+)?(?:p[+-]?\d[\d_]*)?|\d[\d_]*(?:\.[\d_]+)?(?:e[+-]?\d[\d_]*)?)\b`
 * (i flag) at `s` (a digit after a non-word character): the end, or -1.
 */
function numberEnd(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30 && lower(at(text, s + 1)) === 0x78 && isHex(at(text, s + 2))) {
    const e = numberTail(text, runOf(text, s + 3, isHexOrUnderscore), isHexOrUnderscore, 0x70);
    if (e >= 0) return e;
  }
  return numberTail(text, runOf(text, s + 1, isDigitOrUnderscore), isDigitOrUnderscore, 0x65);
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    // a word: only its start can be a `\b`
    if (isDigit(c) && !isWord(at(text, i - 1))) {
      const end = numberEnd(text, i);
      if (end >= 0) return { index: i, length: end - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// --- operators and punctuation ---

/**
 * A matcher from `length(text, s)` (the length of a match at `s`, or 0), tried only where
 * one of `starts` (ASCII) is: the leftmost match.
 */
function scanAt(starts: string, length: (text: string, s: number) => number): Matcher {
  const table = new Uint8Array(128);
  for (const ch of starts) table[ch.charCodeAt(0)] = 1;
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      const c = text.charCodeAt(s);
      if (c >= 128 || !table[c]) continue;
      const l = length(text, s);
      if (l) return { index: s, length: l };
    }
    return null;
  };
}

/** `@\{|\{\||\[=|:>` at `s`: the length, or 0. */
function punctLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const d = at(text, s + 1);
  if (c === 0x40) return d === 0x7b ? 2 : 0; // @{
  if (c === 0x7b) return d === 0x7c ? 2 : 0; // {|
  if (c === LBRACKET) return d === 0x3d ? 2 : 0; // [=
  if (c === 0x3a) return d === 0x3e ? 2 : 0; // :>
  return 0;
}

const punct = scanAt("@{[:", punctLength);

/**
 * `\/\\|\\\/|\.{2,3}|:{1,2}=|\*\*|[-=]>|<(?:->?|[+:=>]|<:)|>(?:=|->)|\|[-|]?|[-!%&*+/<=>?@^~']`
 * at `s`: the length, or 0.
 */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const d = at(text, s + 1);
  switch (c) {
    case 0x2f: // / (`/\\` first)
      return d === 0x5c ? 2 : 1;
    case 0x5c: // \
      return d === 0x2f ? 2 : 0;
    case 0x2e: // .
      return d === 0x2e ? (at(text, s + 2) === 0x2e ? 3 : 2) : 0;
    case 0x3a: // : (`::=`, then `:=`)
      if (d === 0x3a && at(text, s + 2) === 0x3d) return 3;
      return d === 0x3d ? 2 : 0;
    case 0x2a: // *
      return d === 0x2a ? 2 : 1;
    case 0x2d: // -
    case 0x3d: // =
      return d === 0x3e ? 2 : 1;
    case 0x3c: // <
      if (d === 0x2d) return at(text, s + 2) === 0x3e ? 3 : 2;
      if (d === 0x2b || d === 0x3a || d === 0x3d || d === 0x3e) return 2;
      return d === 0x3c && at(text, s + 2) === 0x3a ? 3 : 1;
    case 0x3e: // >
      if (d === 0x3d) return 2;
      return d === 0x2d && at(text, s + 2) === 0x3e ? 3 : 1;
    case 0x7c: // |
      return d === 0x2d || d === 0x7c ? 2 : 1;
    case 0x21: // !
    case 0x25: // %
    case 0x26: // &
    case 0x2b: // +
    case 0x3f: // ?
    case 0x40: // @
    case 0x5e: // ^
    case 0x7e: // ~
    case 0x27: // '
      return 1;
    default:
      return 0;
  }
}

const operator = scanAt("/\\.:*-=<>|!%&+?@^~'", operatorLength);

/** `\.\(|`\(|@\{|`\{|\{\||\[=|:>|[:.,;(){}\[\]]` at `s`: the length, or 0. */
function punctuationLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const d = at(text, s + 1);
  switch (c) {
    case 0x2e: // .(
      return d === LPAREN ? 2 : 1;
    case 0x60: // `( `{
      return d === LPAREN || d === 0x7b ? 2 : 0;
    case 0x40: // @{
      return d === 0x7b ? 2 : 0;
    case 0x7b: // {|
      return d === 0x7c ? 2 : 1;
    case LBRACKET: // [=
      return d === 0x3d ? 2 : 1;
    case 0x3a: // :>
      return d === 0x3e ? 2 : 1;
    case 0x2c: // ,
    case 0x3b: // ;
    case LPAREN:
    case RPAREN:
    case 0x7d: // }
    case RBRACKET:
      return 1;
    default:
      return 0;
  }
}

const punctuation = scanAt(".`@{[:,;()}]", punctuationLength);

export const coq: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  attribute: [
    {
      match: attribute,
      greedy: true,
      alias: "attr-name",
      inside: {
        comment: { match: comment },
        string: { match: string, greedy: true },
        operator: { match: equals },
        punctuation: { match: attributePunctuation },
      },
    },
    { match: wordSet(ATTRIBUTE_WORDS), alias: "attr-name" },
  ],
  keyword: { match: wordSet(KEYWORDS) },
  number: { match: number },
  punct: { match: punct, alias: "punctuation" },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "coq", grammar: coq };
