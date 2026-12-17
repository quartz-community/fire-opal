// PSL (PATROL Script Language) as Obsidian has it: prism-psl.js. Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import {
  INDEX_MIN_LENGTH,
  located,
  memo,
  memoized,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const LF = 0x0a;
const CR = 0x0d;
const QUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN_PAREN = 0x28;

/** `[_a-zA-Z]` */
function isNameStart(c: number): boolean {
  return c === 0x5f || (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** The end of the `\w` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * A greedy pattern's search: the candidates from `from` on (`next(text, i)`: the first at `i` or
 * later, -1 if none), each tested by `test(text, c)`: the match, or where the next candidate may
 * be. Whether a candidate matches doesn't depend on `from`. The last search's run is remembered
 * (under `name`, on the whole text: greedy patterns search it) as the candidate it started at and
 * the one it found (-1: none), so that a search starting inside that run has its result without
 * testing the same candidates again (as php.ts's greedySearch).
 */
function greedySearch(
  name: string,
  next: (text: string, i: number) => number,
  test: (text: string, c: number) => Match | number,
): Matcher {
  return (text, from) => {
    let c = next(text, from);
    if (c < 0) return null;
    const m = memo(text, name)();
    const start = m?.get(-1) ?? Infinity;
    const known = m?.get(-2) ?? -1;
    const inRun = (k: number) => k >= start && (known < 0 || k <= known);
    if (inRun(c)) return known < 0 ? null : (test(text, known) as Match);
    const first = c;
    let found: Match | null = null;
    for (;;) {
      const r = test(text, c);
      if (typeof r !== "number") {
        found = r;
        break;
      }
      c = next(text, r);
      if (c < 0) break;
      if (inRun(c)) {
        if (known >= 0) found = test(text, known) as Match;
        c = known;
        break;
      }
    }
    if (m) {
      m.set(-1, first);
      m.set(-2, found ? c : -1);
    }
    return found;
  };
}

/** `\w` for ASCII. */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;

/**
 * `\b(?:a|b|…)\b` for words of `\w` characters only: a match is a whole `\w` run (a `\b` after a
 * word character needs a non-word one next), so each run is compared only with the words of its
 * first character and length.
 */
function words(list: readonly string[]): Matcher {
  const table = new Map<number, string[]>();
  for (const w of list) {
    const key = w.charCodeAt(0) * 64 + w.length;
    table.set(key, [...(table.get(key) ?? []), w]);
  }
  return (text, from) => {
    const n = text.length;
    let i = from;
    if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c >= 128 || !WORD[c]) {
        i++;
        continue;
      }
      let e = i + 1;
      while (e < n) {
        const d = text.charCodeAt(e);
        if (d >= 128 || !WORD[d]) break;
        e++;
      }
      const candidates = e - i < 64 ? table.get(c * 64 + e - i) : undefined;
      if (candidates)
        for (const w of candidates) if (text.startsWith(w, i)) return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

/** `#.*` (greedy) */
const comment = greedySearch(
  "psl-comment",
  (text, i) => nextOccurrence(text, "#", i),
  (text, q) => ({ index: q, length: nextLineEnd(text, q + 1) - q }),
);

/**
 * `(?:\\.|[^\\"])*"` from `k` (after the opening quote): the end after the closing quote, or,
 * without one, -(stop + 1) where the loop stopped (the end of the text, or a backslash before a
 * line terminator or at the end). Each step can go one way only and the loop can't give back to
 * a `"` (one it took was escaped), so the result from a position doesn't depend on where the
 * string started: memoized. A `"` the loop took (after a backslash) starts a string that stops
 * at the same place.
 */
function stringBody(text: string, k: number): number {
  return memoized(memo(text, "psl-string"), k, (i) => {
    if (i >= text.length) return { done: -(i + 1) };
    const c = text.charCodeAt(i);
    if (c === QUOTE) return { done: i + 1 };
    if (c === BACKSLASH) {
      return i + 1 < text.length && !isLineTerminator(text.charCodeAt(i + 1))
        ? i + 2
        : { done: -(i + 1) };
    }
    return i + 1;
  });
}

/** `"(?:\\.|[^\\"])*"` (greedy) */
const string = greedySearch(
  "psl-strings",
  (text, i) => nextOccurrence(text, '"', i),
  (text, q) => {
    const e = stringBody(text, q + 1);
    return e >= 0 ? { index: q, length: e - q } : -e - 1;
  },
);

/** `\\[ntrbA-Z"\\]` */
const symbol: Matcher = (text, from) => {
  for (let i = text.indexOf("\\", from); i >= 0; i = text.indexOf("\\", i + 1)) {
    const c = at(text, i + 1);
    if (c === 0x6e || c === 0x74 || c === 0x72 || c === 0x62) return { index: i, length: 2 };
    if ((c >= 0x41 && c <= 0x5a) || c === QUOTE || c === BACKSLASH) return { index: i, length: 2 };
  }
  return null;
};

/**
 * `(?:.*[\r\n])*?\1\b` from `p` (a line start after the heredoc's head): the end after the first
 * line-starting `tag` with a `\b` after it, or -1. A line is `.*` then CR or LF (a CR LF is two
 * lines, the second empty): a U+2028 or U+2029 ends `.*` without `[\r\n]` after it, so nothing
 * passes it. The scan from a line start ends the same for every heredoc with this tag: memoized
 * under the tag.
 */
function heredocEnd(text: string, p: number, tag: string): number {
  return memoized(memo(text, "psl-heredoc\0" + tag), p, (k) => {
    if (text.startsWith(tag, k) && !isWord(at(text, k + tag.length)))
      return { done: k + tag.length };
    const e = nextLineEnd(text, k);
    if (e >= text.length) return { done: -1 };
    const c = text.charCodeAt(e);
    return c === LF || c === CR ? e + 1 : { done: -1 };
  });
}

/**
 * `<<<([a-zA-Z_]\w*)[\r\n](?:.*[\r\n])*?\1\b` (greedy). The tag takes its whole `\w` run (a
 * shorter one leaves a word character where `[\r\n]` is needed).
 */
const heredoc = greedySearch(
  "psl-heredoc-starts",
  (text, i) => nextOccurrence(text, "<<<", i),
  (text, q) => {
    if (!isNameStart(at(text, q + 3))) return q + 1;
    const w = wordEnd(text, q + 4);
    const c = at(text, w);
    if (c !== LF && c !== CR) return q + 1;
    const e = heredocEnd(text, w + 1, text.slice(q + 3, w));
    return e >= 0 ? { index: q, length: e - q } : q + 1;
  },
);

/**
 * `(?:\w+\b|"(?:\\.|[^\\"])*")\s+` at `p`: the end, or -1. A word takes its whole run (`\b`), a
 * string its one way; `\s+` all the spaces (what follows is a word, a quote or a name).
 */
function foreachPart(text: string, p: number): number {
  const c = at(text, p);
  let e: number;
  if (c >= 0 && isWord(c)) e = wordEnd(text, p + 1);
  else if (c === QUOTE) {
    e = stringBody(text, p + 1);
    if (e < 0) return -1;
  } else return -1;
  if (e >= text.length || !isSpace(text.charCodeAt(e))) return -1;
  e++;
  while (e < text.length && isSpace(text.charCodeAt(e))) e++;
  return e;
}

/** `[_a-zA-Z]\w*(?=\s*\()` at `p`: the end, or -1. */
function callName(text: string, p: number): number {
  if (!isNameStart(at(text, p))) return -1;
  const e = wordEnd(text, p + 1);
  let k = e;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return at(text, k) === OPEN_PAREN ? e : -1;
}

/**
 * `(\bforeach\s+(?:(?:\w+\b|"(?:\\.|[^\\"])*")\s+){0,2})[_a-zA-Z]\w*(?=\s*\()` (greedy,
 * lookbehind). `{0,2}` tries two parts first, then one, then none.
 */
const foreachVariable = greedySearch(
  "psl-foreach-starts",
  (text, i) => nextOccurrence(text, "foreach", i),
  (text, q) => {
    if (q > 0 && isWord(text.charCodeAt(q - 1))) return q + 1;
    let p0 = q + 7;
    if (p0 >= text.length || !isSpace(text.charCodeAt(p0))) return q + 1;
    while (p0 < text.length && isSpace(text.charCodeAt(p0))) p0++;
    const p1 = foreachPart(text, p0);
    const p2 = p1 >= 0 ? foreachPart(text, p1) : -1;
    for (const p of [p2, p1, p0]) {
      if (p < 0) continue;
      const e = callName(text, p);
      if (e >= 0) return { index: p, length: e - p };
    }
    return q + 1;
  },
);

/** `\b[_a-z]\w*\b(?=\s*\()` (i flag: ASCII letters of either case) */
const fn: Matcher = (text, from) => {
  // by the `(`: each one has at most one name before it (spaces, then a whole \w run), and
  // those names are in the order of their `(`
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    let e = p;
    while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
    let s = e;
    while (s > 0 && isWord(text.charCodeAt(s - 1))) s--;
    if (s < e && s >= from && isNameStart(text.charCodeAt(s))) return { index: s, length: e - s };
  }
  return null;
};

/** `[0-9a-f]` with the `i` flag */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
}

/** `\b(?:0x[0-9a-f]+|\d+(?:\.\d+)?)\b` (i flag) */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isDigit(c) || !isBoundary(text, s)) continue;
    if (c === 0x30 && (at(text, s + 1) | 0x20) === 0x78 && isHex(at(text, s + 2))) {
      let e = s + 3;
      while (e < n && isHex(text.charCodeAt(e))) e++;
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
    let d = s + 1;
    while (d < n && isDigit(text.charCodeAt(d))) d++;
    if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) {
      let e = d + 2;
      while (e < n && isDigit(text.charCodeAt(e))) e++;
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
    if (!isWord(at(text, d))) return { index: s, length: d - s };
    // a word character after the digits: no `\b` before the next start inside this word
    s = wordEnd(text, d) - 1;
  }
  return null;
};

/** `--|\+\+|&&=?|\|\|=?|<<=?|>>=?|[=!]~|[-+*\/%&|^!=<>]=?|\.|[:?]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text[s]!;
  const n = text[s + 1];
  switch (c) {
    case "-":
    case "+":
      return n === c || n === "=" ? 2 : 1;
    case "&":
    case "|":
    case "<":
    case ">":
      if (n === c) return text[s + 2] === "=" ? 3 : 2;
      return n === "=" ? 2 : 1;
    case "=":
    case "!":
      return n === "~" || n === "=" ? 2 : 1;
    case "*":
    case "/":
    case "%":
    case "^":
      return n === "=" ? 2 : 1;
    case ".":
    case ":":
    case "?":
      return 1;
    default:
      return 0;
  }
}

/** The characters an operator starts with. */
const OPERATOR_START = new Uint8Array(128);
for (const ch of "-+&|<>=!*/%^.:?") OPERATOR_START[ch.charCodeAt(0)] = 1;

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 && OPERATOR_START[c]) return { index: s, length: operatorLength(text, s) };
  }
  return null;
};

const KEYWORDS = [
  "__multi",
  "__single",
  "case",
  "default",
  "do",
  "else",
  "elsif",
  "exit",
  "export",
  "for",
  "foreach",
  "function",
  "if",
  "last",
  "line",
  "local",
  "next",
  "requires",
  "return",
  "switch",
  "until",
  "while",
  "word",
];

const CONSTANTS = [
  "ALARM",
  "CHART_ADD_GRAPH",
  "CHART_DELETE_GRAPH",
  "CHART_DESTROY",
  "CHART_LOAD",
  "CHART_PRINT",
  "EOF",
  "OFFLINE",
  "OK",
  "PSL_PROF_LOG",
  "R_CHECK_HORIZ",
  "R_CHECK_VERT",
  "R_CLICKER",
  "R_COLUMN",
  "R_FRAME",
  "R_ICON",
  "R_LABEL",
  "R_LABEL_CENTER",
  "R_LIST_MULTIPLE",
  "R_LIST_MULTIPLE_ND",
  "R_LIST_SINGLE",
  "R_LIST_SINGLE_ND",
  "R_MENU",
  "R_POPUP",
  "R_POPUP_SCROLLED",
  "R_RADIO_HORIZ",
  "R_RADIO_VERT",
  "R_ROW",
  "R_SCALE_HORIZ",
  "R_SCALE_VERT",
  "R_SEP_HORIZ",
  "R_SEP_VERT",
  "R_SPINNER",
  "R_TEXT_FIELD",
  "R_TEXT_FIELD_LABEL",
  "R_TOGGLE",
  "TRIM_LEADING",
  "TRIM_LEADING_AND_TRAILING",
  "TRIM_REDUNDANT",
  "TRIM_TRAILING",
  "VOID",
  "WARN",
];

const BOOLEANS = [
  "FALSE",
  "False",
  "NO",
  "No",
  "TRUE",
  "True",
  "YES",
  "Yes",
  "false",
  "no",
  "true",
  "yes",
];

const VARIABLES = ["PslDebug", "errno", "exit_status"];

const BUILTINS = (
  "PslExecute PslFunctionCall PslFunctionExists PslSetOptions _snmp_debug acos add_diary " +
  "annotate annotate_get ascii_to_ebcdic asctime asin atan atexit batch_set blackout cat ceil " +
  "chan_exists change_state close code_cvt cond_signal cond_wait console_type convert_base " +
  "convert_date convert_locale_date cos cosh create date dcget_text destroy destroy_lock " +
  "dget_text difference dump_hist ebcdic_to_ascii encrypt event_archive event_catalog_get " +
  "event_check event_query event_range_manage event_range_query event_report event_schedule " +
  "event_trigger event_trigger2 execute exists exp fabs file floor fmod fopen fseek ftell " +
  "full_discovery get get_chan_info get_ranges get_text get_vars getenv gethostinfo getpid " +
  "getpname grep history history_get_retention in_transition index int internal intersection " +
  "is_var isnumber join kill length lines lock lock_info log log10 loge matchline msg_check " +
  "msg_get_format msg_get_severity msg_printf msg_sprintf ntharg nthargf nthline nthlinef " +
  "num_bytes num_consoles pconfig popen poplines pow print printf proc_exists process random " +
  "read readln refresh_parameters remote_check remote_close remote_event_query " +
  "remote_event_trigger remote_file_send remote_open remove replace rindex sec_check_priv " +
  "sec_store_get sec_store_set set set_alarm_ranges set_locale share sin sinh sleep " +
  "snmp_agent_config snmp_agent_start snmp_agent_stop snmp_close snmp_config snmp_get " +
  "snmp_get_next snmp_h_get snmp_h_get_next snmp_h_set snmp_open snmp_set snmp_trap_ignore " +
  "snmp_trap_listen snmp_trap_raise_std_trap snmp_trap_receive snmp_trap_register_im " +
  "snmp_trap_send snmp_walk sopen sort splitline sprintf sqrt srandom str_repeat strcasecmp " +
  "subset substr system tail tan tanh text_domain time tmpnam tolower toupper " +
  "trace_psl_process trim union unique unlock unset va_arg va_start write"
).split(" ");

const WORD_LISTS = [KEYWORDS, CONSTANTS, BOOLEANS, VARIABLES, BUILTINS];

/** The word lists' words by first character and length, each with the list it is in. */
const LIST_TABLE = new Map<number, Array<[word: string, list: number]>>();
WORD_LISTS.forEach((list, j) => {
  for (const w of list) {
    const key = w.charCodeAt(0) * 64 + w.length;
    LIST_TABLE.set(key, [...(LIST_TABLE.get(key) ?? []), [w, j]]);
  }
});

/** The tables of the texts tokenized now, by their (per-tokenize) memo. */
const listStartsByMemo = new WeakMap<object, Int32Array[]>();

/**
 * For a long text: where each word list's words are in it (the starts of the `\w` runs that are
 * one of its words, ascending), found in one pass for all five lists. Undefined for a short text
 * (or outside a tokenize).
 */
function listStarts(root: string): Int32Array[] | undefined {
  const m = memo(root, "psl-words")();
  if (!m) return undefined;
  let tables = listStartsByMemo.get(m);
  if (tables) return tables;
  const found: number[][] = WORD_LISTS.map(() => []);
  const n = root.length;
  for (let i = 0; i < n;) {
    const c = root.charCodeAt(i);
    if (c >= 128 || !WORD[c]) {
      i++;
      continue;
    }
    const e = wordEnd(root, i + 1);
    const candidates = e - i < 64 ? LIST_TABLE.get(c * 64 + e - i) : undefined;
    if (candidates) for (const [w, j] of candidates) if (root.startsWith(w, i)) found[j]!.push(i);
    i = e;
  }
  tables = found.map((f) => Int32Array.from(f));
  listStartsByMemo.set(m, tables);
  return tables;
}

/** The first value in `sorted` at or after `from`, or -1. */
function firstFrom(sorted: Int32Array, from: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < from) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length ? sorted[lo]! : -1;
}

/**
 * `\b(?:…)\b` for word list `j`. Five lists, each searched on every fragment between tokens:
 * in a long text, by lookup in the whole text's tables (one pass for all of them). A fragment's
 * `\w` runs are the whole text's when no run crosses its edges (fragments end at tokens, and the
 * tokens before these patterns start and end at non-word characters or `\b`s); where one does,
 * the fragment is scanned.
 */
function wordList(j: number): Matcher {
  const scan = words(WORD_LISTS[j]!);
  return (text, from) => {
    const n = text.length;
    if (n < INDEX_MIN_LENGTH) return scan(text, from);
    const [root, offset] = located(text);
    const end = offset + n;
    if (
      (offset > 0 && isWord(root.charCodeAt(offset - 1)) && isWord(text.charCodeAt(0))) ||
      (end < root.length && isWord(root.charCodeAt(end)) && isWord(text.charCodeAt(n - 1)))
    )
      return scan(text, from);
    const tables = listStarts(root);
    if (!tables) return scan(text, from);
    let i = from;
    if (i > 0 && isWord(at(text, i - 1))) i = wordEnd(text, i);
    const s = firstFrom(tables[j]!, i + offset);
    if (s < 0 || s >= end) return null;
    return { index: s - offset, length: wordEnd(root, s + 1) - s };
  };
}

export const psl: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true, inside: { symbol: { match: symbol } } },
  "heredoc-string": { match: heredoc, greedy: true, alias: "string" },
  keyword: { match: wordList(0) },
  constant: { match: wordList(1) },
  boolean: { match: wordList(2) },
  variable: { match: wordList(3) },
  builtin: { match: wordList(4), alias: "builtin-function" },
  "foreach-variable": { match: foreachVariable, greedy: true },
  function: { match: fn },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("(){}[];,") },
};

export const definition: LanguageDefinition = { prism: "psl", grammar: psl };
