// A TextMate grammar's rules, run as vscode-textmate (Shiki's engine) runs them, on a rule table
// that scripts/textmate/gen-grammar.ts compiles from the grammar: line by line; at each position
// the current rule's end first, then its patterns in order (the leftmost match wins, the first
// pattern among those matching there); begin/end and begin/while rules on a stack; captures and
// their patterns; `\G` (the last begin's end) and vscode-textmate's guards against rules that
// match without advancing. Each regex is tried only where its first character can be (the
// table's first-character sets).
import type { Emitter } from "./emit";

/** Captures: group, scope name ("" for none), pattern list (-1 for none). */
type Caps = 0 | ReadonlyArray<readonly [number, string, number]>;
/** A match rule: kind 0, regex, first characters (and past spaces), name, captures. */
type MatchRow = readonly [0, string, string, string, string, Caps];
/** A begin/end (1) or begin/while (2) rule, then: end (or while), its first characters (and past spaces), its captures, patterns, content name. */
type BeginRow = readonly [
  1 | 2,
  string,
  string,
  string,
  string,
  Caps,
  string,
  string,
  string,
  Caps,
  number,
  string,
];

export interface GrammarTable {
  scope: string;
  /** Word characters beyond ASCII (a class's ranges), for U+0001 in the regexes' sources. */
  wide: string;
  root: number;
  lists: ReadonlyArray<ReadonlyArray<number>>;
  rules: ReadonlyArray<MatchRow | BeginRow>;
}

interface Regex {
  /** The regex where `\G` (and `\A`) can match, and where they can't (or the same): built when first tried. */
  yes: RegExp | undefined;
  no: RegExp | undefined;
  src: string;
  flags: string;
  /** A regex that is only literal text: that text (matched without a RegExp). */
  lit: string | undefined;
  g: boolean;
  a: boolean;
  /** First characters: ASCII bits, non-ASCII; undefined for any. */
  first: Int32Array | undefined;
  /** For a match starting with spaces, the first character past them (undefined: any). */
  ws: Int32Array | undefined;
  /** Characters every match has: the rest of the line must have them. */
  req: string;
}

interface Rule {
  kind: number;
  head: Regex;
  name: string;
  caps: Caps;
  end: Regex | undefined;
  endCaps: Caps;
  list: number;
  content: string;
  /** Captures' pseudo rules (for retokenized captures), by group. */
  capRules: Map<number, Rule> | undefined;
}

interface Frame {
  parent: Frame | undefined;
  rule: Rule | undefined;
  list: number;
  /** The line and position the rule was pushed at, its `\G` anchor before it (per line). */
  line: number;
  enterPos: number;
  anchorPos: number;
  capturedEOL: boolean;
  /** The innermost begin/while frame from this one up (itself included). */
  lastWhile: Frame | undefined;
  /** Scopes (space-separated, root excluded): the rule's name ones, and its content ones. */
  name: string;
  content: string;
}

/** Past this many characters a scope stack stops growing (deep nesting stays linear). */
const MAX_SCOPES = 1200;
const push = (scopes: string, name: string): string =>
  !name ? scopes : !scopes ? name : scopes.length > MAX_SCOPES ? scopes : scopes + " " + name;

function regex(src: string, first: string, ws: string, needsIndices: boolean, wide: string): Regex {
  if (src.includes("\u0001")) src = src.replaceAll("\u0001", wide);
  return {
    yes: undefined,
    no: undefined,
    src,
    flags: needsIndices ? "dmy" : "my",
    lit: LITERAL.test(src) ? src.replace(/\\(.)/g, "$1") : undefined,
    g: src.includes("\\G"),
    a: src.includes("\\A"),
    first: first ? decodeFirst(first) : undefined,
    ws: ws && ws[0] !== ";" ? decodeFirst(ws) : undefined,
    req: ws.includes(";") ? ws.slice(ws.indexOf(";") + 1) : "",
  };
}

function decodeFirst(s: string): Int32Array {
  const parts = s.split(";")[0]!.split(",");
  const out = new Int32Array(6);
  for (let k = 0; k < 4; k++) out[k] = parseInt(parts[k]!, 36) | 0;
  out[4] = Number(parts[4]);
  out[5] = parts[5] === "^" ? 1 : 0;
  return out;
}

/**
 * Whether a regex can start at a bucket: 0–127 an ASCII character, 128 any other, 129 the string's
 * end; 130 more at the string's start (where a regex with `^` may match whatever comes). From 260:
 * a space, tab or line break (by 130s), by the next character past spaces (390 more at the start).
 */
function fitsRegex(re: Regex, bucket: number): boolean {
  if (bucket < 260) return fits(re.first, bucket);
  let b = bucket - 260;
  const atStart = b >= 390;
  if (atStart) b -= 390;
  const ch = WS_CHARS[(b / 130) | 0]!;
  if (!(atStart && re.first !== undefined && re.first[5]) && !fits(re.first, ch)) return false;
  const next = b % 130;
  return next === 128 || fits(re.ws, next);
}
const WS_CHARS = [32, 9, 10];

function fits(first: Int32Array | undefined, bucket: number): boolean {
  if (first === undefined) return true;
  if (bucket >= 130) {
    if (first[5]) return true;
    bucket -= 130;
  }
  if (bucket < 128) return (first[bucket >> 5]! & (1 << (bucket & 31))) !== 0;
  return bucket === 128 && first[4] !== 0;
}

/** `$1` / `${1:/downcase}` in a scope name: the captured text (leading dots dropped). */
function substitute(name: string, line: string, m: RegExpExecArray): string {
  return name.replace(/\$(\d+)|\$\{(\d+):\/(downcase|upcase)\}/g, (_, a, b, how) => {
    const r = m.indices![Number(a ?? b)];
    if (!r) return "";
    let t = line.slice(r[0], r[1]);
    while (t.charCodeAt(0) === 0x2e) t = t.slice(1);
    return how === "downcase" ? t.toLowerCase() : how === "upcase" ? t.toUpperCase() : t;
  });
}

/** A grammar, compiled on first use (each rule's regexes when the rule is first tried). */
export class Grammar {
  private readonly rules: Array<Rule | undefined>;
  /** Per pattern list: per bucket, the rules that can start there. */
  private readonly cands: Array<Array<Rule[] | undefined> | undefined>;
  constructor(readonly table: GrammarTable) {
    this.rules = new Array(table.rules.length);
    this.cands = new Array(table.lists.length);
  }

  rule(id: number): Rule {
    let r = this.rules[id];
    if (r) return r;
    const row = this.table.rules[id]!;
    const caps = row[5];
    const dyn = row[4].includes("$");
    const wide = this.table.wide;
    if (row[0] === 0)
      r = {
        kind: 0,
        head: regex(row[1], row[2], row[3], caps !== 0 || dyn, wide),
        name: row[4],
        caps,
        end: undefined,
        endCaps: 0,
        list: -1,
        content: "",
        capRules: undefined,
      };
    else
      r = {
        kind: row[0],
        head: regex(row[1], row[2], row[3], caps !== 0 || dyn || row[11].includes("$"), wide),
        name: row[4],
        caps,
        end: regex(row[6], row[7], row[8], row[9] !== 0, wide),
        endCaps: row[9],
        list: row[10],
        content: row[11],
        capRules: undefined,
      };
    this.rules[id] = r;
    return r;
  }

  candidates(list: number, bucket: number): Rule[] {
    let byBucket = this.cands[list];
    if (!byBucket) this.cands[list] = byBucket = new Array(1040);
    let c = byBucket[bucket];
    if (!c) {
      c = [];
      for (const id of this.table.lists[list]!) {
        const r = this.rule(id);
        if (fitsRegex(r.head, bucket)) c.push(r);
      }
      byBucket[bucket] = c;
    }
    return c;
  }
}

/** Scopes `code` with a grammar, as Shiki's tokenizer does, into `out` (its root is the grammar's). */
export function runGrammar(grammar: Grammar, code: string, out: Emitter): void {
  const saveMeta = out.meta;
  out.meta = "";
  let stack: Frame = {
    parent: undefined,
    rule: undefined,
    list: grammar.table.root,
    line: -1,
    enterPos: -1,
    anchorPos: -1,
    capturedEOL: false,
    lastWhile: undefined,
    name: "",
    content: "",
  };
  // the line being scanned: its text (with "\n"), where it starts in the code, its real length
  let lineNo = 0;
  let lineStart = 0;
  let realLen = 0;
  /** How far the code is emitted (an index in the code). */
  let emitted = 0;

  const produce = (scopes: string, end: number) => {
    const abs = lineStart + (end < realLen ? end : realLen);
    if (abs > emitted) {
      out.emit(code.slice(emitted, abs), scopes);
      emitted = abs;
    }
  };
  const enterPos = (f: Frame) => (f.line === lineNo ? f.enterPos : -1);
  const anchorOf = (f: Frame) => (f.line === lineNo ? f.anchorPos : -1);

  for (let pos = 0; ;) {
    const nl = code.indexOf("\n", pos);
    const e = nl < 0 ? code.length : nl;
    lineStart = pos;
    realLen = nl < 0 ? e - pos : e - pos + 1;
    // an empty line isn't tokenized (Shiki skips it: a begin/while rule goes on past it)
    if (e > pos) {
      const line = code.slice(pos, e) + "\n";
      stack = tokenizeLine(line, lineNo === 0, 0, stack, true);
      produce(stack.content, line.length);
    } else produce(stack.content, realLen);
    if (nl < 0) break;
    pos = nl + 1;
    lineNo++;
  }
  out.meta = saveMeta;

  function tokenizeLine(
    line: string,
    isFirstLine: boolean,
    linePos: number,
    stack: Frame,
    checkWhile: boolean,
  ): Frame {
    const scan = enter(line);
    try {
      return scanLine(line, scan, isFirstLine, linePos, stack, checkWhile);
    } finally {
      depth--;
    }
  }

  function scanLine(
    line: string,
    scan: Scan,
    isFirstLine: boolean,
    linePos: number,
    stack: Frame,
    checkWhile: boolean,
  ): Frame {
    const lineLength = line.length;
    let anchor = -1;
    if (checkWhile) {
      // begin/while rules, outermost first: one that no longer matches pops (with those inside it)
      anchor = stack.capturedEOL ? 0 : -1;
      const whiles: Frame[] = [];
      for (let f = stack.lastWhile; f; f = f.parent?.lastWhile) whiles.push(f);
      for (let w = whiles.pop(); w; w = whiles.pop()) {
        const m = search(scan, linePos, w.rule!.end!, linePos === anchor, isFirstLine);
        if (!m) {
          stack = w.parent!;
          break;
        }
        produce(w.content, m.index);
        captures(line, isFirstLine, w, w.rule!.endCaps, m);
        const end = m.index + m[0].length;
        produce(w.content, end);
        anchor = end;
        if (end > linePos) {
          linePos = end;
          isFirstLine = false;
        }
      }
    }
    for (;;) {
      const found = matchRule(line, scan, isFirstLine, linePos, stack, anchor);
      if (!found) {
        produce(stack.content, lineLength);
        return stack;
      }
      const m = found.m;
      const start = m.index;
      const end = start + m[0].length;
      const advanced = end > linePos;
      if (found.rule === undefined) {
        // the end of the current rule
        const rule = stack.rule!;
        produce(stack.content, start);
        const popped: Frame = { ...stack, content: stack.name };
        captures(line, isFirstLine, popped, rule.endCaps, m);
        produce(popped.content, end);
        stack = popped.parent!;
        anchor = anchorOf(popped);
        if (!advanced && enterPos(popped) === linePos) {
          // pushed and popped without advancing: the rest of the line stays in it
          produce(popped.content, lineLength);
          return popped;
        }
      } else {
        const rule = found.rule;
        produce(stack.content, start);
        const before = stack;
        const name = push(
          stack.content,
          rule.caps !== 0 || rule.name.includes("$") ? substitute(rule.name, line, m) : rule.name,
        );
        stack = {
          parent: stack,
          rule,
          list: rule.list,
          line: lineNo,
          enterPos: linePos,
          anchorPos: anchor,
          capturedEOL: end === lineLength,
          lastWhile: undefined,
          name,
          content: name,
        };
        stack.lastWhile = rule.kind === 2 ? stack : before.lastWhile;
        if (rule.kind !== 0) {
          captures(line, isFirstLine, stack, rule.caps, m);
          produce(stack.content, end);
          anchor = end;
          if (rule.content)
            stack.content = push(
              name,
              rule.content.includes("$") ? substitute(rule.content, line, m) : rule.content,
            );
          if (!advanced && sameRule(before, stack)) {
            // the same rule again without advancing: the rest of the line as it is
            stack = before;
            produce(stack.content, lineLength);
            return stack;
          }
        } else {
          captures(line, isFirstLine, stack, rule.caps, m);
          produce(stack.content, end);
          stack = before;
          if (!advanced) {
            // a match that doesn't advance: the rest of the line one rule up
            if (stack.parent) stack = stack.parent;
            produce(stack.content, lineLength);
            return stack;
          }
        }
      }
      if (end > linePos) {
        linePos = end;
        isFirstLine = false;
      }
    }
  }

  function sameRule(before: Frame, pushed: Frame): boolean {
    const at = enterPos(pushed);
    for (let f: Frame | undefined = before; f && enterPos(f) === at; f = f.parent)
      if (f.rule === pushed.rule) return true;
    return false;
  }

  /** The leftmost match from `linePos` of the frame's end, then its patterns (first in order wins). */
  function matchRule(
    line: string,
    scan: Scan,
    isFirstLine: boolean,
    linePos: number,
    frame: Frame,
    anchor: number,
  ): { rule: Rule | undefined; m: RegExpExecArray } | undefined {
    const len = line.length;
    const allowG = linePos === anchor;
    const end = frame.rule !== undefined && frame.rule.kind === 1 ? frame.rule.end : undefined;
    // the end of the spaces at q (where the next character is)
    let past = -1;
    for (let q = linePos; q <= len; q++) {
      const c = q < len ? line.charCodeAt(q) : -1;
      let bucket: number;
      if (c === 32 || c === 9 || c === 10) {
        if (past < q) {
          past = q + 1;
          for (let d = line.charCodeAt(past); past < len && (d === 32 || (d >= 9 && d <= 13));)
            d = line.charCodeAt(++past);
        }
        const n = past < len ? line.charCodeAt(past) : -1;
        bucket =
          260 +
          (q === 0 ? 390 : 0) +
          (c === 32 ? 0 : c === 9 ? 130 : 260) +
          (n < 0 ? 129 : n < 128 ? n : 128);
      } else bucket = (c < 0 ? 129 : c < 128 ? c : 128) + (q === 0 ? 130 : 0);
      if (end !== undefined && fitsRegex(end, bucket)) {
        const m = exec(end, scan, q, allowG && q === linePos, isFirstLine && q === 0);
        if (m) return { rule: undefined, m };
      }
      for (const r of grammar.candidates(frame.list, bucket)) {
        const m = exec(r.head, scan, q, allowG && q === linePos, isFirstLine && q === 0);
        if (m) return { rule: r, m };
      }
    }
    return undefined;
  }

  /** A regex's leftmost match from `from` (a while rule's condition). */
  function search(
    scan: Scan,
    from: number,
    re: Regex,
    allowG: boolean,
    isFirstLine: boolean,
  ): RegExpExecArray | null {
    const line = scan.line;
    for (let q = from; q <= line.length; q++) {
      const c = q < line.length ? line.charCodeAt(q) : -1;
      if (!fits(re.first, (c < 0 ? 129 : c < 128 ? c : 128) + (q === 0 ? 130 : 0))) continue;
      const m = exec(re, scan, q, allowG && q === from, isFirstLine && q === 0);
      if (m) return m;
    }
    return null;
  }

  function exec(re: Regex, scan: Scan, q: number, g: boolean, a: boolean): RegExpExecArray | null {
    const line = scan.line;
    if (re.req) {
      // the characters every match has: each one's next place from q, looked up once per scan
      for (let k = 0; k < re.req.length; k++) {
        const c = re.req.charCodeAt(k);
        let at = scan.next[c]!;
        if (scan.stamp[c] !== scan.id || (at >= 0 && at < q)) {
          scan.stamp[c] = scan.id;
          scan.next[c] = at = line.indexOf(re.req[k]!, q);
        }
        if (at < 0) return null;
      }
    }
    if (re.lit !== undefined) {
      if (!line.startsWith(re.lit, q)) return null;
      const m = [re.lit] as unknown as RegExpExecArray;
      m.index = q;
      m.indices = [[q, q + re.lit.length]] as unknown as RegExpIndicesArray;
      return m;
    }
    const off = (re.g && !g) || (re.a && !a);
    const r = off
      ? (re.no ??= compile(re, "(?!)", "(?!)"))
      : (re.yes ??= compile(re, "", "(?<![\\s\\S])"));
    let text = line;
    let shift = 0;
    if (line.length > LONG_LINE) {
      // a long line: the regexes see a window of it around q (lookaheads stay bounded: linear time)
      if (
        scan.win === "" ||
        q < scan.winStart + (scan.winStart > 0 ? WINDOW_BACK / 2 : 0) ||
        (q + WINDOW_AHEAD / 2 > scan.winEnd && scan.winEnd < line.length)
      ) {
        scan.winStart = Math.max(0, q - WINDOW_BACK);
        scan.winEnd = Math.min(line.length, q + WINDOW_AHEAD);
        scan.win =
          line.slice(scan.winStart, scan.winEnd) + (scan.winEnd < line.length ? "\uffff" : "");
      }
      text = scan.win;
      shift = scan.winStart;
    }
    r.lastIndex = q - shift;
    const m = r.exec(text);
    if (m && shift) {
      m.index += shift;
      if (m.indices)
        for (let k = 0; k < m.indices.length; k++) {
          const x = m.indices[k];
          if (x) m.indices[k] = [x[0] + shift, x[1] + shift];
        }
    }
    return m;
  }

  /** A match's captures (vscode-textmate's handleCaptures): scopes, nested by range; patterns retokenize. */
  function captures(
    line: string,
    isFirstLine: boolean,
    frame: Frame,
    caps: Caps,
    m: RegExpExecArray,
  ): void {
    if (caps === 0) return;
    const idx = m.indices!;
    const maxEnd = m.index + m[0].length;
    const local: Array<[string, number]> = [];
    for (const [g, name, list] of caps) {
      const r = idx[g];
      if (!r || r[0] === r[1]) continue;
      if (r[0] > maxEnd) break;
      while (local.length && local[local.length - 1]![1] <= r[0]) {
        const [s, e] = local.pop()!;
        produce(s, e);
      }
      produce(local.length ? local[local.length - 1]![0] : frame.content, r[0]);
      if (list >= 0) {
        const scope = name ? (name.includes("$") ? substitute(name, line, m) : name) : "";
        const scopes = push(frame.content, scope);
        const rule = capRule(frame.rule, g, list);
        const clone: Frame = {
          parent: frame,
          rule,
          list,
          line: lineNo,
          enterPos: r[0],
          anchorPos: -1,
          capturedEOL: false,
          lastWhile: frame.lastWhile,
          name: scopes,
          content: scopes,
        };
        tokenizeLine(line.slice(0, r[1]), isFirstLine && r[0] === 0, r[0], clone, false);
        continue;
      }
      if (name) {
        const base = local.length ? local[local.length - 1]![0] : frame.content;
        local.push([push(base, name.includes("$") ? substitute(name, line, m) : name), r[1]]);
      }
    }
    while (local.length) {
      const [s, e] = local.pop()!;
      produce(s, e);
    }
  }

  function capRule(owner: Rule | undefined, group: number, list: number): Rule {
    const key = owner ?? rootCaps;
    const map = (key.capRules ??= new Map());
    let r = map.get(group * 4096 + list);
    if (!r) {
      r = { ...NO_RULE, list, capRules: undefined };
      map.set(group * 4096 + list, r);
    }
    return r;
  }
}

/** A string being scanned (a line, or a line up to a capture's end): its lookups. */
interface Scan {
  id: number;
  line: string;
  /** For each ASCII character, its next index from where it was last looked up (-1: none), and that lookup's scan. */
  next: Int32Array;
  stamp: Int32Array;
  /** A long line's window: its text and where it starts and ends in the line. */
  win: string;
  winStart: number;
  winEnd: number;
}
let scans = 0;
let depth = 0;
const pool: Scan[] = [];
function enter(line: string): Scan {
  let s = pool[depth];
  if (!s)
    pool[depth] = s = {
      id: 0,
      line: "",
      next: new Int32Array(128),
      stamp: new Int32Array(128),
      win: "",
      winStart: 0,
      winEnd: 0,
    };
  depth++;
  s.id = ++scans;
  s.line = line;
  s.win = "";
  return s;
}
/** Lines longer than this are matched in windows: WINDOW_BACK before the position, WINDOW_AHEAD after. */
const LONG_LINE = 2000;
const WINDOW_BACK = 200;
const WINDOW_AHEAD = 2000;

/** A source of only escaped punctuation and plain characters (no groups, classes or operators). */
const LITERAL = /^(?:\\[^\dA-Za-z]|[^\\()[\]{}|?*+.^$])+$/;
/** Regexes by source and flags: rules with the same regex share it (compiled once). */
const compiled = new Map<string, RegExp>();
/** A regex's variant: `\G` and `\A` as given. */
function compile(re: Regex, G: string, A: string): RegExp {
  const src = re.g || re.a ? re.src.replace(/\\G/g, G).replace(/\\A/g, A) : re.src;
  const key = re.flags + "/" + src;
  let r = compiled.get(key);
  if (!r) compiled.set(key, (r = new RegExp(src, re.flags)));
  return r;
}

const NO_REGEX: Regex = {
  yes: /(?!)/y,
  no: /(?!)/y,
  src: "(?!)",
  flags: "y",
  lit: undefined,
  g: false,
  a: false,
  first: undefined,
  ws: undefined,
  req: "",
};
const NO_RULE: Rule = {
  kind: 3,
  head: NO_REGEX,
  name: "",
  caps: 0,
  end: undefined,
  endCaps: 0,
  list: -1,
  content: "",
  capRules: undefined,
};
const rootCaps: Rule = { ...NO_RULE };
