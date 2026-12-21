// Dev-only: compiles a Shiki (TextMate) grammar into src/textmate/<lang>-grammar.ts for the line
// scanner (src/textmate/tm-scanner.ts): its rules with their regexes rewritten from Oniguruma's
// syntax into JavaScript's, and each regex's possible first characters (so the scanner only tries a
// rule where it can match). tsx scripts/textmate/gen-grammar-pygo.ts <shiki id> [<output name>]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { jsSource } from "../../src/textmate/tm-scanner";

const [id, outName = id] = process.argv.slice(2) as [string, string?];
const require = createRequire(import.meta.url);
const shikiDir = process.env.SHIKI_DIR ?? path.dirname(require.resolve("shiki/package.json"));
const langs = createRequire(path.join(shikiDir, "package.json")).resolve("@shikijs/langs/" + id);
const grammar = (await import(pathToFileURL(langs).href)).default[0];
const version = JSON.parse(fs.readFileSync(path.join(shikiDir, "package.json"), "utf8")).version;

// ---- Oniguruma (Ruby syntax) → JavaScript -------------------------------------------------------

/** The scanner's stand-in for `\G` (the scan's start, when the rule allows it). */
const G = "\uE000";

/** Oniguruma's POSIX brackets and properties: the scanner's stand-ins (see CLASSES there). */
const POSIX: Record<string, string> = {
  alnum: "",
  alpha: "",
  upper: "",
  lower: "",
  digit: "",
  word: "",
  space: "",
  punct: "",
  xdigit: "0-9A-Fa-f",
};
const posix = (name: string) => {
  const c = POSIX[name.toLowerCase()];
  if (c === undefined) throw new Error("unsupported class " + name);
  return c;
};

/** Expands Oniguruma's `\g<brackets>` (a recursive group) to a fixed depth (4 brackets deep). */
function unrecurse(re: string): string {
  const rec = "(?<brackets>\\[(?:[^]\\[]|\\g<brackets>)*])";
  if (!re.includes("\\g<")) return re;
  if (!re.includes(rec)) throw new Error("unsupported recursion: " + re);
  let inner = "\\[[^\\]\\[]*\\]";
  for (let d = 0; d < 2; d++) inner = `\\[(?:[^\\]\\[]|${inner})*\\]`;
  return re.replace(rec, `(?<brackets>\\[(?:[^\\]\\[]|${inner})*\\])`);
}

/** Characters escaped as themselves in JS's Unicode mode (the others are written bare). */
const SYNTAX = "^$\\.*+?()[]{}|/";

/** `\d` (`d` not a letter or digit) as JS takes it in both modes. */
function identity(d: string, inClass: boolean): string {
  return SYNTAX.includes(d) || (inClass && d === "-") ? "\\" + d : d;
}

/**
 * An Oniguruma regex as a JS regex source that works with and without the `u` flag (the scanner
 * makes its `\w`, `\b`, `$` and classes Unicode's for lines that aren't ASCII: tm-scanner.ts).
 */
function translate(src: string): string {
  src = unrecurse(src);
  let out = "";
  /** Where the last atom starts in `out` (for repeats of repeats). */
  let atom = -1;
  let quantified = false;
  let i = 0;
  const n = src.length;
  const quant = /^(?:[*+?]|\{\d+(?:,\d*)?\}|\{,\d+\})/;
  while (i < n) {
    const c = src[i]!;
    // quantifiers
    const q = quant.exec(src.slice(i));
    if (q && atom >= 0) {
      if (quantified) {
        if (q[0] === "+" && /^[*+?]$/.test(src[i - 1]!)) {
          // possessive: only on one character's atom (`\s*+`): as many as there are
          const a = out.slice(atom).replace(/[*+?]$/, "");
          if (!/^(?:\\.|\[(?:\\.|[^\]])*\]|[^\\[(])$/.test(a))
            throw new Error("unsupported possessive: " + src);
          out += `(?!${a})`;
          i++;
          quantified = false;
          continue;
        }
        if (q[0] === "?" && /[*+?}]$/.test(out)) {
          // lazy
          out += "?";
          i++;
          continue;
        }
        // a repeat of a repeat (`[^)]+{0,1}`): group the first
        out = out.slice(0, atom) + "(?:" + out.slice(atom) + ")";
      }
      out += q[0];
      i += q[0].length;
      quantified = true;
      continue;
    }
    quantified = false;
    if (c === "\\") {
      const d = src[i + 1]!;
      atom = out.length;
      i += 2;
      if (d === "h") out += "[0-9A-Fa-f]";
      else if (d === "H") out += "[^0-9A-Fa-f]";
      else if (d === "G") out += G;
      else if (d === "p" || d === "P") {
        const m = /^\{(\^?)(\w+)\}/.exec(src.slice(i))!;
        i += m[0].length;
        out += (m[1] || d === "P" ? "[^" : "[") + posix(m[2]!) + "]";
      } else if (d === "a") out += "\\x07";
      else if (d === "e") out += "\\x1b";
      else if (d === "N") out += "[^\\n]";
      else if (d === "O") out += "[\\s\\S]";
      else if (/[1-9]/.test(d)) out += "\\" + d;
      else if (/[a-zA-Z0]/.test(d)) {
        if (!/[dDwWsSbBnrtvfxuc0]/.test(d)) throw new Error(`unsupported \\${d}: ${src}`);
        out += "\\" + d;
      } else out += identity(d, false);
      continue;
    }
    if (c === "[") {
      atom = out.length;
      const [cls, end] = charClass(src, i);
      out += cls;
      i = end;
      continue;
    }
    if (c === "(") {
      // groups: their atom is the whole group (set at `)`)
      const m = /^\((?:\?(?:[:=!>]|<[=!]|<\w+>|\w*-?\w*:?))?/.exec(src.slice(i))!;
      if (m[0] === "(?>") throw new Error("unsupported atomic group: " + src);
      if (/^\(\?[imx-]/.test(m[0])) throw new Error("unsupported flags: " + src);
      groupStarts.push(out.length);
      out += m[0];
      i += m[0].length;
      atom = -1;
      continue;
    }
    if (c === ")") {
      atom = groupStarts.pop()!;
      out += ")";
      i++;
      continue;
    }
    if (c === "^") {
      // the line's start: the only line break is the line's last character, and Oniguruma's `^`
      // doesn't match after a line break at the end
      atom = -1;
      out += LINE_START;
      i++;
      continue;
    }
    if (c === "|" || c === "$") {
      atom = -1;
      out += c;
      i++;
      continue;
    }
    atom = out.length;
    // Oniguruma's `.` is anything but a line break (JS's isn't `\r` either)
    out += c === "." ? "[^\\n]" : c === "]" || c === "{" || c === "}" ? "\\" + c : c;
    i++;
  }
  // (an end's backreferences are the begin's text: here any)
  const plain = out.replaceAll(G, "").replace(/\\[1-9]/g, "x");
  new RegExp(jsSource(plain, false), "dmy");
  new RegExp(jsSource(plain, true), "dmyu");
  return out;
}
const groupStarts: number[] = [];
const LINE_START = "(?<![\\s\\S])";

/** A character class from `[` at `i`: its JS form and where it ends. */
function charClass(src: string, i: number): [string, number] {
  let out = "[";
  i++;
  if (src[i] === "^") {
    out += "^";
    i++;
  }
  if (src[i] === "]") {
    out += "\\]";
    i++;
  }
  for (;;) {
    const c = src[i];
    if (c === undefined) throw new Error("unclosed class: " + src);
    if (c === "]") return [out + "]", i + 1];
    if (c === "\\") {
      const d = src[i + 1]!;
      i += 2;
      if (d === "h") out += "0-9A-Fa-f";
      else if (d === "p") {
        const m = /^\{(\w+)\}/.exec(src.slice(i))!;
        out += posix(m[1]!);
        i += m[0].length;
      } else if (d === "a") out += "\\x07";
      else if (d === "e") out += "\\x1b";
      // (`\W`, `\S`, `\D` stay JS's: `[\s\S]` is still anything)
      else if (/[a-zA-Z0-9]/.test(d)) {
        if (!/[dDwWsSbnrtvfxuc0]/.test(d)) throw new Error(`unsupported \\${d}: ${src}`);
        out += "\\" + d;
      } else out += identity(d, true);
      continue;
    }
    if (c === "[") {
      const m = /^\[:(\^?)(\w+):\]/.exec(src.slice(i));
      if (!m || m[1]) throw new Error("unsupported nested class: " + src);
      out += posix(m[2]!);
      i += m[0].length;
      continue;
    }
    if (c === "&" && src[i + 1] === "&") throw new Error("unsupported class intersection: " + src);
    out += c;
    i++;
  }
}

// ---- first characters ------------------------------------------------------------------------

/** 0–127: those ASCII characters; 128: any other; 129: the end of the text. */
type CharSet = boolean[];
const NONE = (): CharSet => new Array(130).fill(false);
const ALL = (): CharSet => new Array(130).fill(true);
const union = (a: CharSet, b: CharSet) => a.map((x, k) => x || b[k]!);
/** Characters past ASCII to try a class on (letters, marks, numbers, spaces, an emoji, …). */
const SAMPLES = [
  ..."\u00e9\u4e2d\u00b2\u0663\u00a0\u2028\u0301\u203f\u2167\u0085\u00ab\u2014\u00d7\ufeff",
  "\u{1f600}",
];

/**
 * The characters a one-character regex (an escape, a class, a literal) matches, as the scanner
 * reads it on a line that isn't ASCII (Unicode's `\w`, classes; a superset of the ASCII reading).
 */
function charsOf(re: string): CharSet {
  const r = new RegExp("^(?:" + jsSource(re, true) + ")$", "u");
  const set = NONE();
  for (let k = 0; k < 128; k++) set[k] = r.test(String.fromCharCode(k));
  set[128] = SAMPLES.some((s) => r.test(s));
  return set;
}

/** A regex's source, parsed as far as first and last characters go. */
type Node =
  | { t: "alt"; alts: Node[][]; min: number; max: number }
  | { t: "char"; set: CharSet; min: number; max: number }
  /** A lookaround (`=`, `!`, `<=`, `<!`) */
  | { t: "look"; kind: string; alts: Node[][] }
  /** `^`, `\b`, `\B`, `\G`: no character, no constraint here. */
  | { t: "zero" }
  /** `$`: no character; a line break or the end next. */
  | { t: "eol" }
  /** A backreference: anything. */
  | { t: "any"; min: number };

function parse(re: string): Node[][] {
  let i = 0;
  const alts = (): Node[][] => {
    const out: Node[][] = [seq()];
    while (re[i] === "|") {
      i++;
      out.push(seq());
    }
    return out;
  };
  const seq = (): Node[] => {
    const out: Node[] = [];
    while (i < re.length && re[i] !== "|" && re[i] !== ")") out.push(atom());
    return out;
  };
  const atom = (): Node => {
    let node: Node;
    const c = re[i]!;
    if (c === "(") {
      const m = /^\((?:\?(?:[:=!]|<[=!]|<\w+>))?/.exec(re.slice(i))!;
      i += m[0].length;
      const inner = alts();
      i++; // )
      const kind = m[0].slice(2);
      node =
        kind === "=" || kind === "!" || kind === "<=" || kind === "<!"
          ? { t: "look", kind, alts: inner }
          : { t: "alt", alts: inner, min: 1, max: 1 };
    } else if (c === "[") {
      let j = i + 1;
      if (re[j] === "^") j++;
      if (re[j] === "]") j++;
      while (re[j] !== "]") j += re[j] === "\\" ? 2 : 1;
      node = { t: "char", set: charsOf(re.slice(i, j + 1)), min: 1, max: 1 };
      i = j + 1;
    } else if (c === "\\") {
      const d = re[i + 1]!;
      let w = 2;
      if (d === "x") w = 4;
      else if (d === "u") w = 6;
      if (d === "b" || d === "B") node = { t: "zero" };
      else if (/[1-9]/.test(d)) node = { t: "any", min: 0 };
      else node = { t: "char", set: charsOf(re.slice(i, i + w)), min: 1, max: 1 };
      i += w;
    } else if (c === "^" || c === G) {
      node = { t: "zero" };
      i++;
    } else if (c === "$") {
      node = { t: "eol" };
      i++;
    } else {
      node = {
        t: "char",
        set: charsOf(c.replace(/[*+?^${}()|[\]\\/]/g, "\\$&")),
        min: 1,
        max: 1,
      };
      i++;
    }
    const q = /^(?:[*+?]|\{(\d*),?(\d*)\})\??/.exec(re.slice(i));
    if (q) {
      i += q[0].length;
      const min = q[0][0] === "{" ? Number(q[1] || 0) : q[0][0] === "+" ? 1 : 0;
      const max =
        q[0][0] === "{"
          ? q[0].includes(",")
            ? Number(q[2] || Infinity)
            : min
          : q[0][0] === "?"
            ? 1
            : Infinity;
      if ("min" in node) node.min = Math.min(node.min, min);
      if ("max" in node) node.max = max;
    }
    return node;
  };
  const out = alts();
  if (i !== re.length) throw new Error(`parse stopped at ${i}: ${re}`);
  return out;
}

interface Info {
  set: CharSet;
  /** Can match without taking a character. */
  empty: boolean;
}

/** The characters a match can start with (after `$`: a line break or the end). */
function firstOfAlts(alts: Node[][]): Info {
  let set = NONE();
  let empty = false;
  for (const s of alts) {
    const f = firstOfSeq(s);
    set = union(set, f.set);
    empty ||= f.empty;
  }
  return { set, empty };
}
function firstOfSeq(nodes: Node[]): Info {
  let set = NONE();
  for (const n of nodes) {
    if (n.t === "zero" || (n.t === "look" && n.kind !== "=")) continue;
    if (n.t === "eol") {
      const e = NONE();
      e[10] = e[129] = true;
      return { set: union(set, e), empty: false };
    }
    if (n.t === "look") {
      // the character here is one the lookahead allows
      const f = firstOfAlts(n.alts);
      if (f.empty) continue;
      return { set: union(set, f.set), empty: false };
    }
    if (n.t === "any") return { set: ALL(), empty: true };
    const f = n.t === "char" ? { set: n.set, empty: false } : firstOfAlts(n.alts);
    set = union(set, f.set);
    if (!f.empty && n.min > 0) return { set, empty: false };
  }
  return { set, empty: true };
}

/** The characters a match can end with (for a lookbehind: the one before the position). */
function lastOfAlts(alts: Node[][]): Info {
  let set = NONE();
  let empty = false;
  for (const s of alts) {
    const f = lastOfSeq(s);
    set = union(set, f.set);
    empty ||= f.empty;
  }
  return { set, empty };
}
function lastOfSeq(nodes: Node[]): Info {
  let set = NONE();
  for (let k = nodes.length - 1; k >= 0; k--) {
    const n = nodes[k]!;
    if (n.t === "zero" || n.t === "look" || n.t === "eol") continue;
    if (n.t === "any") return { set: ALL(), empty: true };
    const f = n.t === "char" ? { set: n.set, empty: false } : lastOfAlts(n.alts);
    set = union(set, f.set);
    if (!f.empty && n.min > 0) return { set, empty: false };
  }
  return { set, empty: true };
}

/** A set as a string for the scanner: "" for any character (or none needed). */
function setString(set: CharSet): string {
  if (set.every(Boolean)) return "";
  let s = "";
  for (let k = 0; k < 128; k++) if (set[k]) s += String.fromCharCode(k);
  if (set[128]) s += "\u0080";
  if (set[129]) s += "\u0081";
  return s;
}

/** The characters a regex's matches start with: "" for anywhere (also an empty match). */
function firstString(re: string): string {
  const f = firstOfAlts(parse(re));
  return f.empty ? "" : setString(f.set);
}

/** The characters before a regex's match, if it starts with a lookbehind: "" for any. */
function prevString(re: string): string {
  const alts = parse(re);
  if (alts.length !== 1) return "";
  for (const n of alts[0]!) {
    if (n.t === "zero" || (n.t === "look" && (n.kind === "!" || n.kind === "<!"))) continue;
    if (n.t === "look" && n.kind === "<=") {
      const l = lastOfAlts(n.alts);
      if (l.empty) return "";
      l.set[129] = false;
      return setString(l.set);
    }
    return "";
  }
  return "";
}

/** The one ASCII character a set is, or "". */
function single(set: CharSet): string {
  let c = "";
  for (let k = 0; k < 130; k++)
    if (set[k]) {
      if (c || k >= 128) return "";
      c = String.fromCharCode(k);
    }
  return c;
}

/**
 * Text every match has at or after its start (in it or in a lookahead): its literal runs, longest
 * first, so the scanner can skip a rule on a line without them.
 */
function literalsOf(re: string): string[] {
  const runs = new Set<string>();
  const seq = (nodes: Node[]) => {
    let run = "";
    const flush = () => {
      if (run) runs.add(run);
      run = "";
    };
    const walk = (items: Node[]) => {
      for (const n of items) {
        if (n.t === "zero" || n.t === "eol" || (n.t === "look" && n.kind !== "=")) continue;
        if (n.t === "char" && n.min >= 1) {
          const c = single(n.set);
          if (c) {
            run += c;
            if (n.max !== 1) flush();
            continue;
          }
        }
        if (n.t === "alt" && n.alts.length === 1 && n.min === 1 && n.max === 1) {
          walk(n.alts[0]!);
          continue;
        }
        flush();
        if ((n.t === "alt" && n.alts.length === 1 && n.min >= 1) || n.t === "look")
          if (n.alts.length === 1) seq(n.alts[0]!);
      }
    };
    walk(nodes);
    flush();
  };
  const alts = parse(re);
  if (alts.length === 1) seq(alts[0]!);
  // the longest runs say the most; one-character runs only if there is nothing longer
  const all = [...runs].sort((a, b) => b.length - a.length);
  return all.filter((r, k) => k < 2 && (r.length > 1 || all[0]!.length === 1));
}

/**
 * Whether a regex starts with `\s*` or `\s+` (nothing before it): it can't match inside a run of
 * spaces where it failed at the run's previous character.
 */
function spaceLed(re: string): boolean {
  return /^\\s[*+](?![?+])/.test(re) && !re.includes(G);
}

/** Whether a regex can only match at a line's start (`^…`, no alternatives around it). */
function lineStartOnly(re: string): boolean {
  if (!re.startsWith(LINE_START)) return false;
  let depth = 0;
  for (let i = LINE_START.length; i < re.length; i++) {
    const c = re[i];
    if (c === "\\") i++;
    else if (c === "[") {
      i++;
      if (re[i] === "^") i++;
      if (re[i] === "]") i++;
      while (re[i] !== "]") i += re[i] === "\\" ? 2 : 1;
    } else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "|" && depth === 0) return false;
  }
  return true;
}

// ---- rules ----------------------------------------------------------------------------------

type Caps = Record<string, string | [string, number]>;
interface RuleOut {
  /** Patterns (an include-only rule, or a capture's patterns). */
  p?: number[];
  n?: string;
  cn?: string;
  m?: string;
  b?: string;
  e?: string;
  /** First characters of `m` / `b`; of `e`. */
  f?: string;
  ef?: string;
  /** `m` / `b` matches only at a line's start. */
  ls?: 1;
  /** `m` / `b` starts with a lookbehind: the characters it allows before. */
  pb?: string;
  /** Text `m` / `b` needs at or after its start. */
  lit?: string[];
  /** `m` / `b` starts with `\s*` / `\s+`. */
  sp?: 1;
  /** An end with backreferences: the capture it starts with (0: unknown). */
  eb?: number;
  c?: Caps;
  bc?: Caps;
  ec?: Caps;
  last?: 1;
}

const rules: RuleOut[] = [];
const repoIds = new Map<string, number>();
const SELF = 0;
rules.push({ p: [] });

function ruleOf(desc: any): number {
  if (desc.include !== undefined) {
    const inc: string = desc.include;
    if (inc === "$self" || inc === "$base") return SELF;
    if (!inc.startsWith("#")) throw new Error("external include " + inc);
    const key = inc.slice(1);
    let rid = repoIds.get(key);
    if (rid === undefined) {
      const target = grammar.repository[key];
      if (!target) throw new Error("missing " + key);
      rid = rules.length;
      repoIds.set(key, rid);
      rules.push({});
      rules[rid] = build(target);
    }
    return rid;
  }
  const rid = rules.length;
  rules.push({});
  rules[rid] = build(desc);
  return rid;
}

function caps(c: any): Caps | undefined {
  if (!c) return undefined;
  const out: Caps = {};
  for (const [k, v] of Object.entries<any>(c)) {
    if (v.patterns) {
      const rid = rules.length;
      rules.push({});
      rules[rid] = { p: v.patterns.map(ruleOf) };
      out[k] = [v.name ?? "", rid];
    } else if (v.name) out[k] = v.name;
  }
  return Object.keys(out).length ? out : undefined;
}

function build(d: any): RuleOut {
  if (d.match !== undefined) {
    const m = translate(d.match);
    const r: RuleOut = { m, f: firstString(m) };
    if (lineStartOnly(m)) r.ls = 1;
    const pb = prevString(m);
    if (pb) r.pb = pb;
    const lit = literalsOf(m);
    if (lit.length) r.lit = lit;
    if (spaceLed(m)) r.sp = 1;
    if (d.name) r.n = d.name;
    const c = caps(d.captures);
    if (c) r.c = c;
    return r;
  }
  if (d.begin !== undefined) {
    if (d.while !== undefined) throw new Error("while rules are unsupported");
    const b = translate(d.begin);
    const backrefs = /\\\d/.test(d.end);
    const e = translate(d.end);
    const r: RuleOut = { b, e, f: firstString(b), ef: backrefs ? "" : firstString(e) };
    if (backrefs) {
      // `(\2)`, `(\2)|(\n)`, `(\2)|((?<!\\)\n)`: the end starts with that capture's first
      // character (or a line break)
      const s = /^\(\\(\d)\)(\|\((?:\(\?<!\\\\\))?\\n\))?$/.exec(e);
      if (s) {
        r.eb = Number(s[1]);
        r.ef = s[2] ? "\n" : "";
      } else r.eb = 0;
    }
    if (lineStartOnly(b)) r.ls = 1;
    const pb = prevString(b);
    if (pb) r.pb = pb;
    const lit = literalsOf(b);
    if (lit.length) r.lit = lit;
    if (spaceLed(b)) r.sp = 1;
    if (d.name) r.n = d.name;
    if (d.contentName) r.cn = d.contentName;
    const bc = caps(d.beginCaptures ?? d.captures);
    const ec = caps(d.endCaptures ?? d.captures);
    if (bc) r.bc = bc;
    if (ec) r.ec = ec;
    if (d.applyEndPatternLast) r.last = 1;
    r.p = (d.patterns ?? []).map(ruleOf);
    return r;
  }
  const r: RuleOut = { p: (d.patterns ?? []).map(ruleOf) };
  if (d.name) r.n = d.name;
  return r;
}

rules[SELF] = { p: grammar.patterns.map(ruleOf) };

const file = path.join(import.meta.dirname, "../../src/textmate", outName + "-grammar.ts");
// each rule as JSON (parsed once when the module loads), characters past ASCII escaped
const ascii = (t: string) =>
  t.replace(/[^\x20-\x7e]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
const body = rules.map((r) => "  " + ascii(JSON.stringify(JSON.stringify(r)))).join(",\n");
fs.writeFileSync(
  file,
  `// Generated by scripts/textmate/gen-grammar-pygo.ts from Shiki ${version}'s ${id} grammar: do not edit.\n` +
    `import type { GrammarData } from "./tm-scanner";\n\n` +
    `const RULES = [\n${body},\n];\n\n` +
    `export const grammar: GrammarData = {\n  scope: ${JSON.stringify(grammar.scopeName)},\n  rules: RULES.map((r) => JSON.parse(r)),\n};\n`,
);
execFileSync("npx", ["prettier", "--write", file], { stdio: "inherit", timeout: 60_000 });
console.log(`${file}: ${rules.length} rules`);
