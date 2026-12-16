// PowerShell as Obsidian has it: prism-powershell.js. No other component modifies it and it has
// no hook. Token types in Obsidian's order. The `i` flag is used without `u`: only ASCII letters
// fold onto each other (`ſ`, `K` stay themselves).
import { isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKTICK = 0x60;

/** An ASCII letter (`[a-z]` with the `i` flag). */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/** The end of the `\w` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** A set of ASCII words, looked up ignoring ASCII case. */
function wordSet(list: readonly string[]) {
  const set = new Set(list.map((w) => w.toLowerCase()));
  let max = 0;
  for (const w of set) max = Math.max(max, w.length);
  // a `\w` run is ASCII, so `toLowerCase` folds only ASCII letters, as `i` without `u` does
  return (text: string, i: number, e: number) =>
    e - i <= max && set.has(text.slice(i, e).toLowerCase());
}

// ---------------------------------------------------------------------------------------------
// comment

/**
 * `(^|[^`])<#[\s\S]*?#>` (lookbehind): the first `#>` from two characters after `<#`. Without
 * one, no later `<#` closes either.
 */
const blockComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "<#", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "<#", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKTICK) continue;
    const close = nextOccurrence(text, "#>", q + 2);
    return close < 0 ? null : { index: q, length: close + 2 - q };
  }
  return null;
};

/** `(^|[^`])#.*` (lookbehind) */
const lineComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "#", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "#", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKTICK) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// string

/**
 * Whether the `"` at `q` is escaped: the units of a string body are a backtick and the character
 * after it, or one other character, so a unit starts right after any character that isn't a
 * backtick (and the opening `"` is one). The backticks before `q` pair up from the start of their
 * run: an odd run escapes it, wherever the string started. Long runs are remembered.
 */
function escaped(text: string, q: number): boolean {
  let k = q - 1;
  while (k >= 0 && text.charCodeAt(k) === BACKTICK) {
    if (q - k > 32) {
      const m = memo(text, "powershell-dq-run")();
      const known = m?.get(q);
      if (known !== undefined) return known === 1;
      while (k >= 0 && text.charCodeAt(k) === BACKTICK) k--;
      const odd = (q - 1 - k) % 2 === 1;
      m?.set(q, odd ? 1 : 0);
      return odd;
    }
    k--;
  }
  return (q - 1 - k) % 2 === 1;
}

/**
 * `"(?:`[\s\S]|[^`"])*"` (greedy): a backtick escapes any character. A `"` inside is always the
 * second character of an escape, so no backtracking closes earlier: the first `"` that isn't
 * escaped closes it, found from quote to quote (memoized: the answer doesn't depend on where the
 * string started). Unclosed, no later `"` closes either.
 */
const doubleQuoted: Matcher = (text, from) => {
  const s = nextOccurrence(text, '"', from);
  if (s < 0) return null;
  const end = memoized(memo(text, "powershell-dq"), s + 1, (k) => {
    const q = nextOccurrence(text, '"', k);
    if (q < 0) return { done: -1 };
    return escaped(text, q) ? q + 1 : { done: q + 1 };
  });
  return end < 0 ? null : { index: s, length: end - s };
};

/**
 * The end of `'(?:[^']|'')*'` at `i` (the quote), or -1, from quote to quote. The loop takes
 * doubled quotes; at the end of the text without a closing quote, the regex gives the last
 * doubled quote back and closes on its first half.
 */
function singleQuotedEnd(text: string, i: number): number {
  // a scan's outcome from a position doesn't depend on where it started: long scans are
  // remembered as a closing quote's end, or, without one, the last doubled quote found (stored as
  // -(position + 2); one before the position it is read at isn't on that reader's way)
  const handle = memo(text, "powershell-sq");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = i + 1;
  let steps = 0;
  let close = -1;
  let lastDoubled = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastDoubled = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    const q = nextOccurrence(text, "'", k);
    if (q < 0) break;
    if (q + 1 < text.length && text.charCodeAt(q + 1) === 0x27) {
      lastDoubled = q;
      k = q + 2;
    } else {
      close = q + 1;
      break;
    }
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastDoubled + 2);
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/** `'(?:[^']|'')*'` (greedy): unclosed without a doubled quote, there is no `'` after it. */
const singleQuoted: Matcher = (text, from) => {
  const s = nextOccurrence(text, "'", from);
  if (s < 0) return null;
  const end = singleQuotedEnd(text, s);
  return end < 0 ? null : { index: s, length: end - s };
};

// ---------------------------------------------------------------------------------------------
// namespace

/** An end found in the text a fragment is part of, in the fragment: past its end, no match. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * The inner level of a namespace, `(?:\[[^\]]*\]|[^\[\]])*\]`, from `k` in `root`: the end
 * (after its `]`), or -1. A `[` runs to the first `]` after it; without one, or at the end, it
 * fails. Where it ends doesn't depend on where it started: memoized.
 */
function namespaceInnerEnd(root: string, k: number): number {
  const n = root.length;
  return memoized(memo(root, "powershell-namespace-inner"), k, (j) => {
    if (j >= n) return { done: -1 };
    const c = root.charCodeAt(j);
    if (c === 0x5d) return { done: j + 1 };
    if (c !== 0x5b) return j + 1;
    const close = nextOccurrence(root, "]", j + 1);
    return close < 0 ? { done: -1 } : close + 1;
  });
}

/**
 * `\[[a-z](?:\[(?:\[[^\]]*\]|[^\[\]])*\]|[^\[\]])*\]` (i flag) at `s` (a `[`): the end, or -1.
 * Every character has one way through (a `[` opens a level, a `]` closes one, the innermost
 * level runs to the first `]`), and no loop can stop early on a `]`, so a failure is final. Both
 * levels are memoized on the text this one is a fragment of: a `[a[[x]` repeated scans to the
 * end from every `[a` (Prism too), and each `[x]` between them is a match that starts a new
 * fragment.
 */
function namespaceEnd(text: string, s: number): number {
  if (s + 1 >= text.length || !isLetter(text.charCodeAt(s + 1))) return -1;
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "powershell-namespace"), s + 2 + offset, (k) => {
    if (k >= n) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === 0x5d) return { done: k + 1 };
    if (c !== 0x5b) return k + 1;
    const inner = namespaceInnerEnd(root, k + 1);
    return inner < 0 ? { done: -1 } : inner;
  });
  return inFragment(e, offset, text.length);
}

const namespace: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "[", from); s >= 0; s = nextOccurrence(text, "[", s + 1)) {
    const end = namespaceEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// boolean, variable

const isTrueFalse = wordSet(["false", "true"]);

/** `\$(?:false|true)\b` (i flag): the `\w` run after the `$` is the whole word. */
const boolean: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    if (isTrueFalse(text, s + 1, wordEnd(text, s + 1))) {
      return { index: s, length: wordEnd(text, s + 1) - s };
    }
  }
  return null;
};

/** `\$\w+\b`: the whole `\w` run (a `\b` always follows it). */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const e = wordEnd(text, s + 1);
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// function, keyword

const VERBS = wordSet(
  (
    "Add|Approve|Assert|Backup|Block|Checkpoint|Clear|Close|Compare|Complete|Compress|Confirm|" +
    "Connect|Convert|ConvertFrom|ConvertTo|Copy|Debug|Deny|Disable|Disconnect|Dismount|Edit|" +
    "Enable|Enter|Exit|Expand|Export|Find|ForEach|Format|Get|Grant|Group|Hide|Import|Initialize|" +
    "Install|Invoke|Join|Limit|Lock|Measure|Merge|Move|New|Open|Optimize|Out|Ping|Pop|Protect|" +
    "Publish|Push|Read|Receive|Redo|Register|Remove|Rename|Repair|Request|Reset|Resize|Resolve|" +
    "Restart|Restore|Resume|Revoke|Save|Search|Select|Send|Set|Show|Skip|Sort|Split|Start|Step|" +
    "Stop|Submit|Suspend|Switch|Sync|Tee|Test|Trace|Unblock|Undo|Uninstall|Unlock|Unprotect|" +
    "Unpublish|Unregister|Update|Use|Wait|Watch|Where|Write"
  ).split("|"),
);

const ALIASES = wordSet(
  (
    "ac|cat|chdir|clc|cli|clp|clv|compare|copy|cp|cpi|cpp|cvpa|dbp|del|diff|dir|ebp|echo|epal|" +
    "epcsv|epsn|erase|fc|fl|ft|fw|gal|gbp|gc|gci|gcs|gdr|gi|gl|gm|gp|gps|group|gsv|gu|gv|gwmi|iex|" +
    "ii|ipal|ipcsv|ipsn|irm|iwmi|iwr|kill|lp|ls|measure|mi|mount|move|mp|mv|nal|ndr|ni|nv|ogv|" +
    "popd|ps|pushd|pwd|rbp|rd|rdr|ren|ri|rm|rmdir|rni|rnp|rp|rv|rvpa|rwmi|sal|saps|sasv|sbp|sc|" +
    "select|set|shcm|si|sl|sleep|sls|sort|sp|spps|spsv|start|sv|swmi|tee|trcm|type|write"
  ).split("|"),
);

const KEYWORDS = wordSet(
  (
    "Begin|Break|Catch|Class|Continue|Data|Define|Do|DynamicParam|Else|ElseIf|End|Exit|Filter|" +
    "Finally|For|ForEach|From|Function|If|InlineScript|Parallel|Param|Process|Return|Sequence|" +
    "Switch|Throw|Trap|Try|Until|Using|Var|While|Workflow"
  ).split("|"),
);

/**
 * A match at a `\w` run's start (`\b` before a letter): `at(start, end)` gives the length, or 0.
 * Inside a run there is no `\b`, so a failed run is skipped whole.
 */
function atWordStarts(at: (text: string, i: number, e: number) => number): Matcher {
  return (text, from) => {
    const n = text.length;
    let i = from;
    // a start inside a run isn't one
    if (i > 0) while (i < n && isWord(text.charCodeAt(i)) && isWord(text.charCodeAt(i - 1))) i++;
    while (i < n) {
      if (!isWord(text.charCodeAt(i))) {
        i++;
        continue;
      }
      const e = wordEnd(text, i);
      const length = at(text, i, e);
      if (length) return { index: i, length };
      i = e;
    }
    return null;
  };
}

/** `\b(?:Add|…|Write)-[a-z]+\b` (i flag): a verb (the whole run), `-`, letters not followed by `\w`. */
const verbNoun = atWordStarts((text, i, e) => {
  if (text.charCodeAt(e) !== 0x2d || !VERBS(text, i, e)) return 0;
  let f = e + 1;
  while (f < text.length && isLetter(text.charCodeAt(f))) f++;
  if (f === e + 1 || (f < text.length && isWord(text.charCodeAt(f)))) return 0;
  return f - i;
});

/** `\b(?:ac|…|write)\b` (i flag): the alternatives are letters, so the match is a whole run. */
const alias = atWordStarts((text, i, e) => (ALIASES(text, i, e) ? e - i : 0));

/** `\b(?:Begin|…|Workflow)\b` (i flag) */
const keyword = atWordStarts((text, i, e) => (KEYWORDS(text, i, e) ? e - i : 0));

// ---------------------------------------------------------------------------------------------
// operator

const WORD_OPERATORS = wordSet([
  "band",
  "bor",
  "bxor",
  "and",
  "or",
  "xor",
  "as",
  "contains",
  "in",
  "like",
  "match",
  "notcontains",
  "notin",
  "notlike",
  "notmatch",
  "eq",
  "ge",
  "gt",
  "is",
  "isnot",
  "join",
  "le",
  "lt",
  "ne",
  "not",
  "replace",
  "shl",
  "shr",
]);

/**
 * `!|-(?:…)\b|-[-=]?|\+[+=]?|[*\/%]=?` (i flag) at `p`: the length, or 0. The word operators are
 * letters followed by `\b`, so one matches only as the whole `\w` run after the `-`.
 */
function operatorLength(text: string, p: number): number {
  const c = text.charCodeAt(p);
  const next = p + 1 < text.length ? text.charCodeAt(p + 1) : -1;
  switch (c) {
    case 0x21: // !
      return 1;
    case 0x2d: {
      // -
      const e = wordEnd(text, p + 1);
      if (e > p + 1 && WORD_OPERATORS(text, p + 1, e)) return e - p;
      return next === 0x2d || next === 0x3d ? 2 : 1;
    }
    case 0x2b: // +
      return next === 0x2b || next === 0x3d ? 2 : 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
      return next === 0x3d ? 2 : 1;
    default:
      return 0;
  }
}

/** `(^|\W)(?:…)` (lookbehind): the operator at the start, or after a non-word character. */
const operator: Matcher = (text, from) => {
  if (from === 0 && text.length > 0) {
    const length = operatorLength(text, 0);
    if (length) return { index: 0, length };
  }
  for (let p = from + 1; p < text.length; p++) {
    const length = operatorLength(text, p);
    if (length && !isWord(text.charCodeAt(p - 1))) return { index: p, length };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------
// interpolation in double-quoted strings

/**
 * `\$\((?:\$\([^\r\n()]*\)|(?!\$\()[^\r\n)])*\)` at `s` (the `$`): the end, or -1. A `$(` inside
 * must close before any `(`, line break or end; every other character but `)` and CR/LF goes on;
 * a `)` closes. One way through each character, so a failure is final.
 */
function subexpressionEnd(text: string, s: number): number {
  const n = text.length;
  let k = s + 2;
  while (k < n) {
    const c = text.charCodeAt(k);
    if (c === 0x29) return k + 1;
    if (c === 0x0a || c === 0x0d) return -1;
    if (c === 0x24 && k + 1 < n && text.charCodeAt(k + 1) === 0x28) {
      k += 2;
      for (;;) {
        if (k >= n) return -1;
        const d = text.charCodeAt(k);
        if (d === 0x29) break;
        if (d === 0x28 || d === 0x0a || d === 0x0d) return -1;
        k++;
      }
    }
    k++;
  }
  return -1;
}

/** `(^|[^`])\$\(…\)` (lookbehind) */
const subexpression: Matcher = (text, from) => {
  for (
    let q = text.indexOf("$(", from === 0 ? 0 : from + 1);
    q >= 0;
    q = text.indexOf("$(", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKTICK) continue;
    const end = subexpressionEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------------------

const booleanPattern: Pattern = { match: boolean };
const variablePattern: Pattern = { match: variable };

const interpolation: Grammar = {
  // `inside` is PowerShell itself (set below)
  function: { match: subexpression },
  boolean: booleanPattern,
  variable: variablePattern,
};

export const powershell: Grammar = {
  comment: [{ match: blockComment }, { match: lineComment }],
  string: [
    { match: doubleQuoted, greedy: true, inside: interpolation },
    { match: singleQuoted, greedy: true },
  ],
  namespace: { match: namespace },
  boolean: booleanPattern,
  variable: variablePattern,
  function: [{ match: verbNoun }, { match: alias }],
  keyword: { match: keyword },
  operator: { match: operator },
  punctuation: { match: oneOf("|{}[];(),.") },
};
(interpolation.function as Pattern).inside = powershell;

export const definition: LanguageDefinition = { prism: "powershell", grammar: powershell };
