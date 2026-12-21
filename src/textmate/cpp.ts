// C++'s TextMate scopes, as VS Code's (and Shiki's) C++ grammar gives them, from Opal's rich
// tokens (class names, functions, parameters and members are the C/C++ refiner's). That grammar
// names almost every identifier (`variable.other.unknown.<name>`, …) and tells definitions from
// calls by what comes before a name: a type makes `name(` a definition (with parameters), anything
// else a call, constructors included. One pass over the segments with a stack of brackets
// (namespaces, classes, enums, parameters, arguments, template arguments) and the statement's
// state (a type seen, the keyword it started with).
import { type Emitter, nextSignificant, type Scoper, wordSet } from "./emit";
import { CHAR, type Segment, SPACE, TOKEN, WORD } from "./segments";
import { cDoc, cNumber, cOperator, CPP_OPERATORS, isWordCode } from "./c-helpers";
import { PREDEFINED } from "./c";

const PRIMITIVE = wordSet(
  "unsigned wchar_t double signed short float auto void long char bool int",
);
const BUILTIN = wordSet(
  "uint_least32_t uint_least64_t uint_least16_t uint_fast64_t uint_least8_t int_least64_t int_least32_t int_least16_t uint_fast16_t uint_fast32_t int_least8_t int_fast16_t int_fast32_t int_fast64_t uint_fast8_t int_fast8_t suseconds_t useconds_t uintmax_t in_port_t in_addr_t blksize_t uintptr_t intmax_t intptr_t blkcnt_t u_quad_t uint16_t uint32_t uint64_t ssize_t fixpt_t qaddr_t u_short int16_t int32_t int64_t uint8_t daddr_t caddr_t swblk_t clock_t segsz_t nlink_t time_t u_long ushort quad_t mode_t size_t u_char int8_t u_int uid_t off_t pid_t gid_t dev_t div_t key_t ino_t id_t uint",
);
const CONTROL = wordSet(
  "co_return co_yield co_await continue default switch return catch while throw break case goto else for try if do",
);
const CASTS = wordSet("static_cast dynamic_cast reinterpret_cast const_cast");
const PRE_PARAMETERS = wordSet("constexpr consteval explicit mutable virtual inline friend");
const STORAGE_SPECIFIERS = wordSet("thread_local volatile register restrict static extern const");
const WORDLIKE = wordSet(
  "noexcept xor_eq and_eq not_eq bitand bitor compl or_eq not xor new and or",
);
const FUNCTIONLIKE = wordSet("sizeof alignof alignas typeid noexcept decltype");
const POST_PARAMETERS = wordSet("override volatile noexcept final const");

/** A built-in type's scope (`int`, `size_t`, `pthread_t`, `char8_t`), or "". */
function builtinType(t: string): string {
  if (PRIMITIVE.has(t)) return "storage.type.primitive.cpp storage.type.built-in.primitive.cpp";
  if (BUILTIN.has(t)) return "storage.type.cpp storage.type.built-in.cpp";
  if (
    t.startsWith("pthread_") &&
    /^pthread_(?:rwlockattr_|mutexattr_|condattr_|rwlock_|mutex_|cond_|attr_|once_|key_|)t$/.test(t)
  )
    return "support.type.posix-reserved.pthread.cpp support.type.built-in.posix-reserved.pthread.cpp";
  if (t.length > 2 && t.endsWith("_t") && /^[A-Z_a-z]\w*_t$/.test(t))
    return "support.type.posix-reserved.cpp support.type.built-in.posix-reserved.cpp";
  return "";
}

/** The grammar's `unknown_variable`: a name, with its case style first. */
function variable(name: string, kind = "unknown"): string {
  const suffix = kind === "unknown" || kind === "object.access" ? "." + name : "";
  const own = "variable.other." + kind + suffix + ".cpp";
  const style = caseStyle(name);
  return style ? style + " " + own : own;
}

function caseStyle(n: string): string {
  if (/^[0-9a-z]+$/.test(n)) return "variable.lower-case.cpp";
  if (/^[0-9A-Za-z]+_[0-9A-Za-z]*$/.test(n)) return "variable.snake-case.cpp";
  if (/^[a-z]+[A-Z][0-9A-Za-z]*$/.test(n)) return "variable.camel-case.cpp";
  if (/^[A-Z][0-9A-Z_]*$/.test(n)) return "variable.upper-case.cpp";
  return "";
}

/** A predefined macro's scope (`__LINE__`, `__GNUC__`, any `__NAME__`), or "". */
function predefined(t: string): string {
  if (PREDEFINED.has(t)) return "entity.name.other.preprocessor.macro.predefined." + t + ".cpp";
  if (t.length > 4 && t.startsWith("__") && t.endsWith("__") && /^__[A-Z_]+__$/.test(t))
    return "entity.name.other.preprocessor.macro.predefined.probably." + t.slice(2, -2) + ".cpp";
  return "";
}

const isUpperName = (n: string) => /^[A-Z][0-9A-Z_]*$/.test(n);

const enum K {
  Namespace,
  Class,
  Enum,
  Extern,
  /** A function's body, a lambda's, or any other braces in code. */
  Body,
  Block,
  /** Braces in an expression (`= {1, 2}`, `T{…}`). */
  Init,
  Params,
  Args,
  Parens,
  /** `for (` … `)`: its `:` is range-based. */
  For,
  Angle,
  AngleDef,
  Bracket,
  Capture,
}

interface Frame {
  kind: K;
  end: string;
  close: string;
  /** Class: its name (for constructors); Params: at a parameter's type (`,` resets). */
  name: string;
  ternary: number;
  /** Braces the grammar names `meta.block…` (namespaces, classes, statements' blocks). */
  block: boolean;
}

const isComment = (s: Segment) => s.type === "comment";
const inMacro = (s: Segment) =>
  s.type === "macro" || s.outer === "macro" || s.outer.startsWith("macro ");
const NUMBER_RENAMES: Record<string, string> = {
  "keyword.other.unit.suffix.floating-point":
    "keyword.other.suffix.literal.built-in.floating-point.cpp keyword.other.unit.suffix.floating-point.cpp",
  "keyword.other.unit.suffix.integer":
    "keyword.other.suffix.literal.built-in.integer.cpp keyword.other.unit.suffix.integer.cpp",
};

export const cpp: Scoper = (segs, out) => {
  const n = segs.length;
  const off = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) off[k + 1] = off[k]! + segs[k]!.text.length;
  const next = nextSignificant(segs, isComment);
  const frames: Frame[] = [];
  let topTernary = 0;
  /** What the next `{` opens (`class`, `namespace`, `enum`, `function`, `lambda`, `extern`). */
  let pendingBrace = "";
  /** The class a pending `class` head names (for its constructors). */
  let pendingName = "";
  /** The statement's first keyword (`using`, `namespace`, `template`, `typedef`, …). */
  let stmt = "";
  /** A type was seen in this statement (a declaration). */
  let typed = false;
  /** In a class head (after its name, up to `{`): `:` starts its bases. */
  let classHead = false;
  /** After a definition's `)`, up to its `{` or `;`: `:` starts member initializers. */
  let afterParams = false;
  let initializers = false;
  /** A cast's `<…>` are comparisons (the grammar's quirk). */
  let castAngles = 0;
  /** After `case` / `default`, up to its `:`. */
  let caseLabel = false;
  let skipTo = -1;
  let define = false;
  /** After a lambda's `[…]`: its `(` opens parameters. */
  let lambdaCapture = false;
  /** After a declaration's type: its `*` / `&` are the type's. */
  let pointerNext = false;
  /** In a template definition's argument, after its `=`. */
  let angleDefault = false;

  const top = () => frames[frames.length - 1];
  const mode = (): K | -1 => (frames.length ? top()!.kind : -1);
  const declContext = () => {
    const m = mode();
    return m === -1 || m === K.Namespace || m === K.Class || m === K.Extern;
  };
  const statementStart = () => {
    stmt = "";
    typed = false;
    classHead = false;
    afterParams = false;
    initializers = false;
    caseLabel = false;
  };
  const push = (kind: K, end: string, close: string, name = "", block = false) => {
    frames.push({ kind, end, close, name, ternary: 0, block });
    if (block) blocks++;
  };
  /** Open `meta.block` braces (some themes colour variables in them). */
  let blocks = 0;

  for (let i = 0; i < n; i++) {
    const s = segs[i]!;
    if (s.kind === SPACE) {
      out.space(s.text);
      continue;
    }
    if (isComment(s)) {
      comment(s.text, out, lineStart(i));
      continue;
    }
    if (s.type === "directive-hash") {
      i = directive(i) - 1;
      continue;
    }
    skipTo = -1;
    out.meta = blocks > 0 ? "meta.block.cpp" : "";
    segment(i);
    if (skipTo > i) i = skipTo;
  }

  function lineStart(i: number): boolean {
    if (i === 0) return true;
    const p = segs[i - 1]!;
    return p.kind === SPACE && (i === 1 || p.text.includes("\n"));
  }

  function isWord(s: Segment | undefined): boolean {
    if (s === undefined) return false;
    if (s.kind === WORD) return true;
    if (s.kind !== TOKEN) return false;
    const c = s.text.charCodeAt(0);
    if (!((c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f)) return false;
    for (let k = 1; k < s.text.length; k++) if (!isWordCode(s.text.charCodeAt(k))) return false;
    return true;
  }

  function prevIndex(i: number): number {
    let k = i - 1;
    while (k >= 0 && (segs[k]!.kind === SPACE || isComment(segs[k]!))) k--;
    return k;
  }

  /** The next segment on the same line (spaces only between), or undefined. */
  function sameLine(k: number): number {
    for (let j = k; j < n; j++) {
      const s = segs[j]!;
      if (s.kind === SPACE) {
        if (s.text.includes("\n")) return -1;
        continue;
      }
      return j;
    }
    return -1;
  }

  function segment(i: number): void {
    const s = segs[i]!;
    const t = s.text;
    switch (s.type) {
      case "string":
        stringScopes(i);
        return;
      case "raw-string":
        rawString(t);
        return;
      case "char":
        stringScopes(i);
        return;
      case "number":
        cNumber(t, out, ".cpp", NUMBER_RENAMES);
        // a user-defined literal's suffix: `10ms`
        if (segs[i + 1]?.kind === WORD) {
          out.emit(
            segs[i + 1]!.text,
            "keyword.other.suffix.literal.user-defined.integer.cpp keyword.other.unit.user-defined.cpp",
          );
          skipTo = i + 1;
        }
        return;
    }
    if (isWord(s)) return word(i);
    symbol(i);
  }

  // ---- words ----

  function word(i: number): void {
    const s = segs[i]!;
    const t = s.text;
    const pi = prevIndex(i);
    const prev = pi >= 0 ? segs[pi] : undefined;
    const ni = next[i + 1]!;
    const nx = segs[ni];
    // a string's encoding prefix: `L"…"`, `u8"…"`
    if (segs[i + 1]?.type === "string" && /^(?:u8|u|U|L)$/.test(t)) {
      stringScopes(i + 1, t);
      skipTo = i + 1;
      return;
    }
    if (s.type === "keyword" || (s.kind === WORD && isKeywordWord(t))) return keyword(i, prev, nx);
    if (s.type === "boolean") return out.emit(t, "constant.language." + t + ".cpp");
    if (t === "nullptr" || t === "NULL") return out.emit(t, "constant.language." + t + ".cpp");
    const afterAccess = prev !== undefined && (prev.text === "." || prev.text === "->");
    const called = nx !== undefined && nx.text === "(";
    if (afterAccess) return member(i, t, nx);
    if (CASTS.has(t) && (nx?.text === "<" || segs[ni]?.type === "generic")) {
      castAngles = 0;
      return out.emit(t, "keyword.operator.wordlike.cpp keyword.operator.cast." + t + ".cpp");
    }
    if (nx !== undefined && nx.text === "::") return scope(i, t);
    const pd = predefined(t);
    if (pd) return out.emit(t, pd);
    if (
      (t === "override" || t === "final") &&
      prev &&
      (prev.text === ")" || POST_PARAMETERS.has(prev.text))
    )
      return out.emit(t, "storage.modifier.specifier.functional.post-parameters." + t + ".cpp");
    const m = mode();
    const bt =
      builtinType(t) &&
      !BUILTIN.has(t) &&
      !PRIMITIVE.has(t) &&
      nx &&
      /^(?:=|;|,|\)|\[|\{)$/.test(nx.text)
        ? ""
        : builtinType(t);
    if (bt) {
      typed = true;
      if (m === K.Params) top()!.name = "type";
      return out.emit(t, bt);
    }
    if (
      classHead &&
      prev &&
      /^(?:class|struct|union)$/.test(prev.text) &&
      isWord(nx) &&
      nx!.text !== "final"
    )
      return out.emit(
        t,
        t === "DLLEXPORT"
          ? "entity.name.other.preprocessor.macro.predefined.DLLEXPORT.cpp"
          : "entity.name.other.preprocessor.macro.predefined.probably." + t + ".cpp",
      );
    if (
      classHead &&
      prev &&
      isWord(prev) &&
      segs[prevIndex(pi)] &&
      /^(?:class|struct|union)$/.test(segs[prevIndex(pi)]!.text) &&
      prev.type !== "keyword"
    ) {
      pendingName = t;
      typed = true;
      return out.emit(t, "entity.name.type." + segs[prevIndex(pi)]!.text + ".cpp");
    }
    if (
      m === K.Params &&
      !called &&
      !(nx && nx.text === "<") &&
      (s.kind === WORD || s.type === "class-name" || s.type === "parameter")
    ) {
      const f = top()!;
      if (f.name === "type" && nx && /^(?:,|\)|=|\[)$/.test(nx.text)) {
        f.name = "";
        return out.emit(t, "variable.parameter.cpp");
      }
      if (f.name === "" || f.name === "type") {
        f.name = "type";
        return out.emit(t, "entity.name.type.parameter.cpp");
      }
    }
    if (m === K.AngleDef && angleDefault)
      return out.emit(t, s.type === "class-name" ? "entity.name.type.cpp" : variable(t));
    if (m === K.AngleDef) {
      if (prev && (prev.text === "<" || prev.text === ","))
        return out.emit(t, "entity.name.type.template.cpp");
      return out.emit(t, "entity.name.type.template.cpp");
    }
    if (stmt === "namespace" || (stmt === "using" && prev?.text === "namespace"))
      return out.emit(t, "entity.name.namespace.cpp");
    if (
      !called &&
      s.type !== "function" &&
      s.type !== "class-name" &&
      nx?.text === "<" &&
      ni === i + 1
    ) {
      const close = templateAhead(ni);
      if (close >= 0) {
        if (segs[next[close + 1]!]?.text === "(") return func(i, t, prev);
        typed = true;
        return out.emit(
          t,
          m === K.Params ? "entity.name.type.parameter.cpp" : "entity.name.type.cpp",
        );
      }
    }
    if (called || (s.type === "function" && nx?.text === "<")) return func(i, t, prev);
    if (
      declContext() && s.type !== "keyword" && isTypeLike(nx) && nx!.type !== "keyword"
        ? isTypeLike(segs[next[ni + 1]!]) && segs[next[ni + 1]!]!.text !== "("
        : isTypeLike(nx) && isTypeLike(segs[next[ni + 1]!])
    )
      return out.emit(t, variable(t));
    if (
      nx &&
      (nx.text === "*" || nx.text === "&" || nx.text === "&&") &&
      m !== K.Params &&
      m !== K.Angle &&
      !(prev && /^(?:class|struct|union|enum)$/.test(prev.text))
    ) {
      const after = segs[next[ni + 1]!];
      if (
        (m === K.Body || m === K.Block || m === K.Class) &&
        atLineStart(i) &&
        (s.type === "class-name" || isUpperName(t) || /^[A-Z]/.test(t)) &&
        (stmt === "" || prev?.text === "const") &&
        after &&
        (isWord(after) || after.text === "*" || after.text === "&") &&
        after.text !== "operator"
      ) {
        pointerNext = true;
        typed = true;
        return out.emit(t, "entity.name.type.cpp");
      }
      if (after?.text === "operator") {
        pointerNext = true;
        return out.emit(t, "entity.name.type.cpp");
      }
      if (s.type === "class-name") return out.emit(t, variable(t));
    }
    if (
      s.type === "class-name" &&
      (m === K.Body || m === K.Block || m === K.For || m === K.Parens || stmt === "typedef") &&
      (!atLineStart(i) || stmt === "typedef") &&
      isWord(nx) &&
      nx!.type !== "keyword" &&
      !(prev && /^(?:class|struct|union|enum|const|typename)$/.test(prev.text)) &&
      segs[prevIndex(i)]?.text !== "::"
    )
      return out.emit(t, variable(t));
    if (s.type === "class-name" || (m === K.Angle && isTypeInAngle(i, prev, nx)))
      return typeName(i, t, prev, nx);
    if (s.type === "property" && m === K.Enum) return out.emit(t, "variable.other.enummember.cpp");
    if (s.type === "parameter" && m === K.Params && top()!.name === "type") {
      top()!.name = "";
      return out.emit(t, "variable.parameter.cpp");
    }
    if (m === K.Capture) return out.emit(t, "variable.parameter.capture.cpp");
    if (nx !== undefined && (nx.text === "." || nx.text === "->") && sameLine(i + 1) === ni)
      return out.emit(t, variable(t, "object.access"));
    if (nx !== undefined && nx.text === "[" && ni === i + 1)
      return out.emit(t, "variable.other.object");
    out.emit(t, variable(t));
  }

  function isKeywordWord(t: string): boolean {
    return PRIMITIVE.has(t) && t !== "auto";
  }

  /** In template arguments: a name alone in its argument (`T`, `Foo`) is a type. */
  function isTypeInAngle(i: number, prev: Segment | undefined, nx: Segment | undefined): boolean {
    void i;
    void prev;
    return nx === undefined || (nx.text !== "(" && nx.text !== "." && nx.text !== "->");
  }

  function keyword(i: number, prev: Segment | undefined, nx: Segment | undefined): void {
    const t = segs[i]!.text;
    const m = mode();
    if (t === "nullptr" || t === "NULL" || t === "true" || t === "false")
      return out.emit(
        t,
        (m === K.AngleDef ? "storage.type.template.argument." : "constant.language.") + t + ".cpp",
      );
    if (m === K.AngleDef && angleDefault) return out.emit(t);
    if (
      prev &&
      (prev.text === ")" || POST_PARAMETERS.has(prev.text)) &&
      POST_PARAMETERS.has(t) &&
      nx &&
      /^[;{=]$|^override$|^final$|^noexcept$|^const$|^->$/.test(nx.text)
    )
      return out.emit(t, "storage.modifier.specifier.functional.post-parameters." + t + ".cpp");
    const atStart = stmt === "" && !typed;
    if (
      atStart &&
      (t === "using" ||
        t === "namespace" ||
        t === "template" ||
        t === "typedef" ||
        t === "class" ||
        t === "struct" ||
        t === "union" ||
        t === "enum" ||
        t === "extern" ||
        t === "return")
    )
      stmt = t;
    if (PRIMITIVE.has(t)) {
      typed = true;
      if (m === K.AngleDef) return out.emit(t, "storage.type.template.argument." + t + ".cpp");
      if (m === K.Params) top()!.name = "type";
      return out.emit(t, "storage.type.primitive.cpp storage.type.built-in.primitive.cpp");
    }
    const bt = builtinType(t);
    if (bt) {
      typed = true;
      if (m === K.Params) top()!.name = "type";
      return out.emit(t, bt);
    }
    switch (t) {
      case "class":
      case "struct":
      case "union":
      case "enum":
        if (m === K.AngleDef) return out.emit(t, "storage.type.template.argument." + t + ".cpp");
        if (prev?.text === "enum") return out.emit(t, "storage.type.enum.enum-key." + t + ".cpp");
        if (m === K.Params) top()!.name = "type";
        if (declContext() || m === K.Body || m === K.Block) {
          pendingBrace = t === "union" || t === "struct" || t === "class" ? t : "enum";
          if (prev?.text !== "enum") classHead = true;
          if (stmt === "" || stmt === "typedef") stmt = t;
        }
        typed = true;
        return out.emit(t, "storage.type." + t + ".cpp");
      case "typename":
        if (m === K.AngleDef) return out.emit(t, "storage.type.template.argument.typename.cpp");
        return out.emit(t, "storage.modifier.cpp");
      case "namespace":
        if (prev?.text === "using")
          return out.emit(
            t,
            "keyword.other.namespace.directive.cpp storage.type.namespace.directive.cpp",
          );
        pendingBrace = "namespace";
        stmt = "namespace";
        return out.emit(
          t,
          "keyword.other.namespace.definition.cpp storage.type.namespace.definition.cpp",
        );
      case "using":
        return out.emit(t, "keyword.other.using.directive.cpp");
      case "template":
        return out.emit(t, "storage.type.template.cpp");
      case "operator":
        return operatorOverload(i);
      case "this":
        if (nx && (nx.text === "." || nx.text === "->"))
          return out.emit(t, "variable.language.this.cpp");
        return out.emit(t, "variable.language.this.cpp");
      case "default":
      case "delete":
        if (prev?.text === "=") return out.emit(t, "keyword.other." + t + ".function.cpp");
        if (t === "delete")
          return out.emit(t, "keyword.operator.wordlike.cpp keyword.operator.delete.cpp");
        caseLabel = true;
        return out.emit(t, "keyword.control.default.cpp");
      case "case":
        caseLabel = true;
        return out.emit(t, "keyword.control.case.cpp");
      case "public":
      case "private":
      case "protected":
        if (nx?.text === ":" && m === K.Class) {
          out.emit(t, "storage.type.modifier.access.control." + t + ".cpp");
          const ci = next[i + 1]!;
          for (let k = i + 1; k < ci; k++) out.emit(segs[k]!.text);
          out.emit(
            ":",
            "storage.type.modifier.access.control." +
              t +
              ".cpp punctuation.separator.colon.access.control.cpp",
          );
          skipTo = ci;
          statementStart();
          return;
        }
        return out.emit(t, "storage.type.modifier.access." + t + ".cpp");
      case "final":
        if (classHead) return out.emit(t, "storage.type.modifier.final.cpp");
        return out.emit(t, "storage.modifier.specifier.functional.post-parameters.final.cpp");
      case "extern":
        if (segs[next[i + 1]!]?.type === "string") {
          pendingBrace = "extern";
          return out.emit(t, "storage.type.extern.cpp");
        }
        return out.emit(t, "storage.modifier.specifier.extern.cpp");
      case "typedef":
        return out.emit(t, "keyword.other.typedef.cpp");
      case "decltype":
        return out.emit(t, "keyword.other.decltype.cpp storage.type.decltype.cpp");
      case "static_assert":
        return out.emit(t, "keyword.other.static-assert.cpp");
      case "new":
        return out.emit(t, "keyword.operator.wordlike.cpp keyword.operator.new.cpp");
    }
    if (afterParams && POST_PARAMETERS.has(t))
      return out.emit(t, "storage.modifier.specifier.functional.post-parameters." + t + ".cpp");
    if (CONTROL.has(t)) {
      if (t === "return" || t === "throw" || t === "co_return") stmt = stmt || t;
      return out.emit(t, "keyword.control." + t + ".cpp");
    }
    if (FUNCTIONLIKE.has(t) && nx?.text === "(")
      return out.emit(t, "keyword.operator.functionlike.cpp keyword.operator." + t + ".cpp");
    if (PRE_PARAMETERS.has(t))
      return out.emit(t, "storage.modifier.specifier.functional.pre-parameters." + t + ".cpp");
    if (STORAGE_SPECIFIERS.has(t)) {
      if (m === K.Params) top()!.name = "type";
      return out.emit(t, "storage.modifier.specifier." + t + ".cpp");
    }
    if (WORDLIKE.has(t))
      return out.emit(t, "keyword.operator.wordlike.cpp keyword.operator." + t + ".cpp");
    if (t === "concept" || t === "export" || t === "module" || t === "constinit")
      return out.emit(t, "keyword.other." + t + ".cpp");
    if (t === "requires")
      return out.emit(t, "keyword.other.functionlike.cpp keyword.other.requires.cpp");
    if (t === "asm" || t === "__asm__") return out.emit(t, "storage.type.asm.cpp");
    out.emit(t, variable(t));
  }

  /** `operator+(`, `operator bool(`, `operator[](`: an overload's name. */
  function operatorOverload(i: number): void {
    out.emit("operator", "keyword.other.operator.overload.cpp");
    let j = i + 1;
    let name = "";
    const from = j;
    while (
      (j < n && segs[j]!.text !== "(") ||
      (j < n && segs[j]!.text === "(" && segs[j + 1]?.text === ")" && segs[j + 2]?.text === "(")
    ) {
      if (segs[j]!.text === "(" && segs[j + 1]?.text === ")") {
        name += "()";
        j += 2;
        continue;
      }
      if (
        segs[j]!.text.includes("\n") ||
        segs[j]!.text === ";" ||
        segs[j]!.text === "{" ||
        j - from > 8
      )
        return;
      name += segs[j]!.text;
      j++;
    }
    if (j >= n) return;
    const trimmed = name.trim();
    const isType = /^[A-Za-z_]/.test(trimmed);
    let k = from;
    while (k < j && segs[k]!.kind === SPACE) out.emit(segs[k++]!.text);
    for (; k < j; k++) {
      const s = segs[k]!;
      if (s.kind === SPACE) out.emit(s.text);
      else if (isType)
        out.emit(
          s.text,
          builtinType(s.text) && PRIMITIVE.has(s.text)
            ? "entity.name.operator.type.cpp"
            : "entity.name.operator.type.cpp",
        );
      else out.emit(s.text, "entity.name.operator.cpp");
    }
    out.emit(
      "(",
      "punctuation.section.parameters.begin.bracket.round.special.operator-overload.cpp",
    );
    push(
      K.Params,
      "punctuation.section.parameters.end.bracket.round.special.operator-overload.cpp",
      ")",
    );
    skipTo = j;
  }

  /** `a.b`, `a->b`, `a.f(`. */
  function member(i: number, t: string, nx: Segment | undefined): void {
    if (nx !== undefined && nx.text === "(") {
      out.emit(t, "entity.name.function.member.cpp");
      return open(
        i,
        "punctuation.section.arguments.begin.bracket.round.function.member.cpp",
        K.Args,
        "punctuation.section.arguments.end.bracket.round.function.member.cpp",
      );
    }
    if (nx !== undefined && (nx.text === "." || nx.text === "->"))
      return out.emit(t, variable(t, "object.property"));
    out.emit(t, "variable.other.property.cpp");
  }

  /** `A::B::c`: the path's scopes (`entity.name.scope-resolution…`), by what ends it. */
  function scope(i: number, t: string): void {
    // find the path's last name
    let j = i;
    while (segs[j + 1]?.text === "::" && isWord(segs[j + 2])) j += 2;
    if (j === i) return out.emit(t, "entity.name.scope-resolution.cpp");
    const last = segs[j]!;
    const after = segs[next[j + 1]!];
    let kind = "";
    if (after?.text === "(" || (last.type === "function" && after?.text === "<")) {
      kind = isDefinition(i) ? ".function.definition" : ".function.call";
    } else if (mode() === K.Params) kind = ".parameter";
    else if (stmt === "using" && segs[prevIndex(i)]?.text === "namespace")
      kind = ".namespace.using";
    else if (mode() === K.Angle) kind = ".template.call";
    for (let k = i; k < j; k += 2) {
      out.emit(segs[k]!.text, "entity.name.scope-resolution" + kind + ".cpp");
      out.emit(
        "::",
        "punctuation.separator.namespace.access.cpp punctuation.separator.scope-resolution" +
          kind +
          ".cpp",
      );
    }
    skipTo = j - 1;
  }

  function typeName(
    i: number,
    t: string,
    prev: Segment | undefined,
    nx: Segment | undefined,
  ): void {
    const m = mode();
    typed = true;
    if (
      prev &&
      (prev.text === "class" ||
        prev.text === "struct" ||
        prev.text === "union" ||
        prev.text === "enum") &&
      classHead
    ) {
      pendingName = t;
      return out.emit(t, "entity.name.type." + prev.text + ".cpp");
    }
    if (prev && prev.text === "class" && segs[prevIndex(prevIndex(i))]?.text === "enum")
      return out.emit(t, "entity.name.type.enum.cpp");
    if (m === K.Params) {
      top()!.name = "type";
      return out.emit(t, "entity.name.type.parameter.cpp");
    }
    void nx;
    out.emit(t, "entity.name.type.cpp");
  }

  /**
   * Whether `name(` at `i` (or the path starting there) defines a function: in a declaration
   * context, after a type (or a type's `*`, `&`, `>`) or a specifier.
   */
  /** Whether `i` starts a name (or path) that a type keyword or name doesn't qualify. */
  /** The `>` closing template arguments opened at `j` (on the same line), or -1. */
  function templateAhead(j: number): number {
    let depth = 0;
    for (let k = j, steps = 0; k < n && steps < 60; k++, steps++) {
      const x = segs[k]!;
      const t = x.text;
      if (x.kind === SPACE) {
        if (t.includes("\n")) return -1;
        continue;
      }
      if (t === "<") depth++;
      else if (t === ">" || t === ">>") {
        depth -= t.length;
        if (depth <= 0) return k;
      } else if (!(
        isWord(x) ||
        x.type === "number" ||
        t === "::" ||
        t === "," ||
        t === "*" ||
        t === "&" ||
        t === "(" ||
        t === ")" ||
        t === "..."
      ))
        return -1;
    }
    return -1;
  }

  /** Whether segment `i` is the first on its line (or after `const` that is). */
  function atLineStart(i: number): boolean {
    let k = i - 1;
    if (segs[prevIndex(i)]?.text === "const") k = prevIndex(i) - 1;
    while (k >= 0 && segs[k]!.kind === SPACE && !segs[k]!.text.includes("\n")) k--;
    return k < 0 || segs[k]!.text.includes("\n");
  }

  function isTypeLike(s: Segment | undefined): boolean {
    if (s === undefined) return false;
    if (s.type === "keyword") return PRIMITIVE.has(s.text) || builtinType(s.text) !== "";
    return isWord(s) && !POST_PARAMETERS.has(s.text);
  }

  /**
   * The names before a definition's name (or path) at `i`, back to the statement's start: more
   * than one (a macro before its type: `API T f(`) and the grammar sees a call.
   */
  function leadNames(i: number): number {
    let count = 0;
    let angle = 0;
    let specifier = false;
    for (let k = prevIndex(i), steps = 0; k >= 0 && steps < 40; k = prevIndex(k), steps++) {
      const s = segs[k]!;
      const t = s.text;
      if (t === ">" || t === ">>") {
        angle += t.length;
        continue;
      }
      if (t === "<") {
        angle--;
        continue;
      }
      if (angle > 0) continue;
      if (
        t === ";" ||
        t === "{" ||
        t === "}" ||
        t === ")" ||
        t === ":" ||
        s.type === "directive-hash" ||
        inMacro(s)
      )
        break;
      if (t === "::") {
        k = prevIndex(k);
        continue;
      }
      if (s.type === "keyword" || PRIMITIVE.has(t)) {
        if (PRE_PARAMETERS.has(t) || STORAGE_SPECIFIERS.has(t)) specifier = true;
        continue;
      }
      if (isWord(s)) {
        // a macro before a specifier (`API static int f(`): the grammar sees a call
        if (specifier) return 99;
        count++;
      }
    }
    return count;
  }

  function isDefinition(i: number): boolean {
    if (!declContext()) return false;
    if (leadNames(i) > 1) return false;
    const p = prevIndex(i);
    if (p < 0) return false;
    const s = segs[p]!;
    const t = s.text;
    if (t === "*" || t === "&" || t === "&&" || t === ">" || t === ">>") return typed;
    if (s.type === "class-name" || s.type === "keyword" || isWord(s)) {
      if (CONTROL.has(t) || t === "return" || t === "new" || t === "operator") return false;
      if (s.type === "keyword") return !WORDLIKE.has(t) || t === "noexcept";
      return true;
    }
    return false;
  }

  function func(i: number, t: string, prev: Segment | undefined): void {
    const m = mode();
    const ni = next[i + 1]!;
    if (initializers && prev && (prev.text === ":" || prev.text === ",")) {
      out.emit(t, "entity.name.function.call.initializer.cpp");
      return open(
        i,
        "punctuation.section.arguments.begin.bracket.round.function.call.initializer.cpp",
        K.Args,
        "punctuation.section.arguments.end.bracket.round.function.call.initializer.cpp",
      );
    }
    const f = top();
    if (
      m === K.Class &&
      f!.name === t &&
      segs[ni]?.text === "(" &&
      (atLineStart(i) || (prev && PRE_PARAMETERS.has(prev.text)))
    ) {
      out.emit(
        t,
        "entity.name.function.constructor.cpp entity.name.function.definition.special.constructor.cpp",
      );
      pendingBrace = "function.definition.special.constructor";
      return open(
        i,
        "punctuation.section.parameters.begin.bracket.round.special.constructor.cpp",
        K.Params,
        "punctuation.section.parameters.end.bracket.round.special.constructor.cpp",
      );
    }
    if (segs[ni]?.text === "(" && isDefinition(i)) {
      out.emit(t, "entity.name.function.definition.cpp");
      pendingBrace = "function";
      return open(
        i,
        "punctuation.section.parameters.begin.bracket.round.cpp",
        K.Params,
        "punctuation.section.parameters.end.bracket.round.cpp",
      );
    }
    void m;
    if (isUpperName(t)) {
      out.emit(t, "entity.name.function.call.upper-case.cpp entity.name.function.call.cpp");
      if (segs[ni]?.text !== "(") return;
      return open(
        i,
        "punctuation.section.arguments.begin.bracket.round.function.call.cpp punctuation.section.arguments.begin.bracket.round.function.call.upper-case.cpp",
        K.Args,
        "punctuation.section.arguments.end.bracket.round.function.call.cpp punctuation.section.arguments.begin.bracket.round.function.call.upper-case.cpp",
      );
    }
    out.emit(t, "entity.name.function.call.cpp");
    if (segs[ni]?.text !== "(") return;
    open(
      i,
      "punctuation.section.arguments.begin.bracket.round.function.call.cpp",
      K.Args,
      "punctuation.section.arguments.end.bracket.round.function.call.cpp",
    );
  }

  /** Emits what's between `i` and its `(` and opens the bracket. */
  function open(i: number, begin: string, kind: K, end: string): void {
    const p = next[i + 1]!;
    for (let k = i + 1; k < p; k++) {
      const s = segs[k]!;
      if (isComment(s)) comment(s.text, out, false);
      else out.emit(s.text);
    }
    out.emit("(", begin);
    push(kind, end, ")");
    if (kind === K.Params) top()!.name = "";
    skipTo = p;
  }

  // ---- symbols ----

  function symbol(i: number): void {
    const s = segs[i]!;
    const t = s.text;
    const m = mode();
    const pi = prevIndex(i);
    const prev = pi >= 0 ? segs[pi] : undefined;
    switch (t) {
      case ";":
        pointerNext = false;
        out.emit(t, "punctuation.terminator.statement.cpp");
        if (m !== K.For) {
          statementStart();
          pendingBrace = "";
        }
        return;
      case ",":
        if (m === K.Params) top()!.name = "";
        if (m === K.AngleDef) angleDefault = false;
        if (m === K.Angle || m === K.AngleDef)
          return out.emit(t, "punctuation.separator.delimiter.comma.template.argument.cpp");
        if (classHead) return out.emit(t, "punctuation.separator.delimiter.comma.inheritance.cpp");
        return out.emit(t, "punctuation.separator.delimiter.comma.cpp");
      case "::":
        return out.emit(
          t,
          "punctuation.separator.namespace.access.cpp punctuation.separator.scope-resolution.cpp",
        );
      case ".":
        return out.emit(t, "punctuation.separator.dot-access.cpp");
      case "->":
        if (prev && prev.text === ")" && afterParams)
          return out.emit(t, "punctuation.definition.function.return-type.cpp");
        return out.emit(t, "punctuation.separator.pointer-access.cpp");
      case "...":
        return out.emit(t, "punctuation.vararg-ellipses.cpp");
      case "{": {
        let begin = "punctuation.section.block.begin.bracket.curly.cpp";
        let end = "punctuation.section.block.end.bracket.curly.cpp";
        let kind: K =
          m === -1 || m === K.Namespace || m === K.Class || m === K.Extern ? K.Block : K.Block;
        const pb = pendingBrace;
        if (pb === "namespace") kind = K.Namespace;
        else if (pb === "class" || pb === "struct" || pb === "union") kind = K.Class;
        else if (pb === "enum") kind = K.Enum;
        else if (pb === "extern") kind = K.Extern;
        else if (pb.startsWith("function")) kind = K.Body;
        else if (
          prev &&
          (prev.text === "=" ||
            prev.text === "(" ||
            prev.text === "," ||
            prev.text === "return" ||
            isWord(prev)) &&
          !declContext()
        )
          kind = K.Init;
        else kind = declContext() ? K.Block : K.Body;
        if (pb && pb !== "lambda") {
          const sfx = pb === "function" ? "function.definition" : pb;

          begin = "punctuation.section.block.begin.bracket.curly." + sfx + ".cpp";
          end = "punctuation.section.block.end.bracket.curly." + sfx + ".cpp";
        } else if (pb === "lambda") {
          begin = "punctuation.section.block.begin.bracket.curly.lambda.cpp";
          end = "punctuation.section.block.end.bracket.curly.lambda.cpp";
          kind = K.Body;
        }
        out.emit(t, begin);
        push(
          kind,
          end,
          "}",
          kind === K.Class ? pendingName : "",
          !(pb.startsWith("function") || pb === "lambda"),
        );
        pendingBrace = "";
        pendingName = "";
        if (kind !== K.Init) statementStart();
        return;
      }
      case "(": {
        if (prev && prev.text === "for") {
          push(K.For, "punctuation.section.parens.end.bracket.round.cpp", ")");
          return out.emit(t, "punctuation.section.parens.begin.bracket.round.cpp");
        }
        if (prev && prev.text === "]" && m !== K.Bracket && lambdaCapture) {
          lambdaCapture = false;
          pendingBrace = "lambda";
          push(K.Params, "punctuation.definition.parameters.end.lambda.cpp", ")");
          return out.emit(t, "punctuation.definition.parameters.begin.lambda.cpp");
        }
        if (prev && FUNCTIONLIKE.has(prev.text) && prev.type === "keyword") {
          push(
            K.Args,
            "punctuation.section.arguments.end.bracket.round.operator." + prev.text + ".cpp",
            ")",
          );
          return out.emit(
            t,
            "punctuation.section.arguments.begin.bracket.round.operator." + prev.text + ".cpp",
          );
        }
        if (prev && prev.text === "static_assert") {
          push(K.Args, "punctuation.section.arguments.end.bracket.round.static-assert.cpp", ")");
          return out.emit(t, "punctuation.section.arguments.begin.bracket.round.static-assert.cpp");
        }
        push(K.Parens, "punctuation.section.parens.end.bracket.round.cpp", ")");
        return out.emit(t, "punctuation.section.parens.begin.bracket.round.cpp");
      }
      case "[": {
        const startExpr =
          !prev ||
          prev.text === "=" ||
          prev.text === "(" ||
          prev.text === "," ||
          prev.text === "return" ||
          prev.text === "{" ||
          prev.text === ";";
        if (startExpr && !(segs[i + 1]?.text === "[")) {
          lambdaCapture = true;
          push(K.Capture, "punctuation.definition.capture.end.lambda.cpp", "]");
          return out.emit(t, "punctuation.definition.capture.begin.lambda.cpp");
        }
        push(K.Bracket, "punctuation.definition.end.bracket.square", "]");
        return out.emit(t, "punctuation.definition.begin.bracket.square");
      }
      case ")":
      case "}":
      case "]": {
        const f = top();
        if (!f || f.close !== t) return out.emit(t);
        frames.pop();
        if (f.block) blocks--;
        out.emit(t, f.end);
        if (f.kind === K.Params && pendingBrace.startsWith("function")) afterParams = true;
        if (t === "}" && f.kind !== K.Init) {
          statementStart();
          if (f.kind === K.Class || f.kind === K.Enum) stmt = "type-end";
        }
        return;
      }
      case "<":
      case ">":
      case ">>":
        return angle(i, t, prev);
      case ":": {
        const f = top();
        if (f ? f.ternary > 0 : topTernary > 0) {
          if (f) f.ternary--;
          else topTernary--;
          return out.emit(t, "keyword.operator.ternary.cpp");
        }
        if (classHead) return out.emit(t, "punctuation.separator.colon.inheritance.cpp");
        if (afterParams) {
          initializers = true;
          return out.emit(t, "punctuation.separator.initializers.cpp");
        }
        if (m === K.For) return out.emit(t, "punctuation.separator.colon.range-based.cpp");
        if (caseLabel) {
          caseLabel = false;
          return out.emit(
            t,
            segs[prevIndex(i)]?.text === "default"
              ? "punctuation.separator.colon.case.default.cpp"
              : "punctuation.separator.colon.case.cpp",
          );
        }
        return out.emit(t);
      }
      case "?": {
        const f = top();
        if (f) f.ternary++;
        else topTernary++;
        return out.emit(t, "keyword.operator.ternary.cpp");
      }
      case "*":
      case "&":
      case "&&":
      case "**":
        if (
          pointerNext &&
          (prev?.type === "class-name" ||
            isWord(prev) ||
            prev?.text === "*" ||
            prev?.text === "&" ||
            prev?.text === ">")
        ) {
          if (!(segs[next[i + 1]!]?.text === "*" || segs[next[i + 1]!]?.text === "&"))
            pointerNext = false;
          return out.emit(
            t,
            t[0] === "*" ? "storage.modifier.pointer.cpp" : "storage.modifier.reference.cpp",
          );
        }
        if (
          m === K.Params &&
          prev &&
          (prev.type === "class-name" ||
            prev.type === "keyword" ||
            prev.text === ">" ||
            prev.text === "*" ||
            prev.text === "&" ||
            isTypeWord(prev))
        )
          return out.emit(
            t,
            t[0] === "*" ? "storage.modifier.pointer.cpp" : "storage.modifier.reference.cpp",
          );
        break;
      case "~": {
        const f = top();
        const w = segs[i + 1];
        if (m === K.Class && f && w && w.text === f.name && segs[next[i + 2]!]?.text === "(") {
          const scope =
            "entity.name.function.destructor.cpp entity.name.function.definition.special.member.destructor.cpp";
          out.emit(t, scope);
          out.emit(w.text, scope);
          pendingBrace = "function.definition.special.member.destructor";
          return open(
            i + 1,
            "punctuation.section.parameters.begin.bracket.round.special.member.destructor.cpp",
            K.Params,
            "punctuation.section.parameters.end.bracket.round.special.member.destructor.cpp",
          );
        }
        break;
      }
      case "\\":
        if (segs[i + 1]?.kind === SPACE && segs[i + 1]!.text.startsWith("\n"))
          return out.emit(t, "constant.character.escape.line-continuation.cpp");
        return out.emit(t);
      case "=":
        if (m === K.Params) top()!.name = "default";
        if (m === K.AngleDef) angleDefault = true;
        break;
    }
    if (s.kind === CHAR && !/[-+*/%=<>!&|^~?]/.test(t)) return out.emit(t);
    cOperator(t, out, ".cpp", CPP_OPERATORS);
  }

  function isTypeWord(s: Segment): boolean {
    return isWord(s) && (s.type === "class-name" || builtinType(s.text) !== "");
  }

  /** `<` / `>` of template arguments and definitions (or comparisons). */
  function angle(i: number, t: string, prev: Segment | undefined): void {
    const m = mode();
    if (t === "<") {
      if (castAngles === 0 && prev && CASTS.has(prev.text)) {
        castAngles = 1;
        return out.emit(t, "keyword.operator.comparison.cpp");
      }
      if (prev && prev.text === "template") {
        angleDefault = false;
        push(K.AngleDef, "punctuation.section.angle-brackets.end.template.definition.cpp", ">");
        return out.emit(t, "punctuation.section.angle-brackets.begin.template.definition.cpp");
      }
      if (
        segs[i]!.outer.includes("generic") ||
        (prev && (prev.type === "class-name" || prev.type === "function")) ||
        (prev &&
          isWord(prev) &&
          prev.type !== "keyword" &&
          prevIndex(i) === i - 1 &&
          templateAhead(i) >= 0)
      ) {
        push(K.Angle, "punctuation.section.angle-brackets.end.template.call.cpp", ">");
        return out.emit(t, "punctuation.section.angle-brackets.begin.template.call.cpp");
      }
      return out.emit(t, "keyword.operator.comparison.cpp");
    }
    if (castAngles === 1 && m !== K.Angle) {
      castAngles = 0;
      if (t === ">") return out.emit(t, "keyword.operator.comparison.cpp");
    }
    // `>` / `>>` closing template arguments
    for (let k = 0; k < t.length; k++) {
      const f = top();
      if (f && (f.kind === K.Angle || f.kind === K.AngleDef)) {
        frames.pop();
        if (f.block) blocks--;
        out.emit(">", f.end);
        typed = true;
      } else {
        cOperator(t.slice(k), out, ".cpp", CPP_OPERATORS);
        return;
      }
    }
  }

  // ---- strings ----

  function stringScopes(i: number, prefix = ""): void {
    const text = segs[i]!.text;
    const q = text[0]!;
    const kind = q === "'" ? "string.quoted.single.cpp" : "string.quoted.double.cpp";
    if (prefix)
      out.emit(prefix, kind + " punctuation.definition.string.begin.cpp meta.encoding.cpp");
    out.emit(q, kind + " punctuation.definition.string.begin.cpp");
    const closed = text.length > 1 && text[text.length - 1] === q;
    const body = text.slice(1, closed ? -1 : undefined);
    let start = 0;
    for (let k = 0; k < body.length; k++) {
      const c = body[k];
      let len = 0;
      let scope = "";
      if (c === "\\") {
        const m =
          /^\\(?:u[0-9A-Fa-f]{4}|U[0-9A-Fa-f]{8}|["'?\\abfnrtv]|[0-7]{1,3}|x0*[0-9A-Fa-f]{2}(?![0-9A-Fa-f]))/.exec(
            body.slice(k, k + 12),
          );
        if (m) {
          len = m[0].length;
          scope = "constant.character.escape.cpp";
        } else if (body[k + 1] === "x") {
          const h = /^\\x[0-9A-Fa-f]*/.exec(body.slice(k, k + 40))!;
          len = h[0].length;
          scope = "invalid.illegal.unknown-escape.cpp";
        } else {
          const m2 =
            /^\\(?:["'?\\abefnprtv]|[0-3][0-7]{0,2}|[4-7]\d?|x[0-9A-Fa-f]{0,2}|u[0-9A-Fa-f]{0,4}|U[0-9A-Fa-f]{0,8})/.exec(
              body.slice(k, k + 12),
            );
          if (m2) {
            len = m2[0].length;
            scope = "constant.character.escape";
          } else if (body[k + 1] === "\n" && q === "'") {
            len = 1;
            scope = "constant.character.escape.line-continuation.cpp";
          } else if (k + 1 < body.length) {
            len = 2;
            scope = "invalid.illegal.unknown-escape";
          }
        }
      } else if (c === "%" && q === '"') {
        const m =
          /^%(\d+\$)?[- #'+0]*[,:;_]?((-?\d+)|\*(-?\d+\$)?)?(\.((-?\d+)|\*(-?\d+\$)?)?)?(hh?|ll|[Ljlqtz]|vh|vl?|hv|hl)?[%AC-GOSUXac-ginopsux]/.exec(
            body.slice(k, k + 40),
          );
        if (m) {
          len = m[0].length;
          scope = "constant.other.placeholder";
        }
      }
      if (len > 0) {
        out.emit(body.slice(start, k), kind);
        out.emit(body.slice(k, k + len), kind + " " + scope);
        k += len - 1;
        start = k + 1;
      }
    }
    out.emit(body.slice(start), kind);
    if (closed) out.emit(q, kind + " punctuation.definition.string.end.cpp");
    // a user-defined literal's suffix: `"…"sv`
    const after = segs[i + 1];
    if (after && after.kind === WORD && closed) {
      out.emit(
        after.text,
        after.text.startsWith("_")
          ? "keyword.other.suffix.literal.user-defined.string.cpp"
          : "keyword.other.suffix.literal.user-defined.reserved.string.cpp",
      );
      skipTo = i + 1;
    }
  }

  function rawString(text: string): void {
    const m = /^((?:u8|[LUu])?R)"([^\t ()\\]*)\(/.exec(text);
    if (!m) return out.emit(text, "string.quoted.double.raw.cpp");
    const delim = m[2]!;
    const kind = delim ? "string.quoted.double.raw." + delim : "string.quoted.double.raw.cpp";
    const punct = delim
      ? "punctuation.definition.string." + delim
      : "punctuation.definition.string";
    const enc = delim ? "meta.encoding" : "meta.encoding.cpp";
    out.emit(m[1]!, kind + " " + punct + ".begin" + (delim ? "" : ".cpp") + " " + enc);
    out.emit(
      text.slice(m[1]!.length, m[0].length),
      kind + " " + punct + ".begin" + (delim ? "" : ".cpp"),
    );
    const endMark = ")" + delim + '"';
    const closed = text.endsWith(endMark) && text.length >= m[0].length + endMark.length;
    out.emit(text.slice(m[0].length, closed ? text.length - endMark.length : undefined), kind);
    if (closed) out.emit(endMark, kind + " " + punct + ".end" + (delim ? "" : ".cpp"));
  }

  // ---- the preprocessor ----

  function directive(i: number): number {
    let end = i + 1;
    while (end < n && inMacro(segs[end]!)) end++;
    let k = i + 1;
    while (k < end && segs[k]!.kind === SPACE) k++;
    const name = k < end ? segs[k]!.text : "";
    const hash = (scope: string) => {
      out.emit(segs[i]!.text, scope + " punctuation.definition.directive.cpp");
      for (let j = i + 1; j < k; j++) out.emit(segs[j]!.text, scope);
      out.emit(name, scope);
    };
    switch (name) {
      case "include":
      case "include_next":
      case "import":
        hash("keyword.control.directive." + (name === "import" ? "import" : name) + ".cpp");
        for (let j = k + 1; j < end; j++) {
          const s = segs[j]!;
          if (s.type === "string") {
            const angle = s.text[0] === "<";
            const kind = angle
              ? "string.quoted.other.lt-gt.include.cpp"
              : "string.quoted.double.include.cpp";
            out.emit(s.text[0]!, kind + " punctuation.definition.string.begin.cpp");
            const closed = s.text.length > 1 && s.text.endsWith(angle ? ">" : '"');
            out.emit(s.text.slice(1, closed ? -1 : undefined), kind);
            if (closed) out.emit(s.text.slice(-1), kind + " punctuation.definition.string.end.cpp");
          } else if (isWord(s))
            out.emit(s.text, "entity.name.other.preprocessor.macro.include.cpp");
          else rest(j);
        }
        return end;
      case "define":
        hash("keyword.control.directive.define.cpp");
        return defineLine(k + 1, end);
      case "if":
      case "ifdef":
      case "ifndef":
        hash("keyword.control.directive.conditional." + name + ".cpp");
        conditionLine(k + 1, end);
        return end;
      case "elif":
      case "else":
      case "endif":
        hash("keyword.control.directive." + name + ".cpp");
        return codeLine(k + 1, end);
      case "undef":
        hash("keyword.control.directive.undef.cpp");
        for (let j = k + 1; j < end; j++) {
          const s = segs[j]!;
          if (isWord(s)) out.emit(s.text, "entity.name.function.preprocessor.cpp");
          else rest(j);
        }
        return end;
      case "pragma":
        hash("keyword.control.directive.pragma.cpp");
        for (let j = k + 1; j < end; j++) {
          const s = segs[j]!;
          if (s.type === "string") j = strAt(j);
          else if (s.type === "number") cNumber(s.text, out, ".cpp", NUMBER_RENAMES);
          else if (isWord(s) || (s.text === "-" && isWord(segs[j - 1]) && isWord(segs[j + 1])))
            out.emit(s.text, "entity.other.attribute-name.pragma.preprocessor.cpp");
          else rest(j);
        }
        return end;
      case "error":
      case "warning": {
        hash("keyword.control.directive.diagnostic." + name + ".cpp");
        let j = k + 1;
        while (j < end && segs[j]!.kind === SPACE) out.emit(segs[j++]!.text);
        if (segs[j]?.type === "string") {
          for (; j < end; j++) {
            if (segs[j]!.type === "string") j = strAt(j);
            else rest(j);
          }
        } else
          for (; j < end; j++) {
            const s = segs[j]!;
            if (isComment(s)) comment(s.text, out, false);
            else out.emit(s.text, "string.unquoted.cpp");
          }
        return end;
      }
      case "line":
        hash("keyword.control.directive.line.cpp");
        for (let j = k + 1; j < end; j++) {
          const s = segs[j]!;
          if (s.type === "string") j = strAt(j);
          else if (s.type === "number") cNumber(s.text, out, ".cpp", NUMBER_RENAMES);
          else rest(j);
        }
        return end;
    }
    for (let j = i; j < end; j++) rest(j);
    return end;
  }

  /** A string inside a directive: returns the last index it took (a suffix's included). */
  function strAt(j: number): number {
    skipTo = -1;
    stringScopes(j);
    const e = skipTo > j ? skipTo : j;
    skipTo = -1;
    return e;
  }

  function rest(j: number): void {
    const s = segs[j]!;
    if (isComment(s)) comment(s.text, out, false);
    else if (s.text === "\\" && segs[j + 1]?.kind === SPACE && segs[j + 1]!.text.startsWith("\n"))
      out.emit(s.text, "constant.character.escape.line-continuation.cpp");
    else out.emit(s.text);
  }

  function conditionLine(from: number, end: number): void {
    for (let j = from; j < end; j++) {
      const s = segs[j]!;
      const t = s.text;
      if (s.kind === SPACE || isComment(s)) {
        out.meta = isComment(s) || s.text.includes("\n") ? "" : "meta.preprocessor.conditional";
        rest(j);
        continue;
      }
      out.meta = "meta.preprocessor.conditional";
      if (t === "defined") {
        out.emit(t, "keyword.control.directive.conditional.defined.cpp");
        const p = next[j + 1]!;
        if (p < end && segs[p]!.text === "(") {
          for (let q = j + 1; q < p; q++) out.emit(segs[q]!.text);
          out.emit("(", "punctuation.section.parens.control.defined.cpp");
          let q = p + 1;
          while (q < end && segs[q]!.text !== ")") {
            const x = segs[q]!;
            out.emit(x.text, isWord(x) ? "entity.name.function.preprocessor.cpp" : "");
            q++;
          }
          if (q < end) out.emit(")", "punctuation.section.parens.control.defined.cpp");
          j = q;
        }
      } else if (s.type === "number") cNumber(t, out, ".cpp", NUMBER_RENAMES);
      else if (s.type === "string" || s.type === "char") j = strAt(j);
      else if (isWord(s))
        out.emit(
          t,
          t === "true" || t === "false" || t === "NULL" || t === "nullptr"
            ? "constant.language." + t + ".cpp"
            : "entity.name.function.preprocessor.cpp",
        );
      else if (t === "(") out.emit(t, "punctuation.section.parens.begin.bracket.round.cpp");
      else if (t === ")") out.emit(t, "punctuation.section.parens.end.bracket.round.cpp");
      else if (t === "\\") rest(j);
      else cOperator(t, out, ".cpp", CPP_OPERATORS);
    }
    out.meta = "";
  }

  /** The rest of a directive's line as code (`#elif`'s condition, `#define`'s body). */
  /** Returns the index after what it took (past `end` when a lookahead took more). */
  function codeLine(from: number, end: number): number {
    const saveFrames = frames.length;
    const saveDefine = define;
    define = true;
    let j = from;
    for (; j < end; j++) {
      const s = segs[j]!;
      if (s.kind === SPACE) {
        out.space(s.text);
        continue;
      }
      if (isComment(s)) {
        comment(s.text, out, false);
        continue;
      }
      if (s.text === "\\" && segs[j + 1]?.kind === SPACE && segs[j + 1]!.text.startsWith("\n")) {
        out.emit(s.text, "constant.character.escape.line-continuation.cpp");
        continue;
      }
      skipTo = -1;
      out.meta = blocks > 0 ? "meta.block.cpp" : "";
      segment(j);
      if (skipTo > j) j = skipTo;
    }
    skipTo = -1;
    define = saveDefine;
    while (frames.length > saveFrames) if (frames.pop()!.block) blocks--;
    return Math.max(j, end);
  }

  function defineLine(from: number, end: number): number {
    let j = from;
    while (j < end && segs[j]!.kind === SPACE) out.emit(segs[j++]!.text);
    if (j < end && isWord(segs[j])) {
      out.emit(segs[j]!.text, "entity.name.function.preprocessor.cpp");
      j++;
      if (j < end && segs[j]!.text === "(") {
        let close = j + 1;
        while (close < end && segs[close]!.text !== ")" && segs[close]!.text !== "(") close++;
        if (close < end && segs[close]!.text === ")") {
          out.emit("(", "punctuation.definition.parameters.begin.preprocessor.cpp");
          for (let k = j + 1; k < close; k++) {
            const s = segs[k]!;
            const own = "meta.function.preprocessor.parameters.cpp";
            if (isWord(s)) out.emit(s.text, own + " variable.parameter.preprocessor.cpp");
            else if (s.text === ",")
              out.emit(s.text, own + " punctuation.separator.parameters.cpp");
            else if (s.text === "...")
              out.emit(
                s.text,
                own + " punctuation.vararg-ellipses.variable.parameter.preprocessor.cpp",
              );
            else out.emit(s.text, own);
          }
          out.emit(")", "punctuation.definition.parameters.end.preprocessor.cpp");
          j = close + 1;
        }
      }
    }
    const save = { stmt, typed, pendingBrace, classHead, afterParams, initializers };
    statementStart();
    pendingBrace = "";
    const after = codeLine(j, end);
    ({ stmt, typed, pendingBrace, classHead, afterParams, initializers } = save);
    return after;
  }
};

function comment(t: string, out: Emitter, lineStart: boolean): void {
  if (t.startsWith("//")) {
    if (lineStart && (t.startsWith("///") || t.startsWith("//!"))) {
      let k = 2;
      while (t[k] === "/" || t[k] === "!") k++;
      out.emit(
        t.slice(0, k),
        "comment.line.double-slash.documentation.cpp punctuation.definition.comment.documentation.cpp",
      );
      cDoc(t.slice(k), "comment.line.double-slash.documentation.cpp", out, ".cpp");
      return;
    }
    out.emit("//", "comment.line.double-slash.cpp punctuation.definition.comment.cpp");
    out.emit(t.slice(2), "comment.line.double-slash.cpp");
    return;
  }
  const closed = t.endsWith("*/") && t.length >= 4;
  if (/^\/\*[!*]+(?:\s|$)/.test(t) && !t.startsWith("/**/")) {
    let k = 2;
    while (t[k] === "*" || t[k] === "!") k++;
    const kind = "comment.block.documentation.cpp";
    out.emit(t.slice(0, k), kind + " punctuation.definition.comment.begin.documentation.cpp");
    let e = closed ? t.length - 2 : t.length;
    if (closed) while (e > k && (t[e - 1] === "*" || t[e - 1] === "!")) e--;
    cDoc(t.slice(k, e), kind, out, ".cpp");
    if (closed)
      out.emit(t.slice(e), kind + " punctuation.definition.comment.end.documentation.cpp");
    return;
  }
  out.emit("/*", "comment.block.cpp punctuation.definition.comment.begin.cpp");
  out.emit(t.slice(2, closed ? -2 : undefined), "comment.block.cpp");
  if (closed) out.emit("*/", "comment.block.cpp punctuation.definition.comment.end.cpp");
}
