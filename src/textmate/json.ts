// JSON's TextMate scopes, as VS Code's (and Shiki's) JSON grammar gives them, from Opal's rich
// tokens: a stack of objects, values and arrays (each a meta scope), keys being any string where an
// object expects one, and the grammar's `invalid.illegal` for whatever else stands there.
import type { Emitter, Scoper } from "./emit";
import { type Segment, SPACE } from "./segments";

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

const NUMBER = /^-?(?:0|[1-9]\d*)(?:(?:\.\d+)?(?:[Ee][-+]?\d+)?)?/;

const children = new Map<string, string[]>();
/** The meta scopes inside `parent` for a structure (each string built once). */
function child(parent: string, kind: number): string {
  let c = children.get(parent);
  if (c === undefined) children.set(parent, (c = META.map((m) => (parent ? parent + " " + m : m))));
  return c[kind]!;
}

export const json: Scoper = (segs, out) => {
  const stack: number[] = [];
  /** The meta scopes for each depth of the stack (each built once per distinct parent). */
  const metas: string[] = [""];
  const setMeta = () => {
    const d = stack.length;
    if (metas.length > d + 1) metas.length = d + 1;
    else if (metas.length === d) metas.push(child(metas[d - 1]!, stack[d - 1]!));
    out.meta = metas[d]!;
  };

  /** A value at the top, in a value or an array: whether `s` was one. */
  function value(s: Segment): boolean {
    const t = s.text;
    if (t === "{") {
      stack.push(OBJ);
      setMeta();
      out.emit(t, "punctuation.definition.dictionary.begin.json");
      return true;
    }
    if (t === "[") {
      stack.push(ARR);
      setMeta();
      out.emit(t, "punctuation.definition.array.begin.json");
      return true;
    }
    if (t.charCodeAt(0) === 0x22 && s.kind !== SPACE) {
      quoted(t, false, out);
      return true;
    }
    if (s.type === "boolean" || s.type === "null") {
      out.emit(t, "constant.language.json");
      return true;
    }
    if (s.type === "number") {
      // the grammar's number takes the longest prefix; the rest (`01` → `0`, `1`) is numbers too
      let rest = t;
      while (rest) {
        const m = NUMBER.exec(rest);
        if (!m || !m[0] || m[0] === "-") {
          illegal(rest.slice(0, 1));
          rest = rest.slice(1);
          continue;
        }
        out.emit(m[0], "constant.numeric.json");
        rest = rest.slice(m[0].length);
      }
      return true;
    }
    return false;
  }

  function illegal(t: string): void {
    const top = stack.length ? stack[stack.length - 1]! : -1;
    if (top === -1) return out.emit(t);
    out.emit(
      t,
      top === ARR
        ? "invalid.illegal.expected-array-separator.json"
        : "invalid.illegal.expected-dictionary-separator.json",
    );
  }

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const t = s.text;
    if (s.kind === SPACE) {
      out.space(t);
      continue;
    }
    if (s.type === "comment") {
      jsonComment(t, out);
      continue;
    }
    const top = stack.length ? stack[stack.length - 1]! : -1;
    if (top === OBJ) {
      if (t.charCodeAt(0) === 0x22) quoted(t, true, out);
      else if (t === ":") {
        stack.push(VAL);
        setMeta();
        out.emit(t, "punctuation.separator.dictionary.key-value.json");
      } else if (t === "}") {
        out.emit(t, "punctuation.definition.dictionary.end.json");
        stack.pop();
        setMeta();
      } else illegal(t);
      continue;
    }
    if (top === VAL) {
      if (t === ",") {
        out.emit(t, "punctuation.separator.dictionary.pair.json");
        stack.pop();
        setMeta();
        continue;
      }
      if (t === "}") {
        stack.pop();
        setMeta();
        i--;
        continue;
      }
      if (!value(s)) illegal(t);
      continue;
    }
    if (top === ARR) {
      if (t === ",") out.emit(t, "punctuation.separator.array.json");
      else if (t === "]") {
        out.emit(t, "punctuation.definition.array.end.json");
        stack.pop();
        setMeta();
      } else if (!value(s)) illegal(t);
      continue;
    }
    if (!value(s)) out.emit(t);
  }
  out.meta = "";
};
