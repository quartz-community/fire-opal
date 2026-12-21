// Kotlin's TextMate scopes, as VS Code's (and Shiki's) Kotlin grammar gives them. That grammar is
// flat: a list of regexes tried at each position of a line (keywords, `name(` calls, `: Type`
// annotations, declarations' names), and begin/end rules only for comments, strings, `${…}`
// templates, imports and annotation sites, with no brackets tracked. So this scoper follows the
// grammar itself over the code's text (it needs no Opal tokens), line by line, with the stack of
// open begin/end rules: at each position the first rule that matches there, as vscode-textmate
// picks the earliest match.
// Every rule looks at a bounded stretch of its line; the `<…>` groups' scans are memoized per
// line, so each character is scanned a bounded number of times: linear.
import type { Emitter } from "./emit";

/** `\s`: WhiteSpace and LineTerminator as ECMAScript defines them. */
function isSpace(c: number): boolean {
  if (c <= 0x20) return c === 0x20 || (c >= 0x09 && c <= 0x0d);
  if (c < 0xa0) return false;
  return (
    c === 0xa0 ||
    c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) ||
    c === 0x2028 ||
    c === 0x2029 ||
    c === 0x202f ||
    c === 0x205f ||
    c === 0x3000 ||
    c === 0xfeff
  );
}

const KEYWORDS = new Map<string, string>();
for (const [words, scope] of [
  [
    "abstract final enum open annotation sealed data override lateinit private protected public internal inner companion noinline crossinline vararg reified tailrec operator infix inline external const suspend value",
    "storage.modifier.other.kotlin",
  ],
  ["where by get set", "storage.modifier.other.kotlin"],
  ["init catch finally field", "keyword.soft.kotlin"],
  ["as typeof is in", "keyword.hard.kotlin"],
  ["if else while do when try throw break continue return for", "keyword.control.kotlin"],
] as const)
  for (const w of words.split(" ")) if (!KEYWORDS.has(w)) KEYWORDS.set(w, scope);

const TYPE = "entity.name.type.kotlin";
const STRING = "string.quoted.double.kotlin";
const ANNOTATION = "entity.name.type.annotation.kotlin";

const UNICODE_WORD = /[\p{L}\p{N}\p{Mn}\p{Mc}\p{Pc}]/u;
/** Oniguruma's `\w` (Unicode-aware), by UTF-16 code unit; -1 (outside the line) is not. */
function isW(c: number): boolean {
  if (c < 0x80)
    return (
      (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f
    );
  if (c >= 0xd800 && c <= 0xdfff) return false;
  return UNICODE_WORD.test(String.fromCharCode(c));
}
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isHex = (c: number) =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

const enum R {
  Import,
  Package,
  Block,
  Doc,
  Str,
  Multi,
  Template,
  Char,
  Site,
  SiteList,
}

interface Frame {
  r: R;
  /** The rule's name scopes (for its begin and end), after the root. */
  outer: string;
  /** Its content's scopes. */
  inner: string;
}

const cat = (a: string, b: string) => (a ? (b ? a + " " + b : a) : b);

/** Kotlin's scopes for a text (the grammar needs nothing but the text). */
export function kotlinScopes(text: string, out: Emitter): void {
  const frames: Frame[] = [];
  /** The current line, with the `\n` vscode-textmate adds to each, and its real length. */
  let L = "";
  let real = 0;
  let n = 0;
  /** `<…>` groups' ends by start (-1: no group), for this line. */
  const angle = new Map<number, number>();
  const paren = new Map<number, number>();

  /** The line's last `}` (-2: not looked for yet): a `{@link …}` ends at it. */
  let braceAt = -2;
  const lastBrace = () => (braceAt === -2 ? (braceAt = L.lastIndexOf("}")) : braceAt);
  const code = (i: number) => (i >= 0 && i < n ? L.charCodeAt(i) : -1);
  const put = (a: number, b: number, scopes: string) => {
    if (b > real) b = real;
    if (b > a) out.emit(L.slice(a, b), scopes);
  };
  const base = () => (frames.length ? frames[frames.length - 1]!.inner : "");
  const push = (r: R, outer: string, inner: string) => frames.push({ r, outer, inner });
  const wordEnd = (i: number) => {
    while (i < n && isW(L.charCodeAt(i))) i++;
    return i;
  };
  const skipSpace = (i: number) => {
    while (i < n && isSpace(L.charCodeAt(i))) i++;
    return i;
  };
  /** A name: `\b\w+\b` or `` `[^`]+` ``, from `i`: its end, or -1. */
  const name = (i: number): number => {
    const c = code(i);
    if (c === 0x60) {
      const e = L.indexOf("`", i + 1);
      return e > i + 1 ? e + 1 : -1;
    }
    if (!isW(c) || isW(code(i - 1))) return -1;
    return wordEnd(i);
  };

  /**
   * A balanced group from `i` (at an opening bracket): its end, or -1. `<([^<>]|\g<GROUP>)+>`
   * (`types` false) or `[(<]([^"'()<>]|\g<GROUP>)+[)>]` (true). One scan finds every group in it.
   */
  const group = (i: number, types: boolean): number => {
    const memo = types ? paren : angle;
    const known = memo.get(i);
    if (known !== undefined) return known;
    const open: number[] = [];
    const full: boolean[] = [];
    let q = i;
    for (; q < n; q++) {
      const c = L.charCodeAt(q);
      if (c === 0x3c || (types && c === 0x28)) {
        if (full.length) full[full.length - 1] = true;
        open.push(q);
        full.push(false);
      } else if (c === 0x3e || (types && c === 0x29)) {
        const at = open.pop()!;
        if (!full.pop()) {
          memo.set(at, -1);
          break;
        }
        memo.set(at, q + 1);
        if (!open.length) return q + 1;
        full[full.length - 1] = true;
      } else if (types && (c === 0x22 || c === 0x27)) break;
      else full[full.length - 1] = true;
    }
    for (const o of open) memo.set(o, -1);
    return memo.get(i)!;
  };
  const angleGroup = (i: number) => group(i, false);
  const typeGroup = (i: number) => group(i, true);

  /** The `type-parameter` patterns over [a, b): every word is a type. */
  const types = (a: number, b: number, scopes: string) => {
    let q = a;
    let plain = a;
    while (q < b) {
      if (isW(L.charCodeAt(q))) {
        const e = Math.min(wordEnd(q), b);
        put(plain, q, scopes);
        put(q, e, cat(scopes, TYPE));
        q = plain = e;
      } else q++;
    }
    put(plain, b, scopes);
  };

  /** A generic call or declaration's optional `<…>` after `i` (spaces first): its end. */
  const optionalGroup = (i: number, scopes: string): number => {
    const r = skipSpace(i);
    put(i, r, scopes);
    if (code(r) === 0x3c) {
      const g = angleGroup(r);
      if (g > 0) {
        types(r, g, scopes);
        return g;
      }
    }
    return r;
  };

  /** `\??\.?(name)\s*(<…>)?\s*(?=[({])` from `p`: its end, or -1. */
  const call = (p: number, b: string): number => {
    let q = p;
    if (code(q) === 0x3f) q++;
    if (code(q) === 0x2e) q++;
    const e = name(q);
    if (e < 0) return -1;
    let r = skipSpace(e);
    let g = -1;
    if (code(r) === 0x3c) {
      g = angleGroup(r);
      if (g > 0) {
        const r2 = skipSpace(g);
        const c = code(r2);
        if (c === 0x28 || c === 0x7b) {
          put(p, q, b);
          put(q, e, cat(b, "entity.name.function.call.kotlin"));
          put(e, r, b);
          types(r, g, b);
          put(g, r2, b);
          return r2;
        }
      }
    }
    const c = code(r);
    if (c !== 0x28 && c !== 0x7b) return -1;
    put(p, q, b);
    put(q, e, cat(b, "entity.name.function.call.kotlin"));
    put(e, r, b);
    return r;
  };

  /** `\??::(name)`. */
  const reference = (p: number, b: string): number => {
    let q = p;
    if (code(q) === 0x3f) q++;
    if (code(q) !== 0x3a || code(q + 1) !== 0x3a) return -1;
    const e = name(q + 2);
    if (e < 0) return -1;
    put(p, q + 2, b);
    put(q + 2, e, cat(b, "entity.name.function.reference.kotlin"));
    return e;
  };

  /** `0[Xx]\h[_\h]*[Uu]?` and `0[Bb][01][01_]*` (no `\b` before: they match inside names too). */
  const hexOrBinary = (p: number, b: string): number => {
    const x = code(p + 1);
    if (x === 0x78 || x === 0x58) {
      if (!isHex(code(p + 2))) return -1;
      let q = p + 3;
      while (q < n && (isHex(L.charCodeAt(q)) || L.charCodeAt(q) === 0x5f)) q++;
      if (code(q) === 0x55 || code(q) === 0x75) q++;
      put(p, q, cat(b, "constant.numeric.hex.kotlin"));
      return q;
    }
    if (x === 0x62 || x === 0x42) {
      const c = code(p + 2);
      if (c !== 0x30 && c !== 0x31) return -1;
      let q = p + 3;
      for (let d = code(q); d === 0x30 || d === 0x31 || d === 0x5f; d = code(++q));
      put(p, q, cat(b, "constant.numeric.binary.kotlin"));
      return q;
    }
    return -1;
  };

  /** `\b\d[_\d]*(\.[_\d]+)?(([Ee])\d+)?([Uu])?([FLf])?\b`, with the regex's backtracking. */
  const decimal = (p: number, b: string): number => {
    let q = p + 1;
    while (q < n && (isDigit(L.charCodeAt(q)) || L.charCodeAt(q) === 0x5f)) q++;
    const fracs = [q];
    if (code(q) === 0x2e && (isDigit(code(q + 1)) || code(q + 1) === 0x5f)) {
      let f = q + 2;
      while (f < n && (isDigit(L.charCodeAt(f)) || L.charCodeAt(f) === 0x5f)) f++;
      fracs.unshift(f);
    }
    for (const f of fracs) {
      const exps = [f];
      const e = code(f);
      if ((e === 0x45 || e === 0x65) && isDigit(code(f + 1))) {
        let x = f + 2;
        while (isDigit(code(x))) x++;
        exps.unshift(x);
      }
      for (const x of exps) {
        const us = code(x) === 0x55 || code(x) === 0x75 ? [x + 1, x] : [x];
        for (const u of us) {
          const fl = code(u);
          const fs = fl === 0x46 || fl === 0x4c || fl === 0x66 ? [u + 1, u] : [u];
          for (const end of fs)
            if (isW(code(end - 1)) !== isW(code(end))) {
              put(p, end, cat(b, "constant.numeric.decimal.kotlin"));
              return end;
            }
        }
      }
    }
    return -1;
  };

  /** `\b[.\w]+\b` from `p` (the annotation sites' names): its end, or -1. */
  const dottedName = (p: number): number => {
    const c = code(p);
    if (!(isW(c) || c === 0x2e) || isW(code(p - 1)) === isW(c)) return -1;
    let e = p;
    while (e < n && (isW(L.charCodeAt(e)) || L.charCodeAt(e) === 0x2e)) e++;
    for (; e > p; e--) if (isW(code(e - 1)) !== isW(code(e))) return e;
    return -1;
  };

  /** Comments (line, block, KDoc), from `p` at `/`. */
  const comment = (p: number, b: string): number => {
    const c = code(p + 1);
    if (c === 0x2f) {
      put(p, n - 1, cat(b, "comment.line.double-slash.kotlin"));
      return n - 1;
    }
    if (c !== 0x2a) return -1;
    if (code(p + 2) === 0x2a) {
      const s = cat(b, "comment.block.javadoc.kotlin");
      push(R.Doc, s, s);
      put(p, p + 3, s);
      return p + 3;
    }
    const s = cat(b, "comment.block.kotlin");
    push(R.Block, s, s);
    put(p, p + 2, s);
    return p + 2;
  };

  /** The `code` patterns at `p`: the end of what matched (and was emitted), or -1. */
  const codeAt = (p: number, top: boolean): number => {
    const b = base();
    const c = L.charCodeAt(p);
    if (isW(c)) {
      if (isW(code(p - 1))) return c === 0x30 ? hexOrBinary(p, b) : -1;
      const e = wordEnd(p);
      // the longest word a rule names is 11 characters long (`crossinline`)
      const word = e - p <= 11 ? L.slice(p, e) : "";
      if (top && (word === "import" || word === "package")) {
        const imp = word === "import";
        const outer = imp ? "meta.import.kotlin" : "meta.package.kotlin";
        const q = skipSpace(e);
        put(p, e, outer + (imp ? " keyword.soft.kotlin" : " keyword.hard.package.kotlin"));
        put(e, q, outer);
        push(imp ? R.Import : R.Package, outer, outer + " entity.name.package.kotlin");
        return q;
      }
      const kw = KEYWORDS.get(word);
      if (kw !== undefined) {
        put(p, e, cat(b, kw));
        return e;
      }
      switch (word) {
        case "class":
        case "interface":
        case "fun": {
          let k = e;
          if (word === "fun") {
            const q = skipSpace(e);
            if (q === e || name(q) !== q + 9 || L.slice(q, q + 9) !== "interface") k = -1;
            else k = q + 9;
          }
          if (k > 0) {
            const q = skipSpace(k);
            const ne = q > k ? name(q) : -1;
            if (ne > 0) {
              put(p, k, cat(b, "keyword.hard.class.kotlin"));
              put(k, q, b);
              put(q, ne, cat(b, "entity.name.type.class.kotlin"));
              return optionalGroup(ne, b);
            }
          }
          if (word !== "fun") break;
          // `fun` (<…>)? ((\w+)\.)?name
          put(p, e, cat(b, "keyword.hard.fun.kotlin"));
          let q = optionalGroup(e, b);
          const r = skipSpace(q);
          put(q, r, b);
          q = r;
          if (code(q) === 0x60) {
            const ne = name(q);
            if (ne < 0) return q;
            put(q, ne, cat(b, "entity.name.function.declaration.kotlin"));
            return ne;
          }
          if (!isW(code(q))) return q;
          const we = wordEnd(q);
          if (code(we) === 0x2e) {
            const ne = name(we + 1);
            if (ne > 0) {
              put(q, we, cat(b, "entity.name.type.class.extension.kotlin"));
              put(we, we + 1, b);
              put(we + 1, ne, cat(b, "entity.name.function.declaration.kotlin"));
              return ne;
            }
          }
          if (isW(code(q - 1))) return q;
          put(q, we, cat(b, "entity.name.function.declaration.kotlin"));
          return we;
        }
        case "typealias": {
          const q = skipSpace(e);
          const ne = q > e ? name(q) : -1;
          if (ne < 0) break;
          put(p, e, cat(b, "keyword.hard.typealias.kotlin"));
          put(e, q, b);
          put(q, ne, cat(b, TYPE));
          return optionalGroup(ne, b);
        }
        case "val":
        case "var":
          put(p, e, cat(b, "keyword.hard.kotlin"));
          return optionalGroup(e, b);
      }
      if (L.startsWith("object", p)) {
        // `\b(object)(?:\s+(name))?`: no `\b` after it
        const k = p + 6;
        put(p, k, cat(b, "keyword.hard.object.kotlin"));
        const q = skipSpace(k);
        const ne = q > k ? name(q) : -1;
        if (ne < 0) return k;
        put(k, q, b);
        put(q, ne, cat(b, "entity.name.type.object.kotlin"));
        return ne;
      }
      const f = call(p, b);
      if (f > 0) return f;
      if (e === p + 1 && code(e) === 0x3d) {
        const q = skipSpace(e + 1);
        if (code(q) === 0x3d) {
          put(p, e + 1, cat(b, "variable.parameter.kotlin"));
          put(e + 1, q, b);
          put(q, q + 1, cat(b, "keyword.operator.assignment.kotlin"));
          return q + 1;
        }
      }
      if (word === "this" || word === "super") {
        let q = e;
        if (code(q) === 0x40 && isW(code(q + 1))) q = wordEnd(q + 1);
        put(p, q, cat(b, "variable.language.this.kotlin"));
        return q;
      }
      if (isDigit(c)) {
        const d = decimal(p, b);
        if (d > 0) return d;
        if (c === 0x30) return hexOrBinary(p, b);
        return -1;
      }
      if (word === "true" || word === "false") {
        put(p, e, cat(b, "constant.language.boolean.kotlin"));
        return e;
      }
      if (word === "null") {
        put(p, e, cat(b, "constant.language.null.kotlin"));
        return e;
      }
      return -1;
    }
    const c1 = code(p + 1);
    switch (c) {
      case 0x2f: {
        // `/`
        const m = comment(p, b);
        if (m >= 0) return m;
        break;
      }
      case 0x40: {
        // `@`: annotations, annotation sites (`@file:Name`, `@set:[A B]`)
        if (isW(code(p - 1))) return -1;
        let re = p + 1;
        while (re < n && (isW(L.charCodeAt(re)) || L.charCodeAt(re) === 0x2e)) re++;
        for (let e = re; e > p + 1; e--)
          if (isW(code(e - 1)) !== isW(code(e)) && code(e) !== 0x3a) {
            put(p, e, cat(b, ANNOTATION));
            return e;
          }
        const we = wordEnd(p + 1);
        if (we === p + 1 || code(we) !== 0x3a) return -1;
        const q = skipSpace(we + 1);
        put(p, we, cat(b, "entity.name.type.annotation-site.kotlin"));
        if (code(q) === 0x5b) {
          put(we, q + 1, b);
          push(R.SiteList, b, b);
          return q + 1;
        }
        put(we, q, b);
        push(R.Site, b, b);
        return q;
      }
      case 0x3a: {
        // `:`: a type annotation (not after `:` or `?`), or a `::reference`
        const pc = code(p - 1);
        if (pc !== 0x3a && pc !== 0x3f) {
          let q = p + 1;
          for (;;) {
            const d = code(q);
            if (d === 0x3f || isW(d) || (d >= 0 && isSpace(d))) q++;
            else if (d === 0x2d && code(q + 1) === 0x3e) q += 2;
            else if (d === 0x28 || d === 0x3c) {
              const g = typeGroup(q);
              if (g < 0) break;
              q = g;
            } else break;
          }
          if (q > p + 1) {
            types(p, q, b);
            return q;
          }
        }
        return reference(p, b);
      }
      case 0x3f: {
        // `?`: `?.call(`, `?::reference`
        const f = call(p, b);
        if (f > 0) return f;
        return reference(p, b);
      }
      case 0x2e: {
        const f = call(p, b);
        if (f > 0) return f;
        if (c1 === 0x2e) {
          put(p, p + 2, cat(b, "keyword.operator.range.kotlin"));
          return p + 2;
        }
        return -1;
      }
      case 0x60:
        return call(p, b);
      case 0x22: {
        // `"`: a string, `""`, or `"""`
        const after = code(p - 1) === 0x22;
        if (c1 === 0x22) {
          if (code(p + 2) === 0x22) {
            const s = cat(b, STRING);
            put(p, p + 3, s);
            push(R.Multi, s, s);
            return p + 3;
          }
          if (after) return -1;
          put(p, p + 2, cat(b, STRING));
          return p + 2;
        }
        if (after) return -1;
        const s = cat(b, STRING);
        put(p, p + 1, s);
        push(R.Str, s, s);
        return p + 1;
      }
      case 0x27: {
        const s = cat(b, "string.quoted.single.kotlin");
        put(p, p + 1, s);
        push(R.Char, s, s);
        return p + 1;
      }
      case 0x2d:
        if (c1 === 0x3e) {
          put(p, p + 2, cat(b, "storage.type.function.arrow.kotlin"));
          return p + 2;
        }
        break;
    }
    return operator(p, c, c1, b);
  };

  const operator = (p: number, c: number, c1: number, b: string): number => {
    let len = 0;
    let scope = "";
    switch (c) {
      case 0x3d: // =
        if (c1 === 0x3d) {
          len = code(p + 2) === 0x3d ? 3 : 2;
          scope = "keyword.operator.comparison.kotlin";
        } else {
          len = 1;
          scope = "keyword.operator.assignment.kotlin";
        }
        break;
      case 0x21: // !
        if (c1 === 0x3d) {
          len = code(p + 2) === 0x3d ? 3 : 2;
          scope = "keyword.operator.comparison.kotlin";
        } else {
          len = 1;
          scope = "keyword.operator.logical.kotlin";
        }
        break;
      case 0x3c: // <
      case 0x3e: // >
        len = c1 === 0x3d ? 2 : 1;
        scope = "keyword.operator.comparison.kotlin";
        break;
      case 0x2d:
      case 0x25:
      case 0x2a:
      case 0x2b:
      case 0x2f:
        if (c1 === 0x3d) {
          len = 2;
          scope = "keyword.operator.assignment.arithmetic.kotlin";
        } else {
          len = 1;
          scope = "keyword.operator.arithmetic.kotlin";
        }
        break;
      case 0x26: // &
      case 0x7c: // |
        if (c1 === c) {
          len = 2;
          scope = "keyword.operator.logical.kotlin";
        }
        break;
    }
    if (!len) return -1;
    put(p, p + len, cat(b, scope));
    return p + len;
  };

  /** Inside a string: escapes, `$name` and `${`. */
  const stringAt = (p: number, f: Frame): number => {
    const c = L.charCodeAt(p);
    if (c === 0x5c) {
      if (p + 1 >= n || L.charCodeAt(p + 1) === 0x0a) return -1;
      put(p, p + 2, f.inner + " constant.character.escape.kotlin");
      return p + 2;
    }
    if (c === 0x24 && f.r !== R.Char && code(p - 1) !== 0x5c) {
      const d = code(p + 1);
      if (isW(d)) {
        const e = wordEnd(p + 1);
        put(p, e, f.inner + " variable.string-escape.kotlin");
        return e;
      }
      if (d === 0x7b) {
        const s = f.inner + " meta.template.expression.kotlin";
        put(p, p + 2, s + " punctuation.definition.template-expression.begin");
        push(R.Template, s, s);
        return p + 2;
      }
    }
    return -1;
  };

  /** Where the innermost rule's end matches at `p`: its end (and emits it), or -1. */
  const endAt = (f: Frame, p: number): number => {
    const c = L.charCodeAt(p);
    switch (f.r) {
      case R.Import:
      case R.Package:
        if (c === 0x3b) {
          put(p, p + 1, f.outer);
          return p + 1;
        }
        return p >= n - 1 ? p : -1;
      case R.Site:
        return p >= n - 1 ? p : -1;
      case R.SiteList:
        if (c !== 0x5d) return -1;
        put(p, p + 1, f.outer);
        return p + 1;
      case R.Block:
      case R.Doc:
        if (c !== 0x2a || code(p + 1) !== 0x2f) return -1;
        put(p, p + 2, f.outer);
        return p + 2;
      case R.Str:
        if (c !== 0x22) return -1;
        put(p, p + 1, f.outer);
        return p + 1;
      case R.Multi:
        if (c !== 0x22 || code(p + 1) !== 0x22 || code(p + 2) !== 0x22) return -1;
        put(p, p + 3, f.outer);
        return p + 3;
      case R.Char:
        if (c !== 0x27) return -1;
        put(p, p + 1, f.outer);
        return p + 1;
      case R.Template:
        if (c !== 0x7d) return -1;
        put(p, p + 1, f.outer + " punctuation.definition.template-expression.end");
        return p + 1;
    }
  };

  const docAt = (p: number, s: string): number => {
    const c = L.charCodeAt(p);
    if (c === 0x40) {
      const e = wordEnd(p + 1);
      const tag = L.slice(p + 1, e);
      const kw = s + " keyword.other.documentation.javadoc.kotlin";
      if (DOC_TAGS.has(tag) && e > p + 1) {
        put(p, e, kw);
        return e;
      }
      if (tag === "param" || tag === "property") {
        const q = skipSpace(e);
        let v = q;
        while (v < n && !isSpace(L.charCodeAt(v))) v++;
        if (q > e && v > q) {
          put(p, e, kw);
          put(e, q, s);
          put(q, v, s + " variable.parameter.kotlin");
          return v;
        }
      }
      if (L.startsWith("param[", p + 1)) {
        let v = p + 7;
        while (v < n && !isSpace(L.charCodeAt(v))) v++;
        const close = L.lastIndexOf("]", v - 1);
        if (close > p + 7) {
          put(p, p + 6, kw);
          put(p + 6, p + 7, s);
          put(p + 7, close, s + " variable.parameter.kotlin");
          put(close, close + 1, s);
          return close + 1;
        }
      }
      if (tag === "exception" || tag === "throws") {
        const q = skipSpace(e);
        let v = q;
        while (v < n && !isSpace(L.charCodeAt(v))) v++;
        if (q > e && v > q) {
          put(p, e, kw);
          put(e, q, s);
          put(q, v, s + " entity.name.type.class.kotlin");
          return v;
        }
      }
    } else if (c === 0x7b && L.startsWith("{@link", p) && lastBrace() > p) {
      LINK.lastIndex = p;
      const m = LINK.exec(L);
      if (m) {
        const kw = s + " keyword.other.documentation.javadoc.kotlin";
        const e = p + m[0].length;
        let q = p + 1;
        put(p, q, s);
        put(q, q + 5, kw);
        q += 5;
        put(q, q + m[2]!.length, s);
        q += m[2]!.length;
        if (m[3] !== undefined) {
          put(q, q + m[3].length, s + " entity.name.type.class.kotlin");
          q += m[3].length;
        }
        put(q, q + 1, s);
        put(q + 1, q + 1 + m[4]!.length, s + " variable.parameter.kotlin");
        put(q + 1 + m[4]!.length, e, s);
        return e;
      }
    }
    return -1;
  };

  const lines = text.split("\n");
  for (let li = 0; li < lines.length; li++) {
    L = lines[li]! + "\n";
    n = L.length;
    real = li < lines.length - 1 ? n : n - 1;
    angle.clear();
    paren.clear();
    braceAt = -2;
    let p = 0;
    let plain = 0;
    let plainScope = base();
    const flush = (to: number) => {
      put(plain, to, plainScope);
      plain = to;
    };
    while (p < n) {
      const f = frames.length ? frames[frames.length - 1]! : undefined;
      if (f !== undefined) {
        const save = p;
        // the end's text is emitted by endAt: flush what comes before it first
        const c = L.charCodeAt(p);
        if (mayEnd(f.r, c, p >= n - 1)) {
          flush(p);
          const e = endAt(f, p);
          if (e >= 0) {
            frames.pop();
            p = plain = e;
            plainScope = base();
            continue;
          }
          plain = save;
        }
      }
      // fast paths through what no rule can start in
      if (f !== undefined && (f.r === R.Block || f.r === R.Doc)) {
        let q = p;
        while (q < n) {
          const d = L.charCodeAt(q);
          if (d === 0x2a || (f.r === R.Doc && (d === 0x40 || d === 0x7b))) break;
          q++;
        }
        if (q > p) {
          p = q;
          continue;
        }
      }
      const c = L.charCodeAt(p);
      let m = -1;
      if (f === undefined || f.r === R.Template) {
        if (!isSpace(c)) {
          flush(p);
          m = codeAt(p, f === undefined);
        }
      } else
        switch (f.r) {
          case R.Str:
          case R.Multi:
          case R.Char:
            if (c === 0x5c || c === 0x24) {
              flush(p);
              m = stringAt(p, f);
            }
            break;
          case R.Doc:
            if (c === 0x40 || c === 0x7b) {
              flush(p);
              m = docAt(p, f.inner);
            }
            break;
          case R.Import:
          case R.Package:
            if (c === 0x2f) {
              flush(p);
              m = comment(p, f.inner);
            } else if (f.r === R.Import && isW(c) && !isW(code(p - 1))) {
              const e = wordEnd(p);
              const w = L.slice(p, e);
              if (w === "as" || w === "typeof" || w === "is" || w === "in") {
                flush(p);
                put(p, e, f.inner + " keyword.hard.kotlin");
                m = e;
              } else {
                p = e;
                continue;
              }
            } else if (f.r === R.Import && c === 0x2a) {
              flush(p);
              put(p, p + 1, f.inner + " variable.language.wildcard.kotlin");
              m = p + 1;
            }
            break;
          case R.Site:
          case R.SiteList: {
            const e = dottedName(p);
            if (e > 0) {
              flush(p);
              put(p, e, cat(f.inner, ANNOTATION));
              m = e;
            }
            break;
          }
        }
      if (m >= 0) {
        p = plain = m;
        plainScope = base();
      } else if ((f === undefined || f.r === R.Template) && isW(c)) {
        // the rest of a word: only a hex or binary number can start in it, at a `0`
        p++;
        while (p < n && L.charCodeAt(p) !== 0x30 && isW(L.charCodeAt(p))) p++;
      } else p++;
    }
    flush(n);
    // vscode-textmate also matches at the line's very end: a `$` end there closes its rule
    const f = frames[frames.length - 1];
    if (f !== undefined && (f.r === R.Import || f.r === R.Package || f.r === R.Site)) frames.pop();
  }
}

/** Whether rule `r`'s end can match at a character (`atEol`: at the line's end). */
function mayEnd(r: R, c: number, atEol: boolean): boolean {
  switch (r) {
    case R.Import:
    case R.Package:
      return c === 0x3b || atEol;
    case R.Site:
      return atEol;
    case R.SiteList:
      return c === 0x5d;
    case R.Block:
    case R.Doc:
      return c === 0x2a;
    case R.Str:
    case R.Multi:
      return c === 0x22;
    case R.Char:
      return c === 0x27;
    case R.Template:
      return c === 0x7d;
  }
}

const DOC_TAGS = new Set([
  "return",
  "constructor",
  "receiver",
  "sample",
  "see",
  "author",
  "since",
  "suppress",
]);
const LINK = /\{(@link)(\s+)(\S+)?#([$\w]+\s*\([^()]*\)).*\}/y;
