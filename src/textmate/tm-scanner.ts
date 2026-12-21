// A line scanner that follows a TextMate grammar's rules as vscode-textmate (and so Shiki) does:
// line by line, at each position the earliest match of the current rule's end and patterns (the
// end first, then the patterns in order), begin/end rules on a stack, captures with their own
// scopes or patterns. The grammar comes compiled by scripts/textmate/gen-grammar.ts: its regexes
// already in JavaScript's syntax, each with the characters its matches can start with, so at a
// position only the rules that can match there are tried (sticky regexes, from that position).
// For grammars whose rules are many line regexes with lookaheads (Python's, Go's), where what a
// name is depends on the regex that takes it: following the rules is how to be exact.
import type { Emitter } from "./emit";

type CapsData = Record<string, string | [string, number]>;

/** A rule as gen-grammar.ts writes it (see there). */
export interface RuleData {
  p?: number[];
  n?: string;
  cn?: string;
  m?: string;
  b?: string;
  e?: string;
  f?: string;
  ef?: string;
  ls?: 1;
  pb?: string;
  lit?: string[];
  sp?: 1;
  eb?: number;
  c?: CapsData;
  bc?: CapsData;
  ec?: CapsData;
  last?: 1;
}

export interface GrammarData {
  scope: string;
  /** Rule 0 is the grammar's own patterns. */
  rules: RuleData[];
}

/** `\G`'s stand-in in the compiled regexes. */
const G = "\uE000";

/**
 * Oniguruma's POSIX brackets and properties, which the compiled regexes have as stand-ins inside
 * classes: [ASCII, Unicode]. (Shiki's Oniguruma reads `\w`, `\d`, `\s`, `\b` and these as
 * Unicode's; on an ASCII line they read as ASCII's, as JS reads them without the `u` flag.)
 */
const CLASSES: Record<string, [string, string]> = {
  "\uE001": ["a-zA-Z0-9", "\\p{Alphabetic}\\p{Nd}"],
  "\uE002": ["a-zA-Z", "\\p{Alphabetic}"],
  "\uE003": ["A-Z", "\\p{Uppercase}"],
  "\uE004": ["a-z", "\\p{Lowercase}"],
  "\uE005": ["0-9", "\\p{Nd}"],
  "\uE006": ["\\w", "\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\u200c\\u200d"],
  "\uE007": ["\\s", "\\t-\\r\\x85\\p{Z}"],
  "\uE008": ["!-\\/:-@\\[-`{-~", "\\p{P}"],
};
/** Oniguruma's Unicode `\w`, `\d`, `\s` (inside a class). */
const WORD = "\\p{L}\\p{M}\\p{N}\\p{Pc}";
const SPACE = "\\t-\\r\\x85\\p{Z}";
const UNICODE_ESCAPES: Record<string, string> = {
  w: `[${WORD}]`,
  W: `[^${WORD}]`,
  d: "\\p{Nd}",
  D: "\\P{Nd}",
  s: `[${SPACE}]`,
  S: `[^${SPACE}]`,
  b: `(?:(?<=[${WORD}])(?![${WORD}])|(?<![${WORD}])(?=[${WORD}]))`,
  B: `(?:(?<=[${WORD}])(?=[${WORD}])|(?<![${WORD}])(?![${WORD}]))`,
};
const UNICODE_IN_CLASS: Record<string, string> = { w: WORD, d: "\\p{Nd}", s: SPACE };

/**
 * A compiled regex's source for JS: the classes' stand-ins expanded, `$` as Oniguruma's (before a
 * line break or at the end, not before `\r`), and for the `u` flag (`unicode`) Unicode's `\w`,
 * `\d`, `\s`, `\b`.
 */
export function jsSource(src: string, unicode: boolean): string {
  let out = "";
  let inClass = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === "\\") {
      const d = src[++i]!;
      const u = unicode ? (inClass ? UNICODE_IN_CLASS[d] : UNICODE_ESCAPES[d]) : undefined;
      out += u ?? c + d;
    } else if (c === "[" && !inClass) {
      inClass = true;
      out += c;
    } else if (c === "]" && inClass) {
      inClass = false;
      out += c;
    } else if (c === "$" && !inClass) out += "(?![^\\n])";
    else {
      const k = CLASSES[c];
      out += k === undefined ? c : k[unicode ? 1 : 0];
    }
  }
  return out;
}
/** Buckets: 0–127 an ASCII character, 128 any other, 129 the line's end. */
const OTHER = 128;
const EOL = 129;

/** Characters (ASCII, U+0080 for any other, U+0081 for the end) as buckets. */
function buckets(chars: string): Uint8Array {
  const f = new Uint8Array(130);
  for (let i = 0; i < chars.length; i++) {
    const c = chars.charCodeAt(i);
    f[c < 128 ? c : c === 0x80 ? OTHER : EOL] = 1;
  }
  return f;
}

const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff;
const NON_ASCII = /[^\0-\x7f]/;

/** `\s` (as far as code goes: spaces, tabs, line breaks, form feeds). */
const isSpace = (c: number) => c === 32 || (c >= 9 && c <= 13);

/** A regex with the characters it can start at, compiled when first tried. */
class Re {
  /** By `\G` matching (+1) and Unicode (+2). */
  private readonly variants: Array<RegExp | undefined> = [
    undefined,
    undefined,
    undefined,
    undefined,
  ];
  readonly hasG: boolean;
  /** Bucket → whether it can match there (undefined: anywhere). */
  readonly first: Uint8Array | undefined;
  /** Bucket of the character before → whether it can match after it (undefined: anything). */
  readonly prev: Uint8Array | undefined;
  constructor(
    readonly src: string,
    first: string,
    /** Only at a line's start. */
    readonly lineStart: boolean,
    private readonly flags: string,
    prev = "",
    /** Text every match has at or after its start (ids in the grammar's literals). */
    readonly lits: number[] | undefined = undefined,
    /** Starts with `\s*` / `\s+`. */
    readonly spaceLed = false,
  ) {
    this.hasG = src.includes(G);
    this.first = first ? buckets(first) : undefined;
    this.prev = prev ? buckets(prev) : undefined;
  }
  /** The regex, with `\G` matching (at the scan's start) or not, for an ASCII line or not. */
  get(g: boolean, unicode: boolean): RegExp {
    const k = (g && this.hasG ? 1 : 0) + (unicode ? 2 : 0);
    return (this.variants[k] ??= compile(
      jsSource(this.src.replaceAll(G, k & 1 ? "(?:)" : "(?!)"), unicode),
      unicode ? this.flags + "u" : this.flags,
    ));
  }
}

/** Compiled regexes by flags and source: grammars repeat theirs (`\w+` in many captures). */
const compiled = new Map<string, RegExp>();
function compile(src: string, flags: string): RegExp {
  const key = flags + src;
  let re = compiled.get(key);
  if (re === undefined) compiled.set(key, (re = new RegExp(src, flags)));
  return re;
}

interface Cap {
  name: string;
  /** The patterns to scope its text with (-1: none). */
  rule: number;
}

const enum Kind {
  Patterns,
  Match,
  BeginEnd,
}

interface Rule {
  id: number;
  kind: Kind;
  name: string;
  contentName: string;
  re: Re | undefined;
  end: Re | undefined;
  /** An end with backreferences: its source, and the capture its first character comes from. */
  endSrc: string;
  endCap: number;
  endExtra: string;
  caps: Array<Cap | undefined> | undefined;
  beginCaps: Array<Cap | undefined> | undefined;
  endCaps: Array<Cap | undefined> | undefined;
  patterns: number[];
  endLast: boolean;
  /** Some capture has its own patterns. */
  capFrames: boolean;
  ctx: Context | undefined;
}

/** A rule's patterns, flattened, and those that can match at each bucket. */
interface Context {
  /** At a line's start; elsewhere (without the rules for a line's start only). */
  list: Rule[];
  /** Built when first needed: by bucket, at a line's start (+130) or elsewhere. */
  buckets: Array<Rule[] | undefined>;
}

/** The longest scope stack a context adds a scope to. */
const MAX_SCOPES = 4_000;

/** A scope stack (the root's included), built once per distinct stack. */
class Scopes {
  private kids: Map<string, Scopes> | undefined;
  constructor(readonly s: string) {}
  push(name: string): Scopes {
    // (a stack of thousands of nested contexts stops growing)
    if (!name || this.s.length > MAX_SCOPES) return this;
    this.kids ??= new Map();
    let k = this.kids.get(name);
    if (k === undefined) this.kids.set(name, (k = new Scopes(this.s + " " + name)));
    return k;
  }
}

interface Frame {
  rule: Rule;
  parent: Frame | undefined;
  /** Where the scan that pushed it started, and the anchor (`\G`) then: on line `line` only. */
  enterPos: number;
  anchorPos: number;
  line: number;
  capturedEOL: boolean;
  nameScopes: Scopes;
  contentScopes: Scopes;
  end: Re | undefined;
}

/** Flags for a regex: indices only when captures past the whole match need them. */
const flags = (c: CapsData | undefined) =>
  c && Object.keys(c).some((k) => k !== "0") ? "dmy" : "my";

/**
 * Lines longer than this are read through a window: the regexes see the text up to WINDOW to
 * 2 × WINDOW characters past the position they try (so a lookahead reads at most that far).
 */
const LONG_LINE = 2_000;
const WINDOW = 500;

/** A scanner for a compiled grammar: emits the code's text with the scopes the grammar gives. */
export function grammarScanner(data: GrammarData): (code: string, out: Emitter) => void {
  const literals: string[] = [];
  const litIds = (lits: string[] | undefined) =>
    lits?.map((l) => {
      const k = literals.indexOf(l);
      return k >= 0 ? k : literals.push(l) - 1;
    });
  const rules: Rule[] = data.rules.map((d, id) => compileRule(d, id));
  /** Per line: where each literal last occurs in it (valid when its stamp is the line's). */
  const litAt = new Int32Array(literals.length);
  const litStamp = new Int32Array(literals.length).fill(-1);
  let lineNo = 0;
  const roots = new Map<string, Scopes>();
  const endRes = new Map<string, Re>();

  function caps(c: CapsData | undefined): Array<Cap | undefined> | undefined {
    if (!c) return undefined;
    const out: Array<Cap | undefined> = [];
    for (const [k, v] of Object.entries(c))
      out[Number(k)] = typeof v === "string" ? { name: v, rule: -1 } : { name: v[0], rule: v[1] };
    return out;
  }

  function compileRule(d: RuleData, id: number): Rule {
    const kind = d.m !== undefined ? Kind.Match : d.b !== undefined ? Kind.BeginEnd : Kind.Patterns;
    const c = caps(d.c);
    const bc = caps(d.bc);
    const ec = caps(d.ec);
    const backrefs = d.eb !== undefined;
    return {
      id,
      kind,
      name: d.n ?? "",
      contentName: d.cn ?? "",
      re:
        kind === Kind.Match
          ? new Re(d.m!, d.f ?? "", d.ls === 1, flags(d.c), d.pb, litIds(d.lit), d.sp === 1)
          : kind === Kind.BeginEnd
            ? new Re(d.b!, d.f ?? "", d.ls === 1, flags(d.bc), d.pb, litIds(d.lit), d.sp === 1)
            : undefined,
      end:
        kind === Kind.BeginEnd && !backrefs
          ? new Re(d.e!, d.ef ?? "", false, flags(d.ec))
          : undefined,
      endSrc: backrefs ? d.e! : "",
      endCap: d.eb ?? 0,
      endExtra: d.ef ?? "",
      caps: c,
      beginCaps: bc,
      endCaps: ec,
      patterns: d.p ?? [],
      endLast: d.last === 1,
      capFrames: c?.some((x) => x !== undefined && x.rule >= 0) ?? false,
      ctx: undefined,
    };
  }

  function contextOf(rule: Rule): Context {
    let ctx = rule.ctx;
    if (ctx) return ctx;
    const list: Rule[] = [];
    const seen = new Set<number>();
    const collect = (ids: number[]) => {
      for (const id of ids) {
        const r = rules[id]!;
        if (r.kind === Kind.Patterns) {
          if (seen.has(id)) continue;
          seen.add(id);
          collect(r.patterns);
        } else if (!list.includes(r)) list.push(r);
      }
    };
    collect(rule.patterns);
    return (rule.ctx = { list, buckets: new Array<Rule[] | undefined>(260).fill(undefined) });
  }

  /** The rules that can match at a bucket (`k`: +130 at a line's start). */
  function bucketOf(ctx: Context, k: number): Rule[] {
    const b = k % 130;
    const atStart = k >= 130;
    const out: Rule[] = [];
    for (const r of ctx.list) {
      const re = r.re!;
      if ((re.first === undefined || re.first[b]) && (atStart || !re.lineStart)) out.push(r);
    }
    return (ctx.buckets[k] = out);
  }

  const endFlags = (r: Rule) => (r.endCaps && r.endCaps.length > 1 ? "dmy" : "my");

  /** An end with backreferences, with the begin's captured text in their place. */
  function resolveEnd(rule: Rule, m: RegExpExecArray): Re {
    const src = rule.endSrc.replace(/\\(\d+)/g, (_, n: string) =>
      (m[Number(n)] ?? "").replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"),
    );
    const key = rule.id + "\0" + src;
    let re = endRes.get(key);
    if (!re) {
      const first = rule.endCap > 0 ? (m[rule.endCap] ?? "").slice(0, 1) : "";
      re = new Re(src, first ? first + rule.endExtra : "", false, endFlags(rule));
      endRes.set(key, re);
    }
    return re;
  }

  return (code, out) => {
    let root = roots.get(out.root);
    if (root === undefined) roots.set(out.root, (root = new Scopes(out.root)));
    let stack: Frame = {
      rule: rules[0]!,
      parent: undefined,
      enterPos: -1,
      anchorPos: -1,
      line: -1,
      capturedEOL: false,
      nameScopes: root,
      contentScopes: root,
      end: undefined,
    };
    // the text being scoped: one line (with a line break, as vscode-textmate reads it)
    let line = "";
    /** How much of `line` is the code's (the last line has no line break of its own). */
    let limit = 0;
    let last = 0;
    /** Whether the line has characters past ASCII (its regexes read Unicode's classes then). */
    let unicode = false;
    /** Whether the line has these literals at or after `p` (a capture's text is a prefix of it). */
    const hasText = (lits: number[], p: number): boolean => {
      for (let k = 0; k < lits.length; k++) {
        const id = lits[k]!;
        if (litStamp[id] !== lineNo) {
          litStamp[id] = lineNo;
          litAt[id] = line.lastIndexOf(literals[id]!);
        }
        if (litAt[id]! < p) return false;
      }
      return true;
    };

    const produce = (scopes: Scopes, end: number) => {
      if (end <= last) return;
      if (last < limit) {
        out.raw(line.slice(last, end < limit ? end : limit), scopes.s);
      }
      last = end;
    };

    let start = 0;
    const len = code.length;
    while (start < len) {
      const nl = code.indexOf("\n", start);
      const lineEnd = nl < 0 ? len : nl + 1;
      line = nl < 0 ? code.slice(start) + "\n" : code.slice(start, lineEnd);
      limit = lineEnd - start;
      last = 0;
      lineNo++;
      unicode = NON_ASCII.test(line);
      stack = scanLine(line, 0, stack, stack.capturedEOL ? 0 : -1);
      start = lineEnd;
    }

    /** Scopes `text` from `pos` with this stack (vscode-textmate's _tokenizeString). */
    function scanLine(text: string, pos: number, st: Frame, anchor: number): Frame {
      const n = text.length;
      // what the regexes read: the text, or on a long line a window of it
      let viewEnd = n > LONG_LINE ? Math.min(n, pos + 2 * WINDOW) : n;
      let view = viewEnd === n ? text : text.slice(0, viewEnd);

      for (;;) {
        const ctx = st.rule.ctx ?? contextOf(st.rule);
        const allowG = pos === anchor;
        const end = st.end;
        let m: RegExpExecArray | null = null;
        let rule: Rule | undefined;
        let isEnd = false;
        // the earliest match: the end first at each position, then the patterns in order
        scan: for (let p = pos; p <= n; p++) {
          if (p + WINDOW > viewEnd && viewEnd < n) {
            viewEnd = Math.min(n, p + 2 * WINDOW);
            view = text.slice(0, viewEnd);
          }
          const c = p < n ? text.charCodeAt(p) : -1;
          // (not between a surrogate pair's halves: Oniguruma reads code points)
          if (c >= 0xdc00 && c <= 0xdfff && p > pos && isHighSurrogate(text.charCodeAt(p - 1)))
            continue;
          const b = c < 0 ? EOL : c < 128 ? c : OTHER;
          const g = allowG && p === pos;
          if (end !== undefined && !st.rule.endLast && (end.first === undefined || end.first[b])) {
            const rx = end.get(g, unicode);
            rx.lastIndex = p;
            if ((m = rx.exec(view))) {
              isEnd = true;
              break;
            }
          }
          const k = p === 0 ? b + 130 : b;
          const bucket = ctx.buckets[k] ?? bucketOf(ctx, k);
          let pc = -1;
          // inside a run of spaces, a rule led by `\s*` failed already at the run's previous one
          const inSpaces = p > pos && isSpace(text.charCodeAt(p - 1));
          for (let k = 0; k < bucket.length; k++) {
            const r = bucket[k]!;
            const re = r.re!;
            if (inSpaces && re.spaceLed) continue;
            if (re.prev !== undefined) {
              if (p === 0) continue;
              if (pc < 0) {
                pc = text.charCodeAt(p - 1);
                if (pc >= 128) pc = OTHER;
              }
              if (!re.prev[pc]) continue;
            }
            if (re.lits !== undefined && !hasText(re.lits, p)) continue;
            const rx = re.get(g, unicode);
            rx.lastIndex = p;
            if ((m = rx.exec(view))) {
              rule = r;
              break scan;
            }
          }
          if (end !== undefined && st.rule.endLast && (end.first === undefined || end.first[b])) {
            const rx = end.get(g, unicode);
            rx.lastIndex = p;
            if ((m = rx.exec(view))) {
              isEnd = true;
              break;
            }
          }
        }
        if (m === null) {
          produce(st.contentScopes, n);
          return st;
        }
        const mStart = m.index;
        const mEnd = mStart + m[0].length;
        const advanced = mEnd > pos;
        if (isEnd) {
          const popped = st;
          produce(st.contentScopes, mStart);
          captures(view, st, st.nameScopes, st.rule.endCaps, m);
          produce(st.nameScopes, mEnd);
          st = st.parent!;
          anchor = popped.line === lineNo ? popped.anchorPos : -1;
          if (!advanced && popped.line === lineNo && popped.enterPos === pos) {
            // pushed and popped without advancing: the rest of the line stays in it
            produce(popped.contentScopes, n);
            return popped;
          }
        } else {
          const r = rule!;
          produce(st.contentScopes, mStart);
          const before = st;
          const nameScopes = st.contentScopes.push(r.name);
          if (r.kind === Kind.BeginEnd) {
            const f: Frame = {
              rule: r,
              parent: st,
              enterPos: pos,
              anchorPos: anchor,
              line: lineNo,
              capturedEOL: mEnd === n,
              nameScopes,
              contentScopes: nameScopes,
              end: undefined,
            };
            st = f;
            captures(view, f, nameScopes, r.beginCaps, m);
            produce(nameScopes, mEnd);
            anchor = mEnd;
            f.contentScopes = nameScopes.push(r.contentName);
            f.end = r.endSrc ? resolveEnd(r, m) : r.end;
            if (!advanced && sameRule(before, f)) {
              produce(before.contentScopes, n);
              return before;
            }
          } else {
            // (a capture's own patterns scan in a frame of the match)
            const f: Frame = r.capFrames
              ? {
                  rule: r,
                  parent: st,
                  enterPos: pos,
                  anchorPos: anchor,
                  line: lineNo,
                  capturedEOL: false,
                  nameScopes,
                  contentScopes: nameScopes,
                  end: undefined,
                }
              : st;
            captures(view, f, nameScopes, r.caps, m);
            produce(nameScopes, mEnd);
            if (!advanced) {
              // an empty match: the grammar would loop, so the rest of the line is the context's
              const up = st.parent ?? st;
              produce(up.contentScopes, n);
              return up;
            }
          }
        }
        if (mEnd > pos) pos = mEnd;
      }
    }

    function sameRule(before: Frame, pushed: Frame): boolean {
      for (
        let f: Frame | undefined = before;
        f && f.line === lineNo && f.enterPos === pushed.enterPos;
        f = f.parent
      )
        if (f.rule === pushed.rule) return true;
      return false;
    }

    /** A match's captures: their scopes, nested, or their own patterns (vscode-textmate's handleCaptures). */
    function captures(
      text: string,
      st: Frame,
      base: Scopes,
      caps: Array<Cap | undefined> | undefined,
      m: RegExpExecArray,
    ): void {
      if (caps === undefined) return;
      const ind = m.indices;
      const count = Math.min(caps.length, m.length);
      let local: Array<{ scopes: Scopes; end: number }> | undefined;
      const maxEnd = m.index + m[0].length;
      for (let i = 0; i < count; i++) {
        const cap = caps[i];
        if (cap === undefined) continue;
        let cs: number;
        let ce: number;
        if (i === 0) {
          cs = m.index;
          ce = maxEnd;
        } else {
          const ci = ind![i];
          if (ci === undefined) continue;
          cs = ci[0];
          ce = ci[1];
        }
        if (ce === cs) continue;
        if (cs > maxEnd) break;
        while (local?.length && local[local.length - 1]!.end <= cs) {
          const t = local.pop()!;
          produce(t.scopes, t.end);
        }
        if (local?.length) produce(local[local.length - 1]!.scopes, cs);
        else produce(base, cs);
        if (cap.rule >= 0) {
          const nameScopes = base.push(cap.name);
          const f: Frame = {
            rule: rules[cap.rule]!,
            parent: st,
            enterPos: cs,
            anchorPos: -1,
            line: lineNo,
            capturedEOL: false,
            nameScopes,
            contentScopes: nameScopes,
            end: undefined,
          };
          scanLine(ce === text.length ? text : text.slice(0, ce), cs, f, -1);
          continue;
        }
        if (cap.name) {
          const outer = local?.length ? local[local.length - 1]!.scopes : base;
          (local ??= []).push({ scopes: outer.push(cap.name), end: ce });
        }
      }
      while (local?.length) {
        const t = local.pop()!;
        produce(t.scopes, t.end);
      }
    }
  };
}
