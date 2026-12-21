// Python's TextMate scopes, as MagicPython (VS Code's and Shiki's Python grammar) gives them, from
// Opal's rich tokens: one pass over the segments with a stack of brackets (calls, parameters,
// subscripts, class bases, …), the statement's first keyword, and one segment of lookahead.
import { type Emitter, has, isSym, nextSignificant, type Scoper, wordSet } from "./emit";
import { CHAR, type Segment, SPACE, TOKEN, WORD } from "./segments";

const BUILTIN_FUNCTIONS = wordSet(
  "__import__ abs aiter all any anext ascii bin breakpoint callable chr compile copyright credits delattr dir divmod enumerate eval exec exit filter format getattr globals hasattr hash help hex id input isinstance issubclass iter len license locals map max memoryview min next oct open ord pow print quit range reload repr reversed round setattr sorted sum vars zip",
);
const LEGACY = wordSet("file reduce intern raw_input unicode cmp basestring execfile long xrange");
const BUILTIN_TYPES = wordSet(
  "bool bytearray bytes classmethod complex dict float frozenset int list object property set slice staticmethod str tuple type super",
);
const EXCEPTION_STEMS = wordSet(
  "Arithmetic Assertion Attribute Buffer BlockingIO BrokenPipe ChildProcess Connection ConnectionAborted ConnectionRefused ConnectionReset EOF Environment FileExists FileNotFound FloatingPoint IO Import Indentation Index Interrupted IsADirectory NotADirectory Permission ProcessLookup Timeout Key Lookup Memory Name NotImplemented OS Overflow Reference Runtime Recursion Syntax System Tab Type UnboundLocal Unicode UnicodeEncode UnicodeDecode UnicodeTranslate Value Windows ZeroDivision ModuleNotFound",
);
const WARNING_STEMS = wordSet(
  " Deprecation PendingDeprecation Runtime Syntax User Future Import Unicode Bytes Resource",
);
const EXCEPTIONS = wordSet(
  "SystemExit StopIteration StopAsyncIteration KeyboardInterrupt GeneratorExit Exception BaseException",
);
const MAGIC_FUNCTIONS = wordSet(
  "abs add aenter aexit aiter and anext await bool call ceil class_getitem cmp coerce complex contains copy deepcopy del delattr delete delitem delslice dir div divmod enter eq exit float floor floordiv format ge get getattr getattribute getinitargs getitem getnewargs getslice getstate gt hash hex iadd iand idiv ifloordiv ilshift imod imul index init instancecheck int invert ior ipow irshift isub iter itruediv ixor le len long lshift lt missing mod mul ne neg new next nonzero oct or pos pow radd rand rdiv rdivmod reduce reduce_ex repr reversed rfloordiv rlshift rmod rmul ror round rpow rrshift rshift rsub rtruediv rxor set setattr setitem set_name setslice setstate sizeof str sub subclasscheck truediv trunc unicode xor matmul rmatmul imatmul init_subclass fspath bytes prepare length_hint",
);
const MAGIC_VARIABLES = wordSet(
  "all annotations bases builtins class closure code debug defaults dict doc file func globals kwdefaults match_args members metaclass methods module mro mro_entries name qualname post_init self signature slots subclasses version weakref wrapped classcell spec path package future traceback",
);
const FLOW = wordSet(
  "async await continue del assert break finally for from elif else if except pass raise return try while with yield match case",
);
const LOGICAL = wordSet("and or not in is");

function isException(name: string): boolean {
  if (EXCEPTIONS.has(name)) return true;
  if (name.endsWith("Error")) return EXCEPTION_STEMS.has(name.slice(0, -5));
  if (name.endsWith("Warning")) return WARNING_STEMS.has(name.slice(0, -7));
  return false;
}

/** `__name__`'s `name`, or "" if it isn't a dunder. */
function dunder(name: string): string {
  return name.length > 4 && name.startsWith("__") && name.endsWith("__") ? name.slice(2, -2) : "";
}

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isDigitCode = (c: number) => c >= 0x30 && c <= 0x39;

/** MagicPython's `constant.other.caps`: `_*[A-Z][_\d]*[A-Z][A-Z\d]*(_\w*)?`, the whole name. */
function isCapsName(n: string): boolean {
  let i = 0;
  while (n.charCodeAt(i) === 0x5f) i++;
  if (!isUpper(n.charCodeAt(i))) return false;
  i++;
  while (n.charCodeAt(i) === 0x5f || isDigitCode(n.charCodeAt(i))) i++;
  if (!isUpper(n.charCodeAt(i))) return false;
  i++;
  while (isUpper(n.charCodeAt(i)) || isDigitCode(n.charCodeAt(i))) i++;
  return i === n.length || n.charCodeAt(i) === 0x5f;
}

const enum F {
  Group,
  Call,
  Params,
  Item,
  List,
  Dict,
  Bases,
  Fstring,
}

interface Frame {
  kind: F;
  /** The meta scopes inside it. */
  meta: string;
  /** The meta scopes around it (restored at its end). */
  outer: string;
  /** Params: expecting a parameter's name; Call: at an argument's start. */
  start: boolean;
  /** Params: in an annotation (after `:`) or a default (after `=`). */
  annotation: boolean;
  /** Delimiter scopes. */
  begin: string;
  end: string;
}

const isComment = (s: Segment) => s.type === "comment";

export const python: Scoper = (segs, out) => {
  const next = nextSignificant(segs, isComment);
  const frames: Frame[] = [];
  let prev: Segment | undefined; // the previous significant segment
  /** The statement's first keyword (`import`, `from`, `def`, `class`, `with`, `except`, …). */
  let stmt = "";
  let stmtStart = true;
  /** After `def` (its name and parameters come next) / `class`. */
  let pending = "";
  /** Inside `def …(…)` up to its `:`: meta.function. */
  let inDef = false;
  /** After `lambda`, up to its `:` (the depth it is at). */
  let lambdaDepth = -1;
  let lambdaStart = false;

  const top = () => frames[frames.length - 1];
  const baseMeta = () => (inDef ? "meta.function.python" : "");
  const metaHere = () => top()?.meta ?? baseMeta();

  const push = (kind: F, own: string, begin: string, end: string, around = metaHere()) => {
    const meta = own ? (around ? around + " " + own : own) : around;
    frames.push({ kind, meta, outer: around, start: true, annotation: false, begin, end });
  };

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const text = s.text;
    out.meta = metaHere();
    if (s.kind === SPACE) {
      out.space(text);
      if (frames.length === 0 && text.includes("\n")) {
        stmtStart = true;
        stmt = "";
      }
      continue;
    }
    if (s.type === "comment") {
      out.emit(
        text.slice(0, 1),
        "comment.line.number-sign.python punctuation.definition.comment.python",
      );
      out.emit(text.slice(1), "comment.line.number-sign.python");
      continue;
    }
    const nx = segs[next[i + 1]!];
    const f = top();
    const wasStart = stmtStart;
    stmtStart = false;
    if (wasStart && (s.kind === WORD || s.type === "keyword")) stmt = text;

    if (s.outer.includes("string-interpolation") || s.type === "string-interpolation") {
      fstring(s, segs[i - 1], segs[i + 1], out);
      prev = s;
      continue;
    }
    if (has(s, "string") || has(s, "triple-quoted-string")) {
      const triple = s.type === "triple-quoted-string";
      const raw = isRaw(text);
      // MagicPython reads raw strings as regular expressions (raw docstrings as docstrings)
      const kind = triple
        ? wasStart
          ? raw
            ? "string.quoted.docstring.raw.multi.python"
            : "string.quoted.docstring.multi.python"
          : raw
            ? "string.regexp.quoted.multi.python"
            : "string.quoted.multi.python"
        : wasStart && frames.length === 0
          ? raw
            ? "string.quoted.docstring.raw.single.python"
            : "string.quoted.docstring.single.python"
          : raw
            ? "string.regexp.quoted.single.python"
            : "string.quoted.single.python";
      stringScopes(text, kind, out);
      prev = s;
      continue;
    }
    if (s.type === "decorator" || s.outer.includes("decorator")) {
      const d = "meta.function.decorator.python";
      if (text === "@")
        out.emit(
          text,
          d + " entity.name.function.decorator.python punctuation.definition.decorator.python",
        );
      else if (text === ".")
        out.emit(
          text,
          d + " entity.name.function.decorator.python punctuation.separator.period.python",
        );
      else if (BUILTIN_TYPES.has(text)) out.emit(text, d + " support.type.python");
      else out.emit(text, d + " entity.name.function.decorator.python");
      prev = s;
      if (isSym(nx, "(") && nx!.outer === "") pending = "decorator";
      continue;
    }
    if (s.type === "number") {
      out.emit(text, numberScope(text));
      prev = s;
      continue;
    }
    if (
      s.type === "boolean" ||
      text === "None" ||
      text === "NotImplemented" ||
      text === "Ellipsis"
    ) {
      out.emit(text, "constant.language.python");
      prev = s;
      continue;
    }
    if (s.type === "keyword" && text !== "print" && text !== "exec") {
      keyword(text, nx);
      prev = s;
      continue;
    }
    if (
      s.kind === WORD ||
      (s.kind === TOKEN &&
        (s.type === "builtin" ||
          s.type === "keyword" ||
          s.type === "function" ||
          s.type === "class-name" ||
          s.type === "parameter" ||
          s.type === "property" ||
          s.type === "property-access"))
    ) {
      name(s, nx, f);
      prev = s;
      continue;
    }
    // punctuation and operators; `->` is Prism's `-` and `>`
    if (text === "-" && segs[i + 1]?.text === ">") {
      out.emit("->", "punctuation.separator.annotation.result.python");
      i++;
      prev = segs[i];
      continue;
    }
    symbol(s, nx, f);
    prev = s;
  }

  function keyword(text: string, nx: Segment | undefined): void {
    let scope: string;
    if (text === "def") {
      inDef = true;
      pending = "def";
      out.meta = "meta.function.python";
      scope = "storage.type.function.python";
    } else if (text === "async") {
      // `async def`: one storage.type.function
      scope =
        nx?.text === "def"
          ? "meta.function.python storage.type.function.python"
          : "keyword.control.flow.python";
    } else if (text === "class") {
      pending = "class";
      scope = "meta.class.python storage.type.class.python";
    } else if (text === "lambda") {
      lambdaDepth = frames.length;
      lambdaStart = true;
      scope = "meta.lambda-function.python storage.type.function.lambda.python";
    } else if (text === "global" || text === "nonlocal")
      scope = "storage.modifier.declaration.python";
    else if (text === "import") scope = "keyword.control.import.python";
    else if (text === "from")
      scope = stmt === "from" ? "keyword.control.import.python" : "keyword.control.flow.python";
    else if (text === "as")
      scope =
        stmt === "import" || stmt === "from"
          ? "keyword.control.import.python"
          : "keyword.control.flow.python";
    else if (LOGICAL.has(text)) scope = "keyword.operator.logical.python";
    else if (FLOW.has(text)) scope = "keyword.control.flow.python";
    else scope = "keyword.control.flow.python";
    if (text === "in" && stmt === "for" && frames.length === 0)
      scope = "keyword.control.flow.python";
    out.emit(text, scope);
  }

  function name(s: Segment, nx: Segment | undefined, f: Frame | undefined): void {
    const text = s.text;
    const called = isSym(nx, "(");
    const indexed = isSym(nx, "[");
    // `def name` / `class Name`
    if (pending === "def") {
      pending = "params";
      // (inside `def`'s meta.function)
      out.emit(
        text,
        MAGIC_FUNCTIONS.has(dunder(text))
          ? "support.function.magic.python"
          : "entity.name.function.python",
      );
      return;
    }
    if (pending === "class") {
      pending = "bases";
      out.emit(text, "meta.class.python entity.name.type.class.python");
      return;
    }
    // parameters
    if (f && f.kind === F.Params && f.start) {
      f.start = false;
      const special =
        text === "self"
          ? " variable.parameter.function.language.special.self.python"
          : text === "cls"
            ? " variable.parameter.function.language.special.cls.python"
            : "";
      out.emit(text, "variable.parameter.function.language.python" + special);
      return;
    }
    if (lambdaDepth === frames.length && lambdaStart) {
      out.emit(
        text,
        "meta.lambda-function.python meta.function.lambda.parameters.python variable.parameter.function.language.python",
      );
      return;
    }
    if (f && f.kind === F.Call && f.start && isSym(nx, "=")) {
      f.start = false;
      out.emit(text, "variable.parameter.function-call.python");
      return;
    }
    if (f) f.start = false;
    if (f && f.kind === F.Bases && !isSym(prev, ".") && !isSym(nx, "=")) {
      out.emit(
        text,
        BUILTIN_TYPES.has(text)
          ? "support.type.python"
          : isException(text)
            ? "support.type.exception.python"
            : "entity.other.inherited-class.python",
      );
      return;
    }
    let leaf = "";
    if (isSym(prev, ".")) {
      const d = dunder(text);
      if (d && MAGIC_VARIABLES.has(d))
        leaf = "meta.member.access.python support.variable.magic.python";
      else if (d && MAGIC_FUNCTIONS.has(d))
        leaf = "meta.member.access.python support.function.magic.python";
      else if (called)
        leaf =
          "meta.member.access.python meta.function-call.python meta.function-call.generic.python";
      else if (indexed)
        leaf = "meta.member.access.python meta.item-access.python meta.indexed-name.python";
      else if (isCapsName(text)) leaf = "meta.member.access.python constant.other.caps.python";
      else leaf = "meta.member.access.python meta.attribute.python";
      if (called) pending = "call";
      else if (indexed) pending = "item";
      out.emit(text, leaf);
      return;
    }
    const d = dunder(text);
    if (text === "self") leaf = "variable.language.special.self.python";
    else if (text === "cls") leaf = "variable.language.special.cls.python";
    else if (BUILTIN_FUNCTIONS.has(text)) leaf = "support.function.builtin.python";
    else if (BUILTIN_TYPES.has(text)) leaf = "support.type.python";
    else if (isException(text)) leaf = "support.type.exception.python";
    else if (LEGACY.has(text)) leaf = "variable.legacy.builtin.python";
    else if (d && MAGIC_FUNCTIONS.has(d)) leaf = "support.function.magic.python";
    else if (d && MAGIC_VARIABLES.has(d)) leaf = "support.variable.magic.python";
    else if (isCapsName(text)) leaf = "constant.other.caps.python";
    if (called) {
      pending = "call";
      out.emit(text, "meta.function-call.python " + (leaf || "meta.function-call.generic.python"));
    } else if (indexed) {
      pending = "item";
      out.emit(text, "meta.item-access.python " + (leaf || "meta.indexed-name.python"));
    } else out.emit(text, leaf);
  }

  function symbol(s: Segment, nx: Segment | undefined, f: Frame | undefined): void {
    const text = s.text;
    if (text === "(") {
      const p = pending;
      pending = "";
      if (p === "params") {
        push(
          F.Params,
          "meta.function.parameters.python",
          "punctuation.definition.parameters.begin.python",
          "punctuation.definition.parameters.end.python",
          "meta.function.python",
        );
        out.meta = "meta.function.python meta.function.parameters.python";
      } else if (p === "bases") {
        push(
          F.Bases,
          "meta.class.inheritance.python",
          "punctuation.definition.inheritance.begin.python",
          "punctuation.definition.inheritance.end.python",
          "meta.class.python",
        );
        out.meta = "meta.class.python meta.class.inheritance.python";
      } else if (p === "call" || p === "decorator") {
        const around = p === "decorator" ? "meta.function.decorator.python" : metaHere();
        const callMeta = p === "decorator" ? "" : "meta.function-call.python";
        push(
          F.Call,
          (callMeta ? callMeta + " " : "") +
            (p === "decorator"
              ? "meta.function.decorator.arguments.python"
              : "meta.function-call.arguments.python"),
          "punctuation.definition.arguments.begin.python",
          "punctuation.definition.arguments.end.python",
          around,
        );
        out.meta = callMeta ? (around ? around + " " + callMeta : callMeta) : around;
      } else
        push(
          F.Group,
          "",
          "punctuation.parenthesis.begin.python",
          "punctuation.parenthesis.end.python",
        );
      out.emit(text, top()!.begin);
      return;
    }
    if (text === "[") {
      const p = pending;
      pending = "";
      if (p === "item") {
        push(
          F.Item,
          "meta.item-access.python meta.item-access.arguments.python",
          "punctuation.definition.arguments.begin.python",
          "punctuation.definition.arguments.end.python",
        );
        out.meta = metaHere();
        const o = top()!.outer;
        out.meta = o ? o + " meta.item-access.python" : "meta.item-access.python";
      } else
        push(
          F.List,
          "",
          "punctuation.definition.list.begin.python",
          "punctuation.definition.list.end.python",
        );
      out.emit(text, top()!.begin);
      return;
    }
    if (text === "{") {
      pending = "";
      push(
        F.Dict,
        "",
        "punctuation.definition.dict.begin.python",
        "punctuation.definition.dict.end.python",
      );
      out.emit(text, top()!.begin);
      return;
    }
    if ((text === ")" || text === "]" || text === "}") && f) {
      frames.pop();
      if (f.kind === F.Call)
        out.meta = f.outer ? f.outer + " meta.function-call.python" : "meta.function-call.python";
      else if (f.kind === F.Item)
        out.meta = f.outer ? f.outer + " meta.item-access.python" : "meta.item-access.python";
      else if (f.kind === F.Params)
        out.meta = "meta.function.python meta.function.parameters.python";
      else if (f.kind === F.Bases) out.meta = "meta.class.python meta.class.inheritance.python";
      else out.meta = f.outer;
      if (f.kind === F.Call && f.outer === "meta.function.decorator.python") out.meta = f.outer;
      out.emit(text, f.end);
      return;
    }
    pending =
      pending === "params" || pending === "bases"
        ? ""
        : pending === "call" || pending === "item" || pending === "decorator"
          ? ""
          : pending;
    if (text === ",") {
      if (f) {
        f.start = true;
        f.annotation = false;
      }
      if (lambdaDepth === frames.length) lambdaStart = lambdaStart && true;
      out.emit(
        text,
        f?.kind === F.Params
          ? "punctuation.separator.parameters.python"
          : f?.kind === F.Call
            ? "punctuation.separator.arguments.python"
            : lambdaDepth === frames.length && lambdaStart
              ? "meta.lambda-function.python meta.function.lambda.parameters.python punctuation.separator.parameters.python"
              : f?.kind === F.Bases
                ? "punctuation.separator.inheritance.python"
                : "punctuation.separator.element.python",
      );
      return;
    }
    if (text === ":") {
      if (lambdaDepth === frames.length && lambdaStart) {
        lambdaStart = false;
        lambdaDepth = -1;
        out.emit(
          text,
          "meta.lambda-function.python punctuation.section.function.lambda.begin.python",
        );
        return;
      }
      if (f?.kind === F.Params) {
        f.annotation = true;
        out.emit(text, "punctuation.separator.annotation.python");
        return;
      }
      if (!f) {
        if (inDef) {
          inDef = false;
          out.meta = "meta.function.python";
          out.emit(text, "punctuation.section.function.begin.python");
          return;
        }
        if (stmt === "class") {
          out.emit(text, "meta.class.python punctuation.section.class.begin.python");
          return;
        }
        out.emit(text, "punctuation.separator.colon.python");
        return;
      }
      out.emit(
        text,
        f.kind === F.Dict
          ? "punctuation.separator.dict.python"
          : f.kind === F.Item
            ? "punctuation.separator.slice.python"
            : "punctuation.separator.colon.python",
      );
      return;
    }
    if (text === ".") {
      out.emit(
        text,
        isSym(prev, ".") || isSym(nx, ".")
          ? "constant.other.ellipsis.python"
          : "meta.member.access.python punctuation.separator.period.python",
      );
      return;
    }
    if (text === ";") {
      stmtStart = true;
      stmt = "";
      out.emit(text, "punctuation.separator.statement.python");
      return;
    }
    out.emit(text, operatorScope(text, f));
  }

  function operatorScope(text: string, f: Frame | undefined): string {
    if (f?.kind === F.Params) {
      if (text === "=") {
        f.annotation = true;
        return "keyword.operator.python";
      }
      if ((text === "*" || text === "**") && f.start)
        return "keyword.operator.unpacking.parameter.python";
      if (text === "/" && f.start) return "keyword.operator.positional.parameter.python";
    }
    if (f?.kind === F.Call && f.start && (text === "*" || text === "**"))
      return "keyword.operator.unpacking.arguments.python";
    if (lambdaDepth === frames.length && lambdaStart && (text === "*" || text === "**"))
      return "keyword.operator.unpacking.parameter.python";
    switch (text) {
      case "=":
      case ":=":
        return "keyword.operator.assignment.python";
      case "==":
      case "!=":
      case "<":
      case ">":
      case "<=":
      case ">=":
      case "<>":
        return "keyword.operator.comparison.python";
      case "+":
      case "-":
      case "*":
      case "/":
      case "//":
      case "%":
      case "**":
      case "@":
        return "keyword.operator.arithmetic.python";
      case "&":
      case "|":
      case "^":
      case "~":
      case "<<":
      case ">>":
        return "keyword.operator.bitwise.python";
      case "->":
        return "punctuation.separator.annotation.result.python";
    }
    if (text.length >= 2 && text.endsWith("=")) return "keyword.operator.assignment.python";
    return "";
  }
};

/** `r"…"`, `Rb'…'`: a raw string's prefix. */
function isRaw(text: string): boolean {
  for (let i = 0; i < text.length && i < 3; i++) {
    const c = text[i];
    if (c === "r" || c === "R") return true;
    if (c === '"' || c === "'") return false;
  }
  return false;
}

function numberScope(text: string): string {
  const t = text.toLowerCase();
  if (t.endsWith("j")) return "constant.numeric.dec.python"; // imaginary: the `j` is storage.type
  if (t.startsWith("0x")) return "constant.numeric.hex.python";
  if (t.startsWith("0o")) return "constant.numeric.oct.python";
  if (t.startsWith("0b")) return "constant.numeric.bin.python";
  if (t.includes(".") || t.includes("e")) return "constant.numeric.float.python";
  return "constant.numeric.dec.python";
}

/** A string literal: prefix, quotes, body (with escapes and format placeholders). */
function stringScopes(text: string, kind: string, out: Emitter): void {
  let i = 0;
  while (i < text.length && text[i] !== '"' && text[i] !== "'") i++;
  const prefix = text.slice(0, i).toLowerCase();
  const raw = prefix.includes("r");
  const bytes = prefix.includes("b");
  if (i > 0) out.emit(text.slice(0, i), kind + " storage.type.string.python");
  const q = text[i] ?? '"';
  const qlen = text.startsWith(q + q + q, i) ? 3 : 1;
  out.emit(text.slice(i, i + qlen), kind + " punctuation.definition.string.begin.python");
  i += qlen;
  let end = text.length;
  if (end - qlen >= i && text.endsWith(q.repeat(qlen))) end -= qlen;
  else end = text.length;
  body(text, i, end, kind, raw, bytes, out);
  if (end < text.length)
    out.emit(text.slice(end), kind + " punctuation.definition.string.end.python");
}

function body(
  text: string,
  from: number,
  to: number,
  kind: string,
  raw: boolean,
  bytes: boolean,
  out: Emitter,
): void {
  let start = from;
  for (let i = from; i < to; i++) {
    const c = text[i];
    let len = 0;
    let scope = "";
    if (c === "\\" && !raw) {
      len = escapeLength(text, i, to);
      scope = "constant.character.escape.python";
    } else if (c === "%" && !bytes) {
      len = percentLength(text, i, to);
      scope = "constant.character.format.placeholder.other.python";
    } else if ((c === "{" || c === "}") && !bytes) {
      if (text[i + 1] === c) len = 2;
      else if (c === "{") len = braceLength(text, i, to);
      scope = "constant.character.format.placeholder.other.python";
    }
    if (len > 0) {
      out.emit(text.slice(start, i), kind);
      out.emit(text.slice(i, i + len), kind + " " + scope);
      i += len - 1;
      start = i + 1;
    }
  }
  out.emit(text.slice(start, to), kind);
}

const isHex = (c: number) => isDigitCode(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);

function escapeLength(text: string, i: number, to: number): number {
  const c = text[i + 1];
  if (c === undefined || i + 1 >= to) return 0;
  const hex = (n: number) => {
    let k = 0;
    while (k < n && i + 2 + k < to && isHex(text.charCodeAt(i + 2 + k))) k++;
    return k === n ? 2 + n : 0;
  };
  if (c === "x") return hex(2);
  if (c === "u") return hex(4);
  if (c === "U") return hex(8);
  if (c >= "0" && c <= "7") {
    let k = 1;
    while (k < 3 && text[i + 1 + k]! >= "0" && text[i + 1 + k]! <= "7") k++;
    return 1 + k;
  }
  if (c === "N" && text[i + 2] === "{") {
    const close = text.indexOf("}", i + 3);
    return close !== -1 && close < to ? close + 1 - i : 0;
  }
  if ("\\\"'abfnrtv\n".includes(c)) return 2;
  return 0;
}

/** `%(name)-08.3lf`: MagicPython's string-format-percent. */
function percentLength(text: string, i: number, to: number): number {
  let j = i + 1;
  if (text[j] === "(") {
    const close = text.indexOf(")", j);
    if (close === -1 || close >= to) return 0;
    j = close + 1;
  }
  while (j < to && "-+#0 ".includes(text[j]!)) j++;
  while (j < to && ((text[j]! >= "0" && text[j]! <= "9") || text[j] === "*")) j++;
  if (text[j] === ".") {
    j++;
    while (j < to && ((text[j]! >= "0" && text[j]! <= "9") || text[j] === "*")) j++;
  }
  if (j < to && "hlL".includes(text[j]!)) j++;
  return j < to && "diouxXeEfFgGcrsab%".includes(text[j]!) ? j + 1 - i : 0;
}

/** `{}`, `{0}`, `{name.attr[0]!r:>10}`: a replacement field without quotes or braces inside. */
function braceLength(text: string, i: number, to: number): number {
  for (let j = i + 1; j < to && j < i + 64; j++) {
    const c = text[j]!;
    if (c === "}") return j + 1 - i;
    if (c === "{" || c === "'" || c === '"' || c === "\n" || c === "\\") return 0;
  }
  return 0;
}

/** An f-string's pieces (Prism's `string-interpolation`): its strings, braces and code. */
function fstring(
  s: Segment,
  before: Segment | undefined,
  after: Segment | undefined,
  out: Emitter,
): void {
  const meta = "meta.fstring.python";
  const text = s.text;
  if (
    s.type === "string" &&
    !s.outer.includes("interpolation ") &&
    !s.outer.endsWith(" interpolation")
  ) {
    const kind = "string.interpolated.python string.quoted.single.python";
    const first = !before || !before.outer.includes("string-interpolation");
    const last = !after || !after.outer.includes("string-interpolation");
    let i = 0;
    let end = text.length;
    if (first) {
      while (i < text.length && text[i] !== '"' && text[i] !== "'") i++;
      out.emit(text.slice(0, i), meta + " " + kind + " storage.type.string.python");
      const q = text[i];
      const qlen = q !== undefined && text.startsWith(q + q + q, i) ? 3 : 1;
      out.emit(
        text.slice(i, i + qlen),
        meta + " punctuation.definition.string.begin.python " + kind,
      );
      i += qlen;
    }
    let tail = "";
    if (last && end > i) {
      const q = text[end - 1];
      if (q === '"' || q === "'") {
        const qlen = end - 3 >= i && text.endsWith(q + q + q) ? 3 : 1;
        tail = text.slice(end - qlen);
        end -= qlen;
      }
    }
    // `{{` / `}}` and escapes
    let start = i;
    for (let k = i; k < end; k++) {
      const c = text[k];
      let len = 0;
      let sc = "";
      if ((c === "{" || c === "}") && text[k + 1] === c) {
        len = 2;
        sc = "constant.character.format.placeholder.other.python";
      } else if (c === "\\") {
        len = escapeLength(text, k, end);
        sc = "constant.character.escape.python";
      }
      if (len) {
        out.emit(text.slice(start, k), meta + " " + kind);
        out.emit(text.slice(k, k + len), meta + " " + kind + " " + sc);
        k += len - 1;
        start = k + 1;
      }
    }
    out.emit(text.slice(start, end), meta + " " + kind);
    out.emit(tail, meta + " punctuation.definition.string.end.python " + kind);
    return;
  }
  // inside `{…}`
  if (
    s.type === "punctuation" &&
    (text === "{" || text === "}") &&
    s.outer.endsWith("interpolation")
  ) {
    out.emit(text, meta + " constant.character.format.placeholder.other.python");
    return;
  }
  if (s.type === "format-spec" || s.type === "conversion-option") {
    out.emit(text, meta + " storage.type.format.python");
    return;
  }
  if (s.type === "string") {
    stringScopes(text, "string.quoted.single.python", out);
    return;
  }
  out.emit(text, meta + " " + fstringCode(s));
}

function fstringCode(s: Segment): string {
  const t = s.text;
  if (s.type === "number") return numberScope(t);
  if (s.type === "operator")
    return t === "." ? "punctuation.separator.period.python" : "keyword.operator.arithmetic.python";
  if (s.type === "keyword")
    return LOGICAL.has(t) ? "keyword.operator.logical.python" : "keyword.control.flow.python";
  if (s.type === "boolean") return "constant.language.python";
  if (t === ".") return "meta.member.access.python punctuation.separator.period.python";
  if (s.kind === CHAR || s.type === "punctuation") return "";
  if (t === "self") return "variable.language.special.self.python";
  if (BUILTIN_TYPES.has(t)) return "support.type.python";
  if (BUILTIN_FUNCTIONS.has(t)) return "support.function.builtin.python";
  if (s.type === "property-access") return "meta.member.access.python meta.attribute.python";
  if (s.type === "function") return "meta.function-call.python meta.function-call.generic.python";
  return "";
}
