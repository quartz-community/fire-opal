// JSON's TextMate scopes, as VS Code's (and Shiki's) JSON grammar gives them: a stack of objects,
// values and arrays (each a meta scope), keys being any string where an object expects one, and the
// grammar's `invalid.illegal` for whatever else stands there. It reads the code's text (strings may
// span lines, as the grammar's do, where Prism's stop).
import type { Emitter, Scoper } from "./emit";

const OBJ = 0;
const VAL = 1;
const ARR = 2;
const META = [
  "meta.structure.dictionary.json",
  "meta.structure.dictionary.value.json",
  "meta.structure.array.json",
];

/** The JSON grammar's `#comments`. */
export function jsonComment(t: string, out: Emitter, line = "comment.line.double-slash.js"): void {
  if (t.startsWith("//")) {
    out.emit("//", line + " punctuation.definition.comment.json");
    out.emit(t.slice(2), line);
    return;
  }
  const kind =
    t.startsWith("/**") && !t.startsWith("/**/")
      ? "comment.block.documentation.json"
      : "comment.block.json";
  out.emit("/*", kind + " punctuation.definition.comment.json");
  const closed = t.length >= 4 && t.endsWith("*/");
  out.emit(t.slice(2, closed ? -2 : undefined), kind);
  if (closed) out.emit("*/", kind + " punctuation.definition.comment.json");
}

/** A string's body: escapes, unknown escapes (invalid). */
function body(text: string, scope: string, out: Emitter): void {
  let start = 0;
  for (let i = text.indexOf("\\"); i >= 0 && i + 1 < text.length; i = text.indexOf("\\", i + 1)) {
    out.emit(text.slice(start, i), scope);
    const d = text[i + 1]!;
    let len = 2;
    let esc = '"/\\bfnrt'.includes(d);
    if (d === "u") {
      esc = /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6));
      if (esc) len = 6;
    }
    out.emit(
      text.slice(i, i + len),
      scope +
        (esc
          ? " constant.character.escape.json"
          : " invalid.illegal.unrecognized-string-escape.json"),
    );
    i += len - 1;
    start = i + 1;
  }
  out.emit(text.slice(start), scope);
}

function quoted(text: string, key: boolean, out: Emitter): void {
  const scope = key ? "string.json support.type.property-name.json" : "string.quoted.double.json";
  const punct = key
    ? " punctuation.support.type.property-name."
    : " punctuation.definition.string.";
  out.emit('"', scope + punct + "begin.json");
  const closed = text.length > 1 && text.endsWith('"');
  body(text.slice(1, closed ? -1 : undefined), scope, out);
  if (closed) out.emit('"', scope + punct + "end.json");
}

const children = new Map<string, string[]>();
/** The meta scopes inside `parent` for a structure (each string built once). */
function child(parent: string, kind: number): string {
  let c = children.get(parent);
  if (c === undefined) children.set(parent, (c = META.map((m) => (parent ? parent + " " + m : m))));
  return c[kind]!;
}

export const json: Scoper = (segs, out) => {
  let text = "";
  for (const seg of segs) text += seg.text;
  scanJson(text, out);
};

const NUMBER_AT = /-?(?:0|[1-9]\d*)(?:(?:\.\d+)?(?:[Ee][-+]?\d+)?)?/y;
const isWord = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || (c >= 0x30 && c <= 0x39) || c === 0x5f;
const isWs = (c: number) => c === 32 || c === 9 || c === 10 || c === 13;

/**
 * JSON scoped from its text alone (the same rules as `json`, without Prism's tokens: strings may
 * then span lines, as the grammar's do).
 */
export function scanJson(text: string, out: Emitter): void {
  const n = text.length;
  const base = out.meta;
  const stack: number[] = [];
  const metas: string[] = [base];
  const setMeta = () => {
    const d = stack.length;
    if (metas.length > d + 1) metas.length = d + 1;
    else if (metas.length === d) metas.push(child(metas[d - 1]!, stack[d - 1]!));
    out.meta = metas[d]!;
  };
  let p = 0;
  const take = (len: number, scope = "") => {
    out.emit(text.slice(p, p + len), scope);
    p += len;
  };
  const illegal = () => {
    const top = stack.length ? stack[stack.length - 1]! : -1;
    const c = text.charCodeAt(p);
    const len = c >= 0xd800 && c <= 0xdbff ? 2 : 1;
    if (top === -1) return take(len);
    take(
      len,
      top === ARR
        ? "invalid.illegal.expected-array-separator.json"
        : "invalid.illegal.expected-dictionary-separator.json",
    );
  };
  /** A string from `p` (to its closing quote, over lines if need be). */
  const string = (key: boolean) => {
    let j = p + 1;
    while (j < n) {
      const c = text.charCodeAt(j);
      if (c === 0x22) break;
      j += c === 0x5c && j + 1 < n && text.charCodeAt(j + 1) !== 10 ? 2 : 1;
    }
    const end = Math.min(j + 1, n);
    quoted(text.slice(p, end), key, out);
    p = end;
  };
  const value = (): boolean => {
    const c = text.charCodeAt(p);
    if (c === 0x7b || c === 0x5b) {
      stack.push(c === 0x7b ? OBJ : ARR);
      setMeta();
      take(
        1,
        c === 0x7b
          ? "punctuation.definition.dictionary.begin.json"
          : "punctuation.definition.array.begin.json",
      );
      return true;
    }
    if (c === 0x22) {
      string(false);
      return true;
    }
    if ((c === 0x74 || c === 0x66 || c === 0x6e) && (p === 0 || !isWord(text.charCodeAt(p - 1)))) {
      for (const w of ["true", "false", "null"])
        if (text.startsWith(w, p) && !isWord(text.charCodeAt(p + w.length))) {
          take(w.length, "constant.language.json");
          return true;
        }
    }
    if (c === 0x2d || (c >= 0x30 && c <= 0x39)) {
      NUMBER_AT.lastIndex = p;
      const m = NUMBER_AT.exec(text);
      if (m) {
        take(m[0].length, "constant.numeric.json");
        return true;
      }
    }
    return false;
  };

  while (p < n) {
    const c = text.charCodeAt(p);
    if (isWs(c)) {
      let j = p + 1;
      while (j < n && isWs(text.charCodeAt(j))) j++;
      out.space(text.slice(p, j));
      p = j;
      continue;
    }
    if (c === 0x2f && (text.charCodeAt(p + 1) === 0x2f || text.charCodeAt(p + 1) === 0x2a)) {
      let end: number;
      if (text.charCodeAt(p + 1) === 0x2f) {
        end = text.indexOf("\n", p);
        end = end < 0 ? n : end;
      } else {
        const close = text.indexOf("*/", p + 2);
        end = close < 0 ? n : close + 2;
      }
      jsonComment(text.slice(p, end), out);
      p = end;
      continue;
    }
    const top = stack.length ? stack[stack.length - 1]! : -1;
    if (top === OBJ) {
      if (c === 0x22) string(true);
      else if (c === 0x3a) {
        stack.push(VAL);
        setMeta();
        take(1, "punctuation.separator.dictionary.key-value.json");
      } else if (c === 0x7d) {
        take(1, "punctuation.definition.dictionary.end.json");
        stack.pop();
        setMeta();
      } else illegal();
    } else if (top === VAL) {
      if (c === 0x2c) {
        take(1, "punctuation.separator.dictionary.pair.json");
        stack.pop();
        setMeta();
      } else if (c === 0x7d) {
        stack.pop();
        setMeta();
      } else if (!value()) illegal();
    } else if (top === ARR) {
      if (c === 0x2c) take(1, "punctuation.separator.array.json");
      else if (c === 0x5d) {
        take(1, "punctuation.definition.array.end.json");
        stack.pop();
        setMeta();
      } else if (!value()) illegal();
    } else if (!value()) illegal();
  }
  out.meta = base;
}
