// Java's TextMate scopes, as VS Code's (and Shiki's) Java grammar gives them. That grammar is
// lexical: what a name is (a type, a call, an object, a declared variable) follows from the text
// around it on its line, and its begin/end rules (classes, methods, calls, `new`, declarations)
// nest. So this scoper reads the code's text as the grammar does, without Opal's tokens: a lexer
// takes the literals whole (comments, strings, numbers), and one pass over the lexemes follows the
// grammar's rules with a stack of its contexts, trying each context's patterns in the grammar's
// order (a pattern that matches at the spaces before a lexeme first). Lookaheads read the rest of
// the line, at most WINDOW characters of it: linear.
import type { Emitter } from "./emit";

/** Lexeme kinds: a name, a number, a string, a comment, one other character, spaces. */
const enum K {
  Id,
  Num,
  Str,
  Cmt,
  Op,
  Ws,
}

interface Lex {
  k: K;
  text: string;
  off: number;
}

/** The longest stretch of a line a lookahead reads. */
const WINDOW = 400;
/** The longest meta scope stack a context adds to (about 40 nested contexts). */
const MAX_META = 1000;

const enum C {
  Top,
  Pkg,
  Imp,
  Class,
  ClassBody,
  Inherit,
  Enum,
  EnumBody,
  EnumConsts,
  EnumConst,
  EnumConstBody,
  Record,
  RecordHeader,
  RecordParams,
  RecordBody,
  Method,
  MethodIdent,
  CtorIdent,
  RetType,
  Throws,
  MethodBody,
  FieldInit,
  Block,
  Paren,
  Call,
  Try,
  TryRes,
  TryBody,
  Catch,
  CatchParams,
  CatchType,
  CatchBody,
  Finally,
  FinallyBody,
  Assert,
  New,
  NewAfter,
  InnerClass,
  ArrayInit,
  Var,
  VarLocal,
  Generic,
  TypeArray,
  AnnArgs,
  Module,
  ModuleBody,
}

interface Frame {
  c: C;
  /** The meta scopes inside it (all of them, outermost first). */
  meta: string;
  /** The closing text and its scope, for frames that end on one. */
  close: string;
  closeScope: string;
  /** Inherit: which list it is (INHERIT_ENDS); New: the region after `)` (1) or `]` (2) begun; Method: a record's compact constructor (1). */
  variant: number;
  /** The lexeme it began at. */
  at: number;
}

const MODIFIERS = new Set([
  "public",
  "private",
  "protected",
  "static",
  "final",
  "native",
  "synchronized",
  "abstract",
  "threadsafe",
  "transient",
  "volatile",
  "default",
  "strictfp",
  "sealed",
]);
const PRIMITIVES = new Set([
  "void",
  "boolean",
  "byte",
  "char",
  "short",
  "int",
  "float",
  "long",
  "double",
]);
const MODULE_WORDS = new Set([
  "requires",
  "transitive",
  "exports",
  "opens",
  "to",
  "uses",
  "provides",
  "with",
]);
const CONTROL = new Set([
  "return",
  "yield",
  "break",
  "case",
  "continue",
  "default",
  "do",
  "while",
  "for",
  "switch",
  "if",
  "else",
]);

/** What ends an extends / implements / permits list: a class's, an enum's, a record's. */
const INHERIT_ENDS: ReadonlyArray<ReadonlySet<string>> = [
  new Set(["implements", "permits"]),
  new Set(["implements"]),
  new Set(["extends", "permits"]),
  new Set(["extends"]),
  new Set(["extends", "implements"]),
  new Set(),
];

/** Whether a character (code unit) continues a name: `\w`, `$`, or anything from U+0080 but spaces. */
function isNameChar(c: number): boolean {
  return (
    (c >= 0x61 && c <= 0x7a) ||
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x30 && c <= 0x39) ||
    c === 0x5f ||
    c === 0x24 ||
    (c >= 0x80 && c !== 0xa0 && c !== 0xfeff && !(c >= 0x2000 && c <= 0x200a) && c !== 0x3000)
  );
}
const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isSpaceChar = (c: number) =>
  c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11;

/**
 * The code's lexemes, as the grammar's literals go: comments, strings (to their closing quote,
 * across lines as the grammar's), numbers and names whole; every other character alone.
 */
function lexemes(code: string): Lex[] {
  const out: Lex[] = [];
  const len = code.length;
  let i = 0;
  while (i < len) {
    const c = code.charCodeAt(i);
    let j = i + 1;
    let k: K;
    if (isSpaceChar(c)) {
      while (j < len && isSpaceChar(code.charCodeAt(j))) j++;
      k = K.Ws;
    } else if (c === 0x2f && code.charCodeAt(j) === 0x2f) {
      const e = code.indexOf("\n", j);
      j = e === -1 ? len : e;
      k = K.Cmt;
    } else if (c === 0x2f && code.charCodeAt(j) === 0x2a) {
      const e = code.indexOf("*/", j + 1);
      j = e === -1 ? len : e + 2;
      k = K.Cmt;
    } else if (c === 0x22 || c === 0x27) {
      // to the closing quote (`\.` escapes; `"""` text blocks to `"""`)
      if (c === 0x22 && code.startsWith('""', j)) {
        j += 2;
        for (;;) {
          const e = code.indexOf('"""', j);
          if (e === -1) {
            j = len;
            break;
          }
          let b = 0;
          while (code.charCodeAt(e - 1 - b) === 0x5c) b++;
          if (b % 2 === 0) {
            j = e + 3;
            break;
          }
          j = e + 1;
        }
      } else {
        while (j < len) {
          const d = code.charCodeAt(j);
          if (d === 0x5c && code.charCodeAt(j + 1) !== 10) j += 2;
          else if (d === c) {
            j++;
            break;
          } else j++;
        }
        if (j > len) j = len;
      }
      k = K.Str;
    } else if (
      isDigit(c) ||
      (c === 0x2e && isDigit(code.charCodeAt(j)) && !isNameChar(code.charCodeAt(i - 1)))
    ) {
      // digits, letters, `_`, a fraction (`1.5`, `1.f`, `2.`) and an exponent's sign
      const hex = c === 0x30 && (code.charCodeAt(j) | 0x20) === 0x78;
      let dot = c === 0x2e;
      for (;;) {
        const d = code.charCodeAt(j);
        if (isNameChar(d)) j++;
        else if (d === 0x2e && !dot) {
          const e = code.charCodeAt(j + 1);
          dot = true;
          if (isNameChar(e) ? hex || isDigit(e) || /[dDeEfF]/.test(code[j + 1]!) : e !== 0x2e) j++;
          else break;
        } else if (
          (d === 0x2b || d === 0x2d) &&
          (code.charCodeAt(j - 1) | 0x20) === (hex ? 0x70 : 0x65)
        )
          j++;
        else break;
      }
      k = K.Num;
    } else if (isNameChar(c)) {
      while (j < len && isNameChar(code.charCodeAt(j))) j++;
      k = K.Id;
    } else k = K.Op;
    out.push({ k, text: code.slice(i, j), off: i });
    i = j;
  }
  return out;
}

const isUpperStart = (t: string) => {
  const c = t.charCodeAt(0);
  return (c >= 0x41 && c <= 0x5a) || c === 0x5f;
};
const isWordStart = (t: string) => {
  const c = t.charCodeAt(0);
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f || c === 0x24;
};

// the grammar's numbers, whole
const HEX_RE =
  /^0[Xx](?:[\dA-Fa-f](?:[\dA-Fa-f_]*[\dA-Fa-f])?[Ll]?|(?:[\dA-Fa-f](?:[\dA-Fa-f_]*[\dA-Fa-f])?\.?|(?:[\dA-Fa-f](?:[\dA-Fa-f_]*[\dA-Fa-f])?)?\.[\dA-Fa-f](?:[\dA-Fa-f_]*[\dA-Fa-f])?)[Pp][-+]?\d(?:[\d_]*\d)?[DFdf]?)$/;
const BINARY_RE = /^0[Bb][01](?:[01_]*[01])?[Ll]?$/;
const OCTAL_RE = /^0[0-7](?:[0-7_]*[0-7])?[Ll]?$/;
const D = "\\d(?:[\\d_]*\\d)?";
const E = "[Ee][-+]?" + D;
const DECIMAL_RE = new RegExp(
  `^(?:${D}\\.|${D}\\.${E}[DFdf]?|${D}\\.(?:${E})?[DFdf]|${D}\\.${D}(?:${E})?[DFdf]?|\\.${D}(?:${E})?[DFdf]?|${D}${E}[DFdf]?|${D}(?:${E})?[DFdf]|(?:0|[1-9](?:[\\d_]*\\d)?)[Ll]?)$`,
);
const PKG_KEYWORDS = new Set(
  "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new non-sealed package permits private protected public return sealed short static strictfp super switch syncronized this throw throws transient try void volatile while yield true false null".split(
    " ",
  ),
);

const CLASS_RE = /^\w?[-\w\s]*\b(?:class|(?<!@)interface|enum)\s+[$\w]/;
const RECORD_RE = /^\w?[\w\s]*\brecord\s+[$\w]/;
const ENUM_RE = /^[\w\s]*\benum\s+\w/;
const VAR_RE =
  /^(?:(?:void|boolean|byte|char|short|int|float|long|double)|(?=((?:\w+\.)*[A-Z_]+\w*))\1)\b\s*(?:<[\],.<>?[\w\s]*>)?\s*(?:\[\])*\s+[$A-Za-z_][$\w]*(?:[\]$,[\w][\],[\w\s]*)?\s*[:;=]/;
const VAR_LOCAL_RE = /^var\s+[$A-Za-z_][$\w]*\s*[:;=]/;
const RET_TYPE_RE = /^\w.*\s\w+\s*\(/;
const JAVADOC_RE =
  /@(?:author|deprecated|return|see|serial|since|version)\b|(@param)[ \t]+(\S+)|(@(?:exception|throws))[ \t]+(\S+)|\{(@link)[ \t]+(\S+)?#([$\w]+[ \t]*\([^()\n]*\))[^\n]*?\}/g;

export function java(code: string, out: Emitter): void {
  const L = lexemes(code);
  const n = L.length;
  // the next lexeme that isn't a space, and whether a line break comes before it
  const nx = new Int32Array(n + 1);
  const nxBreak = new Uint8Array(n + 1);
  nx[n] = n;
  for (let i = n - 1; i >= 0; i--) {
    const l = L[i + 1];
    if (l !== undefined && l.k === K.Ws) {
      nx[i] = nx[i + 1]!;
      nxBreak[i] = nxBreak[i + 1]! | (l.text.includes("\n") ? 1 : 0);
    } else {
      nx[i] = i + 1;
      nxBreak[i] = 0;
    }
  }
  // where each lexeme's line ends
  const eol = new Int32Array(n);
  {
    let e = code.length;
    for (let i = n - 1; i >= 0; i--) {
      const l = L[i]!;
      const at = l.k === K.Ws || l.k === K.Cmt || l.k === K.Str ? l.text.indexOf("\n") : -1;
      if (at !== -1) e = l.off + at;
      eol[i] = e;
    }
  }
  /** The rest of lexeme i's line (its line break included), at most WINDOW characters. */
  const rest = (i: number) => {
    const e = eol[i]!;
    const r = code.slice(L[i]!.off, Math.min(e + 1, L[i]!.off + WINDOW));
    return e === code.length ? r + "\n" : r;
  };
  /** The next lexeme on the same line (n if none). */
  const next = (i: number) => (nxBreak[i] ? n : nx[i]!);
  const at = (i: number) => (i >= 0 && i < n ? L[i]!.text : "");
  /** Whether lexeme i starts its line (only spaces before it). */
  const lineStart = (i: number) => {
    const p = L[i - 1];
    return i === 0 || (p !== undefined && p.k === K.Ws && (p.text.includes("\n") || i === 1));
  };
  /** Lexemes i, i+1, … are these single characters, adjacent. */
  const chars = (i: number, s: string) => {
    for (let k = 0; k < s.length; k++) if (at(i + k) !== s[k]) return false;
    return true;
  };

  const frames: Frame[] = [{ c: C.Top, meta: "", close: "", closeScope: "", variant: 0, at: -1 }];
  let top = frames[0]!;
  /** The lexeme being looked at; a rule begun again there, without advancing, stops the line. */
  let cur = 0;
  let stuck = false;
  const push = (c: C, own: string, close = "", closeScope = "", variant = 0) => {
    if (top.c === c && top.at === cur) {
      // vscode-textmate's guard against an endless loop: the rest of the line in this context
      stuck = true;
      return;
    }
    // (meta scopes stop growing past a depth no real code reaches: linear time on any nesting)
    const meta =
      own && top.meta.length < MAX_META ? (top.meta ? top.meta + " " + own : own) : top.meta;
    frames.push((top = { c, meta, close, closeScope, variant, at: cur }));
    out.meta = meta;
  };
  const pop = () => {
    frames.pop();
    top = frames[frames.length - 1]!;
    out.meta = top.meta;
  };
  const emit = (i: number, scope: string) => out.emit(L[i]!.text, scope);

  let i = 0;
  /** The last lexeme consumed that isn't a space. */
  let last = -1;
  while (i < n) {
    const l = L[i]!;
    if (l.k === K.Ws) {
      if (top.c === C.Assert && l.text.includes("\n")) pop();
      out.space(l.text);
      i++;
      continue;
    }
    // the innermost context's end first (zero-width ends pop and look again)
    if (ends(i)) continue;
    const before = i;
    cur = i;
    if (l.k === K.Cmt) {
      comment(i);
      i++;
    } else i = dispatch(i);
    if (stuck) {
      stuck = false;
      for (i = before; i < n && !(L[i]!.k === K.Ws && L[i]!.text.includes("\n")); i++)
        out.emit(L[i]!.text, "");
    }
    if (i > before) last = i - 1;
  }

  /** Whether the top frame ends here: a zero-width end pops (and returns true to look again); a closing lexeme is emitted. */
  function ends(i: number): boolean {
    const t = L[i]!.text;
    const k = L[i]!.k;
    switch (top.c) {
      case C.Top:
        return false;
      case C.Pkg:
      case C.Imp:
        if (t === ";") {
          emit(i, "punctuation.terminator.java");
          pop();
          close(i);
          return true;
        }
        return false;
      case C.ClassBody:
      case C.ModuleBody:
      case C.EnumBody:
      case C.RecordBody:
      case C.MethodBody:
      case C.TryBody:
      case C.CatchBody:
      case C.FinallyBody:
        if (t === "}" && k === K.Op) {
          pop();
          return true;
        }
        return false;
      case C.EnumConsts:
        if ((t === "}" || t === ";") && k === K.Op) {
          pop();
          return true;
        }
        return false;
      case C.EnumConst:
        if ((t === "}" || t === ";") && k === K.Op) {
          pop();
          return true;
        }
        if (t === "," && k === K.Op) {
          emit(i, "punctuation.separator.delimiter.java");
          pop();
          close(i);
          return true;
        }
        return false;
      case C.Inherit:
        if ((t === "{" && k === K.Op) || (k === K.Id && INHERIT_ENDS[top.variant]!.has(t))) {
          pop();
          return true;
        }
        return false;
      case C.Method:
        if (t === ";" && k === K.Op) {
          pop();
          return true;
        }
        break;
      case C.CtorIdent:
      case C.RecordHeader:
        if (t === "{" && k === K.Op) {
          pop();
          return true;
        }
        return false;
      case C.RetType:
        if (
          k === K.Id &&
          L[i - 1] !== undefined &&
          L[i - 1]!.k === K.Ws &&
          at(next(i)) === "(" &&
          /^\w/.test(t)
        ) {
          pop();
          return true;
        }
        return false;
      case C.Throws:
        if ((t === ";" || t === "{") && k === K.Op) {
          pop();
          return true;
        }
        return false;
      case C.FieldInit:
        if (t === ";" && k === K.Op) {
          pop();
          return true;
        }
        return false;
      case C.CatchType:
        if (t === ")" && k === K.Op) {
          pop();
          return true;
        }
        if (t === "|" && k === K.Op) {
          emit(i, "punctuation.catch.separator.java");
          pop();
          close(i);
          return true;
        }
        return false;
      case C.New:
      case C.NewAfter:
        if (k === K.Op && newEnds(i)) {
          pop();
          return true;
        }
        return false;
      case C.Var:
      case C.VarLocal:
        if ((t === ":" || t === ";" || t === "=") && k === K.Op) {
          pop();
          return true;
        }
        return false;
      case C.TypeArray:
        if (t !== "[") {
          pop();
          return true;
        }
        return false;
    }
    if (top.close && t === top.close && k === K.Op) {
      emit(i, top.closeScope);
      pop();
      close(i);
      return true;
    }
    return false;
  }

  /** After a closing lexeme: on to the next one. */
  function close(at: number): void {
    i = at + 1;
    last = at;
  }

  function newEnds(i: number): boolean {
    const t = L[i]!.text;
    switch (t) {
      case "]":
      case ")":
      case "*":
      case "+":
      case ",":
      case "-":
      case ".":
      case ":":
      case ";":
      case "?":
      case "}":
      case "!":
      case "%":
      case "&":
      case "=":
      case "^":
      case "|":
        return true;
      case "/":
        return true;
    }
    return false;
  }

  /** Handles lexeme i in the top frame's patterns; returns the index after what it consumed. */
  function dispatch(i: number): number {
    const l = L[i]!;
    switch (top.c) {
      case C.Top:
        if (l.k === K.Id && l.text === "package") {
          push(C.Pkg, "meta.package.java");
          emit(i, "keyword.other.package.java");
          return i + 1;
        }
        if (l.k === K.Id && l.text === "import" && L[i + 1]?.k === K.Ws) {
          push(C.Imp, "meta.import.java");
          emit(i, "keyword.other.import.java");
          let j = i + 1;
          if (at(nx[i]!) === "static" && L[nx[i]! + 1]?.k === K.Ws) {
            out.space(L[i + 1]!.text);
            j = nx[i]!;
            emit(j, "storage.modifier.java");
            j++;
          }
          return j;
        }
        if (l.k === K.Id && (l.text === "module" || l.text === "open")) {
          // ((open)\s)?(module)\s+(\w+)
          let j = i;
          if (l.text === "open" && at(i + 2) === "module" && L[i + 1]!.k === K.Ws) j = i + 2;
          const name = nx[j]!;
          if (
            at(j) === "module" &&
            L[j + 1]?.k === K.Ws &&
            !nxBreak[j] &&
            name < n &&
            (L[name]!.k === K.Id || L[name]!.k === K.Num)
          ) {
            push(
              C.Module,
              "meta.module.java",
              "}",
              "punctuation.section.module.end.bracket.curly.java",
            );
            for (let k = i; k < name; k++)
              if (L[k]!.k === K.Ws) out.space(L[k]!.text);
              else emit(k, "storage.modifier.java");
            emit(name, "entity.name.type.module.java");
            return name + 1;
          }
        }
        return code_(i);
      case C.Module:
        if (l.k === K.Op && l.text === "{") {
          emit(i, "punctuation.section.module.begin.bracket.curly.java");
          push(C.ModuleBody, "meta.module.body.java");
          return i + 1;
        }
        return plain(i);
      case C.ModuleBody:
        return plain(i, MODULE_WORDS.has(l.text) ? "keyword.module.java" : "");
      case C.Pkg:
      case C.Imp:
        return statement(i);
      case C.Class:
        return classHeader(i);
      case C.Inherit:
        return inherited(i);
      case C.ClassBody:
      case C.InnerClass:
      case C.EnumConstBody:
        return classBody(i);
      case C.RecordBody:
        if (recordCtor(i)) return i;
        return classBody(i);
      case C.Enum:
        return enumHeader(i);
      case C.EnumBody:
        return classBody(i);
      case C.EnumConsts:
        if (l.k === K.Id || l.k === K.Num) {
          push(C.EnumConst, "");
          emit(i, "constant.other.enum.java");
          return i + 1;
        }
        return plain(i);
      case C.EnumConst:
        if (l.text === "(" && l.k === K.Op) {
          push(C.Paren, "", ")", "punctuation.bracket.round.java");
          emit(i, "punctuation.bracket.round.java");
          return i + 1;
        }
        if (l.text === "{" && l.k === K.Op) {
          emit(i, "punctuation.bracket.curly.java");
          push(C.EnumConstBody, "", "}", "punctuation.bracket.curly.java");
          return i + 1;
        }
        return plain(i);
      case C.Record:
        return record(i);
      case C.RecordHeader:
        return recordHeader(i);
      case C.Method:
        return method(i);
      case C.MethodIdent:
        return parameters(i);
      case C.CtorIdent:
        return plain(i);
      case C.RetType:
        return allTypes(i) || parens(i) || plain(i);
      case C.Throws:
        if (l.text === "," && l.k === K.Op) {
          emit(i, "punctuation.separator.delimiter.java");
          return i + 1;
        }
        if (l.k === K.Id && isWordStart(l.text)) return dotted(i, "storage.type.java", true);
        return plain(i);
      case C.Try:
        if (l.text === "(" && l.k === K.Op) {
          push(
            C.TryRes,
            "meta.try.resources.java",
            ")",
            "punctuation.section.try.resources.end.bracket.round.java",
          );
          emit(i, "punctuation.section.try.resources.begin.bracket.round.java");
          return i + 1;
        }
        if (l.text === "{" && l.k === K.Op) {
          emit(i, "punctuation.section.try.begin.bracket.curly.java");
          push(C.TryBody, "meta.try.body.java");
          return i + 1;
        }
        return plain(i);
      case C.Catch:
        if (l.text === "(" && l.k === K.Op) {
          emit(i, "punctuation.definition.parameters.begin.bracket.round.java");
          push(C.CatchParams, "meta.catch.parameters.java");
          return i + 1;
        }
        if (l.text === "{" && l.k === K.Op) {
          emit(i, "punctuation.section.catch.begin.bracket.curly.java");
          push(C.CatchBody, "meta.catch.body.java");
          return i + 1;
        }
        return plain(i);
      case C.CatchParams:
        if (l.text === ")" && l.k === K.Op) {
          pop();
          emit(i, "punctuation.definition.parameters.end.bracket.round.java");
          return i + 1;
        }
        if (l.k === K.Id && MODIFIERS.has(l.text)) {
          emit(i, "storage.modifier.java");
          return i + 1;
        }
        if (l.k === K.Id && isWordStart(l.text)) {
          push(C.CatchType, "");
          return dotted(i, "storage.type.java", true);
        }
        return plain(i);
      case C.CatchType:
        if (l.k === K.Id || l.k === K.Num) {
          emit(i, "variable.parameter.java");
          return i + 1;
        }
        return plain(i);
      case C.Finally:
        if (l.text === "{" && l.k === K.Op) {
          emit(i, "punctuation.section.finally.begin.bracket.curly.java");
          push(C.FinallyBody, "meta.finally.body.java");
          return i + 1;
        }
        return plain(i);
      case C.Assert:
        if (l.text === ":" && l.k === K.Op) {
          emit(i, "keyword.operator.assert.expression-separator.java");
          return i + 1;
        }
        return code_(i);
      case C.New:
        return newPatterns(i);
      case C.NewAfter:
        if (l.text === "{" && l.k === K.Op) {
          if (top.variant === 1) {
            push(
              C.InnerClass,
              "meta.inner-class.java",
              "}",
              "punctuation.section.inner-class.end.bracket.curly.java",
            );
            emit(i, "punctuation.section.inner-class.begin.bracket.curly.java");
          } else {
            push(
              C.ArrayInit,
              "meta.array-initializer.java",
              "}",
              "punctuation.section.array-initializer.end.bracket.curly.java",
            );
            emit(i, "punctuation.section.array-initializer.begin.bracket.curly.java");
          }
          return i + 1;
        }
        return plain(i);
      case C.Var:
        return defName(i, true) || allTypes(i) || code_(i);
      case C.VarLocal:
        if (l.k === K.Id && l.text === "var") {
          emit(i, "storage.type.local.java");
          return i + 1;
        }
        return defName(i, false) || code_(i);
      case C.Generic:
        return generic(i);
      case C.TypeArray:
        return parens(i) || plain(i);
      case C.AnnArgs:
        if (l.k === K.Id && at(next(i)) === "=" && at(next(i) + 1) !== "=") {
          emit(i, "constant.other.key.java");
          return i + 1;
        }
        if (l.text === "=" && l.k === K.Op && at(i + 1) !== "=") {
          emit(i, "keyword.operator.assignment.java");
          return i + 1;
        }
        return code_(i);
      default:
        // FieldInit, Block, Paren, Call, TryRes, bodies, RecordParams, ArrayInit
        return code_(i);
    }
  }

  function plain(i: number, scope = ""): number {
    emit(i, scope);
    return i + 1;
  }

  /** `package a.b;` / `import a.b.*;`: their names. */
  function statement(i: number): number {
    const l = L[i]!;
    const content =
      top.c === C.Pkg ? "storage.modifier.package.java" : "storage.modifier.import.java";
    const invalid = content + " invalid.illegal.character_not_allowed_here.java";
    let p = i - 1;
    while (p >= 0 && L[p]!.k === K.Ws) p--;
    if (l.k === K.Op && l.text === ".") {
      // `..`, and a `.` before `;`
      out.emit(
        ".",
        at(p) === "." || at(nx[i]!) === ";" ? invalid : content + " punctuation.separator.java",
      );
      return i + 1;
    }
    if (top.c === C.Imp && l.k === K.Op && l.text === "*") {
      out.emit("*", at(p) === "." ? content + " variable.language.wildcard.java" : invalid);
      return i + 1;
    }
    if (l.k === K.Num || (l.k === K.Op && l.text === "-")) {
      const t = l.text;
      const d = l.k === K.Num ? (/^\d+/.exec(t)?.[0].length ?? 0) : 1;
      out.emit(t.slice(0, d), invalid);
      out.emit(t.slice(d), content);
      return i + 1;
    }
    if (l.k === K.Id && l.text === "_" && (at(nx[i]!) === "." || at(nx[i]!) === ";")) {
      out.emit("_", invalid);
      return i + 1;
    }
    if (l.k === K.Id && PKG_KEYWORDS.has(l.text) && !(top.c === C.Pkg && /[A-Z]/.test(l.text))) {
      out.emit(l.text, invalid);
      return i + 1;
    }
    if (top.c === C.Pkg && l.k === K.Id && /[A-Z]/.test(l.text)) {
      // capital letters: deprecated in a package's name
      const t = l.text;
      let s = 0;
      for (const m of t.matchAll(/[A-Z]+/g)) {
        out.emit(t.slice(s, m.index), content);
        out.emit(m[0], content + " invalid.deprecated.package_name_not_lowercase.java");
        s = m.index + m[0].length;
      }
      out.emit(t.slice(s), content);
      return i + 1;
    }
    out.emit(l.text, content);
    return i + 1;
  }

  function comment(i: number): void {
    const t = L[i]!.text;
    if (top.c === C.Pkg || top.c === C.Imp) {
      // inside the statement's name
      const meta = out.meta;
      out.meta =
        meta +
        (top.c === C.Pkg ? " storage.modifier.package.java" : " storage.modifier.import.java");
      const c = top.c;
      top.c = C.Block;
      comment(i);
      top.c = c;
      out.meta = meta;
      return;
    }
    if (t.startsWith("//")) {
      out.emit("//", "comment.line.double-slash.java punctuation.definition.comment.java");
      out.emit(t.slice(2), "comment.line.double-slash.java");
      return;
    }
    if (t === "/**/") {
      out.emit(t, "comment.block.empty.java punctuation.definition.comment.java");
      return;
    }
    const javadocHere =
      t.startsWith("/**") &&
      lineStart(i) &&
      (top.c === C.Top ||
        top.c === C.ModuleBody ||
        top.c === C.ClassBody ||
        top.c === C.InnerClass ||
        top.c === C.EnumBody ||
        top.c === C.EnumConsts ||
        top.c === C.EnumConst ||
        top.c === C.EnumConstBody ||
        top.c === C.RecordBody);
    const closed = t.length >= 4 && t.endsWith("*/");
    if (!javadocHere) {
      out.emit("/*", "comment.block.java punctuation.definition.comment.java");
      out.emit(t.slice(2, closed ? -2 : undefined), "comment.block.java");
      if (closed) out.emit("*/", "comment.block.java punctuation.definition.comment.java");
      return;
    }
    const kind = "comment.block.javadoc.java";
    out.emit("/**", kind + " punctuation.definition.comment.java");
    const body = t.slice(3, closed ? -2 : undefined);
    let s = 0;
    for (const m of body.matchAll(JAVADOC_RE)) {
      out.emit(body.slice(s, m.index), kind);
      const kw = kind + " keyword.other.documentation.javadoc.java";
      if (m[1] !== undefined) {
        out.emit(m[1], kw);
        out.emit(m[0].slice(m[1].length, m[0].length - m[2]!.length), kind);
        out.emit(m[2]!, kind + " variable.parameter.java");
      } else if (m[3] !== undefined) {
        out.emit(m[3], kw);
        out.emit(m[0].slice(m[3].length, m[0].length - m[4]!.length), kind);
        out.emit(m[4]!, kind + " entity.name.type.class.java");
      } else if (m[5] !== undefined) {
        // {@link Type#member(…)…}
        const whole = m[0];
        out.emit("{", kind);
        out.emit(m[5], kw);
        let p = 1 + m[5].length;
        const ty = m[6];
        const sp = whole.slice(p).match(/^[ \t]+/)![0];
        out.emit(sp, kind);
        p += sp.length;
        if (ty !== undefined) {
          out.emit(ty, kind + " entity.name.type.class.java");
          p += ty.length;
        }
        out.emit("#", kind);
        p++;
        out.emit(m[7]!, kind + " variable.parameter.java");
        p += m[7]!.length;
        out.emit(whole.slice(p), kind);
      } else out.emit(m[0], kw);
      s = m.index + m[0].length;
    }
    out.emit(body.slice(s), kind);
    if (closed) out.emit("*/", kind + " punctuation.definition.comment.java");
  }

  function string(i: number): void {
    const t = L[i]!.text;
    const q = t[0]!;
    const triple = t.startsWith('"""');
    const kind = triple
      ? "string.quoted.triple.java"
      : q === "'"
        ? "string.quoted.single.java"
        : "string.quoted.double.java";
    const open = triple ? 3 : 1;
    out.emit(t.slice(0, open), kind + " punctuation.definition.string.begin.java");
    const closed = t.length >= open * 2 && t.endsWith(triple ? '"""' : q);
    const body = t.slice(open, closed ? t.length - open : undefined);
    let s = 0;
    for (let k = 0; k < body.length; k++) {
      if (body[k] !== "\\" || k + 1 >= body.length) continue;
      const len = triple && body.startsWith('"""', k + 1) && body[k + 4] !== '"' ? 4 : 2;
      out.emit(body.slice(s, k), kind);
      out.emit(body.slice(k, k + len), kind + " constant.character.escape.java");
      k += len - 1;
      s = k + 1;
    }
    out.emit(body.slice(s), kind);
    if (closed)
      out.emit(t.slice(t.length - open), kind + " punctuation.definition.string.end.java");
  }

  function number(i: number): void {
    const t = L[i]!.text;
    if (t[0] === "." && !DECIMAL_RE.test(t)) {
      // not a number: a property's `.` and an invalid name
      out.emit(".", "punctuation.separator.period.java");
      out.emit(t.slice(1), "invalid.illegal.identifier.java");
      return;
    }
    out.emit(
      t,
      HEX_RE.test(t)
        ? "constant.numeric.hex.java"
        : BINARY_RE.test(t)
          ? "constant.numeric.binary.java"
          : OCTAL_RE.test(t)
            ? "constant.numeric.octal.java"
            : DECIMAL_RE.test(t)
              ? "constant.numeric.decimal.java"
              : "",
    );
  }

  /** `@Name`, `@Name(…)`, `@interface Name`. */
  function annotation(i: number): number {
    const meta = "meta.declaration.annotation.java";
    let j = i + 1;
    while (j < n && L[j]!.k === K.Ws && !L[j]!.text.includes("\n")) j++;
    // `@a.b.C(`: everything up to `(` or a space is the name
    let e = j;
    while (e < n && L[e]!.k !== K.Ws && L[e]!.text !== "(" && L[e]!.k !== K.Cmt) e++;
    if (e > j && at(e) === "(" && L[e]!.k === K.Op) {
      push(
        C.AnnArgs,
        meta,
        ")",
        "punctuation.definition.annotation-arguments.end.bracket.round.java",
      );
      emit(i, "punctuation.definition.annotation.java");
      for (let k = i + 1; k < j; k++) out.space(L[k]!.text);
      let name = "";
      for (let k = j; k < e; k++) name += L[k]!.text;
      out.emit(name, "storage.type.annotation.java");
      emit(e, "punctuation.definition.annotation-arguments.begin.bracket.round.java");
      return e + 1;
    }
    const outer = top.meta;
    out.meta = outer ? outer + " " + meta : meta;
    if (at(j) === "interface" && L[j + 1]?.k === K.Ws) {
      emit(i, "punctuation.definition.annotation.java");
      for (let k = i + 1; k < j; k++) out.space(L[k]!.text);
      emit(j, "storage.modifier.java");
      let k = j + 1;
      while (k < n && L[k]!.k === K.Ws && !L[k]!.text.includes("\n")) out.space(L[k++]!.text);
      if (k < n && L[k]!.k === K.Id) emit(k++, "storage.type.annotation.java");
      out.meta = outer;
      return k;
    }
    if (j < n && (L[j]!.k === K.Id || L[j]!.k === K.Num)) {
      emit(i, "punctuation.definition.annotation.java");
      for (let k = i + 1; k < j; k++) out.space(L[k]!.text);
      emit(j, "storage.type.annotation.java");
      out.meta = outer;
      return j + 1;
    }
    out.meta = outer;
    return plain(i);
  }

  /**
   * A dotted name from i (`a.b.C`, spaces around the dots), all of it in one scope (`dots`: the
   * dots too, as one name; else `.` is punctuation.separator.period).
   */
  function dotted(i: number, scope: string, whole: boolean): number {
    let j = i;
    emit(j++, scope);
    while (at(j) === "." && L[j + 1]?.k === K.Id) {
      if (whole) emit(j, scope);
      else emit(j, "punctuation.separator.period.java");
      emit(j + 1, scope);
      j += 2;
    }
    return j;
  }

  /**
   * object-types: a dotted name whose last part starts with a capital, before `[` (an array
   * type), `<`, or a name / line end / `...`. Returns the index after it, or 0.
   */
  function objectType(i: number): number {
    // the dotted chain: lexeme indexes of its names
    const names: number[] = [i];
    let j = i;
    for (;;) {
      const d = next(j);
      if (at(d) !== "." || L[d]!.k !== K.Op) break;
      const m = next(d);
      if (m >= n || L[m]!.k !== K.Id || !isWordStart(L[m]!.text)) break;
      names.push(m);
      j = m;
    }
    // patterns in order, each with the longest chain that ends in a capitalised name
    for (let p = 0; p < 3; p++)
      for (let c = names.length - 1; c >= 0; c--) {
        const last = names[c]!;
        if (!isUpperStart(L[last]!.text)) continue;
        const after = next(last);
        const a = at(after);
        let ok: boolean;
        if (p === 0) ok = a === "[";
        else if (p === 1) ok = a === "<";
        else
          ok =
            after >= n ||
            nxBreak[last] === 1 ||
            (L[after]!.k === K.Id && isWordStart(a)) ||
            (a === "." && chars(after, "..."));
        if (!ok) continue;
        for (let k = i; k <= last; k++) {
          const lk = L[k]!;
          if (lk.k === K.Ws) out.space(lk.text);
          else if (k === last && p === 0) emit(k, "storage.type.object.array.java");
          else if (lk.k === K.Op) emit(k, "punctuation.separator.period.java");
          else emit(k, "storage.type.java");
        }
        if (p === 0) push(C.TypeArray, "");
        return last + 1;
      }
    return 0;
  }

  /** all-types: primitive arrays, primitives, object types (generics first). */
  function allTypes(i: number): number {
    const l = L[i]!;
    if (l.k === K.Op && l.text === "<") return generics(i);
    if (l.k !== K.Id) return 0;
    if (PRIMITIVES.has(l.text)) {
      if (at(next(i)) === "[") {
        emit(i, "storage.type.primitive.array.java");
        push(C.TypeArray, "");
        return i + 1;
      }
      emit(i, "storage.type.primitive.java");
      return i + 1;
    }
    if (!isWordStart(l.text)) return 0;
    return objectType(i);
  }

  function generics(i: number): number {
    push(C.Generic, "", ">", "punctuation.bracket.angle.java");
    emit(i, "punctuation.bracket.angle.java");
    return i + 1;
  }

  function generic(i: number): number {
    const l = L[i]!;
    if (l.k === K.Id) {
      if (l.text === "extends" || l.text === "super") {
        emit(i, "storage.modifier." + l.text + ".java");
        return i + 1;
      }
      if (at(next(i)) === "<" && at(i - 1) !== ".") {
        emit(i, "storage.type.java");
        return i + 1;
      }
      if (PRIMITIVES.has(l.text) && at(next(i)) === "[") {
        emit(i, "storage.type.primitive.array.java");
        push(C.TypeArray, "");
        return i + 1;
      }
      if (isWordStart(l.text)) {
        emit(i, "storage.type.generic.java");
        return i + 1;
      }
      return plain(i);
    }
    if (l.k === K.Op)
      switch (l.text) {
        case "?":
          emit(i, "storage.type.generic.wildcard.java");
          return i + 1;
        case "&":
          emit(i, "punctuation.separator.types.java");
          return i + 1;
        case ",":
          emit(i, "punctuation.separator.delimiter.java");
          return i + 1;
        case ".":
          emit(i, "punctuation.separator.period.java");
          return i + 1;
        case "<":
          return generics(i);
      }
    return parens(i) || plain(i);
  }

  /** parens: `(…)`, `[…]`, `{…}` with code inside. */
  function parens(i: number): number {
    const t = L[i]!.text;
    if (L[i]!.k !== K.Op) return 0;
    const kind = t === "(" ? "round" : t === "[" ? "square" : t === "{" ? "curly" : "";
    if (!kind) return 0;
    const scope = "punctuation.bracket." + kind + ".java";
    push(C.Paren, "", t === "(" ? ")" : t === "[" ? "]" : "}", scope);
    emit(i, scope);
    return i + 1;
  }

  /** A declared name: before `[]`s and `,` `:` `;` `=` (`comma`: `,` too). */
  function defName(i: number, comma: boolean): number {
    const l = L[i]!;
    if (l.k !== K.Id || !isWordStart(l.text)) return 0;
    let j = next(i);
    while (at(j) === "[" && at(j + 1) === "]") j = next(j + 1);
    const a = at(j);
    if (a === ":" || a === ";" || a === "=" || (comma && a === ",")) {
      emit(i, "variable.other.definition.java");
      return i + 1;
    }
    return 0;
  }

  function parameters(i: number): number {
    const l = L[i]!;
    if (l.k === K.Id && l.text === "final") {
      emit(i, "storage.modifier.java");
      return i + 1;
    }
    if (l.k === K.Op && l.text === "@") return annotation(i);
    const t = allTypes(i);
    if (t) return t;
    if (l.k === K.Str) {
      string(i);
      return i + 1;
    }
    if (l.k === K.Id || l.k === K.Num) {
      emit(i, "variable.parameter.java");
      return i + 1;
    }
    if (l.k === K.Op) {
      if (l.text === ",") {
        emit(i, "punctuation.separator.delimiter.java");
        return i + 1;
      }
      if (chars(i, "...")) {
        out.emit("...", "punctuation.definition.parameters.varargs.java");
        return i + 3;
      }
    }
    return parens(i) || plain(i);
  }

  function modifier(i: number): number {
    const l = L[i]!;
    if (l.k !== K.Id) return 0;
    if (MODIFIERS.has(l.text)) {
      emit(i, "storage.modifier.java");
      return i + 1;
    }
    if (l.text === "non" && chars(i + 1, "-") && at(i + 2) === "sealed") {
      out.emit("non-sealed", "storage.modifier.java");
      return i + 3;
    }
    return 0;
  }

  /** The `class` / `interface` / `enum` lookahead (the line from here). */
  function classAhead(i: number): boolean {
    const l = L[i]!;
    if (l.k !== K.Id && !(l.k === K.Op && l.text === "-")) return false;
    const r = rest(i);
    return (
      (r.includes("class") || r.includes("interface") || r.includes("enum")) && CLASS_RE.test(r)
    );
  }

  function recordAhead(i: number): boolean {
    if (L[i]!.k !== K.Id) return false;
    const r = rest(i);
    return r.includes("record") && RECORD_RE.test(r);
  }

  function enumAhead(i: number): boolean {
    const l = L[i]!;
    if (l.k !== K.Id || !lineStart(i)) return false;
    const r = rest(i);
    return r.includes("enum") && ENUM_RE.test(r);
  }

  /** enums: `^\s*([\w\s]*)(enum)\s+(\w+)`: modifiers, `enum`, the name. */
  function enumBegin(i: number): number {
    push(C.Enum, "meta.enum.java", "}", "punctuation.section.enum.end.bracket.curly.java");
    let j = i;
    while (j < n && L[j]!.text !== "enum") {
      const lj = L[j]!;
      if (lj.k === K.Ws) out.space(lj.text);
      else if (!modifier(j)) emit(j, "");
      j++;
    }
    emit(j, "storage.modifier.java");
    j = nx[j]!;
    for (let k = j - 1; L[k]!.k === K.Ws; k--) out.space(L[k]!.text);
    emit(j, "entity.name.type.enum.java");
    return j + 1;
  }

  function enumHeader(i: number): number {
    const l = L[i]!;
    if (l.k === K.Id && l.text === "extends") {
      push(C.Inherit, "meta.definition.class.inherited.classes.java", "", "", 1);
      emit(i, "storage.modifier.extends.java");
      return i + 1;
    }
    if (l.k === K.Id && l.text === "implements") {
      push(C.Inherit, "meta.definition.class.implemented.interfaces.java", "", "", 3);
      emit(i, "storage.modifier.implements.java");
      return i + 1;
    }
    if (l.k === K.Op && l.text === "{") {
      emit(i, "punctuation.section.enum.begin.bracket.curly.java");
      push(C.EnumBody, "");
      push(C.EnumConsts, "");
      return i + 1;
    }
    return plain(i);
  }

  function classHeader(i: number): number {
    const l = L[i]!;
    const m = modifier(i);
    if (m) return m;
    if (l.k === K.Op && l.text === "<") return generics(i);
    if (
      l.k === K.Id &&
      (l.text === "class" || l.text === "interface" || l.text === "enum") &&
      at(i - 1) !== "@" &&
      L[i + 1]?.k === K.Ws &&
      !nxBreak[i] &&
      (L[nx[i]!]?.k === K.Id || L[nx[i]!]?.k === K.Num)
    ) {
      const outer = top.meta;
      out.meta = outer + " meta.class.identifier.java";
      emit(i, "storage.modifier.java");
      out.space(L[i + 1]!.text);
      emit(nx[i]!, "entity.name.type.class.java");
      out.meta = outer;
      return nx[i]! + 1;
    }
    if (l.k === K.Id && l.text === "extends") {
      push(C.Inherit, "meta.definition.class.inherited.classes.java", "", "", 0);
      emit(i, "storage.modifier.extends.java");
      return i + 1;
    }
    if (l.k === K.Id && (l.text === "implements" || l.text === "permits") && L[i + 1]?.k === K.Ws) {
      push(
        C.Inherit,
        l.text === "implements"
          ? "meta.definition.class.implemented.interfaces.java"
          : "meta.definition.class.permits.classes.java",
        "",
        "",
        l.text === "implements" ? 2 : 4,
      );
      emit(i, "storage.modifier." + l.text + ".java");
      return i + 1;
    }
    if (l.k === K.Op && l.text === "{") {
      emit(i, "punctuation.section.class.begin.bracket.curly.java");
      push(C.ClassBody, "meta.class.body.java");
      return i + 1;
    }
    return plain(i);
  }

  /** object-types-inherited: generics, `A.B` names, `,`. */
  function inherited(i: number): number {
    const l = L[i]!;
    if (l.k === K.Op && l.text === "<") return generics(i);
    if (l.k === K.Op && l.text === ",") {
      emit(i, "punctuation.separator.delimiter.java");
      return i + 1;
    }
    if (l.k === K.Id && isUpperStart(l.text) && l.text.charCodeAt(0) !== 0x5f) {
      let j = i;
      emit(j++, "entity.other.inherited-class.java");
      while (at(j) === "." && L[j + 1]?.k === K.Id && /^[A-Z]/.test(at(j + 1))) {
        out.emit(".", "entity.other.inherited-class.java punctuation.separator.period.java");
        emit(j + 1, "entity.other.inherited-class.java");
        j += 2;
      }
      return j;
    }
    return plain(i);
  }

  /** A record: its modifiers, `(record)\s+([$\w]+)` (the header), its body. */
  function record(i: number): number {
    const l = L[i]!;
    const m = modifier(i);
    if (m) return m;
    if (l.k === K.Id && l.text === "record") {
      const name = nx[i]!;
      if (!nxBreak[i] && name > i + 1 && (L[name]!.k === K.Id || L[name]!.k === K.Num)) {
        push(C.RecordHeader, "meta.record.header.java");
        emit(i, "storage.modifier.java");
        for (let k = i + 1; k < name; k++) out.space(L[k]!.text);
        emit(name, "entity.name.type.record.java");
        return name + 1;
      }
    }
    if (l.k === K.Op && l.text === "{") {
      push(C.RecordBody, "meta.record.body.java");
      emit(i, "punctuation.section.class.begin.bracket.curly.java");
      return i + 1;
    }
    return plain(i);
  }

  /** A record's header, to `{`: generics, the parameters, `implements`. */
  function recordHeader(i: number): number {
    const l = L[i]!;
    if (l.k === K.Op && l.text === "<") return generics(i);
    if (l.k === K.Op && l.text === "(") {
      push(
        C.RecordParams,
        "meta.record.parameters.java",
        ")",
        "punctuation.definition.parameters.end.bracket.round.java",
      );
      emit(i, "punctuation.definition.parameters.begin.bracket.round.java");
      return i + 1;
    }
    if (l.k === K.Id && l.text === "implements" && L[i + 1]?.k === K.Ws) {
      push(C.Inherit, "meta.definition.class.implemented.interfaces.java", "", "", 5);
      emit(i, "storage.modifier.implements.java");
      return i + 1;
    }
    return plain(i);
  }

  /** record-constructor: `Name {` (a `{` on the line before any `(`, `/`, `=`). */
  function recordCtor(i: number): boolean {
    const l = L[i]!;
    if (!(l.k === K.Id || (l.k === K.Op && l.text === "<")) || l.text.startsWith("new"))
      return false;
    const r = rest(i);
    for (let k = 0; k < r.length; k++) {
      const c = r[k];
      if (c === "{") break;
      if (c === "(" || c === "/" || c === "=" || c === "\n") return false;
    }
    if (!r.includes("{")) return false;
    push(C.Method, "meta.method.java", "}", "punctuation.section.method.end.bracket.curly.java", 1);
    return true;
  }

  /** methods' lookahead: a `(` on the line before any `=` or `//`. */
  function methodAhead(i: number): boolean {
    const l = L[i]!;
    if (!(l.k === K.Id || l.k === K.Num || (l.k === K.Op && l.text === "<"))) return false;
    if (l.text.startsWith("new")) return false;
    const r = rest(i);
    let space = false;
    for (let k = 1; k < r.length; k++) {
      const c = r.charCodeAt(k);
      if (c === 32 || c === 9 || c === 10) {
        space = true;
        break;
      }
    }
    if (!space) return false;
    for (let k = 0; k < r.length; k++) {
      const c = r[k];
      if (c === "(") return true;
      if (c === "=" || c === "\n") return false;
      if (c === "/" && r[k + 1] === "/") return false;
    }
    return false;
  }

  function classBody(i: number): number {
    const l = L[i]!;
    if (enumAhead(i)) return enumBegin(i);
    if (classAhead(i)) {
      push(C.Class, "meta.class.java", "}", "punctuation.section.class.end.bracket.curly.java");
      return i;
    }
    if (l.k === K.Op && l.text === "<") return generics(i);
    if (l.k === K.Op && l.text === "{") {
      push(C.Block, "", "}", "punctuation.section.block.end.bracket.curly.java");
      emit(i, "punctuation.section.block.begin.bracket.curly.java");
      return i + 1;
    }
    if (l.k === K.Id && l.text === "static") {
      emit(i, "storage.modifier.java");
      return i + 1;
    }
    if (l.k === K.Op && l.text === "=") {
      push(C.FieldInit, "");
      return i;
    }
    // #code's record lookahead also matches at the spaces before (`\w?[\w\s]*`): first
    if ((i === 0 || L[i - 1]!.k === K.Ws) && recordAhead(i)) {
      push(C.Record, "meta.record.java", "}", "punctuation.section.class.end.bracket.curly.java");
      return i;
    }
    if (methodAhead(i)) {
      push(C.Method, "meta.method.java", "}", "punctuation.section.method.end.bracket.curly.java");
      return i;
    }
    if (l.k === K.Op && l.text === "@") return annotation(i);
    return modifier(i) || code_(i);
  }

  function method(i: number): number {
    const l = L[i]!;
    const m = modifier(i);
    if (m) return m;
    if (top.variant === 1 && l.k === K.Id) {
      // a record's compact constructor: its name, up to `{`
      push(C.CtorIdent, "meta.method.identifier.java");
      emit(i, "entity.name.function.java");
      return i + 1;
    }
    if ((l.k === K.Id || l.k === K.Num) && at(next(i)) === "(") {
      push(
        C.MethodIdent,
        "meta.method.identifier.java",
        ")",
        "punctuation.definition.parameters.end.bracket.round.java",
      );
      emit(i, "entity.name.function.java");
      let j = i + 1;
      while (L[j]!.k === K.Ws) out.space(L[j++]!.text);
      emit(j, "punctuation.definition.parameters.begin.bracket.round.java");
      return j + 1;
    }
    if (l.k === K.Op && l.text === "<") return generics(i);
    if ((l.k === K.Id || l.k === K.Num) && /^\w/.test(l.text) && RET_TYPE_RE.test(rest(i))) {
      push(C.RetType, "meta.method.return-type.java");
      return i;
    }
    if (l.k === K.Id && l.text.startsWith("throws")) {
      push(C.Throws, "meta.throwables.java");
      emit(i, "storage.modifier.java");
      return i + 1;
    }
    if (l.k === K.Op && l.text === "{") {
      emit(i, "punctuation.section.method.begin.bracket.curly.java");
      push(C.MethodBody, "meta.method.body.java");
      return i + 1;
    }
    return plain(i);
  }

  function newPatterns(i: number): number {
    const l = L[i]!;
    // after the arguments' `)` or the dimensions' `]`: an anonymous class or an initializer
    if (top.variant === 0 && last >= 0 && (at(last) === ")" || at(last) === "]")) {
      // right after them, a call or a type matches first
      if (last === i - 1) {
        if (l.k === K.Id && isWordStart(l.text) && at(next(i)) === "(") return call(i, i, false);
        const t = allTypes(i);
        if (t) return t;
      }
      const v = at(last) === ")" ? 1 : 2;
      top.variant = v;
      push(C.NewAfter, "", "", "", v);
      return i;
    }
    if (l.k === K.Id && isWordStart(l.text) && at(next(i)) === "(") return call(i, i, false);
    return allTypes(i) || parens(i) || plain(i);
  }

  /** A call: `name(` (`dot`: `.name(`, a method call). */
  function call(i: number, name: number, dot: boolean): number {
    push(
      C.Call,
      dot ? "meta.method-call.java" : "meta.function-call.java",
      ")",
      "punctuation.definition.parameters.end.bracket.round.java",
    );
    let j = i;
    if (dot) {
      emit(j++, "punctuation.separator.period.java");
      while (L[j]!.k === K.Ws) out.space(L[j++]!.text);
    }
    emit(name, "entity.name.function.java");
    j = name + 1;
    while (L[j]!.k === K.Ws) out.space(L[j++]!.text);
    emit(j, "punctuation.definition.parameters.begin.bracket.round.java");
    return j + 1;
  }

  /** The grammar's #code. */
  function code_(i: number): number {
    const l = L[i]!;
    const t = l.text;
    if (l.k === K.Str) {
      string(i);
      return i + 1;
    }
    if (l.k === K.Num) {
      number(i);
      return i + 1;
    }
    if (l.k === K.Op) {
      switch (t) {
        case "@":
          return annotation(i);
        case "{":
          push(C.Block, "", "}", "punctuation.section.block.end.bracket.curly.java");
          emit(i, "punctuation.section.block.begin.bracket.curly.java");
          return i + 1;
        case "(":
        case "[":
          return parens(i);
        case ",":
          emit(i, "punctuation.separator.delimiter.java");
          return i + 1;
        case ";":
          emit(i, "punctuation.terminator.java");
          return i + 1;
        case ".": {
          const m = next(i);
          if (m < n && L[m]!.k === K.Num && isDigit(L[m]!.text.charCodeAt(0))) {
            emit(i, "punctuation.separator.period.java");
            for (let k = i + 1; k < m; k++) out.space(L[k]!.text);
            emit(m, "invalid.illegal.identifier.java");
            return m + 1;
          }
          if (m < n && L[m]!.k === K.Id && isWordStart(L[m]!.text)) {
            if (at(next(m)) === "(") return call(i, m, true);
            emit(i, "punctuation.separator.period.java");
            for (let k = i + 1; k < m; k++) out.space(L[k]!.text);
            const name = L[m]!.text;
            if (name.startsWith("new")) {
              // `(\.)\s*(new)`, with no word boundary: `.newX` is `new` and `X`
              out.emit("new", "keyword.control.new.java");
              if (name.length > 3)
                out.emit(name.slice(3), at(next(m)) === "." ? "variable.other.object.java" : "");
              return m + 1;
            }
            emit(m, "variable.other.object.property.java");
            return m + 1;
          }
          emit(i, "punctuation.separator.period.java");
          return i + 1;
        }
      }
      return operator(i);
    }
    if (l.k !== K.Id) return plain(i);
    if (enumAhead(i)) return enumBegin(i);
    if (classAhead(i)) {
      push(C.Class, "meta.class.java", "}", "punctuation.section.class.end.bracket.curly.java");
      return i;
    }
    if (recordAhead(i)) {
      push(C.Record, "meta.record.java", "}", "punctuation.section.class.end.bracket.curly.java");
      return i;
    }
    switch (t) {
      case "try":
        push(C.Try, "meta.try.java", "}", "punctuation.section.try.end.bracket.curly.java");
        emit(i, "keyword.control.try.java");
        return i + 1;
      case "catch":
        push(C.Catch, "meta.catch.java", "}", "punctuation.section.catch.end.bracket.curly.java");
        emit(i, "keyword.control.catch.java");
        return i + 1;
      case "finally":
        push(
          C.Finally,
          "meta.finally.java",
          "}",
          "punctuation.section.finally.end.bracket.curly.java",
        );
        emit(i, "keyword.control.finally.java");
        return i + 1;
      case "assert":
        if (L[i + 1]?.k === K.Ws) {
          push(C.Assert, "meta.declaration.assertion.java");
          emit(i, "keyword.control.assert.java");
          return i + 1;
        }
        break;
      case "true":
      case "false":
      case "null":
        emit(i, "constant.language.java");
        return i + 1;
      case "this":
        emit(i, "variable.language.this.java");
        return i + 1;
      case "super":
        emit(i, "variable.language.java");
        return i + 1;
      case "new":
        push(C.New, "");
        emit(i, "keyword.control.new.java");
        return i + 1;
      case "throw":
        emit(i, "keyword.control.throw.java");
        return i + 1;
      case "instanceof":
        emit(i, "keyword.operator.instanceof.java");
        return i + 1;
      case "const":
      case "goto":
        emit(i, "keyword.reserved.java");
        return i + 1;
    }
    if (CONTROL.has(t)) {
      emit(i, "keyword.control.java");
      return i + 1;
    }
    const m = modifier(i);
    if (m) return m;
    const nxt = next(i);
    if (isWordStart(t) && at(nxt) === "(") return call(i, i, false);
    // variables / variables-local
    if ((PRIMITIVES.has(t) || isUpperStart(t) || at(i + 1) === ".") && VAR_RE.test(rest(i))) {
      push(C.Var, "meta.definition.variable.java");
      return i;
    }
    if (t === "var" && VAR_LOCAL_RE.test(rest(i))) {
      push(C.VarLocal, "meta.definition.variable.local.java");
      return i;
    }
    // objects
    if (isWordStart(t) && at(nxt) === "." && nxt + 1 < n) {
      const m2 = next(nxt);
      if (m2 < n && (L[m2]!.k === K.Id || L[m2]!.k === K.Num)) {
        emit(i, "variable.other.object.java");
        return i + 1;
      }
    }
    return allTypes(i) || plain(i);
  }

  /** The grammar's keyword operators, longest first as its patterns' order has it. */
  function operator(i: number): number {
    const t = L[i]!.text;
    const a = at(i + 1);
    const two = (scope: string) => {
      out.emit(t + a, scope);
      return i + 2;
    };
    const one = (scope: string) => {
      emit(i, scope);
      return i + 1;
    };
    switch (t) {
      case "-":
        if (a === ">") return two("storage.type.function.arrow.java");
        if (a === "=") return two("keyword.operator.assignment.arithmetic.java");
        if (a === "-") return two("keyword.operator.increment-decrement.java");
        return one("keyword.operator.arithmetic.java");
      case "?":
      case ":":
        return one("keyword.control.ternary.java");
      case "<":
        if (a === "<") return two("keyword.operator.bitwise.java");
        if (a === "=" || a === ">") return two("keyword.operator.comparison.java");
        return one("keyword.operator.comparison.java");
      case ">":
        if (a === ">") {
          if (at(i + 2) === ">") {
            out.emit(">>>", "keyword.operator.bitwise.java");
            return i + 3;
          }
          return two("keyword.operator.bitwise.java");
        }
        if (a === "=") return two("keyword.operator.comparison.java");
        return one("keyword.operator.comparison.java");
      case "^":
      case "~":
        return one("keyword.operator.bitwise.java");
      case "&":
      case "|":
        if (a === "=") return two("keyword.operator.assignment.bitwise.java");
        if (a === t) return two("keyword.operator.logical.java");
        return one("keyword.operator.bitwise.java");
      case "=":
        if (a === "=") {
          if (at(i + 2) === "=") {
            out.emit("===", "keyword.operator.comparison.java");
            return i + 3;
          }
          return two("keyword.operator.comparison.java");
        }
        return one("keyword.operator.assignment.java");
      case "!":
        if (a === "=") return two("keyword.operator.comparison.java");
        return one("keyword.operator.logical.java");
      case "+":
        if (a === "=") return two("keyword.operator.assignment.arithmetic.java");
        if (a === "+") return two("keyword.operator.increment-decrement.java");
        return one("keyword.operator.arithmetic.java");
      case "*":
      case "/":
      case "%":
        if (a === "=") return two("keyword.operator.assignment.arithmetic.java");
        return one("keyword.operator.arithmetic.java");
    }
    return plain(i);
  }
}
