// JavaScript's TextMate scopes, as VS Code's (and Shiki's) JavaScript grammar gives them (it is
// TypeScript's grammar), from Opal's rich tokens: one pass over the segments with a stack of
// brackets (parameters, blocks, objects, calls, template interpolations), the declaration a
// statement is in (`const`, `let`, `var`), and one segment of lookahead each way.
import { type Emitter, has, isCaps, isSym, nextSignificant, type Scoper, wordSet } from "./emit";
import { CHAR, type Segment, SPACE, TOKEN, WORD } from "./segments";

const KEYWORDS: Record<string, string> = {
  const: "storage.type.js",
  let: "storage.type.js",
  var: "storage.type.js",
  function: "storage.type.function.js",
  class: "storage.type.class.js",
  extends: "storage.modifier.js",
  static: "storage.modifier.js",
  async: "storage.modifier.async.js",
  get: "storage.type.property.js",
  set: "storage.type.property.js",
  return: "keyword.control.flow.js",
  await: "keyword.control.flow.js",
  yield: "keyword.control.flow.js",
  if: "keyword.control.conditional.js",
  else: "keyword.control.conditional.js",
  for: "keyword.control.loop.js",
  while: "keyword.control.loop.js",
  do: "keyword.control.loop.js",
  break: "keyword.control.loop.js",
  continue: "keyword.control.loop.js",
  switch: "keyword.control.switch.js",
  case: "keyword.control.switch.js",
  default: "keyword.control.switch.js",
  try: "keyword.control.trycatch.js",
  catch: "keyword.control.trycatch.js",
  finally: "keyword.control.trycatch.js",
  throw: "keyword.control.trycatch.js",
  import: "keyword.control.import.js",
  export: "keyword.control.export.js",
  from: "keyword.control.from.js",
  as: "keyword.control.as.js",
  new: "keyword.operator.new.js",
  typeof: "keyword.operator.expression.typeof.js",
  instanceof: "keyword.operator.expression.instanceof.js",
  in: "keyword.operator.expression.in.js",
  of: "keyword.operator.expression.of.js",
  void: "keyword.operator.expression.void.js",
  delete: "keyword.operator.expression.delete.js",
  this: "variable.language.this.js",
  super: "variable.language.super.js",
  null: "constant.language.null.js",
  undefined: "constant.language.undefined.js",
  NaN: "constant.language.nan.js",
  Infinity: "constant.language.infinity.js",
  true: "constant.language.boolean.true.js",
  false: "constant.language.boolean.false.js",
  debugger: "keyword.other.debugger.js",
  with: "keyword.control.with.js",
  arguments: "variable.language.arguments.js",
};

/** Names the grammar gives a support scope, where they aren't a member or a key. */
const SUPPORT: Record<string, string> = {
  console: "support.class.console.js",
  Math: "support.constant.math.js",
  JSON: "support.constant.json.js",
  document: "support.variable.dom.js",
  window: "support.variable.dom.js",
  process: "support.variable.object.process.js",
  module: "support.variable.object.module.js",
  exports: "support.type.object.module.js",
  require: "support.function.js",
  globalThis: "support.variable.object.js",
  Promise: "support.class.promise.js",
};

const BUILTIN_CLASSES = wordSet(
  "Array ArrayBuffer Atomics BigInt BigInt64Array BigUint64Array Boolean DataView Date Float32Array Float64Array Function Generator GeneratorFunction Int8Array Int16Array Int32Array Intl Map Number Object Proxy Reflect RegExp Set SharedArrayBuffer SIMD String Symbol TextDecoder TextEncoder TypedArray Uint8Array Uint16Array Uint32Array Uint8ClampedArray URL URLSearchParams WeakMap WeakSet Error EvalError InternalError RangeError ReferenceError SyntaxError TypeError URIError AggregateError",
);
const MATH_CONSTANTS = wordSet("E LN10 LN2 LOG10E LOG2E PI SQRT1_2 SQRT2");
const SUPPORT_PROPERTIES = wordSet("length prototype constructor");

const enum F {
  Paren,
  Params,
  Square,
  Block,
  Object,
  Class,
  Template,
  Call,
}

interface Frame {
  kind: F;
  meta: string;
  /** Inside a declaration's binding pattern (`const { a, b } = …`). */
  binding: boolean;
  /** A key's position in an object literal (after `{` or `,`). */
  key: boolean;
}

const isComment = (s: Segment) =>
  s.type === "comment" || s.type === "doc-comment" || s.type === "hashbang";

export const javascript: Scoper = (segs, out) => {
  const next = nextSignificant(segs, isComment);
  // the partner of each opening bracket, for `(…) =>`
  const partner = new Int32Array(segs.length).fill(-1);
  {
    const open: number[] = [];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]!;
      if (
        s.kind === SPACE ||
        s.text.length !== 1 ||
        isComment(s) ||
        s.outer.includes("template-string") ||
        has(s, "string")
      )
        continue;
      const t = s.text;
      if (t === "(" || t === "[" || t === "{") open.push(i);
      else if ((t === ")" || t === "]" || t === "}") && open.length) partner[open.pop()!] = i;
    }
  }
  const frames: Frame[] = [];
  let i0 = 0;
  let prev: Segment | undefined;
  let prevIndex = -1;
  /** In a `const`/`let`/`var` declaration: at a declarator's name (`decl`), the kind. */
  let decl = "";
  let declName = false;
  let declDepth = -1;
  /** After `function` / a method name: the next `(` opens parameters. */
  let paramsNext = false;
  /** After `class`: its name; after `extends`: the base. */
  let classNext = 0;
  /** After `case` / `default` (the depth): its `:` ends the case's label; `?`s waiting for `:`. */
  let caseDepth = -1;
  let ternaries = 0;
  const top = () => frames[frames.length - 1];
  /** In a `const`/`let`/`var` statement (`meta.var.expr`), at this depth. */
  let varDepth = -1;
  /** The last segment of an access chain that ends in a call (`a.b.c(`): `meta.function-call`. */
  let chainEnd = -1;
  const metaHere = () => {
    const base = top()?.meta ?? "";
    return varDepth === frames.length
      ? base
        ? base + " meta.var.expr.js"
        : "meta.var.expr.js"
      : base;
  };
  const push = (kind: F, own: string) => {
    const around = metaHere();
    frames.push({
      kind,
      // past ~30 levels, deeper brackets keep the meta scopes around them: a stack's length
      // (and the time to build it) would grow with the nesting
      meta:
        around.length > 600
          ? (top()?.meta ?? "")
          : own
            ? around
              ? around + " " + own
              : own
            : around,
      binding: false,
      key: kind === F.Object || kind === F.Class,
    });
  };

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const text = s.text;
    out.meta = metaHere();
    if (s.kind === SPACE) {
      // a declaration ends with its line, unless the line's last token continues it
      if (varDepth === frames.length && text.includes("\n") && prev && !continues(prev))
        varDepth = -1;
      out.space(text);
      continue;
    }
    if (i < chainEnd)
      out.meta = out.meta ? out.meta + " meta.function-call.js" : "meta.function-call.js";
    if (isComment(s) || s.outer.startsWith("doc-comment")) {
      // a doc comment's nested tokens: the comment, whole
      let t = text;
      if (s.type === "doc-comment" || s.outer.startsWith("doc-comment"))
        while (
          i + 1 < segs.length &&
          (segs[i + 1]!.type === "doc-comment" || segs[i + 1]!.outer.startsWith("doc-comment"))
        )
          t += segs[++i]!.text;
      comment(t, out);
      continue;
    }
    const nxIndex = next[i + 1]!;
    const nx = segs[nxIndex];
    const f = top();

    // template strings: `…${ code }…`
    if (s.outer.includes("template-string") || s.type === "template-string") {
      i0 = i;
      if (template(s)) {
        prev = s;
        prevIndex = i;
        continue;
      }
    }
    if (s.type === "string" || has(s, "string") || s.type === "string-property") {
      if (s.type === "string-property" || (has(s, "property") && f?.kind === F.Object)) {
        // a quoted key: `"a": 1`
        stringScopes(text, "meta.object-literal.key.js string.quoted", out);
      } else stringScopes(text, "string.quoted", out);
      prev = s;
      prevIndex = i;
      continue;
    }
    if (s.type === "regex" || s.outer.includes("regex")) {
      regex(s, segs[i - 1], out);
      prev = s;
      prevIndex = i;
      continue;
    }
    if (s.type === "number") {
      number(text, out);
      prev = s;
      prevIndex = i;
      continue;
    }
    if (s.kind === WORD || (s.kind === TOKEN && isNameToken(s))) {
      if (
        i > chainEnd &&
        (isSym(nx, ".") || isSym(nx, "?.")) &&
        !isSym(prev, ".") &&
        !isSym(prev, "?.")
      ) {
        const end = callChain(nxIndex);
        if (end > 0) {
          chainEnd = end;
          out.meta = out.meta ? out.meta + " meta.function-call.js" : "meta.function-call.js";
        }
      }
      word(s, nx, f);
    } else symbol(s, nx, nxIndex, f, i);
    prev = s;
    prevIndex = i;
  }

  /** From a `.` after a name: the last name of `.a.b.c(` (bounded), or -1 if no call ends it. */
  function callChain(dot: number): number {
    let j = dot;
    for (let k = 0; k < 12; k++) {
      const name = segs[next[j + 1]!];
      if (!name || !(name.kind === WORD || (name.kind === TOKEN && isNameToken(name)))) return -1;
      const n = next[j + 1]!;
      const after = segs[next[n + 1]!];
      if (isSym(after, "(")) return n;
      if (!(isSym(after, ".") || isSym(after, "?."))) return -1;
      j = next[n + 1]!;
    }
    return -1;
  }

  /** Whether a line ending with this segment goes on (an operator, `,`, `=`, an opening bracket). */
  function continues(p: Segment): boolean {
    const t = p.text;
    return (
      p.type === "operator" ||
      t === "," ||
      t === "=" ||
      t === "(" ||
      t === "[" ||
      t === "{" ||
      t === "." ||
      t === "=>" ||
      t === "?" ||
      t === ":"
    );
  }

  function isNameToken(s: Segment): boolean {
    const c = s.text.charCodeAt(0);
    return (
      (c >= 0x61 && c <= 0x7a) ||
      (c >= 0x41 && c <= 0x5a) ||
      c === 0x5f ||
      c === 0x24 ||
      c === 0x23 ||
      c >= 0x80
    );
  }

  function word(s: Segment, nx: Segment | undefined, f: Frame | undefined): void {
    const text = s.text;
    const afterDot = isSym(prev, ".") || isSym(prev, "?.");
    const called = isSym(nx, "(");
    // keywords (Prism's, and the words it leaves plain)
    if (
      !afterDot &&
      Object.hasOwn(KEYWORDS, text) &&
      (s.type === "keyword" ||
        s.type === "boolean" ||
        text === "this" ||
        text === "super" ||
        text === "undefined" ||
        text === "NaN" ||
        text === "Infinity" ||
        text === "arguments" ||
        text === "of" ||
        text === "get" ||
        text === "set" ||
        text === "async" ||
        text === "static" ||
        text === "from" ||
        text === "as" ||
        text === "constructor")
    ) {
      if (!(f?.kind === F.Object && f.key && isSym(nx, ":"))) {
        keyword(text, nx, f);
        return;
      }
    }
    if (text === "constructor" && f?.kind === F.Class && called) {
      out.emit(text, "meta.method.declaration.js storage.type.js");
      paramsNext = true;
      return;
    }
    // class names
    if (classNext === 1) {
      classNext = 0;
      out.emit(text, "meta.class.js entity.name.type.class.js");
      return;
    }
    if (classNext === 2) {
      classNext = 0;
      out.emit(text, "meta.class.js entity.other.inherited-class.js");
      return;
    }
    // parameters
    if (f?.kind === F.Params || (s.type === "parameter" && s.kind === WORD)) {
      if (isSym(nx, ":") && f?.kind === F.Object) {
        out.emit(text, "meta.object-literal.key.js");
        return;
      }
      if (!afterDot && (f?.kind === F.Params ? f.key : true)) {
        out.emit(text, "variable.parameter.js");
        return;
      }
    }
    if (s.type === "parameter" && s.kind === WORD && isSym(nx, "=>")) {
      out.emit(text, "variable.parameter.js");
      return;
    }
    if (!afterDot && isSym(nx, "=>") && (prev === undefined || !isSym(prev, ")"))) {
      out.emit(text, "meta.arrow.js variable.parameter.js");
      return;
    }
    // declarations: `const x`, `let { a, b }`
    if (declName && !afterDot && (frames.length === declDepth || f?.binding)) {
      if (f?.binding && f.kind === F.Object && isSym(nx, ":")) {
        out.emit(text, "meta.object-literal.key.js");
        return;
      }
      if (frames.length === declDepth) declName = false;
      const fn = has(s, "function") || isFunctionValue(nx);
      const scope = fn
        ? "entity.name.function.js"
        : decl === "const" || isCaps(text)
          ? "variable.other.constant.js"
          : "variable.other.readwrite.js";
      out.emit(text, "meta.definition.variable.js " + scope);
      return;
    }
    // object literal keys and class members
    if (f && (f.kind === F.Object || f.kind === F.Class) && f.key && !afterDot) {
      if (isSym(nx, ":") || (f.kind === F.Class && (isSym(nx, "=") || isSym(nx, ";")))) {
        f.key = false;
        if (f.kind === F.Class) {
          out.emit(
            text,
            "meta.field.declaration.js meta.definition.property.js variable.object.property.js",
          );
          return;
        }
        out.emit(
          text,
          has(s, "function")
            ? "meta.object-literal.key.js entity.name.function.js"
            : "meta.object-literal.key.js",
        );
        return;
      }
      if (called) {
        // a method: `name(…) {`
        f.key = false;
        paramsNext = true;
        out.emit(
          text,
          f.kind === F.Class
            ? "meta.method.declaration.js meta.definition.method.js entity.name.function.js"
            : "meta.method.declaration.js meta.definition.method.js entity.name.function.js",
        );
        return;
      }
      if (isSym(nx, ",") || isSym(nx, "}")) {
        out.emit(text, "variable.other.readwrite.js");
        return;
      }
    }
    if (text === "function" && s.type === "keyword") return keyword(text, nx, f);
    // function declarations
    if (
      isSym(prev, "function") ||
      (prev?.text === "*" && segs[prevIndex - 1]?.text === "function")
    ) {
      paramsNext = true;
      out.emit(text, "meta.definition.function.js entity.name.function.js");
      return;
    }
    // members
    if (afterDot) {
      const obj = prevName();
      if (called) {
        out.emit(text, "meta.function-call.js entity.name.function.js");
        return;
      }
      if (obj === "Math" && MATH_CONSTANTS.has(text))
        return out.emit(text, "support.constant.property.math.js");
      if (isSym(nx, ".") || isSym(nx, "?."))
        return out.emit(
          text,
          isCaps(text)
            ? "variable.other.constant.object.property.js"
            : "variable.other.object.property.js",
        );
      if (SUPPORT_PROPERTIES.has(text)) return out.emit(text, "support.variable.property.js");
      out.emit(
        text,
        isCaps(text) ? "variable.other.constant.property.js" : "variable.other.property.js",
      );
      return;
    }
    if (called) {
      out.emit(text, "meta.function-call.js entity.name.function.js");
      return;
    }
    if (isSym(nx, ".") || isSym(nx, "?.")) {
      out.emit(
        text,
        isCaps(text) ? "variable.other.constant.object.js" : "variable.other.object.js",
      );
      return;
    }
    if (Object.hasOwn(SUPPORT, text) && text !== "require") {
      out.emit(text, SUPPORT[text]!);
      return;
    }
    if (BUILTIN_CLASSES.has(text)) {
      out.emit(text, "support.class.builtin.js");
      return;
    }
    if (isSym(prev, "new")) {
      out.emit(text, "entity.name.type.js");
      return;
    }
    if (isSym(nx, ".") || isSym(nx, "?.")) {
      out.emit(text, isCaps(text) ? "variable.other.constant.js" : "variable.other.object.js");
      return;
    }
    out.emit(text, isCaps(text) ? "variable.other.constant.js" : "variable.other.readwrite.js");
  }

  /** The name before the `.` before the current word (`console` in `console.log`). */
  function prevName(): string {
    let j = prevIndex - 1;
    while (j >= 0 && segs[j]!.kind === SPACE) j--;
    return j >= 0 ? segs[j]!.text : "";
  }

  /** `= function`, `= (…) =>`, `= x =>`, `= async …`: a declaration whose value is a function. */
  function isFunctionValue(nx: Segment | undefined): boolean {
    if (!isSym(nx, "=")) return false;
    return false;
  }

  function keyword(text: string, nx: Segment | undefined, f: Frame | undefined): void {
    if (text === "const" || text === "let" || text === "var") {
      varDepth = frames.length;
      out.meta = metaHere();
      decl = text;
      declName = true;
      declDepth = frames.length;
    } else if (text === "function")
      paramsNext = !isNameToken(nx ?? ({ text: "(" } as Segment)) || nx === undefined;
    else if (text === "class") classNext = nx && nx.text !== "{" && nx.text !== "extends" ? 1 : 0;
    else if (text === "extends") classNext = 2;
    else if (text === "case" || (text === "default" && !isSym(nx, ")"))) {
      caseDepth = frames.length;
      ternaries = 0;
    }
    void f;
    out.emit(text, KEYWORDS[text] ?? "keyword.control.js");
  }

  function symbol(
    s: Segment,
    nx: Segment | undefined,
    nxIndex: number,
    f: Frame | undefined,
    i: number,
  ): void {
    const text = s.text;
    switch (text) {
      case "(": {
        const isParams =
          paramsNext || (partner[i]! >= 0 && isSym(segs[next[partner[i]! + 1]!], "=>"));
        paramsNext = false;
        if (isParams) {
          push(F.Params, "meta.parameters.js");
          top()!.key = true;
          out.meta = metaHere();
          out.emit(text, "punctuation.definition.parameters.begin.js");
        } else {
          const call =
            (prev !== undefined &&
              (prev.kind === WORD ||
                (prev.kind === TOKEN &&
                  isNameToken(prev) &&
                  !(prev.type === "keyword" && prev.text !== "this" && prev.text !== "super")))) ||
            isSym(prev, ")") ||
            isSym(prev, "]");
          push(call ? F.Call : F.Paren, "");
          out.emit(text, "meta.brace.round.js");
        }
        return;
      }
      case "[": {
        const index =
          prev !== undefined &&
          (prev.kind === WORD ||
            (prev.kind === TOKEN && isNameToken(prev) && prev.type !== "keyword") ||
            isSym(prev, ")") ||
            isSym(prev, "]"));
        push(F.Square, index ? "" : "meta.array.literal.js");
        out.meta = metaHere();
        if (f?.binding || (declName && frames.length - 1 === declDepth)) top()!.binding = true;
        out.emit(text, "meta.brace.square.js");
        return;
      }
      case "{": {
        const objectLike =
          f?.kind === F.Params || (declName && frames.length === declDepth) || f?.binding
            ? "binding"
            : prev === undefined ||
                isSym(prev, ")") ||
                isSym(prev, "=>") ||
                (prev.type === "keyword" && !isSym(prev, "return")) ||
                isSym(prev, ";") ||
                isSym(prev, "{") ||
                isSym(prev, "}")
              ? "block"
              : classNext === 3
                ? "class"
                : "object";
        if ((prev && (prev.type === "class-name" || isSym(prev, "class"))) || classBody(i)) {
          push(F.Class, "meta.class.js");
          out.meta = metaHere();
          out.emit(text, "punctuation.definition.block.js");
          return;
        }
        if (objectLike === "binding") {
          push(F.Object, "");
          top()!.binding = true;
          top()!.key = true;
          out.emit(text, "punctuation.definition.binding-pattern.object.js");
          return;
        }
        push(
          objectLike === "object" ? F.Object : F.Block,
          objectLike === "object" ? "meta.objectliteral.js" : "meta.block.js",
        );
        out.meta = metaHere();
        out.emit(text, "punctuation.definition.block.js");
        return;
      }
      case ")":
      case "]":
      case "}":
        // `]`, `}` and parameters' `)` are inside their bracket's meta scopes
        if ((f && f.kind !== F.Template && text !== ")") || f?.kind === F.Params)
          out.meta = metaHere();
        if (f && f.kind !== F.Template) frames.pop();
        if (text === ")" && f?.kind !== F.Params) out.meta = metaHere();
        if (top()?.kind === F.Class) top()!.key = true;
        if (f?.kind === F.Template) {
          out.emit(text);
          return;
        }
        out.emit(
          text,
          text === ")"
            ? f?.kind === F.Params
              ? "punctuation.definition.parameters.end.js"
              : "meta.brace.round.js"
            : text === "]"
              ? "meta.brace.square.js"
              : f?.binding
                ? "punctuation.definition.binding-pattern.object.js"
                : "punctuation.definition.block.js",
        );
        if (frames.length < declDepth) declName = false;
        if (frames.length < varDepth) varDepth = -1;
        return;
      case ";":
        declName = false;
        decl = "";
        if (varDepth === frames.length) varDepth = -1;
        if (f && f.kind === F.Class) f.key = true;
        out.emit(text, "punctuation.terminator.statement.js");
        return;
      case ",":
        if (f) f.key = true;
        if (decl && frames.length === declDepth) declName = true;
        out.emit(
          text,
          f?.kind === F.Params
            ? "punctuation.separator.parameter.js"
            : f?.kind === F.Object
              ? "punctuation.separator.comma.js"
              : "punctuation.separator.comma.js",
        );
        return;
      case ".":
        out.emit(text, "punctuation.accessor.js");
        return;
      case "?.":
        out.emit(text, "punctuation.accessor.optional.js");
        return;
      case ":":
        if (f?.kind === F.Object) {
          f.key = false;
          out.emit(text, "meta.object-literal.key.js punctuation.separator.key-value.js");
          return;
        }
        if (caseDepth === frames.length && ternaries === 0) {
          caseDepth = -1;
          out.emit(text, "case-clause.expr.js punctuation.definition.section.case-statement.js");
          return;
        }
        if (ternaries > 0) ternaries--;
        out.emit(text, "keyword.operator.ternary.js");
        return;
      case "=":
        if (f?.kind === F.Params) f.key = false;
        if (declName && frames.length === declDepth) declName = false;
        if (f?.kind === F.Class) f.key = false;
        out.emit(text, "keyword.operator.assignment.js");
        return;
      case "=>":
        out.emit(text, "storage.type.function.arrow.js");
        return;
      case "?":
        if (caseDepth === frames.length) ternaries++;
        break;
    }
    void nx;
    void nxIndex;
    out.emit(text, operator(text));
  }

  /** `class A extends B {`: the `{` after a class heading. */
  function classBody(i: number): boolean {
    // look back over the heading: `class`, names, `extends`, `.` (bounded)
    let j = i - 1;
    for (let k = 0; k < 24 && j >= 0; k++, j--) {
      const s = segs[j]!;
      if (s.kind === SPACE) continue;
      if (s.text === "class" && s.type === "keyword") return true;
      if (!(
        s.kind === WORD ||
        s.text === "extends" ||
        s.text === "." ||
        s.type === "class-name" ||
        s.type === "maybe-class-name" ||
        s.outer.includes("class-name")
      ))
        return false;
    }
    return false;
  }

  /** A template string's pieces; false for code inside `${…}` (scoped as code). */
  function template(s: Segment): boolean {
    const t = s.text;
    if (s.type === "template-punctuation") {
      const before = segs[i0 - 1];
      const begin = before === undefined || !before.outer.startsWith(s.outer);
      out.emit(
        t,
        "string.template.js punctuation.definition.string.template." +
          (begin ? "begin" : "end") +
          ".js",
      );
      return true;
    }
    if (s.type === "interpolation-punctuation") {
      if (t === "${") {
        push(F.Template, "string.template.js meta.template.expression.js meta.embedded.line.js");
        out.meta = metaHere().replace(/ meta\.embedded\.line\.js$/, "");
        out.emit(t, "punctuation.definition.template-expression.begin.js");
      } else {
        const f = top();
        if (f?.kind === F.Template) frames.pop();
        out.meta = (f?.meta ?? "").replace(/ meta\.embedded\.line\.js$/, "");
        out.emit(t, "punctuation.definition.template-expression.end.js");
      }
      return true;
    }
    if (s.type === "string" && s.outer.endsWith("template-string")) {
      stringBody(t, "string.template.js", out);
      return true;
    }
    return false;
  }
};

function operator(text: string): string {
  switch (text) {
    case "===":
    case "!==":
    case "==":
    case "!=":
      return "keyword.operator.comparison.js";
    case "<":
    case ">":
    case "<=":
    case ">=":
      return "keyword.operator.relational.js";
    case "&&":
    case "||":
    case "!":
    case "??":
      return "keyword.operator.logical.js";
    case "+":
    case "-":
    case "*":
    case "/":
    case "%":
    case "**":
      return "keyword.operator.arithmetic.js";
    case "++":
      return "keyword.operator.increment.js";
    case "--":
      return "keyword.operator.decrement.js";
    case "?":
      return "keyword.operator.ternary.js";
    case "...":
      return "keyword.operator.spread.js";
    case "&":
    case "|":
    case "^":
    case "~":
      return "keyword.operator.bitwise.js";
    case "<<":
    case ">>":
    case ">>>":
      return "keyword.operator.bitwise.shift.js";
    case "&&=":
    case "||=":
    case "??=":
      return "keyword.operator.assignment.compound.js";
  }
  if (text.length >= 2 && text.endsWith("=")) return "keyword.operator.assignment.compound.js";
  return "";
}

function number(text: string, out: Emitter): void {
  const t = text.toLowerCase();
  if (t.startsWith("0x")) return out.emit(text, "constant.numeric.hex.js");
  if (t.startsWith("0b")) return out.emit(text, "constant.numeric.binary.js");
  if (t.startsWith("0o")) return out.emit(text, "constant.numeric.octal.js");
  const dot = text.indexOf(".");
  if (dot === -1) return out.emit(text, "constant.numeric.decimal.js");
  out.emit(text.slice(0, dot), "constant.numeric.decimal.js");
  out.emit(".", "constant.numeric.decimal.js meta.delimiter.decimal.period.js");
  out.emit(text.slice(dot + 1), "constant.numeric.decimal.js");
}

function stringScopes(text: string, kind: string, out: Emitter): void {
  const q = text[0];
  const k = kind + (q === "'" ? ".single.js" : ".double.js");
  out.emit(q ?? "", k + " punctuation.definition.string.begin.js");
  const closed = text.length > 1 && text[text.length - 1] === q;
  stringBody(text.slice(1, closed ? -1 : undefined), k, out);
  if (closed) out.emit(q!, k + " punctuation.definition.string.end.js");
}

function stringBody(text: string, kind: string, out: Emitter): void {
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== "\\") continue;
    let len = 2;
    const c = text[i + 1];
    if (c === "x") len = 4;
    else if (c === "u") len = text[i + 2] === "{" ? Math.max(2, text.indexOf("}", i) + 1 - i) : 6;
    len = Math.min(len, text.length - i);
    out.emit(text.slice(start, i), kind);
    out.emit(text.slice(i, i + len), kind + " constant.character.escape.js");
    i += len - 1;
    start = i + 1;
  }
  out.emit(text.slice(start), kind);
}

function comment(t: string, out: Emitter): void {
  if (t.startsWith("//")) {
    out.emit("//", "comment.line.double-slash.js punctuation.definition.comment.js");
    out.emit(t.slice(2), "comment.line.double-slash.js");
    return;
  }
  if (t.startsWith("#!")) {
    out.emit("#!", "comment.line.shebang.js punctuation.definition.comment.js");
    out.emit(t.slice(2), "comment.line.shebang.js");
    return;
  }
  const doc = t.startsWith("/**") && t !== "/**/";
  const kind = doc ? "comment.block.documentation.js" : "comment.block.js";
  const open = doc ? 3 : 2;
  out.emit(t.slice(0, open), kind + " punctuation.definition.comment.begin.js");
  const closed = t.endsWith("*/") && t.length >= open + 2;
  const body = t.slice(open, closed ? -2 : undefined);
  if (doc) jsdoc(body, out);
  else out.emit(body, kind);
  if (closed) out.emit("*/", kind + " punctuation.definition.comment.end.js");
}

/** A JSDoc comment's body: `@tag`s, `{types}` and the parameter's name after `@param`. */
function jsdoc(body: string, out: Emitter): void {
  const kind = "comment.block.documentation.js";
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (
      body[i] !== "@" ||
      (i > 0 &&
        body[i - 1] !== " " &&
        body[i - 1] !== "*" &&
        body[i - 1] !== "\n" &&
        body[i - 1] !== "\t")
    )
      continue;
    let j = i + 1;
    while (j < body.length && /[a-zA-Z]/.test(body[j]!)) j++;
    if (j === i + 1) continue;
    out.emit(body.slice(start, i), kind);
    out.emit("@", kind + " storage.type.class.jsdoc punctuation.definition.block.tag.jsdoc");
    out.emit(body.slice(i + 1, j), kind + " storage.type.class.jsdoc");
    const tag = body.slice(i + 1, j);
    start = j;
    // ` {Type}`
    let k = j;
    while (body[k] === " ") k++;
    if (body[k] === "{") {
      const close = body.indexOf("}", k);
      if (close !== -1 && !body.slice(k, close).includes("\n")) {
        out.emit(body.slice(start, k), kind);
        out.emit(
          "{",
          kind +
            " entity.name.type.instance.jsdoc punctuation.definition.bracket.curly.begin.jsdoc",
        );
        out.emit(body.slice(k + 1, close), kind + " entity.name.type.instance.jsdoc");
        out.emit(
          "}",
          kind + " entity.name.type.instance.jsdoc punctuation.definition.bracket.curly.end.jsdoc",
        );
        start = k = close + 1;
      }
    }
    if (
      tag === "param" ||
      tag === "arg" ||
      tag === "argument" ||
      tag === "property" ||
      tag === "prop"
    ) {
      while (body[k] === " ") k++;
      let e = k;
      while (e < body.length && /[\w$.[\]]/.test(body[e]!)) e++;
      if (e > k) {
        out.emit(body.slice(start, k), kind);
        out.emit(body.slice(k, e), kind + " variable.other.jsdoc");
        start = e;
      }
    }
    i = start - 1;
  }
  out.emit(body.slice(start), kind);
}

function regex(s: Segment, before: Segment | undefined, out: Emitter): void {
  const t = s.text;
  if (s.type === "regex-delimiter") {
    const begin = before === undefined || !before.outer.startsWith(s.outer);
    out.emit(
      t,
      "string.regexp.js punctuation.definition.string." + (begin ? "begin" : "end") + ".js",
    );
    return;
  }
  if (s.type === "regex-flags") {
    out.emit(t, "string.regexp.js keyword.other.js");
    return;
  }
  out.emit(t, "string.regexp.js");
}

void CHAR;
