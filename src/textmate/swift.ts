// Swift's TextMate scopes, as VS Code's (and Shiki's) Swift grammar gives them. Opal's rich tokens
// give the comments; the code (strings and their `\(…)` interpolations included) is scanned here
// with the grammar's contexts: declarations (`func`, types, `let x: T`, `import`, enum cases),
// their parameter and generic clauses, type annotations, calls' argument lists (`label:`),
// conditions (no trailing closures), and expressions (calls, members, built-ins, operators).
import type { Emitter } from "./emit";
import { wordSet } from "./emit";
import { SWIFT_BUILTINS } from "./swift-builtins";

const isWordStartCode = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f || c >= 0xc0;
const isWordCode = (c: number) => isWordStartCode(c) || (c >= 0x30 && c <= 0x39);
const isSpaceCode = (c: number) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
const OP_CHARS = "-!%&*+/<=>?^|~";
const isOpChar = (c: string | undefined) => c !== undefined && c !== "" && OP_CHARS.includes(c);

const KEYWORDS: Array<[ReadonlySet<string>, string]> = [
  [wordSet("if else guard where switch case default fallthrough"), "keyword.control.branch.swift"],
  [wordSet("continue break return yield"), "keyword.control.transfer.swift"],
  [wordSet("while for in each repeat"), "keyword.control.loop.swift"],
  [wordSet("defer"), "keyword.control.defer.swift"],
  [wordSet("await"), "keyword.control.await.swift"],
  [wordSet("catch throw try"), "keyword.control.exception.swift"],
  [wordSet("throws rethrows"), "storage.modifier.exception.swift"],
  [wordSet("do"), "keyword.control.exception.swift"],
  [wordSet("let var"), "keyword.other.declaration-specifier.swift"],
  [wordSet("associatedtype operator typealias"), "keyword.other.declaration-specifier.swift"],
  [
    wordSet(
      "inout static final lazy mutating nonmutating optional indirect required override dynamic convenience infix prefix postfix distributed borrowing consuming nonisolated",
    ),
    "storage.modifier.swift",
  ],
  [wordSet("init func deinit subscript didSet set willSet get"), "storage.type.function.swift"],
  [
    wordSet("fileprivate private internal public open package"),
    "keyword.other.declaration-specifier.accessibility.swift",
  ],
  [wordSet("weak unowned"), "keyword.other.capture-specifier.swift"],
  [wordSet("super self Self"), "variable.language.swift"],
  [wordSet("import"), "keyword.control.import.swift"],
];
const TYPE_KINDS = wordSet("class enum extension precedencegroup protocol struct actor");
const CONDITIONALS = wordSet("if guard switch for while");

/**
 * `outer` and `own` meta scopes; past a few hundred characters of nesting the stack stops
 * growing (no theme tells such depths apart, and deep nesting stays linear).
 */
const nest = (outer: string, own: string): string =>
  !own ? outer : !outer ? own : outer.length > 600 ? outer : outer + " " + own;

const enum F {
  /** `{ … }` in code (closures, statements' bodies). */
  Block,
  FuncBody,
  TypeBody,
  /** A call's `(…)` / a subscript's `[…]` / a tuple's `(…)`: element lists (`label:`). */
  Args,
  Subscript,
  Tuple,
  /** `[…]` that isn't a subscript. */
  Square,
  Params,
  /** `<…>` of a declaration's generic parameters. */
  Generic,
  /** A type annotation's brackets: `[K: V]`, `(A, B)`, `<T>`. */
  TypeSquare,
  TypeParen,
  TypeAngle,
  /** Enum cases' associated values. */
  CaseParams,
  /** An attribute's arguments, `#available(…)`, a directive's `os(…)`. */
  Other,
}

interface Frame {
  kind: F;
  close: string;
  end: string;
  meta: string;
  /** Element lists: at an element's start (a `label:` may come). */
  start: boolean;
  /** TypeBody: the type is an enum (its `case`s declare members). */
  isEnum: boolean;
}

/** Swift's scopes for `code`, written to `out`. */
export function scanSwift(code: string, out: Emitter): void {
  /** Whether a comment starts at `q` (`//`, `/*`). */
  const commentStarts = (q: number): boolean =>
    code.charCodeAt(q) === 0x2f &&
    (code.charCodeAt(q + 1) === 0x2f || code.charCodeAt(q + 1) === 0x2a);
  // the last comment's end, by its start (asked more than once for the same comment)
  let lastStart = -1;
  let lastEnd = -1;
  /** The end of the comment at `p` (a line comment: its line's end; nested block comments), or undefined. */
  const commentEnd = (p: number): number | undefined => {
    if (!commentStarts(p)) return undefined;
    if (p === lastStart) return lastEnd;
    let e: number;
    if (code.charCodeAt(p + 1) === 0x2f) {
      e = code.indexOf("\n", p);
      if (e === -1) e = code.length;
    } else e = blockCommentEnd(code, p);
    lastStart = p;
    return (lastEnd = e);
  };
  const commentAt = { get: commentEnd, has: commentStarts };
  const frames: Frame[] = [];
  const top = () => frames[frames.length - 1];
  /** In a type annotation (`x: T`, a result `-> T`, an inheritance clause), up to its end. */
  let types = "";
  /** A `func` / `init` / `subscript` head: up to its body's `{` (or the line's end). */
  let funcHead = false;
  /** A type declaration's head (`class A: B where …`), up to its `{`. */
  let typeHead = "";
  /** A condition (`if`, `while`, …) up to its `{`: no trailing closures (at this depth). */
  let condition = -1;
  /** After `case` in an enum's body: the case's names. */
  let enumCase = false;
  /** After `import`: the module's path. */
  let importing = false;
  /** After `typealias`: its name. */
  let aliasing = false;

  const meta = () => top()?.meta ?? "";
  const push = (kind: F, close: string, end: string, own = "") => {
    const outer = meta();
    frames.push({
      kind,
      close,
      end,
      meta: nest(outer, own),
      start: true,
      isEnum: false,
    });
  };

  let kindName = "";
  /** `let` / `var` followed by `name:`: the name's `:` starts a type annotation. */
  let typedVariable = false;
  let pendingTyped = false;
  /** In a generic parameter's constraint (after its `:`). */
  let inConstraint = false;
  /** After a `typealias`'s name: its `=`. */
  let aliasingType = false;
  /** The depth of `#available(…)`'s arguments. */
  let availability = -1;

  // a `#!` line at the very start: a comment
  let start = 0;
  if (code.startsWith("#!")) {
    const e = code.indexOf("\n");
    start = e === -1 ? code.length : e + 1;
    out.emit("#!", "comment.line.number-sign.swift punctuation.definition.comment.swift");
    out.emit(code.slice(2, start), "comment.line.number-sign.swift");
  }
  scan(start, code.length);

  function scan(from: number, to: number): void {
    let p = from;
    while (p < to) {
      out.meta = meta();
      const c = code.charCodeAt(p);
      const end = commentAt.get(p);
      if (end !== undefined && end <= to) {
        comment(code.slice(p, end), out);
        p = end;
        continue;
      }
      if (isSpaceCode(c)) {
        let q = p + 1;
        while (q < to && isSpaceCode(code.charCodeAt(q)) && !commentAt.has(q)) q++;
        const text = code.slice(p, q);
        if (text.includes("\n")) lineEnd();
        out.space(text);
        p = q;
        continue;
      }
      if (c === 0x22 /* " */ || (c === 0x23 /* # */ && /^#+"/.test(code.slice(p, p + 8)))) {
        p = string(p, to);
        markElement();
        continue;
      }
      if (isWordStartCode(c) || c === 0x60 /* ` */) {
        p = word(p, to);
        continue;
      }
      if (c >= 0x30 && c <= 0x39 && frames.length === availability && top()?.kind === F.Other) {
        const v = /^[0-9]+(?:\.[0-9]+)*/.exec(code.slice(p, p + 20))!;
        out.emit(v[0], "constant.numeric.swift");
        p += v[0].length;
        continue;
      }
      if (c === 0x2a /* * */ && frames.length === availability && top()?.kind === F.Other) {
        out.emit("*", "keyword.other.platform.all.swift");
        p++;
        continue;
      }
      if (c >= 0x30 && c <= 0x39) {
        p = number(p);
        markElement();
        continue;
      }
      p = symbol(p, to);
    }
  }

  /** A line's end: declarations' heads that end with their line. */
  function lineEnd(): void {
    if (types && (types === "variable" || types === "result" || types === "alias")) types = "";
    aliasingType = false;
    if (funcHead && !types) funcHead = false;
    importing = false;
    enumCase = false;
  }

  /** In an element list, after an element begins: no more `label:` until the next `,`. */
  function markElement(): void {
    const f = top();
    if (f) f.start = false;
  }

  function wordEnd(p: number): number {
    let q = p;
    if (code[q] === "`") {
      const e = code.indexOf("`", q + 1);
      return e > 0 && !code.slice(q, e).includes("\n") ? e + 1 : q + 1;
    }
    while (q < code.length && isWordCode(code.charCodeAt(q))) q++;
    return q;
  }

  /** The next non-space index from `q` on the same line, or -1 at the line's end. */
  function nextOnLine(q: number): number {
    while (q < code.length && (code[q] === " " || code[q] === "\t")) q++;
    return q < code.length && code[q] !== "\n" && code[q] !== "\r" ? q : -1;
  }

  function word(p: number, to: number): number {
    const q = wordEnd(p);
    const w = code.slice(p, q);
    const f = top();
    const afterDot = code[p - 1] === "." && code[p - 2] !== ".";
    const nx = nextOnLine(q);
    const nc = nx >= 0 ? code[nx] : "";
    // a `label:` at an element's start in an argument list
    if (
      f &&
      f.start &&
      (f.kind === F.Args || f.kind === F.Subscript || f.kind === F.Tuple) &&
      nc === ":" &&
      code[nx + 1] !== ":"
    ) {
      out.emit(w, "support.function.any-method.swift");
      out.emit(code.slice(q, nx));
      out.emit(":", "punctuation.separator.argument-label.swift");
      f.start = false;
      return nx + 1;
    }
    if (f && f.kind === F.Params) return parameter(p, q, w, nx, nc);
    markElement();
    if (f && f.kind === F.Other && frames.length === availability) {
      if (
        /^(?:swift|(?:iOS|macOS|OSX|watchOS|tvOS|visionOS|UIKitForMac)(?:ApplicationExtension)?)$/.test(
          w,
        )
      )
        return emitWord(w, p, "keyword.other.platform.os.swift");
    }
    if (f && f.kind === F.Params) return parameter(p, q, w, nx, nc);
    if (f && f.kind === F.Generic) {
      if (code[p - 1] === ":" || /:\s*$/.test(code.slice(Math.max(0, p - 4), p)) || inConstraint)
        return inherited(w, p);
      return emitWord(w, p, "variable.language.generic-parameter.swift");
    }
    if (types) return typeWord(w, p, q);
    if (typeHead === "name") {
      typeHead = "head";
      return emitWord(
        w,
        p,
        kindName === "extension"
          ? "entity.name.type.swift"
          : "entity.name.type." + kindName + ".swift",
      );
    }
    if (importing) return emitWord(w, p, "entity.name.type.swift");
    if (aliasing) {
      aliasing = false;
      aliasingType = true;
      types = "alias";
      return emitWord(w, p, "entity.name.type.typealias.swift");
    }
    if (enumCase && f?.kind === F.TypeBody)
      return emitWord(w, p, "variable.other.enummember.swift");
    if (afterDot) return member(p, q, w, nx, nc);
    // declarations
    if (w === "func" || w === "init" || w === "subscript") {
      if (w === "func") {
        const m =
          /^func\s+((?:`?)[_\p{L}][_\p{L}\p{N}\p{M}]*`?|[-!%&*+/<=>?^|~]+)\s*(?=[(<])/u.exec(
            code.slice(p, p + 200),
          );
        if (m) {
          out.emit("func", "storage.type.function.swift");
          const at = p + m[0].indexOf(m[1]!, 4);
          out.emit(code.slice(p + 4, at));
          out.emit(m[1]!, "entity.name.function.swift");
          funcHead = true;
          return at + m[1]!.length;
        }
      } else if (
        nc === "(" ||
        (nc === "<" && w === "subscript") ||
        ((code[q] === "?" || code[q] === "!") && code[q + 1] === "(")
      ) {
        funcHead = true;
        if (w === "init" && (code[q] === "?" || code[q] === "!")) {
          out.emit(w + code[q], "storage.type.function.swift");
          return q + 1;
        }
      }
      return emitWord(w, p, "storage.type.function.swift");
    }
    if (TYPE_KINDS.has(w) && nx >= 0 && /[_\p{L}`]/u.test(nc)) {
      typeHead = "name";
      kindName = w;
      return emitWord(w, p, "storage.type." + w + ".swift");
    }
    if ((w === "let" || w === "var") && nx >= 0) {
      const m = /^(?:`?)[_\p{L}][_\p{L}\p{N}\p{M}]*`?\s*:/u.exec(code.slice(nx, nx + 200));
      if (m && code[nx + m[0].length] !== ":") typedVariable = true;
    }
    if (w === "import" && !afterDot) {
      importing = true;
      return emitWord(w, p, "keyword.control.import.swift");
    }
    if (w === "typealias") aliasing = true;
    if (w === "case" && f?.kind === F.TypeBody && f.isEnum) {
      enumCase = true;
      return emitWord(w, p, "storage.type.enum.case.swift");
    }
    // expressions
    if (w === "is" || w === "as") {
      if (w === "as" && (code[q] === "?" || code[q] === "!") && !isOpChar(code[q + 1])) {
        out.emit(w + code[q], "keyword.operator.type-casting.swift");
        return q + 1;
      }
      return emitWord(w, p, "keyword.operator.type-casting.swift");
    }
    if (w === "true" || w === "false") return emitWord(w, p, "constant.language.boolean.swift");
    if (w === "nil") return emitWord(w, p, "constant.language.nil.swift");
    const builtin = builtinAt(p, false);
    if (builtin) return emitWord(code.slice(p, p + builtin[0]), p, builtin[1]);
    if (CONDITIONALS.has(w)) condition = frames.length;
    if (w === "try" && (code[q] === "?" || code[q] === "!")) {
      out.emit(w + code[q], "keyword.control.exception.swift");
      return q + 1;
    }
    for (const [set, scope] of KEYWORDS)
      if (set.has(w)) {
        if (w === "let" || w === "var") {
          if (typedVariable) {
            typedVariable = false;
            pendingTyped = true;
          }
        }
        return emitWord(w, p, scope);
      }
    if (w === "_") return emitWord(w, p, "support.variable.discard-value.swift");
    if (nc === "(") return call(p, q, w, nx);
    if (nc === "{" && condition < 0) return emitWord(w, p, "support.function.any-method.swift");
    if (
      nc === ":" &&
      code[nx + 1] !== ":" &&
      /^\s*\{/.test(code.slice(nx + 1, nx + 40)) &&
      condition < 0
    ) {
      out.emit(w, "support.function.any-method.trailing-closure-label.swift");
      out.emit(code.slice(q, nx));
      out.emit(":", "punctuation.separator.argument-label.swift");
      return nx + 1;
    }
    if (pendingTyped && nc === ":") {
      pendingTyped = false;
      out.emit(w);
      out.emit(code.slice(q, nx));
      out.emit(":");
      types = "variable";
      return nx + 1;
    }
    void to;
    return emitWord(w, p, "");
  }

  /** A built-in (type, function or property) matched at `p`: its length and scope. */
  function builtinAt(p: number, afterDot: boolean): [number, string] | undefined {
    if (
      !afterDot &&
      code.startsWith("Any", p) &&
      !isWordCode(code.charCodeAt(p + 3)) &&
      !isWordCode(code.charCodeAt(p - 1))
    )
      return [3, "support.type.any.swift"];
    for (const [group, re, scope] of SWIFT_BUILTINS) {
      const dotted = group === "builtin-functions" || group === "builtin-properties";
      if (
        dotted !== afterDot &&
        !(group === "builtin-properties" && re.source.startsWith("(?<=(?:^|\\W)"))
      )
        continue;
      re.lastIndex = p;
      const m = re.exec(code);
      if (m && m[0].length > 0 && !isWordCode(code.charCodeAt(p - 1))) return [m[0].length, scope];
    }
    return undefined;
  }

  function emitWord(w: string, p: number, scope: string): number {
    out.emit(w, scope);
    return p + w.length;
  }

  function call(p: number, q: number, w: string, nx: number): number {
    const name = w;
    const own = "meta.function-call.swift";
    const outer = meta();
    out.meta = nest(outer, own);
    out.emit(name, "support.function.any-method.swift");
    out.emit(code.slice(q, nx));
    out.emit("(", "punctuation.definition.arguments.begin.swift");
    push(F.Args, ")", "punctuation.definition.arguments.end.swift", own);
    return nx + 1;
  }

  function member(p: number, q: number, w: string, nx: number, nc: string): number {
    const builtin = builtinAt(p, true);
    if (builtin) return emitWord(code.slice(p, p + builtin[0]), p, builtin[1]);
    if (w === "self" || w === "dynamicType") return emitWord(w, p, "keyword.other.type.swift");
    if (w === "Protocol" || w === "Type")
      return emitWord(w, p, "keyword.other.type.metatype.swift");
    if (w === "init") {
      if (nc === "(") {
        out.emit(w, "storage.type.function.swift");
        return q;
      }
      return emitWord(w, p, "storage.type.function.swift");
    }
    if (nc === "(") return call(p, q, w, nx);
    if (nc === "{" && condition < 0) return emitWord(w, p, "support.function.any-method.swift");
    return emitWord(w, p, "variable.other.swift");
  }

  /** In a parameter clause: `label name:`, `name:`, then the type and a default. */
  function parameter(p: number, q: number, w: string, nx: number, nc: string): number {
    const f = top()!;
    if (types) return typeWord(w, p, q);
    if (f.start) {
      // `label name:` or `name:`
      const m = /^\s+((?:`?)[_\p{L}][_\p{L}\p{N}\p{M}]*`?)(?=\s*:)/u.exec(code.slice(q, q + 200));
      if (m) {
        out.emit(w, "entity.name.function.swift");
        const at = q + m[0].length - m[1]!.length;
        out.emit(code.slice(q, at));
        out.emit(m[1]!, "variable.parameter.function.swift");
        f.start = false;
        return at + m[1]!.length;
      }
      if (nc === ":") {
        f.start = false;
        return emitWord(w, p, "variable.parameter.function.swift entity.name.function.swift");
      }
    }
    void nx;
    return emitWord(w, p, "");
  }

  function inherited(w: string, p: number): number {
    const b = builtinAt(p, false);
    const own = "entity.other.inherited-class.swift meta.type-name.swift";
    if (b) return emitWord(code.slice(p, p + b[0]), p, own + " " + b[1]);
    return emitWord(w, p, own);
  }

  /** A word in a type annotation. */
  function typeWord(w: string, p: number, q: number): number {
    if (types === "inherit") return inherited(w, p);
    if (w === "where" && (types === "result" || types === "inherit")) {
      types = "";
      return emitWord(w, p, "keyword.other.generic-constraint-introducer.swift");
    }
    const b = builtinAt(p, false);
    if (b) return emitWord(code.slice(p, p + b[0]), p, b[1]);
    switch (w) {
      case "async":
        return emitWord(w, p, "storage.modifier.async.swift");
      case "throws":
      case "rethrows":
        return emitWord(w, p, "storage.modifier.exception.swift");
      case "some":
        return emitWord(w, p, "keyword.other.operator.type.opaque.swift");
      case "any":
        return emitWord(w, p, "keyword.other.operator.type.existential.swift");
      case "inout":
      case "isolated":
      case "borrowing":
      case "consuming":
      case "sending":
        return emitWord(w, p, "storage.modifier.swift");
      case "Self":
        return emitWord(w, p, "variable.language.swift");
      case "protocol":
        return emitWord(w, p, "keyword.other.type.composition.swift");
      case "Protocol":
      case "Type":
        if (code[p - 1] === ".") return emitWord(w, p, "keyword.other.type.metatype.swift");
    }
    void q;
    return emitWord(w, p, "");
  }

  function number(p: number): number {
    const m =
      /^(?:[0-9][0-9_]*(?=\.[0-9]|[Ee])(?:\.[0-9][0-9_]*)?(?:[Ee][-+]?[0-9][0-9_]*)?\b(?!\.[0-9]))/.exec(
        code.slice(p, p + 80),
      );
    const prevDot = code[p - 1] === "." && /[\])[_{}\p{L}\p{N}\p{M}]/u.test(code[p - 2] ?? "");
    if (prevDot) {
      const n = /^[0-9]+/.exec(code.slice(p, p + 40))!;
      return emitWord(n[0], p, "");
    }
    if (m) return emitWord(m[0], p, "constant.numeric.float.decimal.swift");
    const h =
      /^0x[0-9A-Fa-f][_0-9A-Fa-f]*(?:\.[0-9A-Fa-f][_0-9A-Fa-f]*)?[Pp][-+]?[0-9][0-9_]*\b(?!\.[0-9])/.exec(
        code.slice(p, p + 80),
      );
    if (h) return emitWord(h[0], p, "constant.numeric.float.hexadecimal.swift");
    const i =
      /^(?:0b[01][01_]*|0o[0-7][0-7_]*|0x[0-9A-Fa-f][_0-9A-Fa-f]*|[0-9][0-9_]*)\b(?!\.[0-9])/.exec(
        code.slice(p, p + 80),
      );
    if (i) {
      const kind = i[0].startsWith("0b")
        ? "binary"
        : i[0].startsWith("0o")
          ? "octal"
          : i[0].startsWith("0x")
            ? "hexadecimal"
            : "decimal";
      return emitWord(i[0], p, "constant.numeric.integer." + kind + ".swift");
    }
    const bad = /^[0-9][.\w]*/.exec(code.slice(p, p + 80))!;
    return emitWord(bad[0], p, "invalid.illegal.numeric.other.swift");
  }

  function symbol(p: number, to: number): number {
    const c = code[p]!;
    const f = top();
    // closing brackets
    if (f && c === f.close) {
      frames.pop();
      if (f.kind === F.Params) {
        out.emit(c, f.end);
        const m = /^(\s*)(async)\b/.exec(code.slice(p + 1, p + 20));
        if (m) {
          out.emit(m[1]!);
          out.emit("async", "storage.modifier.async.swift");
          return p + 1 + m[0].length;
        }
        return p + 1;
      }
      if (f.kind === F.Generic) inConstraint = false;
      out.meta = f.kind === F.Args ? f.meta : meta();
      out.emit(c, f.end);
      if (f.kind === F.FuncBody || f.kind === F.TypeBody) types = "";
      markElement();
      return p + 1;
    }
    switch (c) {
      case "{": {
        if (condition === frames.length) condition = -1;
        if (funcHead) {
          funcHead = false;
          types = "";
          push(F.FuncBody, "}", "punctuation.section.function.end.swift");
          out.emit(c, "punctuation.section.function.begin.swift");
          return p + 1;
        }
        if (typeHead) {
          const isEnum = kindName === "enum";
          typeHead = "";
          types = "";
          push(F.TypeBody, "}", "punctuation.definition.type.end.swift");
          top()!.isEnum = isEnum;
          out.emit(c, "punctuation.definition.type.begin.swift");
          return p + 1;
        }
        types = "";
        markElement();
        push(F.Block, "}", "punctuation.section.scope.end.swift");
        out.emit(c, "punctuation.section.scope.begin.swift");
        return p + 1;
      }
      case "(": {
        if (funcHead && !types) {
          push(F.Params, ")", "punctuation.definition.parameters.end.swift");
          out.emit(c, "punctuation.definition.parameters.begin.swift");
          return p + 1;
        }
        if (enumCase) {
          push(F.CaseParams, ")", "punctuation.definition.parameters.end.swift");
          types = "case";
          out.emit(c, "punctuation.definition.parameters.begin.swift");
          return p + 1;
        }
        if (types) {
          push(F.TypeParen, ")", "punctuation.section.tuple-type.end.swift");
          out.emit(c, "punctuation.section.tuple-type.begin.swift");
          return p + 1;
        }
        const b = code[p - 1];
        if (b && /[\])>_`}\p{L}\p{N}\p{M}]/u.test(b)) {
          push(
            F.Args,
            ")",
            "punctuation.definition.arguments.end.swift",
            "meta.function-call.swift",
          );
          out.meta = meta();
          out.emit(c, "punctuation.definition.arguments.begin.swift");
          return p + 1;
        }
        markElement();
        push(F.Tuple, ")", "punctuation.section.tuple.end.swift");
        out.emit(c, "punctuation.section.tuple.begin.swift");
        return p + 1;
      }
      case "[": {
        if (types) {
          push(F.TypeSquare, "]", "punctuation.section.collection-type.end.swift");
          out.emit(c, "punctuation.section.collection-type.begin.swift");
          return p + 1;
        }
        const b = code[p - 1];
        if (b && /[_`\p{L}\p{N}\p{M}]/u.test(b)) {
          push(
            F.Subscript,
            "]",
            "punctuation.definition.arguments.end.swift",
            "meta.subscript-expression.swift",
          );
          out.meta = meta();
          out.emit(c, "punctuation.definition.arguments.begin.swift");
          return p + 1;
        }
        markElement();
        push(F.Square, "]", "");
        out.emit(c);
        return p + 1;
      }
      case ",":
        if (f) f.start = true;
        if (f && f.kind === F.Params) types = "";
        if (f && f.kind === F.Generic) inConstraint = false;
        if (enumCase || f?.kind === F.CaseParams) {
          if (f?.kind !== F.CaseParams) {
            out.emit(c);
            return p + 1;
          }
        }
        out.emit(c);
        return p + 1;
      case ";":
        types = "";
        enumCase = false;
        out.emit(c);
        return p + 1;
      case ":":
        if (types === "variable" || types === "result") {
          if (top()?.kind === F.TypeSquare)
            return emitAt(p, ":", "punctuation.separator.key-value.swift");
        }
        if (typeHead === "head" && !types) {
          types = "inherit";
          return emitAt(p, ":", "punctuation.separator.inheritance-clause.swift");
        }
        if (f && f.kind === F.Generic) {
          inConstraint = true;
          return emitAt(p, ":", "punctuation.separator.generic-parameter-constraint.swift");
        }
        if (f && f.kind === F.Params) {
          types = "param";
          return emitAt(p, ":", "");
        }
        if (f && f.kind === F.TypeSquare)
          return emitAt(p, ":", "punctuation.separator.key-value.swift");
        if (types) return emitAt(p, ":", "");
        return emitAt(p, ":", "keyword.operator.ternary.swift");
      case "@": {
        const m = /^@(`?)[_\p{L}][_\p{L}\p{N}\p{M}]*\1/u.exec(code.slice(p, p + 80));
        if (m) {
          out.emit("@", "storage.modifier.attribute.swift punctuation.definition.attribute.swift");
          out.emit(m[0].slice(1), "storage.modifier.attribute.swift");
          if (code[p + m[0].length] === "(") {
            const at = p + m[0].length + 1;
            out.emit("(", "punctuation.definition.arguments.begin.swift");
            if (m[0] === "@objc") {
              const sel = /^[^)\n]*/.exec(code.slice(at, at + 200))![0];
              out.emit(sel, "entity.name.function.swift");
              if (code[at + sel.length] === ")") {
                out.emit(")", "punctuation.definition.arguments.end.swift");
                return at + sel.length + 1;
              }
              return at + sel.length;
            }
            push(F.Other, ")", "punctuation.definition.arguments.end.swift");
            if (m[0] === "@available") availability = frames.length;
            return at;
          }
          return p + m[0].length;
        }
        return emitAt(p, c, "");
      }
      case "$": {
        const m = /^\$[0-9]+/.exec(code.slice(p, p + 12));
        if (m) {
          markElement();
          return emitAt(p, m[0], "variable.language.closure-parameter.swift");
        }
        return emitAt(p, c, "");
      }
      case "#":
        return hash(p, to);
      case ".": {
        // `..<`, `...`, `.+`: dot operators
        if (isOpChar(code[p + 1]) || code[p + 1] === ".") return operator(p, true);
        return emitAt(p, ".", "");
      }
    }
    if (isOpChar(c)) {
      if (types) {
        if (c === "-" && code[p + 1] === ">") {
          if (
            funcHead &&
            types !== "param" &&
            frames.length &&
            top()!.kind !== F.TypeParen &&
            types !== "variable"
          ) {
            types = "result";
            return emitAt(p, "->", "keyword.operator.function-result.swift");
          }
          return emitAt(p, "->", "keyword.operator.type.function.swift");
        }
        if (c === "?" || c === "!") return emitAt(p, c, "keyword.operator.type.optional.swift");
        if (c === "&") return emitAt(p, c, "keyword.operator.type.composition.swift");
        if (c === "<") {
          push(F.TypeAngle, ">", "punctuation.separator.generic-argument-clause.end.swift");
          return emitAt(p, c, "punctuation.separator.generic-argument-clause.begin.swift");
        }
        if (c === "=") {
          if (types === "param") {
            types = "";
            return emitAt(p, c, "keyword.operator.assignment.swift");
          }
          if (aliasingType) {
            aliasingType = false;
            return emitAt(p, c, "keyword.operator.assignment.swift");
          }
          types = "";
          return operator(p, false);
        }
      }
      if (funcHead && !types && c === "-" && code[p + 1] === ">") {
        types = "result";
        return emitAt(p, "->", "keyword.operator.function-result.swift");
      }
      if (funcHead && !types && c === "<" && top()?.kind !== F.Params) {
        push(F.Generic, ">", "punctuation.separator.generic-parameter-clause.end.swift");
        return emitAt(p, c, "punctuation.separator.generic-parameter-clause.begin.swift");
      }
      if (typeHead === "head" && c === "<") {
        push(F.Generic, ">", "punctuation.separator.generic-parameter-clause.end.swift");
        return emitAt(p, c, "punctuation.separator.generic-parameter-clause.begin.swift");
      }
      if (code.slice(p, p + 3) === "..." && types)
        return emitAt(p, "...", "keyword.operator.function.variadic-parameter.swift");
      return operator(p, false);
    }
    return emitAt(p, c, "");
  }

  function emitAt(p: number, text: string, scope: string): number {
    out.emit(text, scope);
    return p + text.length;
  }

  /** An operator: prefix, postfix or infix by its neighbours (the grammar's rules). */
  function operator(p: number, dot: boolean): number {
    let q = p + (dot ? 1 : 0);
    while (q < code.length && (isOpChar(code[q]) || (dot && code[q] === "."))) {
      if (code[q] === "/" && (code[q + 1] === "/" || code[q + 1] === "*")) break;
      if (commentAt.has(q)) break;
      q++;
    }
    if (q === p) q = p + 1;
    const op = code.slice(p, q);
    const before = p === 0 ? "\n" : code[p - 1]!;
    const after = q >= code.length ? "\n" : code[q]!;
    const openBefore = /[(,:;[{\s]/.test(before);
    const closeAfter = /[\]),:;}\s]/.test(after);
    const kind =
      openBefore && !closeAfter ? "prefix" : !openBefore && closeAfter ? "postfix" : "infix";
    markElement();
    return emitAt(p, op, "keyword.operator.custom." + kind + (dot ? ".dot" : "") + ".swift");
  }

  /** `#if`, `#available(`, `#selector(`, `#file`, macros. */
  function hash(p: number, to: number): number {
    const m = /^#([_\p{L}][_\p{L}\p{N}\p{M}]*)/u.exec(code.slice(p, p + 80));
    if (!m) return emitAt(p, "#", "");
    const name = m[1]!;
    const lineStart = /(?:^|\n)[ \t]*$/.test(code.slice(Math.max(0, p - 80), p));
    if (lineStart && /^(?:if|elseif|else|endif)$/.test(name)) {
      out.emit("#", "punctuation.definition.preprocessor.swift");
      out.emit(name, "keyword.control.import.preprocessor.conditional.swift");
      let e = code.indexOf("\n", p);
      if (e < 0 || e > to) e = to;
      return directiveLine(p + m[0].length, e);
    }
    if (lineStart && name === "sourceLocation") {
      out.emit("#", "punctuation.definition.preprocessor.swift");
      out.emit(name, "keyword.control.import.preprocessor.sourcelocation.swift");
      return p + m[0].length;
    }
    if (/^(?:file|filePath|fileID|line|column|function|dsohandle|isolation)$/.test(name))
      return emitAt(p, m[0], "support.variable.swift");
    if (name === "available" || name === "unavailable") {
      out.emit(m[0], "support.function.availability-condition.swift");
      if (code[p + m[0].length] === "(") {
        out.emit("(", "punctuation.definition.arguments.begin.swift");
        push(F.Other, ")", "punctuation.definition.arguments.end.swift");
        availability = frames.length;
        return p + m[0].length + 1;
      }
      return p + m[0].length;
    }
    if (name === "selector") return emitAt(p, m[0], "support.function.selector-reference.swift");
    if (name === "keyPath") return emitAt(p, m[0], "support.function.key-path.swift");
    if (/^(?:color|image|file)Literal$/.test(name))
      return emitAt(p, m[0], "support.function.object-literal.swift");
    if (name === "externalMacro") return emitAt(p, m[0], "support.function.builtin-macro.swift");
    const nx = nextOnLine(p + m[0].length);
    if (nx >= 0 && code[nx] === "(") return call(p, p + m[0].length, m[0], nx);
    return emitAt(p, m[0], "support.function.any-method.swift");
  }

  /** A compiler-control directive's condition. */
  function directiveLine(from: number, to: number): number {
    const own = "meta.preprocessor.conditional.swift";
    let p = from;
    while (p < to) {
      out.meta = own;
      const end = commentAt.get(p);
      if (end !== undefined) {
        out.meta = "";
        comment(code.slice(p, end), out);
        p = end;
        if (p >= to) break;
        continue;
      }
      const rest = code.slice(p, to);
      let m: RegExpExecArray | null;
      if (
        (m =
          /^(os|arch|canImport|targetEnvironment|swift|compiler|hasFeature|hasAttribute)(\s*)(\()([^)]*)(\))/.exec(
            rest,
          ))
      ) {
        out.emit(m[1]!, "keyword.other.condition.swift");
        out.emit(m[2]!);
        out.emit("(", "punctuation.definition.parameters.begin.swift");
        const arg = m[4]!;
        const scope =
          m[1] === "os"
            ? "support.constant.platform.os.swift"
            : m[1] === "arch"
              ? "support.constant.platform.architecture.swift"
              : m[1] === "canImport"
                ? "entity.name.type.module.swift"
                : m[1] === "targetEnvironment"
                  ? "support.constant.platform.environment.swift"
                  : "";
        const lead = /^\s*/.exec(arg)![0];
        const body = arg.trim();
        out.emit(lead);
        if (m[1] === "swift" || m[1] === "compiler") {
          const v = /^([<>]=?)?\s*([0-9.]+)?(.*)$/.exec(body)!;
          if (v[1]) out.emit(v[1], "keyword.operator.comparison.swift");
          out.emit(body.slice(v[1]?.length ?? 0, body.length - v[3]!.length - (v[2]?.length ?? 0)));
          if (v[2]) out.emit(v[2], "constant.numeric.swift");
          out.emit(v[3]!);
        } else out.emit(body, scope);
        out.emit(arg.slice(lead.length + body.length));
        out.emit(")", "punctuation.definition.parameters.end.swift");
        p += m[0].length;
        continue;
      }
      if ((m = /^(&&|\|\|)/.exec(rest))) {
        out.emit(m[0], "keyword.operator.logical.swift");
        p += 2;
        continue;
      }
      if ((m = /^\b(true|false)\b/.exec(rest))) {
        out.emit(m[0], "constant.language.boolean.swift");
        p += m[0].length;
        continue;
      }
      out.emit(code[p]!);
      p++;
    }
    out.meta = meta();
    return p;
  }

  // ---- strings ----

  function string(p: number, to: number): number {
    const m = /^(#*)("""|")/.exec(code.slice(p, p + 12))!;
    const hashes = m[1]!;
    const block = m[2] === '"""';
    const raw = hashes.length > 0;
    const kind =
      "string.quoted.double." + (block ? "block" : "single-line") + (raw ? ".raw" : "") + ".swift";
    const outer = meta();
    const s = outer ? outer + " " + kind : kind;
    const close = m[2]! + hashes;
    const escape = "\\" + hashes;
    out.meta = s;
    out.emit(
      m[0],
      raw && !block
        ? "punctuation.definition.string.begin.raw.swift"
        : "punctuation.definition.string.begin.swift",
    );
    let k = p + m[0].length;
    let start = k;
    const flush = (e: number) => {
      if (e > start) out.emit(code.slice(start, e));
    };
    while (k < to) {
      if (code.startsWith(close, k)) {
        flush(k);
        out.emit(
          close,
          raw && !block
            ? "punctuation.definition.string.end.raw.swift"
            : "punctuation.definition.string.end.swift",
        );
        // extra closing `#`s
        let e = k + close.length;
        let x = e;
        while (code[x] === "#") x++;
        if (x > e) out.emit(code.slice(e, x), "invalid.illegal.extra-closing-delimiter.swift");
        out.meta = outer;
        return x;
      }
      const ch = code[k]!;
      if (!block && ch === "\n") {
        // unterminated: the grammar marks the line break and goes on (we end the string here)
        flush(k);
        out.meta = outer;
        return k;
      }
      if (ch === "\\" && code.startsWith(escape, k)) {
        const after = code[k + escape.length];
        if (after === "(") {
          flush(k);
          out.emit(
            escape + "(",
            "meta.embedded.line.swift punctuation.section.embedded.begin.swift",
          );
          const e = interpolationEnd(k + escape.length + 1, to);
          const saveFrames = frames.length;
          const save = { types, funcHead, typeHead, condition, enumCase, importing };
          types = "";
          funcHead = false;
          typeHead = "";
          condition = -1;
          enumCase = false;
          importing = false;
          frames.push({
            kind: F.Other,
            close: "\u0000",
            end: "",
            meta: s + " meta.embedded.line.swift source.swift",
            start: true,
            isEnum: false,
          });
          scan(k + escape.length + 1, e);
          frames.length = saveFrames;
          ({ types, funcHead, typeHead, condition, enumCase, importing } = save);
          out.meta = s;
          if (code[e] === ")") {
            out.emit(")", "meta.embedded.line.swift punctuation.section.embedded.end.swift");
            k = e + 1;
          } else k = e;
          start = k;
          continue;
        }
        let len = 0;
        let scope = "constant.character.escape.swift";
        const um = /^u\{[0-9A-Fa-f]{1,8}\}/.exec(
          code.slice(k + escape.length, k + escape.length + 12),
        );
        if (um) {
          len = escape.length + um[0].length;
          scope = "constant.character.escape.unicode.swift";
        } else if (after !== undefined && `0\\tnr"'`.includes(after)) len = escape.length + 1;
        else if (block && after !== undefined && /\s/.test(after)) {
          const nl = /^[ \t]*\n/.exec(code.slice(k + escape.length, k + escape.length + 80));
          if (nl) {
            len = escape.length + nl[0].length;
            scope = "constant.character.escape.newline.swift";
          }
        } else if (after !== undefined && after !== "\n") {
          len = escape.length + 1;
          scope = "invalid.illegal.escape-not-recognized";
        }
        if (len > 0) {
          len = Math.min(len, to - k);
          flush(k);
          out.emit(code.slice(k, k + len), scope);
          k += len;
          start = k;
          continue;
        }
      }
      k++;
    }
    flush(k);
    out.meta = outer;
    return k;
  }

  /** The `)` closing an interpolation opened before `k` (nested parentheses and strings skipped). */
  function interpolationEnd(k: number, to: number): number {
    let depth = 0;
    while (k < to) {
      const ch = code[k]!;
      if (ch === "\n") return k;
      if (ch === "(") depth++;
      else if (ch === ")") {
        if (depth === 0) return k;
        depth--;
      } else if (ch === '"') {
        k++;
        while (k < to && code[k] !== '"' && code[k] !== "\n") k += code[k] === "\\" ? 2 : 1;
      }
      k++;
    }
    return to;
  }
}

/**
 * The end of the block comment at `p` (its `/*`): nested comments (`/*` … `*\/`) end before it, and
 * at the same place a nested comment's start comes first. The code's end if it never closes.
 */
function blockCommentEnd(code: string, p: number): number {
  let depth = 1;
  let q = p + 2;
  // the next `*/` and `/*` from `q` (each searched again only once passed: linear)
  let star = -2;
  let slash = -2;
  for (;;) {
    if (star !== -1 && star < q) star = code.indexOf("*/", q);
    if (slash !== -1 && slash < q) slash = code.indexOf("/*", q);
    if (star === -1) return code.length;
    if (slash !== -1 && slash < star) {
      depth++;
      q = slash + 2;
      continue;
    }
    q = star + 2;
    if (--depth === 0) return q;
  }
}

function comment(t: string, out: Emitter): void {
  if (t.startsWith("///")) {
    out.emit(
      "///",
      "comment.line.triple-slash.documentation.swift punctuation.definition.comment.swift",
    );
    out.emit(t.slice(3), "comment.line.triple-slash.documentation.swift");
  } else if (t.startsWith("//:")) {
    const kind = "comment.line.double-slash.documentation.swift";
    out.emit("//:", kind + " punctuation.definition.comment.swift");
    out.emit(t.slice(3), kind);
  } else if (t.startsWith("//")) {
    out.emit("//", "comment.line.double-slash.swift punctuation.definition.comment.swift");
    out.emit(t.slice(2), "comment.line.double-slash.swift");
  } else {
    const kind =
      t.startsWith("/**") && t[3] !== "/"
        ? "comment.block.documentation.swift"
        : t.startsWith("/*:")
          ? "comment.block.documentation.playground.swift"
          : "comment.block.swift";
    const open = kind === "comment.block.swift" ? "/*" : t.slice(0, 3);
    out.emit(open, kind + " punctuation.definition.comment.begin.swift");
    const closed = t.endsWith("*/") && t.length >= open.length + 2;
    out.emit(t.slice(open.length, closed ? -2 : undefined), kind);
    if (closed) out.emit("*/", kind + " punctuation.definition.comment.end.swift");
  }
}
