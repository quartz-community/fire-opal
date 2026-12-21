// PHP's TextMate scopes, as VS Code's (and Shiki's) PHP grammar (`source.php`) gives them, from
// Opal's rich tokens. Shiki's `php` grammar reads the whole code as PHP (`<?php` included, as
// `<` `?` `php`, and any HTML around it), so markup tokens are read as PHP code here too.
// One pass over the segments with a stack of brackets (classes, functions, calls, …); strings,
// heredocs and doc comments are scoped from their text.
import { type Emitter, type Scoper, wordSet } from "./emit";
import { isIdChar } from "./segments";
import { embeddedSql } from "./sql";
import { PHP_CLASSES, PHP_CONSTANTS, PHP_FUNCTIONS } from "./words";

const FUNCTIONS = PHP_FUNCTIONS.map(([g, re]) => [g, new RegExp(re, "i")] as const);
const ANY_FUNCTION = new RegExp(PHP_FUNCTIONS.map(([, re]) => re).join("|"), "i");
const CONSTANTS = PHP_CONSTANTS.map(([g, re]) => [g, new RegExp(re)] as const);
const ANY_CONSTANT = new RegExp(PHP_CONSTANTS.map(([, re]) => re).join("|"));
const CLASSES = new RegExp(PHP_CLASSES, "i");

/** Names looked up in the builtin lists (big alternations): their answers, kept (up to a limit). */
const known = new Map<string, string>();
function lookup(key: string, find: () => string | undefined): string | undefined {
  let v = known.get(key);
  if (v === undefined) {
    if (known.size > 20_000) known.clear();
    known.set(key, (v = find() ?? ""));
  }
  return v || undefined;
}
function supportFunction(name: string): string | undefined {
  return lookup("f" + name.toLowerCase(), () => {
    if (!ANY_FUNCTION.test(name)) return undefined;
    for (const [g, re] of FUNCTIONS) if (re.test(name)) return "support.function." + g + ".php";
    return undefined;
  });
}
function supportConstant(name: string): string | undefined {
  return lookup("c" + name, () => {
    if (!ANY_CONSTANT.test(name)) return undefined;
    for (const [g, re] of CONSTANTS) if (re.test(name)) return "support.constant." + g + ".php";
    return undefined;
  });
}
function builtinClass(name: string): boolean {
  return lookup("k" + name.toLowerCase(), () => (CLASSES.test(name) ? "1" : undefined)) === "1";
}

const LANGUAGE_CONSTANTS = wordSet(
  "true false null __file__ __dir__ __function__ __class__ __method__ __line__ __namespace__ on off yes no nl br tab",
);
const CONTROL = wordSet(
  "break case continue declare default die do else elseif enddeclare endfor endforeach endif endswitch endwhile exit for foreach if return switch while yield",
);
const TYPES = wordSet(
  "null int float bool string array object callable iterable true false mixed void never",
);
const STORAGE_TYPES = wordSet(
  "array real double float int integer bool boolean string class var function interface trait parent self object mixed",
);
const DOC_TYPES = wordSet(
  "string integer int boolean bool float double object mixed array resource void null callback false true self static",
);
const DOC_TAGS = wordSet(
  "api abstract author category copyright example global inheritDoc inheritdoc internal license link method property property-read property-write package param return see since source static subpackage throws todo var version uses deprecated final ignore",
);
const DOC_TYPED = wordSet("global param property property-read property-write return throws var");
const MAGIC = wordSet(
  "__call __callstatic __clone __debuginfo __destruct __get __invoke __isset __serialize __set __set_state __sleep __tostring __unserialize __unset __wakeup __autoload",
);
const MODIFIERS = wordSet("public private protected static readonly final abstract var");

/** The longest meta scope stack kept: deeper nesting reuses it (time and memory stay linear). */
const MAX_META = 600;

const lower = (s: string) => s.toLowerCase();
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f || c >= 0x7f;
const isNameChar = (c: number) => isNameStart(c) || (c >= 0x30 && c <= 0x39);

/** A bracket's frame. */
const enum K {
  Block,
  Paren,
  Square,
  /** `{` of a class-like (class, interface, trait, enum): its body. */
  Body,
  /** `{` of a namespace */
  Namespace,
  Call,
  Params,
  ClosureUse,
  Catch,
  SwitchBlock,
  MatchBlock,
  /** `(` of `switch (…)` / `match (…)` */
  SwitchParen,
  ArrayCall,
  Attribute,
  UseGroup,
  Cast,
}

interface Frame {
  kind: K;
  /** Meta scopes inside it (for its content). */
  meta: string;
  /** Meta scopes for its closing bracket. */
  closeMeta: string;
  /** Scope of the closing bracket. */
  close: string;
  /** Meta scopes after it is closed. */
  after: string;
  /** Open ternaries (`?` waiting for `:`). */
  ternary: number;
  /** In parameters: in the current parameter's default value. */
  inDefault: boolean;
  /** The class-like's kind, for its body. */
  word: string;
}

/** Pending header: after `class`/`function`/… and before its `{` (or `;`). */
const enum H {
  None,
  ClassLike,
  Function,
  Closure,
  Arrow,
  Namespace,
  Use,
}

export const php: Scoper = (segs, out) => {
  // Shiki's grammar reads every character as PHP (markup outside `<?php … ?>` too), from the
  // text: so does this scoper, with the rich tokens' text.
  let src = "";
  {
    const parts: string[] = new Array(segs.length);
    for (let k = 0; k < segs.length; k++) parts[k] = segs[k]!.text;
    src = parts.join("");
  }
  const n = src.length;
  const frames: Frame[] = [];
  const top = () => frames[frames.length - 1];
  const metaNow = () => {
    const d = frames.length;
    if (header !== H.None && d === headerDepth) return headerMeta;
    if (useMeta && d === useDepth) return useMeta;
    if (switchMeta && d === switchDepth) return switchMeta;
    if (includeMeta && d === includeDepth) return includeMeta;
    return top()?.meta ?? "";
  };
  const push = (
    kind: K,
    meta: string,
    close: string,
    closeMeta: string,
    after: string,
    word = "",
  ) => frames.push({ kind, meta, closeMeta, close, after, ternary: 0, inDefault: false, word });
  // meta scopes stop growing past MAX_META characters (deeply nested code stays linear)
  const join = (a: string, b: string) => (a.length > MAX_META ? a : a ? (b ? a + " " + b : a) : b);

  /** Header state. */
  let header = H.None;
  let headerMeta = ""; // meta scope of the header (meta.class.php, meta.function.php, …)
  let headerWord = ""; // class-like word (class, interface, …)
  let headerAfter = ""; // what the header said last (`extends`, `implements`, `:`, name, …)
  let headerOuter = ""; // meta around the header
  /** In a property / constant declaration's types (after modifiers, before `$x`). */
  let typePos = false;
  /** After `new` / `instanceof` / `extends` … : the next name is a class. */
  let classNext = "";
  /** The previous significant segment's text, and whether it was a word or `$var`. */
  let prevText = "";
  let prevKind = 0; // 0 other, 1 word, 2 variable, 3 closing bracket
  /** `use` statement (meta.use.php) in progress: its meta and the scope of the meta around it. */
  let useMeta = "";
  let useAfter = "";
  /** After `goto`. */
  let afterGoto = false;
  /** `include`/`require`: meta.include.php until `;` or a space at depth 0 … (approximated by `;`). */
  let includeMeta = "";
  /** At a statement's start (for labels `name:`). */
  let stmtStart = true;
  let varBrace = false;
  let switchKeyword = false;
  let headerDepth = 0;
  let useDepth = 0;
  let switchDepth = 0;
  let includeDepth = 0;
  let useAlias = false;
  let constDecl = false;
  let enumCase = false;
  let namedArg = false;
  let switchMeta = "";
  let switchKind = "";
  let anonymousClass = false;
  let ternaryTop = 0;
  interface Pending {
    meta: string;
    after: string;
    kind: K;
    open: string;
    close: string;
    inner: string;
  }
  /** A `(` that comes next opens this. */
  let pendingCall: Pending | undefined;

  let pos = 0;
  while (pos < n) pos = step(pos);

  /** Scopes the piece of code at `at`: returns its end. */
  function step(at: number): number {
    out.meta = metaNow();
    const c0 = src.charCodeAt(at);
    if (isSpaceCode(c0)) {
      let e = at + 1;
      while (e < n && isSpaceCode(src.charCodeAt(e))) e++;
      out.space(src.slice(at, e));
      return e;
    }
    if (
      switchMeta &&
      frames.length === switchDepth &&
      !switchKeyword &&
      c0 !== 0x28 &&
      c0 !== 0x7b
    ) {
      // between `match (…)` and `{` the grammar scopes nothing
      let e = at + 1;
      while (
        e < n &&
        !isSpaceCode(src.charCodeAt(e)) &&
        src.charCodeAt(e) !== 0x28 &&
        src.charCodeAt(e) !== 0x7b
      )
        e++;
      out.emit(src.slice(at, e));
      return e;
    }
    switchKeyword = false;
    // strings, heredocs and comments: scoped from their text
    if (c0 === 0x27 || c0 === 0x22 || c0 === 0x60) {
      const end = stringEnd(src, at);
      stringScopes(src.slice(at, end), out);
      afterValue();
      return end;
    }
    if (c0 === 0x3c && src.startsWith("<<<", at)) {
      const end = heredoc(src, at, out);
      if (end > 0) {
        afterValue();
        return end;
      }
    }
    if (
      (c0 === 0x23 && src.charCodeAt(at + 1) !== 0x5b) ||
      (c0 === 0x2f && (src.charCodeAt(at + 1) === 0x2f || src.charCodeAt(at + 1) === 0x2a))
    ) {
      const end = commentEnd(src, at);
      comment(src.slice(at, end), out);
      return end;
    }
    if (c0 === 0x24 /* $ */) {
      const end = variableEnd(src, at);
      if (end > at + 1) {
        variable(src.slice(at, end), at);
        return end;
      }
    }
    if (isDigit(c0) || (c0 === 0x2e && isDigit(src.charCodeAt(at + 1)))) {
      const end = numberEnd(src, at);
      number(src.slice(at, end), out);
      afterValue();
      return end;
    }
    // names (qualified with `\`)
    if (isNameStart(c0) || (c0 === 0x5c && isNameStart(src.charCodeAt(at + 1)))) {
      const end = nameEnd(src, at);
      return (name(src.slice(at, end), at, end) as number | undefined) ?? end;
    }
    const end = operatorEnd(src, at);
    symbol(src.slice(at, end), at, end);
    return end;
  }

  /** The next significant offset from `p` (spaces and comments skipped). */
  function peek(p: number): number {
    for (;;) {
      while (p < n && isSpaceCode(src.charCodeAt(p))) p++;
      if (src.startsWith("//", p) || (src.charCodeAt(p) === 0x23 && src.charCodeAt(p + 1) !== 0x5b))
        p = lineEnd(src, p);
      else if (src.startsWith("/*", p)) p = commentEnd(src, p);
      else return p;
    }
  }

  function afterValue(): void {
    prevKind = 0;
    prevText = "";
    stmtStart = false;
    classNext = "";
  }

  function variable(v: string, at: number): void {
    const f = top();
    let scope = "variable.other.php";
    const nm = v.replace(/^\$+/, "");
    if (nm === "this") scope = "variable.language.this.php";
    else if (/^(_(COOKIE|FILES|GET|POST|REQUEST)|arg[cv])$/.test(nm))
      scope = "variable.other.global.php";
    else if (/^(GLOBALS|_(ENV|SERVER|SESSION))/.test(nm)) scope = "variable.other.global.safer.php";
    if (prevText === "::") scope = "variable.other.class.php";
    if (header === H.Closure && headerAfter === "use(") {
      out.meta = metaNow();
    }
    const dollars = v.length - nm.length;
    // invoke call: `$f(`
    const nx = peek(at + v.length);
    if (src.charCodeAt(nx) === 0x28 && prevText !== "::" && prevText !== "->" && !inParams(f)) {
      const meta = join(metaNow(), "meta.function-call.invoke.php");
      out.meta = meta;
      out.emit(v.slice(0, dollars), scope + " punctuation.definition.variable.php");
      out.emit(nm, scope);
      prevKind = 2;
      prevText = v;
      pendingCall = {
        meta,
        after: metaNow(),
        kind: K.Call,
        open: "punctuation.definition.arguments.begin.bracket.round.php",
        close: "punctuation.definition.arguments.end.bracket.round.php",
        inner: meta,
      };
      return;
    }
    out.emit(v.slice(0, dollars), scope + " punctuation.definition.variable.php");
    out.emit(nm, scope);
    typePos = false;
    prevKind = 2;
    prevText = v;
    stmtStart = false;
    classNext = "";
  }

  /** Whether only spaces (or `<?php`) come before `at` on its line. */
  function atLineStart(at: number): boolean {
    let p = at - 1;
    while (p >= 0 && (src[p] === " " || src[p] === "\t")) p--;
    if (p < 0 || src[p] === "\n") return true;
    return src.slice(Math.max(0, p - 4), p + 1).toLowerCase() === "<?php";
  }

  function inParams(f: Frame | undefined): boolean {
    return f !== undefined && f.kind === K.Params && !f.inDefault;
  }

  function className(qn: string, kind: "support" | "inherited" | "exception" | "use"): void {
    // namespace parts, then the class
    const parts = qn.split("\\");
    const last = parts.pop()!;
    const builtin =
      builtinClass(last) && (parts.length === 0 || (parts.length === 1 && parts[0] === ""));
    if (kind !== "exception" && builtin && parts.length <= 1) {
      if (parts.length === 1)
        out.emit("\\", "support.class.builtin.php punctuation.separator.inheritance.php");
      out.emit(last, "support.class.builtin.php");
      return;
    }
    for (const p of parts) {
      if (p) out.emit(p, "support.other.namespace.php");
      out.emit("\\", "support.other.namespace.php punctuation.separator.inheritance.php");
    }
    out.emit(
      last,
      kind === "inherited"
        ? "entity.other.inherited-class.php"
        : kind === "exception"
          ? "support.class.exception.php"
          : "support.class.php",
    );
  }

  function attributeName(qn: string): void {
    const parts = qn.split("\\");
    const last = parts.pop()!;
    if (parts.length === 0 || (parts.length === 1 && parts[0] === "")) {
      if (
        /^(Attribute|SensitiveParameter|AllowDynamicProperties|ReturnTypeWillChange|Override|Deprecated)$/i.test(
          last,
        )
      ) {
        if (parts.length)
          out.emit("\\", "support.attribute.builtin.php punctuation.separator.inheritance.php");
        return out.emit(last, "support.attribute.builtin.php");
      }
    }
    for (const p of parts) {
      if (p) out.emit(p, "support.other.namespace.php");
      out.emit("\\", "support.other.namespace.php punctuation.separator.inheritance.php");
    }
    out.emit(last, "support.attribute.php");
  }

  function typeName(qn: string): void {
    const l = lower(qn);
    if (TYPES.has(l)) return out.emit(qn, "keyword.other.type.php");
    if (l === "self" || l === "parent" || l === "static") return out.emit(qn, "storage.type.php");
    className(qn, "support");
  }

  /** Scopes a name; returns where the next piece starts if it took more than the name. */
  function name(qn: string, at: number, end: number): number | void {
    const f = top();
    const l = lower(qn);
    const nx = peek(end);
    const nc = src.charCodeAt(nx);
    const nextIs = (t: string) => src.startsWith(t, nx);
    const wasStart = stmtStart;
    stmtStart = false;
    const pk = prevKind;
    const pt = prevText;
    prevKind = 1;
    prevText = qn;
    const simple = !qn.includes("\\");

    // after `->` / `?->`: property or method
    if (pt === "->" || pt === "?->") {
      if (nc === 0x28 && simple) {
        out.emit(qn, "entity.name.function.php");
      } else out.emit(qn, "variable.other.property.php");
      return;
    }
    if (pt === "::") {
      if (nc === 0x28 && simple) out.emit(qn, "entity.name.function.php");
      else if (l === "class") out.emit(qn, "keyword.other.class.php");
      else out.emit(qn, "constant.other.class.php");
      return;
    }
    // attributes
    if (f && f.kind === K.Attribute && (pt === "#[" || pt === ",")) {
      attributeName(qn);
      if (nc === 0x28)
        pendingCall = {
          meta: f.meta,
          after: f.meta,
          kind: K.Call,
          open: "punctuation.definition.arguments.begin.bracket.round.php",
          close: "punctuation.definition.arguments.end.bracket.round.php",
          inner: f.meta,
        };
      return;
    }
    // named arguments `name:` in calls
    if (
      nc === 0x3a &&
      src.charCodeAt(nx + 1) !== 0x3a &&
      f &&
      (f.kind === K.Call || f.kind === K.Attribute) &&
      (pt === "(" || pt === ",")
    ) {
      namedArg = true;
      return out.emit(qn, "entity.name.variable.parameter.php");
    }
    // `use` statements
    if (useMeta) {
      if (l === "as") return (out.emit(qn, "keyword.other.use-as.php"), void (useAlias = true));
      if (useAlias) {
        useAlias = false;
        if (MODIFIERS.has(l)) return out.emit(qn, modifierScope(l));
        return out.emit(qn, "entity.other.alias.php");
      }
      if (l === "insteadof") return out.emit(qn, "keyword.other.use-insteadof.php");
      if ((l === "function" || l === "const") && pt === "use")
        return out.emit(qn, "storage.type." + l + ".php");
      if (nextIs("::")) return className(qn, "support");
      return className(qn, "use");
    }
    // namespace declaration
    if (header === H.Namespace) {
      const parts = qn.split("\\");
      parts.forEach((p, k) => {
        if (k > 0)
          out.emit("\\", "entity.name.type.namespace.php punctuation.separator.inheritance.php");
        if (p) out.emit(p, "entity.name.type.namespace.php");
      });
      return;
    }
    // class-like headers
    if (header === H.ClassLike) {
      if (headerAfter === "anonymous" && l === "class") {
        headerAfter = "class";
        return out.emit(qn, "storage.type.class.php");
      }
      if (headerAfter === "anonymous" && l === "readonly")
        return out.emit(qn, "storage.modifier.php storage.modifier.readonly.php");
      if (headerAfter === "word") {
        headerAfter = "name";
        return out.emit(qn, "entity.name.type." + headerWord + ".php");
      }
      if (l === "extends") {
        headerAfter = "extends";
        return out.emit(qn, "storage.modifier.extends.php");
      }
      if (l === "implements") {
        headerAfter = "implements";
        return out.emit(qn, "storage.modifier.implements.php");
      }
      if (headerAfter === "extends" || headerAfter === "implements")
        return className(qn, "inherited");
      if (headerAfter === ":") {
        headerAfter = "name";
        return out.emit(qn, "keyword.other.type.php");
      }
    }
    if (header === H.Function && headerAfter === "function") {
      headerAfter = "name";
      if (l === "__construct") return out.emit(qn, "support.function.constructor.php");
      if (MAGIC.has(l)) return out.emit(qn, "support.function.magic.php");
      return out.emit(qn, "entity.name.function.php");
    }
    // return types
    if (
      (header === H.Function || header === H.Closure || header === H.Arrow) &&
      headerAfter === ":"
    ) {
      return typeName(qn);
    }
    if (f && f.kind === K.Cast)
      return out.emit(
        qn,
        /^(bool|int|float|string|array|object)$/.test(l)
          ? "storage.type.php storage.type.cast." + l + ".php"
          : "storage.type.php",
      );
    // parameters
    if (f && f.kind === K.Params && !f.inDefault) {
      if (l === "public" || l === "private" || l === "protected" || l === "readonly") {
        out.meta = metaNow();
        return out.emit(qn, modifierScope(l));
      }
      return typeName(qn);
    }
    if (f && f.kind === K.Catch) {
      return className(qn, "exception");
    }
    // property / constant types after modifiers
    if (typePos) {
      if (l === "const") {
        typePos = false;
        constDecl = true;
        return out.emit(qn, "storage.type.const.php");
      }
      if (l === "function" || l === "fn") typePos = false;
      else if (MODIFIERS.has(l)) return out.emit(qn, modifierScope(l));
      else if (nc === 0x24 || nc === 0x7c || nc === 0x26 || isNameStart(nc) || nc === 0x3f)
        return typeName(qn);
      else typePos = false;
    }
    if (constDecl) {
      constDecl = false;
      if (nc !== 0x3d && isNameStart(nc)) {
        constDecl = true;
        return typeName(qn);
      }
      return out.emit(qn, "constant.other.php");
    }
    if (classNext) {
      const kind = classNext;
      classNext = "";
      if ((l === "self" || l === "parent" || l === "static") && kind === "new")
        return out.emit(qn, "storage.type.php");
      if (kind === "new" && nc === 0x28) {
        className(qn, "support");
        pendingCall = {
          meta: metaNow(),
          after: metaNow(),
          kind: K.Call,
          open: "punctuation.definition.arguments.begin.bracket.round.php",
          close: "punctuation.definition.arguments.end.bracket.round.php",
          inner: join(metaNow(), "meta.function-call.php"),
        };
        return;
      }
      if (kind === "new" && l === "class") return classLike(qn, "class", true);
      return className(qn, "support");
    }
    if (afterGoto) {
      afterGoto = false;
      return out.emit(qn, "support.other.php");
    }

    // keywords
    if (simple) {
      if (l === "function" || l === "fn") {
        if (nc === 0x28 || (nc === 0x26 && src.charCodeAt(peek(nx + 1)) === 0x28)) {
          // closure
          header = H.None;
          const outer = metaNow();
          header = l === "fn" ? H.Arrow : H.Closure;
          headerDepth = frames.length;
          headerOuter = outer;
          headerMeta = join(outer, "meta.function.closure.php");
          headerAfter = "function";
          out.meta = headerMeta;
          return out.emit(qn, "storage.type.function.php");
        }
        if (pk === 1 && MODIFIERS.has(lower(pt))) {
          // the modifiers before it are already in meta.function.php
        } else startFunction();
        out.meta = headerMeta;
        headerAfter = "function";
        return out.emit(qn, "storage.type.function.php");
      }
      if (l === "class" || l === "interface" || l === "trait" || l === "enum") {
        if (isNameStart(nc) && (l !== "enum" || !nextIs("extends"))) return classLike(qn, l, false);
      }
      if (MODIFIERS.has(l)) {
        // modifiers before `function` are in meta.function.php, before `class` in meta.class.php
        const w = wordAfterModifiers(end);
        if (w === "function") {
          if (!(pk === 1 && MODIFIERS.has(lower(pt)))) startFunction();
          out.meta = headerMeta;
          return out.emit(qn, modifierScope(l));
        }
        if (w === "class") {
          if (!(pk === 1 && MODIFIERS.has(lower(pt)))) {
            headerOuter = metaNow();
            headerMeta = join(headerOuter, "meta.class.php");
          }
          out.meta = headerMeta;
          return out.emit(qn, classModifierScope(l));
        }
        if (l === "static" && w === "closure")
          return out.emit(qn, "storage.modifier.php storage.modifier.static.php");
        if (l === "static" && nextIs("::")) return out.emit(qn, "storage.type.php");
        if (l === "var") {
          typePos = true;
          return out.emit(qn, "storage.type.php");
        }
        typePos = true;
        return out.emit(qn, modifierScope(l));
      }
      if (l === "global") return out.emit(qn, "storage.modifier.php storage.modifier.global.php");
      if (l === "const") {
        constDecl = true;
        return out.emit(qn, "storage.type.const.php");
      }
      if (l === "namespace" && atLineStart(at) && (isNameStart(nc) || nc === 0x7b)) {
        headerOuter = metaNow();
        header = H.Namespace;
        headerDepth = frames.length;
        headerMeta = join(headerOuter, "meta.namespace.php");
        out.meta = headerMeta;
        return out.emit(qn, "keyword.other.namespace.php");
      }
      if (l === "use" && header !== H.Closure) {
        useAfter = metaNow();
        useMeta = join(useAfter, "meta.use.php");
        useDepth = frames.length;
        out.meta = useMeta;
        return out.emit(qn, "keyword.other.use.php");
      }
      if (l === "use" && header === H.Closure) {
        headerAfter = "use";
        out.meta = join(headerMeta, "meta.function.closure.use.php");
        return out.emit(qn, "keyword.other.function.use.php");
      }
      if (l === "new") {
        classNext = "new";
        if (nextIs("class")) {
          return classLike(qn, "new", true);
        }
        return out.emit(qn, "keyword.other.new.php");
      }
      if (l === "instanceof") {
        classNext = "instanceof";
        return out.emit(qn, "keyword.operator.type.php");
      }
      if (l === "clone") return out.emit(qn, "keyword.other.clone.php");
      if (l === "as") return out.emit(qn, "keyword.operator.as.php");
      if (l === "and" || l === "or" || l === "xor")
        return out.emit(qn, "keyword.operator.logical.php");
      if (l === "echo" || l === "print") {
        if (nc === 0x28) return call(qn, "support.function.construct.output.php");
        return out.emit(qn, "support.function.construct.output.php");
      }
      if (l === "yield" && /^from\b/i.test(src.slice(peek(end), peek(end) + 5))) {
        const fe = peek(end) + 4;
        out.emit(src.slice(at, fe), "keyword.control.yield-from.php");
        prevKind = 0;
        prevText = "";
        return fe;
      }
      if (l === "catch" && nc === 0x28) {
        pendingCall = {
          meta: join(metaNow(), "meta.catch.php"),
          after: metaNow(),
          kind: K.Catch,
          open: "punctuation.definition.parameters.begin.bracket.round.php",
          close: "punctuation.definition.parameters.end.bracket.round.php",
          inner: join(metaNow(), "meta.catch.php"),
        };
        out.meta = pendingCall.meta;
        return out.emit(qn, "keyword.control.exception.catch.php");
      }
      if (l === "try" || l === "throw" || l === "finally" || l === "catch" || l === "exception")
        return out.emit(qn, "keyword.control.exception.php");
      if (l === "switch" || l === "match") {
        const meta = join(
          metaNow(),
          l === "switch" ? "meta.switch-statement.php" : "meta.match-statement.php",
        );
        switchMeta = meta;
        switchKind = l;
        switchKeyword = true;
        switchDepth = frames.length;
        out.meta = meta;
        return out.emit(qn, "keyword.control." + l + ".php");
      }
      if (l === "goto") {
        afterGoto = true;
        return out.emit(qn, "keyword.control.goto.php");
      }
      if (/^(require|include)(_once)?$/.test(l)) {
        includeMeta = join(metaNow(), "meta.include.php");
        includeDepth = frames.length;
        out.meta = includeMeta;
        return out.emit(qn, "keyword.control.import.include.php");
      }
      if (CONTROL.has(l)) {
        if (l === "case" && f?.kind === K.Body && f.word === "enum") {
          enumCase = true;
          return out.emit(qn, "storage.modifier.php storage.type.enum.case.php");
        }
        return out.emit(qn, "keyword.control." + l + ".php");
      }
      if (qn === "array" && nc === 0x28) {
        const meta = join(
          metaNow(),
          src.charCodeAt(peek(nx + 1)) === 0x29 ? "meta.array.empty.php" : "meta.array.php",
        );
        out.meta = meta;
        out.emit(qn, "support.function.construct.php");
        pendingCall = {
          meta,
          after: metaNow(),
          kind: K.ArrayCall,
          open: "punctuation.definition.array.begin.bracket.round.php",
          close: "punctuation.definition.array.end.bracket.round.php",
          inner: meta,
        };
        return;
      }
      if (enumCase) {
        enumCase = false;
        return out.emit(qn, "constant.enum.php");
      }
    }
    // `Name::`
    if (nextIs("::")) {
      if (l === "self" || l === "parent" || l === "static") return out.emit(qn, "storage.type.php");
      return className(qn, "support");
    }
    if (simple && STORAGE_TYPES.has(l) && l !== "self" && l !== "parent")
      return out.emit(qn, "storage.type.php");
    // calls (not in a parameter's default value)
    if (nc === 0x28 && !(f && f.kind === K.Params && f.inDefault)) {
      const sup =
        simple || qn.lastIndexOf("\\") === 0 ? supportFunction(qn.replace(/^\\/, "")) : undefined;
      if (
        simple &&
        (l === "isset" || l === "unset" || l === "empty" || l === "eval" || l === "list")
      )
        return call(
          qn,
          l === "list" ? "support.function.array.php" : "support.function.construct.php",
        );
      return call(qn, sup ?? "entity.name.function.php");
    }
    if (simple && LANGUAGE_CONSTANTS.has(l)) return out.emit(qn, "constant.language.php");
    if (simple && (l === "self" || l === "parent")) return out.emit(qn, "storage.type.php");
    if (simple && STORAGE_TYPES.has(l)) return out.emit(qn, "storage.type.php");
    {
      const sc = supportConstant(qn.replace(/^\\/, ""));
      if (sc) {
        if (qn.startsWith("\\")) out.emit("\\", sc + " punctuation.separator.inheritance.php");
        return out.emit(qn.replace(/^\\/, ""), sc);
      }
    }
    if (qn.startsWith("\\") && qn.lastIndexOf("\\") === 0) {
      out.emit("\\");
      return out.emit(qn.slice(1), "constant.other.php");
    }
    if (wasStart && nc === 0x3a && src.charCodeAt(nx + 1) !== 0x3a && simple) {
      return out.emit(qn, "constant.other.php");
    }
    if (!simple) {
      const parts = qn.split("\\");
      const last = parts.pop()!;
      for (const p of parts) {
        if (p) out.emit(p, "support.other.namespace.php");
        out.emit("\\", "support.other.namespace.php punctuation.separator.inheritance.php");
      }
      return out.emit(last, "constant.other.php");
    }
    out.emit(qn, "constant.other.php");
  }

  function call(qn: string, scope: string): void {
    const meta = join(metaNow(), "meta.function-call.php");
    out.meta = meta;
    const parts = qn.split("\\");
    const last = parts.pop()!;
    for (const p of parts) {
      if (p) out.emit(p, "support.other.namespace.php");
      out.emit("\\", "support.other.namespace.php punctuation.separator.inheritance.php");
    }
    out.emit(last, scope);
    pendingCall = {
      meta,
      after: metaNow(),
      kind: K.Call,
      open: "punctuation.definition.arguments.begin.bracket.round.php",
      close: "punctuation.definition.arguments.end.bracket.round.php",
      inner: meta,
    };
  }

  /** A parameter starts after `from`: its meta (by its kind), the parameters' meta kept in `word`. */
  function paramStart(f: Frame, from: number): void {
    if (!f.word) f.word = f.meta;
    const p = peek(from);
    let e = p;
    let depth = 0;
    let kind = "";
    let typed = false;
    let dflt = false;
    let variadic = false;
    let first = true;
    for (let k = 0; e < n && k < 400; k++) {
      const c = src.charCodeAt(e);
      if (depth === 0 && (c === 0x2c || c === 0x29)) break;
      if (c === 0x28 || c === 0x5b || c === 0x7b) depth++;
      else if (c === 0x29 || c === 0x5d || c === 0x7d) depth--;
      else if (c === 0x27 || c === 0x22) {
        e = stringEnd(src, e);
        first = false;
        continue;
      }
      if (first && !isSpaceCode(c)) {
        first = false;
        if (c === 0x23 && src.charCodeAt(e + 1) === 0x5b) {
          // an attribute: the parameter starts after it
          return;
        }
        if (isNameStart(c) || c === 0x3f || c === 0x5c || c === 0x28) {
          let w = e;
          while (w < n && isNameChar(src.charCodeAt(w))) w++;
          const word = lower(src.slice(e, w));
          if (
            word === "public" ||
            word === "private" ||
            word === "protected" ||
            word === "readonly"
          )
            kind = "promoted-property";
          typed = true;
        }
      }
      if (depth === 0 && c === 0x3d) dflt = true;
      if (depth === 0 && c === 0x2e && src.startsWith("...", e)) variadic = true;
      e++;
    }
    if (!kind)
      kind = variadic ? "variadic" : typed ? "typehinted" : dflt ? "default" : "no-default";
    f.meta = f.word + " meta.function.parameter." + kind + ".php";
  }

  function startFunction(): void {
    header = H.None;
    headerOuter = metaNow();
    header = H.Function;
    headerDepth = frames.length;
    headerAfter = "modifiers";
    headerMeta = join(headerOuter, "meta.function.php");
  }

  function classLike(word: string, kind: string, anonymous: boolean): void {
    if (!(
      prevKind === 1 &&
      MODIFIERS.has(lower(prevText)) &&
      headerMeta.endsWith("meta.class.php")
    )) {
      headerOuter = metaNow();
      headerMeta = join(headerOuter, "meta." + (kind === "new" ? "class" : kind) + ".php");
    }
    header = H.ClassLike;
    headerDepth = frames.length;
    headerWord = kind === "new" ? "class" : kind;
    headerAfter = anonymous ? "anonymous" : "word";
    out.meta = headerMeta;
    if (kind === "new") {
      out.emit(word, "keyword.other.new.php");
      classNext = "";
      anonymousClass = true;
      return;
    }
    out.emit(word, "storage.type." + kind + ".php");
  }

  /** The first word after modifiers from `p` (`function`, `class`, or other). */
  function wordAfterModifiers(p: number): string {
    for (let k = 0; k < 6; k++) {
      p = peek(p);
      let e = p;
      while (e < n && isNameChar(src.charCodeAt(e))) e++;
      const w = lower(src.slice(p, e));
      if (w === "function" || w === "fn") {
        const q = peek(e);
        const c = src.charCodeAt(q);
        return c === 0x28 || (c === 0x26 && src.charCodeAt(peek(q + 1)) === 0x28)
          ? "closure"
          : "function";
      }
      if (w === "class") return w;
      if (!MODIFIERS.has(w)) return w;
      p = e;
    }
    return "";
  }

  function symbol(t: string, at: number, end: number): void {
    const f = top();
    const pt = prevText;
    prevText = t;
    prevKind = 0;
    out.meta = metaNow();
    const cls = (scope: string) => out.emit(t, scope);
    switch (t) {
      case "(": {
        stmtStart = false;
        if (pendingCall) {
          const p = pendingCall;
          pendingCall = undefined;
          out.meta = p.meta === p.inner ? p.meta : p.meta;
          out.emit(t, p.open);
          push(p.kind, p.inner, p.close, p.meta === p.inner ? p.meta : p.meta, p.after);
          return;
        }
        if (header === H.Function || header === H.Closure || header === H.Arrow) {
          if (headerAfter === "use") {
            const m = join(headerMeta, "meta.function.closure.use.php");
            out.meta = m;
            out.emit(t, "punctuation.definition.parameters.begin.bracket.round.php");
            push(
              K.ClosureUse,
              m,
              "punctuation.definition.parameters.end.bracket.round.php",
              m,
              headerMeta,
            );
            return;
          }
          if (headerAfter === "function" || headerAfter === "name") {
            out.meta = headerMeta;
            out.emit(t, "punctuation.definition.parameters.begin.bracket.round.php");
            push(
              K.Params,
              join(headerMeta, "meta.function.parameters.php"),
              "punctuation.definition.parameters.end.bracket.round.php",
              headerMeta,
              headerMeta,
            );
            headerAfter = "params";
            paramStart(top()!, end);
            return;
          }
        }
        if (header === H.ClassLike && anonymousClass && headerAfter === "class") {
          const m = join(headerMeta, "meta.function-call.php");
          out.meta = m;
          out.emit(t, "punctuation.definition.arguments.begin.bracket.round.php");
          push(K.Call, m, "punctuation.definition.arguments.end.bracket.round.php", m, headerMeta);
          return;
        }
        if (switchMeta) {
          out.meta = switchMeta;
          out.emit(
            t,
            "punctuation.definition." + switchKind + "-expression.begin.bracket.round.php",
          );
          push(
            K.SwitchParen,
            switchMeta,
            "punctuation.definition." + switchKind + "-expression.end.bracket.round.php",
            switchMeta,
            switchMeta,
            switchKind,
          );
          return;
        }
        // casts
        const cast =
          /^\(\s*(bool|int|float|string|array|object|binary|boolean|integer|double|real|unset)\s*\)/i.exec(
            src.slice(at, at + 20),
          );
        if (cast) {
          out.emit(t, "punctuation.definition.storage-type.begin.bracket.round.php");
          push(
            K.Cast,
            metaNow(),
            "punctuation.definition.storage-type.end.bracket.round.php",
            metaNow(),
            metaNow(),
          );
          return;
        }
        out.emit(t, "punctuation.definition.begin.bracket.round.php");
        push(
          K.Paren,
          metaNow(),
          "punctuation.definition.end.bracket.round.php",
          metaNow(),
          metaNow(),
        );
        return;
      }
      case "[": {
        out.emit(t, "punctuation.section.array.begin.php");
        push(K.Square, metaNow(), "punctuation.section.array.end.php", metaNow(), metaNow());
        return;
      }
      case "#[": {
        const m = join(metaNow(), "meta.attribute.php");
        out.meta = m;
        out.emit(t);
        push(K.Attribute, m, "", m, metaNow());
        return;
      }
      case "{": {
        if (varBrace) {
          varBrace = false;
          out.emit(t, "punctuation.definition.variable.php");
          push(K.Block, metaNow(), "punctuation.definition.variable.php", metaNow(), metaNow());
          return;
        }
        stmtStart = true;
        if (useMeta) {
          out.meta = useMeta;
          out.emit(t, "punctuation.definition.use.begin.bracket.curly.php");
          push(
            K.UseGroup,
            useMeta,
            "punctuation.definition.use.end.bracket.curly.php",
            useMeta,
            useMeta,
          );
          return;
        }
        if (header === H.ClassLike) {
          header = H.None;
          anonymousClass = false;
          const w = headerWord;
          out.meta = headerMeta;
          out.emit(t, "punctuation.definition." + w + ".begin.bracket.curly.php");
          push(
            K.Body,
            join(headerMeta, "meta." + w + ".body.php"),
            "punctuation.definition." + w + ".end.bracket.curly.php",
            headerMeta,
            headerOuter,
            w,
          );
          return;
        }
        if (header === H.Namespace) {
          header = H.None;
          out.meta = headerMeta;
          out.emit(t, "punctuation.definition.namespace.begin.bracket.curly.php");
          push(
            K.Namespace,
            headerMeta,
            "punctuation.definition.namespace.end.bracket.curly.php",
            headerMeta,
            headerOuter,
          );
          return;
        }
        if (header === H.Function || header === H.Closure) {
          header = H.None;
          out.meta = headerOuter;
        }
        if (switchMeta && f?.kind !== K.SwitchParen) {
          const m = switchMeta;
          const k = switchKind;
          switchMeta = "";
          out.meta = m;
          out.emit(t, "punctuation.definition.section." + k + "-block.begin.bracket.curly.php");
          push(
            k === "switch" ? K.SwitchBlock : K.MatchBlock,
            m,
            "punctuation.definition.section." + k + "-block.end.bracket.curly.php",
            m,
            m.slice(0, Math.max(0, m.lastIndexOf(" "))),
          );
          return;
        }
        out.emit(t, "punctuation.definition.begin.bracket.curly.php");
        push(K.Block, out.meta, "punctuation.definition.end.bracket.curly.php", out.meta, out.meta);
        return;
      }
      case ")":
      case "]":
      case "}": {
        stmtStart = t === "}";
        if (f === undefined) return cls("");
        if (f.kind === K.Attribute && t === ")") {
          // an attribute's arguments are a Call frame; this is a stray `)`
        }
        frames.pop();
        out.meta = f.closeMeta;
        if (f.kind === K.Attribute) {
          out.emit(t);
          prevKind = 3;
          return;
        }
        out.emit(t, f.close);
        prevKind = 3;
        if (f.kind === K.Params) {
          headerAfter = "params-end";
        } else if (f.kind === K.ClosureUse) {
          headerAfter = "use-end";
        } else if (f.kind === K.SwitchParen) {
          switchMeta = f.meta;
          switchKind = f.word;
        } else if (f.kind === K.UseGroup) {
          useMeta = "";
        } else if (f.kind === K.Call && header === H.ClassLike && anonymousClass) {
          headerAfter = "args";
        }
        return;
      }
      case ";":
        stmtStart = true;
        typePos = false;
        constDecl = false;
        includeMeta = "";
        if (useMeta && f?.kind !== K.UseGroup) {
          useMeta = "";
          out.meta = useAfter;
        } else if (useMeta) out.meta = useMeta;
        if (header === H.Function || header === H.Closure) {
          header = H.None;
          out.meta = headerOuter;
        }
        if (header === H.Namespace) {
          header = H.None;
          out.meta = headerOuter;
        }
        return cls("punctuation.terminator.expression.php");
      case ",":
        if (f?.kind === K.Params) {
          f.inDefault = false;
          f.meta = f.word;
          out.meta = f.word;
          out.emit(t, "punctuation.separator.delimiter.php");
          paramStart(f, end);
          return;
        }
        if (header === H.ClassLike && (headerAfter === "implements" || headerAfter === "extends"))
          return cls("punctuation.separator.classes.php");
        if (useMeta) out.meta = top()?.kind === K.UseGroup ? useMeta : useMeta;
        if (f?.kind === K.Attribute) out.meta = f.meta;
        return cls("punctuation.separator.delimiter.php");
      case "::":
        {
          const nx = peek(end);
          let e = nx;
          while (e < n && isNameChar(src.charCodeAt(e))) e++;
          if (e > nx && src.charCodeAt(peek(e)) === 0x28 && isNameStart(src.charCodeAt(nx))) {
            const m = join(metaNow(), "meta.method-call.static.php");
            out.meta = m;
            pendingCall = {
              meta: m,
              after: metaNow(),
              kind: K.Call,
              open: "punctuation.definition.arguments.begin.bracket.round.php",
              close: "punctuation.definition.arguments.end.bracket.round.php",
              inner: m,
            };
            out.emit(t, "keyword.operator.class.php");
            return;
          }
        }
        return cls("keyword.operator.class.php");
      case "->":
      case "?->": {
        const nx = peek(end);
        let e = nx;
        while (e < n && isNameChar(src.charCodeAt(e))) e++;
        if (e > nx && src.charCodeAt(peek(e)) === 0x28 && isNameStart(src.charCodeAt(nx))) {
          const m = join(metaNow(), "meta.method-call.php");
          out.meta = m;
          pendingCall = {
            meta: m,
            after: metaNow(),
            kind: K.Call,
            open: "punctuation.definition.arguments.begin.bracket.round.php",
            close: "punctuation.definition.arguments.end.bracket.round.php",
            inner: m,
          };
        } else if (
          src.charCodeAt(nx) === 0x7b ||
          (src.charCodeAt(nx) === 0x24 && src.charCodeAt(nx + 1) === 0x7b)
        ) {
          varBrace = true;
        }
        return cls("keyword.operator.class.php");
      }
      case "?": {
        if (
          ((header === H.Function || header === H.Closure || header === H.Arrow) &&
            headerAfter === ":") ||
          (f?.kind === K.Params && !f.inDefault) ||
          typePos ||
          constDecl
        )
          return cls("keyword.operator.nullable-type.php");
        if (f) f.ternary++;
        else ternaryTop++;
        return cls("keyword.operator.ternary.php");
      }
      case ":": {
        if (namedArg) {
          namedArg = false;
          return cls("punctuation.separator.colon.php");
        }
        if (
          (header === H.Function || header === H.Closure || header === H.Arrow) &&
          headerAfter.endsWith("-end")
        ) {
          headerAfter = ":";
          out.meta = headerMeta;
          return cls("keyword.operator.return-value.php");
        }
        if (header === H.ClassLike && headerWord === "enum") {
          headerAfter = ":";
          return cls("keyword.operator.return-value.php");
        }
        if (f && f.ternary > 0) {
          f.ternary--;
          return cls("keyword.operator.ternary.php");
        }
        if (!f && ternaryTop > 0) {
          ternaryTop--;
          return cls("keyword.operator.ternary.php");
        }
        return cls("punctuation.terminator.statement.php");
      }
      case "=>":
        if (header === H.Arrow) {
          header = H.None;
          out.meta = headerMeta;
          out.emit(t, "punctuation.definition.arrow.php");
          return;
        }
        if (f?.kind === K.MatchBlock) return cls("keyword.definition.arrow.php");
        return cls("keyword.operator.key.php");
      case "=":
        if (f?.kind === K.Params) f.inDefault = true;
        return cls("keyword.operator.assignment.php");
      case "&":
        if (header === H.Function && headerAfter === "function") {
          out.meta = headerMeta;
          return cls("storage.modifier.reference.php");
        }
        if ((header === H.Closure || header === H.Arrow) && headerAfter === "function") {
          out.meta = headerMeta;
          return cls("storage.modifier.reference.php");
        }
        if (f?.kind === K.Params && !f.inDefault) {
          const nx = peek(end);
          if (src.startsWith("...", nx))
            return cls("variable.other.php storage.modifier.reference.php");
          if (src.charCodeAt(nx) === 0x24)
            return cls("variable.other.php storage.modifier.reference.php");
          return cls("punctuation.separator.delimiter.php");
        }
        if (src.charCodeAt(peek(end)) === 0x24 || isNameStart(src.charCodeAt(peek(end))))
          if (pt === "=" || pt === "=>" || pt === "(" || pt === "," || pt === "as")
            return cls("storage.modifier.reference.php");
        return cls("keyword.operator.bitwise.php");
      case "|":
        if (
          (f?.kind === K.Params && !f.inDefault) ||
          f?.kind === K.Catch ||
          typePos ||
          ((header === H.Function || header === H.Closure || header === H.Arrow) &&
            headerAfter === ":")
        )
          return cls("punctuation.separator.delimiter.php");
        return cls("keyword.operator.bitwise.php");
      case "...":
        if (f?.kind === K.Params && !f.inDefault)
          return cls("variable.other.php keyword.operator.variadic.php");
        return cls("keyword.operator.spread.php");
      case "\\":
        return cls("");
    }
    if (f?.kind === K.Params && f.inDefault) return cls("");
    cls(operatorScope(t));
  }
};

function modifierScope(l: string): string {
  if (l === "public" || l === "private" || l === "protected")
    return "storage.modifier.php storage.modifier.visibility." + l + ".php";
  if (l === "static") return "storage.modifier.php storage.modifier.static.php";
  if (l === "final" || l === "abstract")
    return "storage.modifier.php storage.modifier.inheritance." + l + ".php";
  if (l === "readonly") return "storage.modifier.php storage.modifier.readonly.php";
  if (l === "var") return "storage.type.php";
  return "storage.modifier.php";
}
function classModifierScope(l: string): string {
  if (l === "final" || l === "abstract")
    return "storage.modifier.php storage.modifier.inheritance." + l + ".php";
  if (l === "readonly") return "storage.modifier.php storage.modifier.readonly.php";
  return "storage.modifier.php";
}

function operatorScope(t: string): string {
  switch (t) {
    case "??":
      return "keyword.operator.null-coalescing.php";
    case "?:":
      return "keyword.operator.ternary.php";
    case ".":
    case ".=":
      return "keyword.operator.string.php";
    case "@":
      return "keyword.operator.error-control.php";
    case "===":
    case "==":
    case "!==":
    case "!=":
    case "<>":
    case "<=>":
    case "<=":
    case ">=":
    case "<":
    case ">":
      return "keyword.operator.comparison.php";
    case "++":
    case "--":
      return "keyword.operator.increment-decrement.php";
    case "+":
    case "-":
    case "*":
    case "**":
    case "%":
    case "/":
      return "keyword.operator.arithmetic.php";
    case "!":
    case "&&":
    case "||":
      return "keyword.operator.logical.php";
    case "<<":
    case ">>":
    case "^":
    case "~":
    case "|":
    case "&":
      return "keyword.operator.bitwise.php";
  }
  if (t.length >= 2 && t.endsWith("=")) return "keyword.operator.assignment.php";
  return "";
}

const OPERATORS = [
  "?->",
  "<=>",
  "===",
  "!==",
  "**=",
  "...",
  "<<=",
  ">>=",
  "??=",
  "#[",
  "->",
  "::",
  "=>",
  "==",
  "!=",
  "<>",
  "<=",
  ">=",
  "++",
  "--",
  "&&",
  "||",
  "??",
  "?:",
  "<<",
  ">>",
  "**",
  "+=",
  "-=",
  "*=",
  "/=",
  ".=",
  "%=",
  "&=",
  "|=",
  "^=",
];
function operatorEnd(src: string, at: number): number {
  for (const op of OPERATORS)
    if (src.startsWith(op, at)) {
      // `?:` only when not `? :` of a nullable … keep it simple
      return at + op.length;
    }
  return at + 1;
}

const isDigit = (c: number) => c >= 0x30 && c <= 0x39;
const isSpaceCode = (c: number) =>
  c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c;

function nameEnd(src: string, at: number): number {
  let e = at;
  for (;;) {
    if (src.charCodeAt(e) === 0x5c) e++;
    if (!isNameStart(src.charCodeAt(e)))
      return e === at ? at + 1 : src.charCodeAt(e - 1) === 0x5c ? e - 1 : e;
    while (e < src.length && isNameChar(src.charCodeAt(e))) e++;
    if (src.charCodeAt(e) !== 0x5c || !isNameStart(src.charCodeAt(e + 1))) return e;
  }
}

function variableEnd(src: string, at: number): number {
  let e = at;
  while (src.charCodeAt(e) === 0x24) e++;
  if (!isNameStart(src.charCodeAt(e))) return at + 1;
  while (e < src.length && isNameChar(src.charCodeAt(e))) e++;
  return e;
}

function numberEnd(src: string, at: number): number {
  const m =
    /^(?:0[xX][0-9a-fA-F]+(?:_[0-9a-fA-F]+)*|0[bB][01]+(?:_[01]+)*|0[oO][0-7]+(?:_[0-7]+)*|(?:[0-9]+(?:_[0-9]+)*)?\.[0-9]+(?:_[0-9]+)*(?:[eE][-+]?[0-9]+(?:_[0-9]+)*)?|[0-9]+(?:_[0-9]+)*\.(?:[0-9]+(?:_[0-9]+)*)?(?:[eE][-+]?[0-9]+(?:_[0-9]+)*)?|[0-9]+(?:_[0-9]+)*(?:[eE][-+]?[0-9]+(?:_[0-9]+)*)?)/.exec(
      src.slice(at, at + 80),
    );
  return at + (m ? m[0].length : 1);
}

function number(t: string, out: Emitter): void {
  const l = t.toLowerCase();
  if (l.startsWith("0x")) return out.emit(t, "constant.numeric.hex.php");
  if (l.startsWith("0b")) return out.emit(t, "constant.numeric.binary.php");
  if (l.startsWith("0o") || /^0_?[0-7]/.test(l)) return out.emit(t, "constant.numeric.octal.php");
  const dot = t.indexOf(".");
  if (dot < 0) return out.emit(t, "constant.numeric.decimal.php");
  out.emit(t.slice(0, dot), "constant.numeric.decimal.php");
  out.emit(".", "constant.numeric.decimal.php punctuation.separator.decimal.period.php");
  out.emit(t.slice(dot + 1), "constant.numeric.decimal.php");
}

function lineEnd(src: string, at: number): number {
  const nl = src.indexOf("\n", at);
  const close = src.indexOf("?>", at);
  let e = nl < 0 ? src.length : nl;
  if (close >= 0 && close < e) e = close;
  return e;
}

function commentEnd(src: string, at: number): number {
  if (src.startsWith("/*", at)) {
    const e = src.indexOf("*/", at + 2);
    return e < 0 ? src.length : e + 2;
  }
  if (src.startsWith("//", at) || src.charCodeAt(at) === 0x23) return lineEnd(src, at);
  return at;
}

function comment(t: string, out: Emitter): void {
  if (t.startsWith("//")) {
    out.emit("//", "comment.line.double-slash.php punctuation.definition.comment.php");
    return out.emit(t.slice(2), "comment.line.double-slash.php");
  }
  if (t.startsWith("#")) {
    out.emit("#", "comment.line.number-sign.php punctuation.definition.comment.php");
    return out.emit(t.slice(1), "comment.line.number-sign.php");
  }
  const closed = t.length >= 4 && t.endsWith("*/");
  if (/^\/\*\*\s/.test(t)) return docComment(t, closed, out);
  out.emit("/*", "comment.block.php punctuation.definition.comment.php");
  out.emit(t.slice(2, closed ? -2 : undefined), "comment.block.php");
  if (closed) out.emit("*/", "comment.block.php punctuation.definition.comment.php");
}

const DOC = "comment.block.documentation.phpdoc.php";
const BLANKS = /[ \t]+/y;
function docComment(t: string, closed: boolean, out: Emitter): void {
  out.emit("/**", DOC + " punctuation.definition.comment.php");
  const body = t.slice(3, closed ? -2 : undefined);
  let p = 0;
  let lineStart = false;
  while (p < body.length) {
    if (lineStart) {
      lineStart = false;
      // a line without a leading `*` is invalid
      let q = p;
      while (q < body.length && (body[q] === " " || body[q] === "\t")) q++;
      if (body[q] !== "*" && q < body.length) {
        const nl = body.indexOf("\n", p);
        const e = nl < 0 ? body.length : nl + 1;
        out.emit(body.slice(p, e), DOC + " invalid.illegal.missing-asterisk.phpdoc.php");
        p = e;
        lineStart = nl >= 0;
        continue;
      }
    }
    const c = body[p]!;
    if (c === "\n") {
      out.emit(c, DOC);
      p++;
      lineStart = true;
      continue;
    }
    if (c === "{" && /^\{@(link|inherit[Dd]oc)/.test(body.slice(p, p + 16))) {
      const close = body.indexOf("}", p + 3);
      const nl = body.indexOf("\n", p);
      if (
        close > 0 &&
        (nl < 0 || close < nl) &&
        close >
          p + 1 + (/^\{(@(?:link|inherit[Dd]oc))/.exec(body.slice(p, p + 20))?.[1]!.length ?? 0)
      ) {
        const tag = /^\{(@(?:link|inherit[Dd]oc))/.exec(body.slice(p, p + 20))![1]!;
        out.emit("{", DOC + " meta.tag.inline.phpdoc.php");
        out.emit(tag, DOC + " meta.tag.inline.phpdoc.php keyword.other.phpdoc.php");
        out.emit(body.slice(p + 1 + tag.length, close + 1), DOC + " meta.tag.inline.phpdoc.php");
        p = close + 1;
        continue;
      }
    }
    if (c === "@" && body.startsWith("@access", p)) {
      const ls = body.lastIndexOf("\n", p - 1) + 1;
      const nl = body.indexOf("\n", p);
      const line = body.slice(ls, nl < 0 ? body.length : nl);
      if (/^\s*\*\s*@access\s+\S/.test(line) && (ls > 0 || /^\s*\*/.test(line))) {
        const m = /^(@access)(\s+)(?:(public|private|protected)(?=\s*$)|(.+?))(\s*)$/i.exec(
          body.slice(p, nl < 0 ? body.length : nl),
        )!;
        if (m) {
          out.emit(m[1]!, DOC + " keyword.other.phpdoc.php");
          out.emit(m[2]!, DOC);
          if (m[3])
            out.emit(
              m[3],
              DOC +
                " storage.modifier.php storage.modifier.visibility." +
                m[3].toLowerCase() +
                ".php",
            );
          else out.emit(m[4]!, DOC + " invalid.illegal.wrong-access-type.phpdoc.php");
          out.emit(m[5]!, DOC);
          p += m[0].length;
          continue;
        }
      }
    }
    if (c === "@") {
      const m = /^@([A-Za-z][\w-]*)/.exec(body.slice(p, p + 40));
      if (
        m &&
        (DOC_TAGS.has(m[1]!) || DOC_TAGS.has(m[1]!.replace(/-.*/, ""))) &&
        /^[\w-]+(?![\w])/.test(m[1]!)
      ) {
        let tag = m[1]!;
        // `\b` after the tag: `@param-foo` is `@param`
        if (!DOC_TAGS.has(tag)) tag = tag.replace(/-.*/, "");
        out.emit("@" + tag, DOC + " keyword.other.phpdoc.php");
        p += 1 + tag.length;
        if (DOC_TYPED.has(tag)) {
          BLANKS.lastIndex = p;
          const sp = BLANKS.exec(body);
          if (
            sp &&
            /^[(?A-Za-z\\_\x7f-\uffff]/.test(body.slice(p + sp[0].length, p + sp[0].length + 1))
          ) {
            out.emit(sp[0], DOC);
            p += sp[0].length;
            p = docType(body, p, out);
          }
        }
        continue;
      }
    }
    // plain text up to the next interesting character
    let e = p + 1;
    while (e < body.length && body[e] !== "@" && body[e] !== "\n" && body[e] !== "{") e++;
    out.emit(body.slice(p, e), DOC);
    p = e;
  }
  if (closed) out.emit("*/", DOC + " punctuation.definition.comment.php");
}

const DOC_TYPE = DOC + " meta.other.type.phpdoc.php";
/** A phpdoc type, up to a space or the comment's end: returns its end. */
function docType(body: string, p: number, out: Emitter): number {
  let e = p;
  let depth = 0;
  while (e < body.length && (depth > 0 || !/\s/.test(body[e]!)) && !body.startsWith("*/", e)) {
    if (body[e] === "(") depth++;
    else if (body[e] === ")" && depth > 0) depth--;
    e++;
  }
  const t = body.slice(p, e);
  let q = 0;
  let plain = 0;
  const flush = () => {
    if (q > plain) out.emit(t.slice(plain, q), DOC_TYPE);
  };
  while (q < t.length) {
    const c = t[q]!;
    if (c === "(") {
      flush();
      out.emit(c, DOC_TYPE + " punctuation.definition.type.begin.bracket.round.phpdoc.php");
      plain = ++q;
      continue;
    }
    if (c === ")") {
      flush();
      out.emit(c, DOC_TYPE + " punctuation.definition.type.end.bracket.round.phpdoc.php");
      q++;
      if (t.startsWith("[]", q)) {
        out.emit("[]", DOC_TYPE + " keyword.other.array.phpdoc.php");
        q += 2;
      }
      plain = q;
      continue;
    }
    // `name[]`
    const arr = /^[0-9A-Za-z\\_\x7f-\uffff]+(?=\[\])/.exec(t.slice(q));
    if (arr) {
      flush();
      docTypeWord(arr[0], out);
      out.emit("[]", DOC_TYPE + " keyword.other.array.phpdoc.php");
      q += arr[0].length + 2;
      plain = q;
      continue;
    }
    // `?name|name&name…`
    const u = /^\??[0-9A-Za-z\\_\x7f-\uffff]+(?:[&|]\??[0-9A-Za-z\\_\x7f-\uffff]+)*/.exec(
      t.slice(q),
    );
    if (u) {
      flush();
      for (const piece of u[0].split(/([&|?])/)) {
        if (!piece) continue;
        if (piece === "?") out.emit(piece, DOC_TYPE + " keyword.operator.nullable-type.php");
        else if (piece === "|" || piece === "&")
          out.emit(piece, DOC_TYPE + " punctuation.separator.delimiter.php");
        else docTypeWord(piece, out);
      }
      q += u[0].length;
      plain = q;
      continue;
    }
    if (c === "|" || c === "&") {
      flush();
      out.emit(c, DOC_TYPE + " punctuation.separator.delimiter.php");
      plain = ++q;
      continue;
    }
    q++;
  }
  flush();
  return e;
}

function docTypeWord(w: string, out: Emitter): void {
  if (isDigit(w.charCodeAt(0))) return out.emit(w, DOC_TYPE);
  if (DOC_TYPES.has(w)) return out.emit(w, DOC_TYPE + " keyword.other.type.php");
  const parts = w.split("\\");
  const last = parts.pop()!;
  if (parts.length <= 1 && (parts.length === 0 || parts[0] === "") && builtinClass(last)) {
    if (parts.length)
      out.emit("\\", DOC_TYPE + " support.class.builtin.php punctuation.separator.inheritance.php");
    return out.emit(last, DOC_TYPE + " support.class.builtin.php");
  }
  for (const p of parts) {
    if (p) out.emit(p, DOC_TYPE + " support.other.namespace.php");
    out.emit("\\", DOC_TYPE + " support.other.namespace.php punctuation.separator.inheritance.php");
  }
  if (last) out.emit(last, DOC_TYPE + " support.class.php");
}

/** A string's end (after its closing quote, or the text's end). */
function stringEnd(src: string, at: number): number {
  const q = src[at]!;
  for (let p = at + 1; p < src.length; p++) {
    const c = src[p];
    if (c === "\\") p++;
    else if (c === q) return p + 1;
  }
  return src.length;
}

const SQL_START = /^\s*(SELECT|INSERT|UPDATE|DELETE|CREATE|REPLACE|ALTER|AND|WITH)\b/;

function stringScopes(t: string, out: Emitter): void {
  const q = t[0]!;
  const closed = t.length > 1 && t[t.length - 1] === q;
  const body = t.slice(1, closed ? -1 : undefined);
  if (q === "`") {
    const k = "string.interpolated.php";
    out.emit(q, k + " punctuation.definition.string.begin.php");
    interpolated(body, k, out, "`");
    if (closed) out.emit(q, k + " punctuation.definition.string.end.php");
    return;
  }
  // regexes: '/…/flags'
  if (
    closed &&
    /^\/(?:\\.|[^'/\\])+\/[ADSUXeimsux]*$/.test(q === "'" ? body : body) &&
    body.length > 2
  ) {
    return regexString(q, body, out);
  }
  if (closed && SQL_START.test(body)) {
    const k = q === "'" ? "string.quoted.single.sql.php" : "string.quoted.double.sql.php";
    const lead = /^\s*/.exec(body)![0];
    out.emit(q + lead, k + " punctuation.definition.string.begin.php");
    sqlBody(body.slice(lead.length), k + " source.sql.embedded.php", q, out);
    out.emit(q, k + " punctuation.definition.string.end.php");
    return;
  }
  if (q === "'") {
    const k = "string.quoted.single.php";
    out.emit(q, k + " punctuation.definition.string.begin.php");
    let s = 0;
    for (let p = 0; p < body.length; p++) {
      if (body[p] === "\\" && (body[p + 1] === "'" || body[p + 1] === "\\")) {
        out.emit(body.slice(s, p), k);
        out.emit(body.slice(p, p + 2), k + " constant.character.escape.php");
        p++;
        s = p + 1;
      }
    }
    out.emit(body.slice(s), k);
    if (closed) out.emit(q, k + " punctuation.definition.string.end.php");
    return;
  }
  const k = "string.quoted.double.php";
  out.emit(q, k + " punctuation.definition.string.begin.php");
  interpolated(body, k, out, '"');
  if (closed) out.emit(q, k + " punctuation.definition.string.end.php");
}

/**
 * SQL in a PHP string (or a `<<<SQL` heredoc): its own comments, escapes and quoted strings, PHP's
 * interpolation (`"` strings and heredocs), and the rest scoped by the SQL grammar.
 */
function sqlBody(body: string, k: string, q: string, out: Emitter): void {
  let chunk = 0;
  const flush = (p: number) => {
    if (p > chunk) embeddedSql(body.slice(chunk, p), k, out);
  };
  const interpolating = q !== "'";
  for (let p = 0; p < body.length; p++) {
    const c = body[p]!;
    if ((c === "#" || (c === "-" && body[p + 1] === "-")) && q !== "") {
      // a comment, to the string's end or the line's
      flush(p);
      const nl = body.indexOf("\n", p);
      const e = nl < 0 ? body.length : nl;
      const lead = c === "#" ? "#" : "--";
      const s = k + " comment.line." + (c === "#" ? "number-sign" : "double-dash") + ".sql";
      out.emit(lead, s + " punctuation.definition.comment.sql");
      out.emit(body.slice(p + lead.length, e), s);
      p = e - 1;
      chunk = e;
      continue;
    }
    if (c === "\\" && /["'\\`]/.test(body[p + 1] ?? "") && q !== "") {
      flush(p);
      out.emit(body.slice(p, p + 2), k + " constant.character.escape.php");
      p++;
      chunk = p + 1;
      continue;
    }
    if (!interpolating) continue;
    if (c === "'" || c === "`") {
      // a quoted SQL string, with interpolation; unclosed: just its quote
      let e = p + 1;
      while (e < body.length && body[e] !== c && body[e] !== "\n") e += body[e] === "\\" ? 2 : 1;
      flush(p);
      const s = k + (c === "'" ? " string.quoted.single.sql" : " string.quoted.other.backtick.sql");
      if (body[e] === c) {
        out.emit(c, s);
        interpolated(body.slice(p + 1, e), s, out, '"');
        out.emit(c, s);
        p = e;
      } else
        out.emit(
          c,
          k +
            (c === "'"
              ? " string.quoted.single.unclosed.sql"
              : " string.quoted.other.backtick.unclosed.sql"),
        );
      chunk = p + 1;
      continue;
    }
    if (c === "$" && /[A-Za-z_\x7f-\uffff{]/.test(body[p + 1] ?? "")) {
      // `$name`, `$name->prop`, `$name[…]`: as in any interpolating string
      const m = /^\$([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*)/.exec(body.slice(p, p + 80));
      if (m) {
        flush(p);
        const e = interpolatedVariable(body, p, m[1]!, k, out);
        p = e - 1;
        chunk = e;
      }
      continue;
    }
    if (c === "{" && body[p + 1] === "$") {
      const close = closeOnLine(body, p);
      if (close > 0) {
        flush(p);
        out.emit("{", k + " punctuation.definition.variable.php");
        embedded(body.slice(p + 1, close), k, out);
        out.emit("}", k + " punctuation.definition.variable.php");
        p = close;
        chunk = p + 1;
      }
    }
  }
  flush(body.length);
}

function regexString(q: string, body: string, out: Emitter): void {
  const k = q === "'" ? "string.regexp.single-quoted.php" : "string.regexp.double-quoted.php";
  const last = body.lastIndexOf("/");
  out.emit(q + "/", k + " punctuation.definition.string.begin.php");
  const inner = body.slice(1, last);
  let s = 0;
  let cls = false;
  const flush = (p: number) => {
    if (p > s) out.emit(inner.slice(s, p), cls ? k + " string.regexp.character-class.php" : k);
  };
  for (let p = 0; p < inner.length; p++) {
    const c = inner[p]!;
    if (c === "\\" && !cls) {
      flush(p);
      const m = /^\\(?:\\(?:\\['\\]?|[^'])|.)/s.exec(inner.slice(p, p + 5));
      const len = m ? m[0].length : 1;
      out.emit(inner.slice(p, p + len), k + " constant.character.escape.php");
      p += len - 1;
      s = p + 1;
      continue;
    }
    if (cls) {
      if (c === "]") {
        flush(p);
        out.emit(
          c,
          k + " string.regexp.character-class.php punctuation.definition.character-class.php",
        );
        cls = false;
        s = p + 1;
      }
      continue;
    }
    if (c === "[") {
      flush(p);
      let e = p + 1;
      if (inner[e] === "]") e++;
      else if (inner[e] === "^" && inner[e + 1] === "]") e += 2;
      out.emit(
        inner.slice(p, e),
        k + " string.regexp.character-class.php punctuation.definition.character-class.php",
      );
      cls = true;
      s = e;
      p = e - 1;
      continue;
    }
    if (c === "{") {
      const m = /^\{(\d+(?:,\d+)?)\}/.exec(inner.slice(p, p + 24));
      if (m) {
        flush(p);
        const r = k + " string.regexp.arbitrary-repetition.php";
        out.emit("{", r + " punctuation.definition.arbitrary-repetition.php");
        out.emit(m[1]!, r);
        out.emit("}", r + " punctuation.definition.arbitrary-repetition.php");
        p += m[0].length - 1;
        s = p + 1;
      }
      continue;
    }
    if (c === "$" || c === "*" || c === "+" || c === "^") {
      flush(p);
      out.emit(c, k + " keyword.operator.regexp.php");
      s = p + 1;
    }
  }
  flush(inner.length);
  out.emit(body.slice(last) + q, k + " punctuation.definition.string.end.php");
}

/** A double-quoted string's (or heredoc's) body: escapes and interpolated variables. */
function interpolated(body: string, k: string, out: Emitter, quote: string, sql = false): void {
  let s = 0;
  const flush = (p: number) => {
    if (p > s) out.emit(body.slice(s, p), k);
  };
  for (let p = 0; p < body.length; p++) {
    const c = body[p]!;
    if (c === "\\") {
      const m = /^\\(?:[0-7]{1,3}|x[0-9a-fA-F]{1,2}|u\{[0-9a-fA-F]+\}|[$\\efnrtv])/.exec(
        body.slice(p, p + 12),
      );
      const qe = quote === '"' && body[p + 1] === '"';
      if (m || qe) {
        flush(p);
        const e = qe ? '\\"' : m![0];
        const kind = qe
          ? "constant.character.escape.php"
          : /^\\[0-7]/.test(e)
            ? "constant.character.escape.octal.php"
            : e[1] === "x"
              ? "constant.character.escape.hex.php"
              : e[1] === "u"
                ? "constant.character.escape.unicode.php"
                : "constant.character.escape.php";
        out.emit(e, k + " " + kind);
        p += e.length - 1;
        s = p + 1;
        continue;
      }
      if (sql && /["'\\`]/.test(body[p + 1] ?? "")) {
        flush(p);
        out.emit(body.slice(p, p + 2), k + " constant.character.escape.php");
        p++;
        s = p + 1;
      }
      continue;
    }
    if (c === "{" && body[p + 1] === "$") {
      const close = closeOnLine(body, p);
      if (close > 0) {
        flush(p);
        out.emit("{", k + " punctuation.definition.variable.php");
        embedded(body.slice(p + 1, close), k, out);
        out.emit("}", k + " punctuation.definition.variable.php");
        p = close;
        s = p + 1;
      }
      continue;
    }
    if (c === "$") {
      const m = /^(\$\{)([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*)(\})/.exec(body.slice(p, p + 80));
      if (m) {
        flush(p);
        out.emit("${", k + " variable.other.php punctuation.definition.variable.php");
        out.emit(m[2]!, k + " variable.other.php");
        out.emit("}", k + " variable.other.php punctuation.definition.variable.php");
        p += m[0].length - 1;
        s = p + 1;
        continue;
      }
      const v = /^\$([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*)/.exec(body.slice(p, p + 80));
      if (v) {
        flush(p);
        p = interpolatedVariable(body, p, v[1]!, k, out) - 1;
        s = p + 1;
      }
    }
  }
  flush(body.length);
}

/**
 * The first `}` after `p` on its line (-1 if none). A search that finds none remembers where the
 * line ends, so `{$` repeated on a line without `}` stays linear.
 */
let noCloseBody = "";
let noCloseFrom = -1;
let noCloseTo = -1;
function closeOnLine(body: string, p: number): number {
  if (body === noCloseBody && p >= noCloseFrom && p < noCloseTo) return -1;
  for (let e = p + 1; e < body.length; e++) {
    const c = body.charCodeAt(e);
    if (c === 0x7d) return e;
    if (c === 0x0a) return remember(body, p, e);
  }
  return remember(body, p, body.length);
}
function remember(body: string, from: number, to: number): number {
  noCloseBody = body;
  noCloseFrom = from;
  noCloseTo = to;
  return -1;
}

function varScope(nm: string): string {
  if (/^(_(COOKIE|FILES|GET|POST|REQUEST)|arg[cv])$/.test(nm)) return "variable.other.global.php";
  if (/^(GLOBALS|_(ENV|SERVER|SESSION))/.test(nm)) return "variable.other.global.safer.php";
  return "variable.other.php";
}

/** `$name`, `$name->prop`, `$name[…]` in a string: returns the end. */
function interpolatedVariable(
  body: string,
  p: number,
  nm: string,
  k: string,
  out: Emitter,
): number {
  const vs = varScope(nm);
  out.emit("$", k + " " + vs + " punctuation.definition.variable.php");
  out.emit(nm, k + " " + vs);
  let e = p + 1 + nm.length;
  if (vs !== "variable.other.php") return e;
  const rest = body.slice(e, e + 120);
  let m = /^(\??->)([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*)/.exec(rest);
  if (m) {
    out.emit(m[1]!, k + " keyword.operator.class.php");
    out.emit(m[2]!, k + " variable.other.property.php");
    return e + m[0].length;
  }
  m =
    /^\[(?:(\d+)|(\$)([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*)|([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*))\]/.exec(
      rest,
    );
  if (m) {
    out.emit("[", k + " punctuation.section.array.begin.php");
    if (m[1]) out.emit(m[1], k + " constant.numeric.index.php");
    else if (m[2]) {
      out.emit("$", k + " variable.other.index.php punctuation.definition.variable.php");
      out.emit(m[3]!, k + " variable.other.index.php");
    } else out.emit(m[4]!, k + " string.unquoted.index.php");
    out.emit("]", k + " punctuation.section.array.end.php");
    return e + m[0].length;
  }
  return e;
}

/** Code inside `{$…}` in a string: variables, properties, calls, indexes, strings, numbers. */
function embedded(code: string, k: string, out: Emitter): void {
  const re =
    /(\$+)([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*)|(\??->)\s*([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*)(\s*\()?|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\d+|::|[\[\]()]|[^\s$'"\d\[\]()]+|\s+/gy;
  let m: RegExpExecArray | null;
  let p = 0;
  while (p < code.length && ((re.lastIndex = p), (m = re.exec(code)))) {
    const t = m[0];
    if (m[1]) {
      const nm = m[2]!;
      const vs = nm === "this" ? "variable.language.this.php" : varScope(nm);
      out.emit(m[1], k + " " + vs + " punctuation.definition.variable.php");
      out.emit(nm, k + " " + vs);
    } else if (m[3]) {
      const call = !!m[5];
      out.emit(m[3], k + (call ? " meta.method-call.php" : "") + " keyword.operator.class.php");
      const ws = t.slice(m[3].length, t.length - m[4]!.length - (m[5]?.length ?? 0));
      out.emit(ws, k);
      out.emit(
        m[4]!,
        k +
          (call
            ? " meta.method-call.php entity.name.function.php"
            : " variable.other.property.php"),
      );
      if (call)
        out.emit(
          m[5]!,
          k + " meta.method-call.php punctuation.definition.arguments.begin.bracket.round.php",
        );
    } else if (t[0] === "'") {
      const kk = k + " string.quoted.single.php";
      out.emit("'", kk + " punctuation.definition.string.begin.php");
      out.emit(t.slice(1, -1), kk);
      out.emit("'", kk + " punctuation.definition.string.end.php");
    } else if (t[0] === '"') {
      const kk = k + " string.quoted.double.php";
      out.emit('"', kk + " punctuation.definition.string.begin.php");
      out.emit(t.slice(1, -1), kk);
      out.emit('"', kk + " punctuation.definition.string.end.php");
    } else if (/^\d/.test(t)) out.emit(t, k + " constant.numeric.decimal.php");
    else if (t === "[") out.emit(t, k + " punctuation.section.array.begin.php");
    else if (t === "]") out.emit(t, k + " punctuation.section.array.end.php");
    else if (t === "::") out.emit(t, k + " keyword.operator.class.php");
    else if (t === ")") out.emit(t, k + " punctuation.definition.arguments.end.bracket.round.php");
    else if (t === "(") out.emit(t, k + " punctuation.definition.begin.bracket.round.php");
    else out.emit(t, k);
    p = re.lastIndex;
  }
  if (p < code.length) out.emit(code.slice(p), k);
}

/** A heredoc / nowdoc at `at` (`<<<`): scoped, returns its end (0 if it isn't one). */
function heredoc(src: string, at: number, out: Emitter): number {
  const m = /^<<<[ \t]*(["']?)([A-Za-z_\x7f-\uffff][\w\x7f-\uffff]*)\1[ \t]*\r?\n/.exec(
    src.slice(at, at + 200),
  );
  if (!m) return 0;
  const id = m[2]!;
  const now = m[1] === "'";
  const k = now ? "string.unquoted.nowdoc.php" : "string.unquoted.heredoc.php";
  const kw = now ? "keyword.operator.nowdoc.php" : "keyword.operator.heredoc.php";
  // the closing identifier: at a line's start (after spaces), not followed by a name character
  let p = at + m[0].length;
  let close = -1;
  let closeAt = -1;
  while (p <= src.length) {
    let q = p;
    while (q < src.length && (src[q] === " " || src[q] === "\t")) q++;
    if (src.startsWith(id, q) && !isIdChar(src.charCodeAt(q + id.length))) {
      close = p;
      closeAt = q;
      break;
    }
    const nl = src.indexOf("\n", p);
    if (nl < 0) break;
    p = nl + 1;
  }
  // `<<<SQL`: the body is SQL (the grammar embeds other languages too: HTML, XML, JS, … not here)
  const isSql = id === "SQL" || id === "DQL";
  const e = isSql ? k + " meta.embedded.sql" : k;
  const begin = isSql ? e + " punctuation.section.embedded.begin.php" : e;
  out.emit("<<<", begin + " punctuation.definition.string.php");
  const head = m[0].slice(3);
  const idAt = head.indexOf(id);
  out.emit(head.slice(0, idAt), begin);
  out.emit(id, begin + " " + kw);
  const tail = head.slice(idAt + id.length);
  if (isSql) {
    // the begin match stops at the line's end; the trailing spaces are invalid
    const sp = tail.replace(/\r?\n$/, "");
    out.emit(
      sp.slice(sp.startsWith(m[1]!) && m[1] ? 1 : 0),
      begin + " invalid.illegal.trailing-whitespace.php",
    );
    if (m[1] && sp.startsWith(m[1])) out.emit(m[1], begin);
    out.emit(tail.slice(sp.length), e + " source.sql");
  } else out.emit(tail, e);
  const bodyEnd = close < 0 ? src.length : close;
  const body = src.slice(at + m[0].length, bodyEnd);
  if (isSql) sqlBody(body, e + " source.sql", now ? "'" : "", out);
  else if (now) out.emit(body, k);
  else interpolated(body, k, out, "");
  if (close < 0) return src.length;
  const end = isSql ? e + " punctuation.section.embedded.end.php" : k;
  out.emit(src.slice(close, closeAt), end);
  out.emit(id, end + " " + kw);
  return closeAt + id.length;
}
