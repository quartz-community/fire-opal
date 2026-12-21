// Go's TextMate scopes, as VS Code's (and Shiki's) Go grammar gives them, from Opal's rich tokens
// (types, parameters and fields are the refiner's): one pass over the segments, with the
// statement's start for assignments (`a, b :=`, `x.y =`) and one segment of lookahead.
import { tokenizerFor } from "../languages";
import { type Emitter, isSym, nextSignificant, type Scoper, wordSet } from "./emit";
import { CHAR, type Segment, segments, SPACE, TOKEN, WORD } from "./segments";

const KEYWORDS: Record<string, string> = {
  chan: "keyword.channel.go",
  const: "keyword.const.go",
  var: "keyword.var.go",
  func: "keyword.function.go",
  interface: "keyword.interface.go",
  map: "keyword.map.go",
  struct: "keyword.struct.go",
  import: "keyword.control.import.go",
  type: "keyword.type.go",
  package: "keyword.package.go",
};
const TYPES: Record<string, string> = {
  bool: "storage.type.boolean.go",
  byte: "storage.type.byte.go",
  error: "storage.type.error.go",
  rune: "storage.type.rune.go",
  string: "storage.type.string.go",
  uintptr: "storage.type.uintptr.go",
  any: "entity.name.type.any.go",
  comparable: "entity.name.type.comparable.go",
};
const NUMERIC = wordSet(
  "complex64 complex128 float32 float64 int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64",
);
const BUILTINS = wordSet(
  "append cap close complex copy delete imag len panic print println real recover min max clear new make",
);

const isComment = (s: Segment) => s.type === "comment";

function isName(t: string): boolean {
  const c = t.charCodeAt(0);
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f || c >= 0x80;
}

function typeScope(text: string): string | undefined {
  if (NUMERIC.has(text)) return "storage.type.numeric.go";
  return Object.hasOwn(TYPES, text) ? TYPES[text] : undefined;
}

export const go: Scoper = (segs, out) => {
  const next = nextSignificant(segs, isComment);
  let prev: Segment | undefined;
  /** At a statement's start: the names up to `:=` / `=` are assigned. */
  let lhs = false;
  let after = ""; // the keyword before (`package`, `func`, `import`, `goto`, …)
  let importDepth = -1;
  let depth = 0;
  /** In `const` / `var`: at a declared name; the depth of its `( … )` group. */
  let declKind = "";
  let declNames = false;
  let declGroup = -1;
  /** In a `func`'s signature (its parameters' names are declarations): the depth of `func`. */
  let sigDepth = -1;

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const text = s.text;
    if (s.kind === SPACE) {
      out.space(text);
      if (text.includes("\n")) {
        lhs = true;
        if (declGroup === depth) declNames = true;
      }
      continue;
    }
    // Prism reads the rune '`' as a raw string's start (and every raw string after it inside out)
    if (s.kind === CHAR && text === "'" && segs[i + 1]?.type === "string" && segs[i + 1]!.text.startsWith("`'")) {
      out.emit("'", "string.quoted.rune.go punctuation.definition.string.begin.go");
      out.emit("`", "string.quoted.rune.go constant.other.rune.go");
      out.emit("'", "string.quoted.rune.go punctuation.definition.string.end.go");
      let rest = segs[i + 1]!.text.slice(2);
      for (let j = i + 2; j < segs.length; j++) rest += segs[j]!.text;
      go(segments(goTokens()(rest)), out);
      return;
    }
    if (isComment(s)) {
      comment(text, out);
      continue;
    }
    const nx = segs[next[i + 1]!];
    const start = lhs;
    lhs = false;
    if (s.type === "string") {
      stringScopes(text, out, importDepth >= 0 || after === "import");
    } else if (s.type === "char") {
      out.emit(text.slice(0, 1), "string.quoted.rune.go punctuation.definition.string.begin.go");
      out.emit(text.slice(1, -1), "string.quoted.rune.go constant.other.rune.go");
      out.emit(text.slice(-1), "string.quoted.rune.go punctuation.definition.string.end.go");
    } else if (s.type === "number") number(text, out);
    else if (text === "_") out.emit(text, assigning(i) ? "variable.other.assignment.go" : "variable.other.go");
    else if (s.type === "boolean" || text === "iota") {
      out.emit(text, text === "nil" ? "constant.language.null.go" : text === "iota" ? "constant.language.iota.go" : "constant.language.boolean.go");
    } else if (s.type === "keyword" && !isSym(prev, ".")) {
      out.emit(text, KEYWORDS[text] ?? "keyword.control.go");
      after = text;
      if (text === "const" || text === "var") {
        declKind = text;
        declNames = true;
        if (isSym(nx, "(")) declGroup = depth + 1;
      } else if (text === "func") sigDepth = depth;
      if (text === "import" && isSym(nx, "(")) importDepth = depth;
      prev = s;
      continue;
    } else if (s.kind === WORD || s.kind === TOKEN && s.type !== "operator" && s.type !== "punctuation") {
      word(s, nx, start, i);
    } else symbol(s, start);
    if (s.kind !== SPACE) after = s.type === "keyword" ? text : "";
    prev = s;
  }

  function word(s: Segment, nx: Segment | undefined, start: boolean, i: number): void {
    const text = s.text;
    if (declNames && declKind && !isSym(prev, ".")) {
      declNames = isSym(nx, ",");
      return out.emit(text, declKind === "const" ? "variable.other.constant.go" : "variable.other.assignment.go");
    }
    if (after === "package") return out.emit(text, "entity.name.type.package.go");
    if (after === "goto" || after === "break" || after === "continue") return out.emit(text, "variable.other.label.go");
    const called = isSym(nx, "(");
    const ty = typeScope(text);
    if (called) {
      if (after === "func" || isSym(prev, ")") && s.type === "function" && funcDecl(i)) return out.emit(text, "entity.name.function.go");
      if (ty) return out.emit(text, ty);
      if (BUILTINS.has(text) && !isSym(prev, ".")) return out.emit(text, "entity.name.function.support.builtin.go");
      return out.emit(text, "entity.name.function.support.go");
    }
    if (ty && !isSym(prev, ".")) return out.emit(text, ty);
    if (assigning(i)) return out.emit(text, "variable.other.assignment.go");
    if (isSym(nx, ":") && s.type !== "class-name") return out.emit(text, start ? "variable.other.label.go" : "variable.other.property.go");
    if (s.type === "class-name") return out.emit(text, "entity.name.type.go");
    if (s.type === "parameter" && sigDepth >= 0 && depth > sigDepth) return out.emit(text, "variable.parameter.go");
    if (s.type === "property") return out.emit(text, "variable.other.property.go");
    out.emit(text, "variable.other.go");
  }

  /** A method's name: `func (r T) name(`. */
  function funcDecl(i: number): boolean {
    let d = 0;
    for (let j = i - 1, k = 0; j >= 0 && k < 64; j--, k++) {
      const t = segs[j]!.text;
      if (t === ")") d++;
      else if (t === "(") {
        d--;
        if (d === 0) {
          let p = j - 1;
          while (p >= 0 && segs[p]!.kind === SPACE) p--;
          return p >= 0 && segs[p]!.text === "func";
        }
      }
    }
    return false;
  }

  /**
   * Whether the grammar's `variable_assignment` takes this name: names and `,` up to `:=`, or
   * names, `,`, `.` and `*` up to `=`, on the line (a bounded lookahead).
   */
  function assigning(i: number): boolean {
    let dotted = false;
    for (let j = i + 1, k = 0; j < segs.length && k < 40; j++, k++) {
      const s = segs[j]!;
      if (s.kind === SPACE) {
        if (s.text.includes("\n")) return false;
        continue;
      }
      const t = s.text;
      if (t === ":=") return !dotted;
      if (t === "=") return true;
      if (t === "." || t === "*") dotted = true;
      else if (!(t === "," || s.kind === WORD || s.kind === TOKEN && isName(t))) return false;
    }
    return false;
  }

  function symbol(s: Segment, start: boolean): void {
    const text = s.text;
    switch (text) {
      case "(":
      case "{":
      case "[":
        if (text === "{" && sigDepth === depth) sigDepth = -1;
        depth++;
        out.emit(text, "punctuation.definition.begin.bracket." + (text === "(" ? "round" : text === "{" ? "curly" : "square") + ".go");
        return;
      case ")":
      case "}":
      case "]":
        depth--;
        if (importDepth === depth) importDepth = -1;
        if (declGroup === depth + 1) {
          declGroup = -1;
          declKind = "";
          declNames = false;
        }
        out.emit(text, "punctuation.definition.end.bracket." + (text === ")" ? "round" : text === "}" ? "curly" : "square") + ".go");
        if (text === "{" || text === "}") lhs = true;
        return;
      case ",":
        if (start) lhs = true;
        out.emit(text, "punctuation.other.comma.go");
        return;
      case ".":
        if (start) lhs = true;
        out.emit(text, "punctuation.other.period.go");
        return;
      case ":":
        out.emit(text, "punctuation.other.colon.go");
        return;
      case ";":
        lhs = true;
        if (declGroup !== depth) {
          declKind = "";
          declNames = false;
        }
        out.emit(text, "punctuation.terminator.go");
        return;
    }
    if (text === "=" && declGroup !== depth) declKind = "";
    declNames = false;
    out.emit(text, operator(text, prev));
  }
};

let goRich: ((text: string) => import("../core/token").TokenStream) | undefined;
const goTokens = () => (goRich ??= tokenizerFor("go", { tokens: "rich" })!);

function operator(text: string, prev: Segment | undefined): string {
  if ((text === "&" || text === "*") && (prev === undefined || prev.type === "operator" || prev.type === "punctuation" && prev.text !== ")" && prev.text !== "]" || prev.type === "keyword"))
    return "keyword.operator.address.go";
  switch (text) {
    case "<-":
      return "keyword.operator.channel.go";
    case "--":
      return "keyword.operator.decrement.go";
    case "++":
      return "keyword.operator.increment.go";
    case "==":
    case "!=":
    case "<=":
    case ">=":
    case "<":
    case ">":
      return "keyword.operator.comparison.go";
    case "&&":
    case "||":
    case "!":
      return "keyword.operator.logical.go";
    case "+":
    case "-":
    case "*":
    case "/":
    case "%":
      return "keyword.operator.arithmetic.go";
    case "&":
    case "^":
    case "|":
    case "&^":
    case "<<":
    case ">>":
    case "~":
      return "keyword.operator.arithmetic.bitwise.go";
    case "...":
      return "keyword.operator.ellipsis.go";
  }
  if (text.endsWith("=")) return "keyword.operator.assignment.go";
  return "";
}

function number(text: string, out: Emitter): void {
  const t = text.toLowerCase();
  if (t.startsWith("0x") || t.startsWith("0b") || t.startsWith("0o")) {
    const unit = t[1] === "x" ? "hexadecimal" : t[1] === "b" ? "binary" : "octal";
    out.emit(text.slice(0, 2), "constant.numeric." + unit + ".go keyword.other.unit." + unit + ".go");
    out.emit(text.slice(2), "constant.numeric." + unit + ".go");
    return;
  }
  out.emit(text, "constant.numeric.decimal.go");
}

function stringScopes(text: string, out: Emitter, isImport: boolean): void {
  const raw = text[0] === "`";
  const kind = raw ? "string.quoted.raw.go" : "string.quoted.double.go";
  out.emit(text[0]!, kind + " punctuation.definition.string.begin.go");
  const closed = text.length > 1 && text[text.length - 1] === text[0];
  const body = text.slice(1, closed ? -1 : undefined);
  if (isImport) out.emit(body, kind + " entity.name.import.go");
  else if (raw) placeholders(body, kind, out, false);
  else placeholders(body, kind, out, true);
  if (closed) out.emit(text[0]!, kind + " punctuation.definition.string.end.go");
}

/** Escapes (`\n`, `\x41`) and fmt's verbs (`%d`, `%-8.3f`, `%v`). */
function placeholders(body: string, kind: string, out: Emitter, escapes: boolean): void {
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    let len = 0;
    let scope = "";
    if (c === "\\" && escapes) {
      const d = body[i + 1];
      len = d === "x" ? 4 : d === "u" ? 6 : d === "U" ? 10 : d !== undefined && d >= "0" && d <= "7" ? 4 : 2;
      len = Math.min(len, body.length - i);
      scope = "constant.character.escape.go";
    } else if (c === "%") {
      let j = i + 1;
      while (j < body.length && "+-# 0".includes(body[j]!)) j++;
      while (j < body.length && ((body[j]! >= "0" && body[j]! <= "9") || body[j] === "*" || body[j] === ".")) j++;
      const v = body[j];
      if (v !== undefined && "vTtbcdoOqxXUeEfFgGspw%".includes(v)) len = j + 1 - i;
      scope = "constant.other.placeholder.go";
    }
    if (len > 0) {
      out.emit(body.slice(start, i), kind);
      out.emit(body.slice(i, i + len), kind + " " + scope);
      i += len - 1;
      start = i + 1;
    }
  }
  out.emit(body.slice(start), kind);
}

function comment(t: string, out: Emitter): void {
  if (t.startsWith("//")) {
    out.emit("//", "comment.line.double-slash.go punctuation.definition.comment.go");
    out.emit(t.slice(2), "comment.line.double-slash.go");
    return;
  }
  out.emit("/*", "comment.block.go punctuation.definition.comment.go");
  const closed = t.endsWith("*/") && t.length >= 4;
  out.emit(t.slice(2, closed ? -2 : undefined), "comment.block.go");
  if (closed) out.emit("*/", "comment.block.go punctuation.definition.comment.go");
}
