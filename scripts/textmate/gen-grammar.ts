// Dev-only: compiles a Shiki (VS Code) TextMate grammar into a rule table for src/textmate/engine.ts:
// every pattern's Oniguruma regex as a JS one (subexpression calls inlined, recursion to a fixed
// depth; POSIX classes, `\h`, `.`, `\b` and `\w` as Oniguruma reads them), each rule's pattern list
// flattened (includes resolved, as vscode-textmate compiles them), and the characters each regex
// can start with (so the engine tries at each position only the patterns that can match there).
// tsx scripts/textmate/gen-grammar.ts <lang> <out.ts> <EXPORT_NAME> [skip-rule …]
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [lang, outFile, exportName, ...skip] = process.argv.slice(2) as [string, string, string];
const require = createRequire(import.meta.url);
const shikiDir = process.env.SHIKI_DIR ?? path.dirname(require.resolve("shiki/package.json"));
const langsEntry = createRequire(path.join(shikiDir, "package.json")).resolve(
  `@shikijs/langs/${lang}`,
);
const langsVersion = JSON.parse(
  fs.readFileSync(path.join(path.dirname(langsEntry), "../package.json"), "utf8"),
).version;
const grammar = (await import(pathToFileURL(langsEntry).href)).default.find(
  (g: any) => g.name === lang,
);

// ------------------------------------------------------------------------------------------------
// Oniguruma regex → AST

type Node =
  | { t: "alt"; alts: Node[][] }
  | { t: "char"; src: string }
  | { t: "group"; kind: string; name?: string; body: Node }
  | { t: "call"; name: string }
  | { t: "assert"; k: string }
  | { t: "rep"; node: Node; min: number; max: number; lazy: boolean; possessive?: boolean }
  | { t: "backref"; n: number };

// Unicode letters and digits beyond ASCII, as cheap code-unit ranges (no \p{…}: much faster in
// V8, to compile and to run): everything from U+00AA but general punctuation (spaces, dashes,
// quotes), the byte order mark and specials (surrogates included: an astral letter's two units are
// both letters). Oniguruma reads `\w`, `[:alpha:]` and `\b` by Unicode's classes; the difference
// is in characters no code has next to its names.
const WIDE = "\\u00aa-\\u1fff\\u2070-\\ufefe\\uff00-\\ufff8";
/** WIDE in the table's sources (the engine puts it back): a character no regex has. */
const WIDE_MARK = "\u0001";
const POSIX: Record<string, string> = {
  alpha: "A-Za-z" + WIDE_MARK,
  alnum: "A-Za-z0-9" + WIDE_MARK,
  word: "A-Za-z0-9_" + WIDE_MARK,
  digit: "0-9",
  upper: "A-Z",
  lower: "a-z",
  space: "\\s",
  xdigit: "0-9A-Fa-f",
};
const WORD = POSIX.word!;
/** Characters to escape (as a u-mode regex would need: the sources stay valid either way). */
const SYNTAX = new Set("^$\\.*+?()[]{}|/".split(""));

function parse(src: string): Node {
  let i = 0;
  function alt(): Node {
    const alts: Node[][] = [[]];
    while (i < src.length && src[i] !== ")") {
      if (src[i] === "|") {
        i++;
        alts.push([]);
        continue;
      }
      let atom = single();
      if (atom === undefined) continue;
      // quantifiers
      for (;;) {
        const c = src[i];
        let min = -1;
        let max = -1;
        if (c === "*") [min, max] = [0, Infinity];
        else if (c === "+") [min, max] = [1, Infinity];
        else if (c === "?") [min, max] = [0, 1];
        else if (c === "{") {
          const m = /^\{(\d*)(?:(,)(\d*))?\}/.exec(src.slice(i));
          if (!m) break;
          min = m[1] ? Number(m[1]) : 0;
          max = m[2] ? (m[3] ? Number(m[3]) : Infinity) : min;
          i += m[0].length - 1;
        } else break;
        i++;
        let lazy = false;
        let possessive = false;
        if (src[i] === "?") {
          lazy = true;
          i++;
        } else if (src[i] === "+") {
          possessive = true;
          i++;
        }
        atom = { t: "rep", node: atom, min, max, lazy, possessive };
      }
      alts[alts.length - 1]!.push(atom);
    }
    return { t: "alt", alts };
  }
  function single(): Node | undefined {
    const c = src[i]!;
    if (c === "(") {
      i++;
      let kind = "cap";
      let name: string | undefined;
      if (src[i] === "?") {
        const m = /^\?(:|=|!|<=|<!|<([A-Za-z_]\w*)>|~|>)/.exec(src.slice(i));
        if (!m) throw new Error("group: " + src.slice(i - 1, i + 10) + " in " + src);
        i += m[0].length;
        kind =
          {
            ":": "nc",
            "=": "la",
            "!": "nla",
            "<=": "lb",
            "<!": "nlb",
            "~": "absent",
            ">": "atomic",
          }[m[1]!] ?? "cap";
        if (m[2]) name = m[2];
      }
      const body = alt();
      if (src[i] !== ")") throw new Error("unclosed group in " + src);
      i++;
      return { t: "group", kind, name, body };
    }
    if (c === "[") return { t: "char", src: charClass() };
    if (c === ".") {
      i++;
      return { t: "char", src: "[^\\n]" };
    }
    if (c === "^" || c === "$") {
      i++;
      return { t: "assert", k: c };
    }
    if (c === "\\") {
      const d = src[i + 1]!;
      i += 2;
      if ("bBGAzZ".includes(d)) return { t: "assert", k: d };
      if (d === "g" || d === "k") {
        const m = /^<([A-Za-z_]\w*)>/.exec(src.slice(i));
        if (!m) throw new Error("\\" + d + " in " + src);
        i += m[0].length;
        if (d === "g") return { t: "call", name: m[1]! };
        throw new Error("named backreference in " + src);
      }
      if (d >= "1" && d <= "9") return { t: "backref", n: Number(d) };
      if (d === "w") return { t: "char", src: `[${WORD}]` };
      if (d === "W") return { t: "char", src: `[^${WORD}]` };
      if (d === "d") return { t: "char", src: "[0-9]" };
      if (d === "D") return { t: "char", src: "[^0-9]" };
      if (d === "h") return { t: "char", src: "[0-9A-Fa-f]" };
      if (d === "H") return { t: "char", src: "[^0-9A-Fa-f]" };
      if (d === "s" || d === "S" || d === "n" || d === "t" || d === "r" || d === "f" || d === "v")
        return { t: "char", src: "\\" + d };
      if (d === "p" || d === "P") {
        const m = /^\{[^}]*\}/.exec(src.slice(i))!;
        i += m[0].length;
        return { t: "char", src: "\\" + d + m[0] };
      }
      if (d === "x") {
        const m = /^(?:\{([0-9A-Fa-f]+)\}|([0-9A-Fa-f]{2}))/.exec(src.slice(i))!;
        i += m[0].length;
        return { t: "char", src: "\\u" + (m[1] ?? m[2])!.padStart(4, "0") };
      }
      if (d === "u") {
        const m = /^[0-9A-Fa-f]{4}/.exec(src.slice(i))!;
        i += 4;
        return { t: "char", src: "\\u" + m[0] };
      }
      return { t: "char", src: SYNTAX.has(d) ? "\\" + d : d === "-" ? "-" : d };
    }
    i++;
    if (c === "*" || c === "+" || c === "?") throw new Error("quantifier at " + i + " in " + src);
    return { t: "char", src: SYNTAX.has(c) ? "\\" + c : c };
  }
  function charClass(): string {
    i++;
    let out = "[";
    if (src[i] === "^") {
      out += "^";
      i++;
    }
    let first = true;
    while (i < src.length && (src[i] !== "]" || first)) {
      first = false;
      const c = src[i]!;
      if (c === "[" && src[i + 1] === ":") {
        const m = /^\[:(\^?)(\w+):\]/.exec(src.slice(i))!;
        if (m[1]) throw new Error("negated POSIX class in " + src);
        out +=
          POSIX[m[2]!] ??
          (() => {
            throw new Error("POSIX " + m[2]);
          })();
        i += m[0].length;
        continue;
      }
      if (c === "[") throw new Error("nested class in " + src);
      if (c === "\\") {
        const d = src[i + 1]!;
        i += 2;
        if (d === "w") out += WORD;
        else if (d === "d") out += "0-9";
        else if (d === "h") out += "0-9A-Fa-f";
        else if ("sStnrfv".includes(d)) out += "\\" + d;
        else if (d === "p" || d === "P") {
          const m = /^\{[^}]*\}/.exec(src.slice(i))!;
          i += m[0].length;
          out += "\\" + d + m[0];
        } else if (d === "x") {
          const m = /^(?:\{([0-9A-Fa-f]+)\}|([0-9A-Fa-f]{2}))/.exec(src.slice(i))!;
          i += m[0].length;
          out += "\\u" + (m[1] ?? m[2])!.padStart(4, "0");
        } else if (d === "W" || d === "D" || d === "H")
          throw new Error("negated escape in a class: " + src);
        else out += "]\\^-[".includes(d) || d === "/" ? "\\" + d : d;
        continue;
      }
      if (c === "&" && src[i + 1] === "&") throw new Error("class intersection in " + src);
      out += c === "]" || c === "[" || c === "/" || (c === "^" && out.length > 1) ? "\\" + c : c;
      i++;
    }
    i++;
    return out + "]";
  }
  const node = alt();
  if (i < src.length) throw new Error("unbalanced ) in " + src);
  return node;
}

// ------------------------------------------------------------------------------------------------
// first and last characters (ASCII bitmap, non-ASCII: none / word chars only / any), nullability

interface Chars {
  ascii: boolean[];
  /** 0 no non-ASCII; 1 only word characters; 2 any. */
  wide: number;
}
const none = (): Chars => ({ ascii: new Array(128).fill(false), wide: 0 });
const union = (a: Chars, b: Chars): Chars => ({
  ascii: a.ascii.map((x, k) => x || b.ascii[k]!),
  wide: Math.max(a.wide, b.wide),
});
const charCache = new Map<string, Chars>();
function charsOf(src: string): Chars {
  let c = charCache.get(src);
  if (c) return c;
  const re = new RegExp("^" + src.replaceAll(WIDE_MARK, WIDE) + "$");
  c = none();
  for (let k = 0; k < 128; k++) c.ascii[k] = re.test(String.fromCharCode(k));
  const wordy = ["é", "ж", "中", "٣", "́"].some((s) => re.test(s));
  const other = [" ", " ", "—", "·", "​", "«", "€"].some((s) => re.test(s));
  c.wide = other || /\\P|\^/.test(src.slice(0, 2)) ? 2 : wordy ? 1 : 0;
  charCache.set(src, c);
  return c;
}

interface Info {
  first: Chars;
  last: Chars;
  nullable: boolean;
}
const ANY: Chars = { ascii: new Array(128).fill(true), wide: 2 };

/** First/last chars and nullability of a node; calls resolve through `defs` (`depth` guards recursion). */
/** Computing first characters away from a line's start: `^` can't match there. */
let MIDLINE = false;

/** Computing first characters past spaces: a character that can be a space may be skipped. */
let SKIPWS = false;
const WS = [9, 10, 11, 12, 13, 32];
const wsOnly = (c: Chars) =>
  c.ascii.every((x, k) => !x || WS.includes(k)) && c.ascii.some((x) => x);
const hasWs = (c: Chars) => WS.some((k) => c.ascii[k]);

function info(n: Node, defs: Map<string, Node>, depth = 0): Info {
  switch (n.t) {
    case "char": {
      const c = charsOf(n.src);
      if (SKIPWS && hasWs(c)) {
        const rest: Chars = { ascii: c.ascii.map((x, k) => x && !WS.includes(k)), wide: c.wide };
        return { first: wsOnly(c) ? none() : rest, last: c, nullable: true };
      }
      return { first: c, last: c, nullable: false };
    }
    case "assert":
      if (n.k === "^" && MIDLINE) return { first: none(), last: none(), nullable: false };
      if (n.k === "$") {
        const nl = none();
        nl.ascii[10] = true;
        return { first: nl, last: nl, nullable: true };
      }
      return { first: none(), last: none(), nullable: true };
    case "backref":
      return { first: ANY, last: ANY, nullable: true };
    case "call": {
      if (depth > 3) return { first: ANY, last: ANY, nullable: true };
      return info(defs.get(n.name)!, defs, depth + 1);
    }
    case "rep": {
      const x = info(n.node, defs, depth);
      return { first: x.first, last: x.last, nullable: x.nullable || n.min === 0 };
    }
    case "group": {
      if (n.kind === "nla" || n.kind === "lb" || n.kind === "nlb")
        return { first: none(), last: none(), nullable: true };
      if (n.kind === "absent") return { first: ANY, last: ANY, nullable: true };
      const x = info(n.body, defs, depth);
      if (n.kind === "la")
        return { first: x.first, last: none(), nullable: true, ...{ la: !x.nullable } } as Info;
      return x;
    }
    case "alt": {
      let first = none();
      let last = none();
      let nullable = false;
      for (const seq of n.alts) {
        const x = seqInfo(seq, defs, depth);
        first = union(first, x.first);
        last = union(last, x.last);
        nullable ||= x.nullable;
      }
      return { first, last, nullable };
    }
  }
}

function seqInfo(seq: Node[], defs: Map<string, Node>, depth: number): Info {
  let first = none();
  let nullable = true;
  for (const n of seq) {
    const x = info(n, defs, depth) as Info & { la?: boolean };
    if (x.la) {
      // a lookahead: the next character is one its body starts with
      first = union(first, x.first);
      nullable = false;
      break;
    }
    first = union(first, x.first);
    if (!x.nullable) {
      nullable = false;
      break;
    }
  }
  let last = none();
  for (let k = seq.length - 1; k >= 0; k--) {
    const x = info(seq[k]!, defs, depth);
    last = union(last, x.last);
    if (!x.nullable) break;
  }
  return { first, last, nullable };
}

/**
 * For matches that start with a space: the characters that can come first after the spaces
 * (`reach`: such matches exist; `allWs`: one may be all spaces). The engine tries a regex at a
 * space only if the next character that isn't one is among them.
 */
interface WsInfo {
  reach: boolean;
  next: Chars;
  allWs: boolean;
}
function wsInfo(n: Node, defs: Map<string, Node>, depth = 0): WsInfo {
  const no: WsInfo = { reach: false, next: none(), allWs: false };
  switch (n.t) {
    case "char": {
      const c = charsOf(n.src);
      if (!hasWs(c)) return no;
      return { reach: true, next: wsOnly(c) ? none() : ANY, allWs: true };
    }
    case "assert":
    case "backref":
      return no;
    case "call":
      if (depth > 3) return { reach: true, next: ANY, allWs: true };
      return wsInfo(defs.get(n.name)!, defs, depth + 1);
    case "rep": {
      const x = wsInfo(n.node, defs, depth);
      if (!x.reach) return no;
      return {
        reach: true,
        next: x.allWs ? union(x.next, skipWs([n.node], defs)) : x.next,
        allWs: x.allWs,
      };
    }
    case "group":
      if (n.kind === "cap" || n.kind === "nc" || n.kind === "atomic")
        return wsInfo(n.body, defs, depth);
      // a lookahead reads from the space without consuming it: anything may come after
      if (n.kind === "absent" || n.kind === "la") return { reach: true, next: ANY, allWs: true };
      return no;
    case "alt": {
      const out: WsInfo = { reach: false, next: none(), allWs: false };
      for (const seq of n.alts) {
        const x = wsSeq(seq, defs, depth);
        out.reach ||= x.reach;
        out.next = union(out.next, x.next);
        out.allWs ||= x.allWs;
      }
      return out;
    }
  }
}
function wsSeq(seq: Node[], defs: Map<string, Node>, depth: number): WsInfo {
  const out: WsInfo = { reach: false, next: none(), allWs: false };
  for (let k = 0; k < seq.length; k++) {
    const x = wsInfo(seq[k]!, defs, depth);
    if (x.reach) {
      out.reach = true;
      out.next = union(out.next, x.next);
      if (x.allWs) {
        const rest = seq.slice(k + 1);
        out.next = union(out.next, skipWs(rest, defs));
        if (skipWsNullable(rest, defs)) out.allWs = true;
      }
    }
    if (!info(seq[k]!, defs, depth).nullable) break;
  }
  return out;
}
function skipWs(seq: Node[], defs: Map<string, Node>): Chars {
  SKIPWS = true;
  const x = seqInfo(seq, defs, 0);
  SKIPWS = false;
  return x.first;
}
function skipWsNullable(seq: Node[], defs: Map<string, Node>): boolean {
  SKIPWS = true;
  const x = seqInfo(seq, defs, 0);
  SKIPWS = false;
  return x.nullable;
}

/** Characters every match has (consumed, or ahead in a lookahead): the engine checks the line has them. */
function must(n: Node, defs: Map<string, Node>, depth = 0): Set<string> {
  switch (n.t) {
    case "char": {
      const c = charsOf(n.src);
      const on = c.ascii.flatMap((x, k) => (x ? [k] : []));
      return on.length === 1 && c.wide === 0 ? new Set([String.fromCharCode(on[0]!)]) : new Set();
    }
    case "assert":
    case "backref":
      return new Set();
    case "call":
      return depth > 3 ? new Set() : must(defs.get(n.name)!, defs, depth + 1);
    case "rep":
      return n.min > 0 ? must(n.node, defs, depth) : new Set();
    case "group":
      return n.kind === "cap" || n.kind === "nc" || n.kind === "atomic" || n.kind === "la"
        ? must(n.body, defs, depth)
        : new Set();
    case "alt": {
      let out: Set<string> | undefined;
      for (const seq of n.alts) {
        const x = new Set<string>();
        for (const item of seq) for (const c of must(item, defs, depth)) x.add(c);
        out = out ? new Set([...out].filter((c) => x.has(c))) : x;
      }
      return out ?? new Set();
    }
  }
}

// ------------------------------------------------------------------------------------------------
// AST → JS regex source

/** How deep recursive subexpression calls (`\g<type_args>` in itself) are inlined. */
const DEPTH = 3;
const isWordChars = (c: Chars) => {
  let any = false;
  for (let k = 0; k < 128; k++)
    if (c.ascii[k]) {
      if (!/\w/.test(String.fromCharCode(k))) return false;
      any = true;
    }
  return (any || c.wide === 1) && c.wide <= 1;
};
const isNonWordChars = (c: Chars) => {
  for (let k = 0; k < 128; k++) if (c.ascii[k] && /\w/.test(String.fromCharCode(k))) return false;
  return c.wide === 0;
};

interface Out {
  usesG: boolean;
  usesA: boolean;
  groups: number;
}

function toJs(root: Node, out: Out): string {
  const defs = new Map<string, Node>();
  (function collect(n: Node) {
    if (n.t === "group") {
      if (n.name) defs.set(n.name, n.body);
      collect(n.body);
    } else if (n.t === "alt") n.alts.forEach((s) => s.forEach(collect));
    else if (n.t === "rep") collect(n.node);
  })(root);

  function ser(n: Node, copy: boolean, stack: string[]): string {
    switch (n.t) {
      case "char":
        return n.src;
      case "backref":
        return "\\" + n.n;
      case "call": {
        if (stack.filter((s) => s === n.name).length >= DEPTH) return "(?:(?!))";
        return "(?:" + ser(defs.get(n.name)!, true, [...stack, n.name]) + ")";
      }
      case "rep": {
        const q =
          n.min === 0 && n.max === Infinity
            ? "*"
            : n.min === 1 && n.max === Infinity
              ? "+"
              : n.min === 0 && n.max === 1
                ? "?"
                : n.max === Infinity
                  ? `{${n.min},}`
                  : n.min === n.max
                    ? `{${n.min}}`
                    : `{${n.min},${n.max}}`;
        const inner = ser(n.node, copy, stack);
        if (n.possessive) {
          // a possessive repeat of one character class: as many as there are (none may follow)
          if (n.node.t !== "char" || n.max !== Infinity) throw new Error("possessive " + inner);
          return inner + q + "(?!" + inner + ")";
        }
        const atomic =
          n.node.t === "char" ||
          n.node.t === "call" ||
          (n.node.t === "group" && !["la", "nla", "lb", "nlb", "absent"].includes(n.node.kind));
        return (atomic ? inner : "(?:" + inner + ")") + q + (n.lazy ? "?" : "");
      }
      case "group": {
        const body = ser(n.body, copy, stack);
        switch (n.kind) {
          case "cap":
            if (copy) return "(?:" + body + ")";
            out.groups++;
            return "(" + body + ")";
          case "nc":
          case "atomic":
            return "(?:" + body + ")";
          case "la":
            return "(?=" + body + ")";
          case "nla":
            return "(?!" + body + ")";
          case "lb":
            return "(?<=" + body + ")";
          case "nlb":
            return "(?<!" + body + ")";
          case "absent":
            return "(?:(?!" + body + ")[\\s\\S])*";
        }
        throw new Error(n.kind);
      }
      case "assert":
        throw new Error("assert outside a sequence");
      case "alt":
        return n.alts.map((seq) => serSeq(seq, copy, stack)).join("|");
    }
  }
  function serSeq(seq: Node[], copy: boolean, stack: string[]): string {
    let s = "";
    for (let k = 0; k < seq.length; k++) {
      const n = seq[k]!;
      if (n.t !== "assert") {
        s += ser(n, copy, stack);
        continue;
      }
      switch (n.k) {
        case "^":
          // Oniguruma's: the string's start, or after a line break that isn't the string's end
          s += "(?:(?<![\\s\\S])|(?<=\\n)(?=[\\s\\S]))";
          break;
        case "$":
          s += "$";
          break;
        case "G":
          out.usesG = true;
          s += "\\G";
          break;
        case "A":
          out.usesA = true;
          s += "\\A";
          break;
        case "z":
          s += "(?![\\s\\S])";
          break;
        case "Z":
          s += "(?=\\n?(?![\\s\\S]))";
          break;
        case "b":
        case "B": {
          // Oniguruma's `\b` is Unicode's: by what comes after (or before), the side that decides
          const after = seqInfo(seq.slice(k + 1), defs, 0);
          const before = seqInfo(seq.slice(0, k), defs, 0);
          const W = `[${WORD}]`;
          let b: string;
          if (!after.nullable && isWordChars(after.first)) b = `(?<!${W})`;
          else if (!after.nullable && isNonWordChars(after.first)) b = `(?<=${W})`;
          else if (!before.nullable && isWordChars(before.last)) b = `(?!${W})`;
          else if (!before.nullable && isNonWordChars(before.last)) b = `(?=${W})`;
          else b = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;
          if (n.k === "B") b = `(?!${b})`;
          s += b;
          break;
        }
      }
    }
    return s;
  }
  return ser(root, false, []);
}

/** A regex's JS source, its flags' needs, and the characters a match can start with. */
function compile(src: string) {
  const ast = parse(src);
  const out: Out = { usesG: false, usesA: false, groups: 0 };
  const js = toJs(ast, out);
  // check it compiles (and keeps Oniguruma's group numbers)
  const test = js.replace(/\\G/g, "").replace(/\\A/g, "").replaceAll(WIDE_MARK, WIDE);
  new RegExp(test, "dmy");
  const defs = new Map<string, Node>();
  (function collect(n: Node) {
    if (n.t === "group") {
      if (n.name) defs.set(n.name, n.body);
      collect(n.body);
    } else if (n.t === "alt") n.alts.forEach((s) => s.forEach(collect));
    else if (n.t === "rep") collect(n.node);
  })(ast);
  MIDLINE = true;
  const x = info(ast, defs);
  MIDLINE = false;
  const ws = wsInfo(ast, defs);
  const req = [...must(ast, defs)]
    .filter((c) => c.charCodeAt(0) < 128 && c !== "\n")
    .sort()
    .join("");
  // a regex with `^` may match more at a line's start: the engine tries it there whatever comes
  const bol = /(^|[^\\])\(\?:\(\?<!\[\\s\\S\]\)\|/.test(js);
  return {
    js,
    usesG: out.usesG,
    usesA: out.usesA,
    first: x.nullable ? undefined : x.first,
    bol,
    // past spaces (only when every match starting with one goes on to a non-space)
    ws: x.nullable || ws.allWs ? undefined : ws.next,
    req,
  };
}

/** A first-character set as the engine reads it: 4 × 32 ASCII bits, then 0/1/2 for non-ASCII; "" for any. */
function encodeFirst(c: Chars | undefined, bol = false): string {
  if (!c) return "";
  const words = [0, 0, 0, 0];
  for (let k = 0; k < 128; k++) if (c.ascii[k]) words[k >> 5]! |= 1 << (k & 31);
  return (
    words.map((w) => (w >>> 0).toString(36)).join(",") + "," + (c.wide ? 1 : 0) + (bol ? ",^" : "")
  );
}

// ------------------------------------------------------------------------------------------------
// rules

interface RuleOut {
  /** 0 match, 1 begin/end, 2 begin/while. */
  k: number;
  re: string;
  f: string;
  wf: string;
  ewf?: string;
  name?: string;
  content?: string;
  caps?: Array<[number, string, number]>;
  end?: string;
  ef?: string;
  endCaps?: Array<[number, string, number]>;
  pats?: number;
}

const repo: Record<string, any> = grammar.repository;
const rules: RuleOut[] = [];
const ruleIds = new Map<object, number>();
const lists: number[][] = [];
const listIds = new Map<string, number>();
const skipped = new Set(skip.map((s) => repo[s]));

function resolve(p: any): any {
  if (!p.include) return p;
  const inc: string = p.include;
  if (inc === "$self" || inc === "$base") return { patterns: grammar.patterns };
  if (inc.startsWith("#")) {
    const r = repo[inc.slice(1)];
    if (!r) throw new Error("no rule " + inc);
    return r;
  }
  throw new Error("external include " + inc);
}

/** A pattern list, flattened as vscode-textmate compiles it: the match / begin rules, in order. */
function flatten(patterns: any[], seen = new Set<any>()): number[] {
  const out: number[] = [];
  for (const raw of patterns) {
    const p = resolve(raw);
    if (skipped.has(p)) continue;
    if (p.match !== undefined || p.begin !== undefined) out.push(ruleId(p));
    else if (p.patterns) {
      if (seen.has(p)) continue;
      seen.add(p);
      out.push(...flatten(p.patterns, seen));
      seen.delete(p);
    }
  }
  return out;
}

function listId(patterns: any[]): number {
  const ids = flatten(patterns);
  const key = ids.join(",");
  let id = listIds.get(key);
  if (id === undefined) {
    id = lists.length;
    lists.push(ids);
    listIds.set(key, id);
  }
  return id;
}

function captures(c: any): Array<[number, string, number]> | undefined {
  if (!c) return undefined;
  const out: Array<[number, string, number]> = [];
  for (const [k, v] of Object.entries<any>(c)) {
    const pats = v.patterns ? listId(v.patterns) : -1;
    if (!v.name && pats < 0) continue;
    out.push([Number(k), v.name ?? "", pats]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

function ruleId(p: any): number {
  let id = ruleIds.get(p);
  if (id !== undefined) return id;
  id = rules.length;
  ruleIds.set(p, id);
  const r: RuleOut = { k: 0, re: "", f: "", wf: "" };
  rules.push(r);
  const head = compile(p.match ?? p.begin);
  r.re = head.js;
  r.f = encodeFirst(head.first, head.bol);
  r.wf = encodeFirst(head.ws) + (head.req ? ";" + head.req : "");
  if (p.name) r.name = p.name;
  if (p.match !== undefined) {
    r.caps = captures(p.captures);
    return id;
  }
  r.k = p.while !== undefined ? 2 : 1;
  if (p.contentName) r.content = p.contentName;
  r.caps = captures(p.beginCaptures ?? p.captures);
  const tail = compile(p.while ?? p.end);
  r.end = tail.js;
  r.ef = encodeFirst(tail.first, tail.bol);
  r.ewf = encodeFirst(tail.ws) + (tail.req ? ";" + tail.req : "");
  r.endCaps = captures((p.while !== undefined ? p.whileCaptures : p.endCaptures) ?? p.captures);
  r.pats = listId(p.patterns ?? []);
  return id;
}

const root = listId(grammar.patterns);

// ------------------------------------------------------------------------------------------------
// output: the regex sources, the rules (by index), the pattern lists

const json = (x: unknown) => JSON.stringify(x);
let ts = `// Generated by scripts/textmate/gen-grammar.ts from Shiki's ${lang} grammar (@shikijs/langs ${langsVersion}): do not edit.
// ${grammar.scopeName}: ${rules.length} rules, ${lists.length} pattern lists. The grammar is MIT-licensed (its repository's
// LICENSE; see LICENSE-THIRD-PARTY.md).
import type { GrammarTable } from "./engine";

export const ${exportName}: GrammarTable = {
  scope: ${json(grammar.scopeName)},
  wide: ${json(WIDE)},
  root: ${root},
  lists: ${json(lists)},
  rules: [\n`;
for (const r of rules) {
  const cap = (c?: Array<[number, string, number]>) => (c && c.length ? json(c) : "0");
  ts += `    [${r.k}, ${json(r.re)}, ${json(r.f)}, ${json(r.wf)}, ${json(r.name ?? "")}, ${cap(r.caps)}`;
  if (r.k) {
    ts += `, ${json(r.end)}, ${json(r.ef)}, ${json(r.ewf)}, ${cap(r.endCaps)}, ${r.pats}, ${json(r.content ?? "")}`;
  }
  ts += "],\n";
}
ts += "  ],\n};\n";
fs.writeFileSync(outFile, ts);
console.log(`${rules.length} rules, ${lists.length} lists → ${outFile} (${ts.length} chars)`);
