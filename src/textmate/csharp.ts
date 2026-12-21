// C#'s TextMate scopes, as VS Code's (and Shiki's) C# grammar gives them, from Opal's rich tokens
// (types, parameters, fields and calls are the refiner's): one pass over the segments with a stack
// of brackets (type bodies, blocks, initializers, parameter and argument lists, attributes), the
// declaration a statement is in, and one segment of lookahead each way.
import { type Emitter, has, isSym, nextSignificant, type Scoper, wordSet } from "./emit";
import { CHAR, type Segment, SPACE, TOKEN, WORD } from "./segments";

const TYPES = wordSet(
  "bool byte sbyte char decimal double float int uint long ulong short ushort object string void dynamic nint nuint",
);
const MODIFIERS = wordSet(
  "public private protected internal static readonly const sealed abstract virtual override extern unsafe volatile async partial ref out in params fixed required file scoped new this implicit explicit",
);
const QUERY = wordSet(
  "from where select orderby group by into join on equals let ascending descending",
);
const KEYWORDS: Record<string, string> = {
  if: "keyword.control.conditional.if.cs",
  else: "keyword.control.conditional.else.cs",
  switch: "keyword.control.conditional.switch.cs",
  case: "keyword.control.conditional.case.cs",
  when: "keyword.control.conditional.when.cs",
  for: "keyword.control.loop.for.cs",
  foreach: "keyword.control.loop.foreach.cs",
  while: "keyword.control.loop.while.cs",
  do: "keyword.control.loop.do.cs",
  return: "keyword.control.flow.return.cs",
  break: "keyword.control.flow.break.cs",
  continue: "keyword.control.flow.continue.cs",
  throw: "keyword.control.flow.throw.cs",
  yield: "keyword.control.flow.yield.cs",
  goto: "keyword.control.flow.goto.cs",
  try: "keyword.control.exception.try.cs",
  catch: "keyword.control.exception.catch.cs",
  finally: "keyword.control.exception.finally.cs",
  lock: "keyword.control.context.lock.cs",
  checked: "keyword.control.context.checked.cs",
  unchecked: "keyword.control.context.unchecked.cs",
  typeof: "keyword.operator.expression.typeof.cs",
  sizeof: "keyword.operator.expression.sizeof.cs",
  nameof: "keyword.operator.expression.nameof.cs",
  stackalloc: "keyword.operator.expression.stackalloc.cs",
  await: "keyword.operator.expression.await.cs",
  as: "keyword.operator.expression.as.cs",
  is: "keyword.operator.expression.pattern.is.cs",
  with: "keyword.operator.expression.with.cs",
  and: "keyword.operator.expression.pattern.combinator.and.cs",
  or: "keyword.operator.expression.pattern.combinator.or.cs",
  not: "keyword.operator.expression.pattern.combinator.not.cs",
  class: "storage.type.class.cs",
  struct: "storage.type.struct.cs",
  interface: "storage.type.interface.cs",
  enum: "storage.type.enum.cs",
  record: "storage.type.record.cs",
  namespace: "storage.type.namespace.cs",
  delegate: "storage.type.delegate.cs",
  event: "storage.type.event.cs",
  operator: "storage.type.operator.cs",
  var: "storage.type.var.cs",
  get: "storage.type.accessor.get.cs",
  set: "storage.type.accessor.set.cs",
  init: "storage.type.accessor.init.cs",
  add: "storage.type.accessor.add.cs",
  remove: "storage.type.accessor.remove.cs",
  where: "storage.modifier.where.cs",
  null: "constant.language.null.cs",
  true: "constant.language.boolean.true.cs",
  false: "constant.language.boolean.false.cs",
  base: "variable.language.base.cs",
  global: "keyword.other.directive.global.cs",
  extern: "storage.modifier.extern.cs",
  unmanaged: "keyword.other.constraint.unmanaged.cs",
  notnull: "keyword.other.constraint.notnull.cs",
};

const INTERP = "string.quoted.double.cs meta.embedded.interpolation.cs";

const enum F {
  /** A namespace's or a type's body: members. */
  Members,
  Enum,
  /** `{ get; set; }` */
  Accessors,
  /** Statements. */
  Block,
  /** A switch expression's arms: `pattern => value,`. */
  SwitchExpr,
  /** `new T { … }`, `= { … }`, a switch expression's arms. */
  Init,
  /** A declaration's parameters. */
  Params,
  /** `(…)` of an expression, a statement's head, a tuple. */
  Paren,
  /** A call's arguments. */
  Args,
  /** `var (a, b)`: a deconstruction's names. */
  Tuple,
  /** `[…]` of an attribute. */
  Attribute,
  /** `[…]` of an index or an array. */
  Square,
  /** `{ … }` of an interpolation. */
  Interp,
}

interface Frame {
  kind: F;
  /** A local declaration's names in this frame (`int a = 1, b;`), and its initializer. */
  decl: number;
}

const isComment = (s: Segment) =>
  s.type === "comment" ||
  s.type === "doc-comment" ||
  s.outer.startsWith("doc-comment") ||
  s.type === "preprocessor" ||
  s.outer.startsWith("preprocessor");

function isIdent(s: Segment | undefined): boolean {
  if (s === undefined) return false;
  if (s.kind === WORD) return true;
  if (s.kind !== TOKEN) return false;
  const c = s.text.charCodeAt(0);
  const ident = (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f || c === 0x40;
  return ident && s.type !== "keyword" && s.type !== "string" && s.type !== "boolean";
}

/** The end of a type: a name, a type keyword, `>`, `]` or `?`. */
function endsType(s: Segment | undefined): boolean {
  if (s === undefined) return false;
  if (s.type === "keyword") return TYPES.has(s.text) || s.text === "var";
  return isIdent(s) || s.text === ">" || s.text === "]" || s.text === "?";
}

/** Line breaks (empty lines between), then the next line's indentation. */
const BELOW = /^\n+[ \t]*$/;

const ACCESSORS = wordSet("get set init add remove");

const ENDS_PATTERN = wordSet(") ] & , : ; = ? ^ | } != && || => {");

const isNew = (s: Segment | undefined) =>
  s !== undefined && s.type === "keyword" && s.text === "new";

/** Whether a member starts after this segment: `{`, `;`, `}`, `]`, a modifier. */
function memberStart(prev: Segment | undefined): boolean {
  if (prev === undefined) return true;
  if (prev.type === "keyword") return MODIFIERS.has(prev.text);
  return prev.text === "{" || prev.text === ";" || prev.text === "}" || prev.text === "]";
}

/** Whether a name after this segment is declared: it ends a type (`int`, `T`, `List<T>`, `T[]`). */
function declares(prev: Segment | undefined): boolean {
  if (prev === undefined) return false;
  if (prev.type === "keyword") return TYPES.has(prev.text) || prev.text === "var";
  if (prev.text === ">") return prev.type === "punctuation";
  return endsType(prev) && prev.text !== "?";
}

export const csharp: Scoper = (segs, out) => {
  const next = nextSignificant(segs, isComment);
  const frames: Frame[] = [{ kind: F.Members, decl: 0 }];
  // the partner of each opening bracket, for `(…) =>`
  const partner = new Int32Array(segs.length).fill(-1);
  const opener = new Int32Array(segs.length).fill(-1);
  {
    const open: number[] = [];
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i]!;
      if (s.kind === SPACE || s.text.length !== 1 || s.type === "string" || isComment(s)) continue;
      const t = s.text;
      if (t === "(" || t === "[" || t === "{") open.push(i);
      else if ((t === ")" || t === "]" || t === "}") && open.length) {
        const o = open.pop()!;
        partner[o] = i;
        opener[i] = o;
      }
    }
  }
  /** Whether segment `i` (a `)`) closes a tuple type that starts a member: `(int, T) F(`. */
  const tupleType = (i: number) => {
    const o = opener[i]!;
    if (o < 0) return false;
    let p = o - 1;
    while (p >= 0 && o - p < 16 && (segs[p]!.kind === SPACE || isComment(segs[p]!))) p--;
    return memberStart(p < 0 ? undefined : segs[p]);
  };
  const top = () => frames[frames.length - 1]!;
  let prev: Segment | undefined;
  let prevIndex = -1;
  /** The last `//` comment's segment. */
  let lineComment = -10;
  /** Whether segment `i` starts the line right below a `//` comment. */
  const afterLineComment = (i: number) =>
    (lineComment === i - 1 && segs[i - 1]!.text.endsWith("\n")) ||
    (lineComment === i - 2 && segs[i - 1]!.kind === SPACE && BELOW.test(segs[i - 1]!.text));
  /** The keyword whose `{` comes next (class, enum, namespace, new, switch, …), "" for none. */
  let pending = "";
  /** After `class`/`struct`/…/`delegate`: the declared type's name and its kind. */
  let typeName = "";
  /** In a declaration's `<…>` type parameters (the depth of `<`), or a `where` clause. */
  let typeParams = 0;
  let where = false;
  /** In a `using` directive / `namespace`: names are namespaces. */
  let directive = "";
  /** After `)` of a declaration's parameters / a method's name: the next `(` opens parameters. */
  let paramsNext = false;
  /** `case … :` is waiting for its `:`; `?`s waiting for their `:`. */
  let caseLabel = false;
  /** In a query expression (the depth of its `from`); its next name is a range variable. */
  let queryDepth = 0;
  let rangeNext = false;
  /** In a pattern (`case …`, `is …`, a switch expression's arm): names are types. */
  let pattern = false;
  let ternaries = 0;
  let declParams = false;
  /** After `event`: its names are events. */
  let eventDecl = false;
  /** The last name of a type's dotted name (`new A.B.C(`): those before it are types. */
  let typeChain = -1;
  /** A `<…>` of type arguments: its depth. */
  let angle = 0;
  /** The kind of the next `(`: a statement's head (`if`, `for`, …). */
  let headNext = false;

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!;
    const text = s.text;
    if (s.kind === SPACE) {
      out.space(text);
      continue;
    }
    if (isComment(s)) {
      if (s.type === "preprocessor" || s.outer.startsWith("preprocessor")) {
        let j = i;
        while (
          j + 1 < segs.length &&
          (segs[j + 1]!.type === "preprocessor" ||
            segs[j + 1]!.outer.startsWith("preprocessor") ||
            (segs[j + 1]!.kind === SPACE && !segs[j + 1]!.text.includes("\n")))
        )
          j++;
        preprocessor(segs, i, j, out);
        i = j;
      } else if (s.type === "doc-comment" || s.outer.startsWith("doc-comment")) {
        let j = i;
        while (
          j + 1 < segs.length &&
          (segs[j + 1]!.type === "doc-comment" || segs[j + 1]!.outer.startsWith("doc-comment"))
        )
          j++;
        if (afterLineComment(i)) {
          // `///` lines right below a `//` line continue its comment
          let t = "";
          for (let k = i; k <= j; k++) t += segs[k]!.text;
          lineComments(t, out);
          lineComment = j;
        } else docComment(segs, i, j, out);
        i = j;
      } else {
        comment(text, out);
        if (text.startsWith("//")) lineComment = i;
      }
      continue;
    }
    const nx = segs[next[i + 1]!];
    const f = top();

    // raw strings (`"""…"""`), which Prism reads as `""` and `"`
    if ((text === '""' || text === '$""') && s.type === "string" && segs[i + 1]?.text === '"') {
      i = rawString(i);
      prev = segs[i];
      prevIndex = i;
      out.meta = "";
      continue;
    }
    // interpolated strings: `$"…{ code }…"`
    if (s.outer.includes("interpolation-string")) {
      if (interpolated(s)) {
        prev = s;
        prevIndex = i;
        continue;
      }
    } else out.meta = "";

    if (s.type === "string") {
      stringScopes(text, out);
    } else if (s.type === "char") {
      out.emit(text.slice(0, 1), "string.quoted.single.cs punctuation.definition.char.begin.cs");
      escapes(
        text.slice(1, text.length > 1 && text.endsWith("'") ? -1 : undefined),
        "string.quoted.single.cs",
        out,
      );
      if (text.length > 1 && text.endsWith("'"))
        out.emit("'", "string.quoted.single.cs punctuation.definition.char.end.cs");
    } else if (s.type === "number") number(text, out);
    else if (f.kind === F.Attribute && isSym(prev, "[") && isSym(nx, ":"))
      out.emit(text, "keyword.other.attribute-specifier.cs");
    else if (s.type === "keyword" || s.type === "boolean") keyword(s, nx, i);
    else if (isIdent(s)) word(s, nx, i);
    else symbol(s, nx, i);
    prev = s;
    prevIndex = i;
  }

  /** A raw string from segment `i`: its segments up to its closing quotes; the last one's index. */
  function rawString(i: number): number {
    const k = "string.quoted.double.cs";
    let text = "";
    let j = i;
    while (
      j < segs.length &&
      /^\$?"+$/.test(segs[j]!.text) &&
      (j === i || segs[j]!.text[0] === '"')
    )
      text += segs[j++]!.text;
    const open = text.length;
    const quotes = open - (text[0] === "$" ? 1 : 0);
    const body = j;
    let run = 0;
    for (; j < segs.length; j++) {
      const t = segs[j]!.text;
      for (let c = 0; c < t.length; c++) {
        run = t.charCodeAt(c) === 34 ? run + 1 : 0;
        if (run >= quotes) break;
      }
      text += t;
      if (run >= quotes) break;
    }
    out.emit(text.slice(0, open), k + " punctuation.definition.string.begin.cs");
    const closed = run >= quotes && j > body;
    const end = closed ? text.length - quotes : text.length;
    out.emit(text.slice(open, end), k);
    if (closed) out.emit(text.slice(end), k + " punctuation.definition.string.end.cs");
    return Math.min(j, segs.length - 1);
  }

  /** A piece of an interpolated string: its text, an interpolation's braces, its format. */
  function interpolated(s: Segment): boolean {
    const inside = s.outer.includes("interpolation-string interpolation");
    if (!inside) {
      out.meta = "";
      if (s.type === "string") {
        interpolatedText(s.text, out);
        return true;
      }
      return false;
    }
    out.meta = INTERP;
    if (s.outer.endsWith("interpolation") && s.type === "punctuation" && s.text === "{") {
      out.meta = "";
      out.emit("{", INTERP + " punctuation.definition.interpolation.begin.cs");
      frames.push({ kind: F.Interp, decl: 0 });
      return true;
    }
    if (s.outer.endsWith("interpolation") && s.type === "punctuation" && s.text === "}") {
      if (top().kind === F.Interp) frames.pop();
      out.meta = "";
      out.emit("}", INTERP + " punctuation.definition.interpolation.end.cs");
      return true;
    }
    if (s.outer.endsWith("format-string") || s.type === "format-string") {
      if (s.text === ":") out.emit(":", "keyword.operator.conditional.colon.cs");
      else if (isIdent(s)) out.emit(s.text, "variable.other.readwrite.cs");
      else out.emit(s.text);
      return true;
    }
    if (s.text === "," && top().kind === F.Interp) {
      out.emit(",");
      return true;
    }
    return false;
  }

  function keyword(s: Segment, nx: Segment | undefined, i: number): void {
    const text = s.text;
    if (ACCESSORS.has(text) && top().kind !== F.Accessors) return word(s, nx, i);
    if (TYPES.has(text)) {
      out.emit(text, "keyword.type." + text + ".cs");
      return;
    }
    if (queryDepth > frames.length) queryDepth = 0;
    if (text === "from" && queryDepth === 0 && isIdent(nx) && top().kind !== F.Members)
      queryDepth = frames.length;
    if (queryDepth > 0 && (QUERY.has(text) || text === "in")) {
      if (text === "from" || text === "let" || text === "join" || text === "into") rangeNext = true;
      out.emit(text, "keyword.operator.expression.query." + text + ".cs");
      return;
    }
    let scope: string | undefined;
    switch (text) {
      case "using":
        if (frames.length === 1 || top().kind === F.Members) {
          scope = "keyword.other.directive.using.cs";
          directive = "using";
        } else scope = "keyword.control.context.using.cs";
        break;
      case "static":
        scope =
          directive === "using"
            ? "keyword.other.directive.static.cs"
            : "storage.modifier.static.cs";
        break;
      case "namespace":
        directive = "namespace";
        pending = "namespace";
        scope = KEYWORDS.namespace;
        break;
      case "class":
      case "struct":
      case "interface":
      case "enum":
      case "record":
        if (where) break;
        pending = text === "enum" ? "enum" : "class";
        // `record struct R`: the name follows `struct`
        if (!(text === "record" && (nx?.text === "struct" || nx?.text === "class")))
          typeName = text === "record" ? "class" : text;
        break;
      case "delegate":
        if (isSym(nx, "(") || isSym(nx, "{")) {
          if (isSym(nx, "(")) paramsNext = true;
          scope = "storage.type.delegate.cs";
          break;
        }
        typeName = "delegate";
        break;
      case "new":
        if (
          top().kind === F.Members &&
          !where &&
          prev !== undefined &&
          !isSym(prev, "=") &&
          !isSym(prev, "=>")
        )
          scope = "storage.modifier.new.cs";
        else {
          scope = "keyword.operator.expression.new.cs";
          pending = "new";
        }
        break;
      case "this":
        scope =
          top().kind === F.Params && (isSym(prev, "(") || isSym(prev, ","))
            ? "storage.modifier.this.cs"
            : "variable.language.this.cs";
        break;
      case "in":
        scope =
          top().kind === F.Params || isSym(prev, "<") || isSym(prev, ",")
            ? "storage.modifier.in.cs"
            : "keyword.control.loop.in.cs";
        break;
      case "default":
        scope =
          isSym(nx, ":") || caseLabel || prev?.text === "goto"
            ? "keyword.control.conditional.default.cs"
            : "keyword.operator.expression.default.cs";
        if (isSym(nx, ":")) caseLabel = true;
        break;
      case "case":
        caseLabel = true;
        pattern = true;
        break;
      case "when":
        if (!caseLabel && top().kind !== F.SwitchExpr) scope = "keyword.control.exception.when.cs";
        pattern = false;
        break;
      case "checked":
      case "unchecked":
        if (isSym(nx, "(")) scope = "keyword.operator.expression." + text + ".cs";
        break;
      case "is":
        pattern = true;
        break;
      case "where":
        where = true;
        typeParams = 0;
        break;
      case "if":
      case "for":
      case "foreach":
      case "while":
      case "switch":
      case "lock":
      case "catch":
      case "fixed":
        headNext = true;
        if (text === "switch") {
          if (isSym(nx, "(")) pending = "switch";
          else {
            pending = "switch-expr";
            headNext = false;
          }
        }
        if (text === "fixed") scope = "keyword.control.context.fixed.cs";
        break;
      case "event":
        eventDecl = true;
        break;
      case "value":
        scope =
          top().kind === F.Params && declares(prev)
            ? "entity.name.variable.parameter.cs"
            : "variable.other.value.cs";
        break;
    }
    if (scope === undefined) {
      if (Object.hasOwn(KEYWORDS, text)) scope = KEYWORDS[text]!;
      else if (QUERY.has(text)) scope = "keyword.operator.expression.query." + text + ".cs";
      else if (MODIFIERS.has(text)) scope = "storage.modifier." + text + ".cs";
      else scope = "keyword.other." + text + ".cs";
    }
    out.emit(text, scope);
  }

  function word(s: Segment, nx: Segment | undefined, i: number): void {
    const text = s.text;
    const f = top();
    const afterDot = isSym(prev, ".") || isSym(prev, "?.") || isSym(prev, "->");
    if (directive) {
      if (directive === "using" && isSym(nx, "="))
        return out.emit(text, "entity.name.type.alias.cs");
      return out.emit(
        text,
        directive === "namespace" || has(s, "namespace")
          ? "entity.name.type.namespace.cs"
          : "entity.name.type.cs",
      );
    }
    if (typeName) {
      const kind = typeName;
      typeName = "";
      if (kind === "delegate") {
        if (isSym(nx, "(") || isSym(nx, "<")) {
          if (isSym(nx, "<")) typeParams = -1;
          paramsNext = true;
          return out.emit(text, "entity.name.type.delegate.cs");
        }
        typeName = "delegate";
        return out.emit(
          text,
          TYPES.has(text) ? "keyword.type." + text + ".cs" : "entity.name.type.cs",
        );
      }
      if (isSym(nx, "<")) typeParams = -1;
      if (isSym(nx, "(")) paramsNext = true;
      return out.emit(text, "entity.name.type." + kind + ".cs");
    }
    if (typeParams > 0 || where) {
      if (where && isSym(nx, ":")) return out.emit(text, "entity.name.type.type-parameter.cs");
      if (typeParams > 0) return out.emit(text, "entity.name.type.type-parameter.cs");
    }
    if (prev?.type === "keyword" && prev.text === "goto")
      return out.emit(text, "entity.name.label.cs");
    if (rangeNext) {
      rangeNext = false;
      if (!isIdent(nx) || nx?.type === "keyword")
        return out.emit(text, "entity.name.variable.range-variable.cs");
    }
    if (pattern && !isSym(nx, "(")) {
      if (text === "_") return out.emit(text, "variable.language.discard.cs");
      if (declares(prev) && !afterDot) return out.emit(text, "entity.name.variable.local.cs");
      return out.emit(text, "entity.name.type.cs");
    }
    if (f.kind === F.Attribute) {
      if (isSym(nx, "(") || isSym(nx, ",") || isSym(nx, "]") || isSym(nx, "."))
        return out.emit(text, "entity.name.type.cs");
    }
    if (s.type === "function" || isSym(nx, "(") || (has(s, "function") && isSym(nx, "<"))) {
      if (
        f.kind === F.Attribute ||
        isNew(prev) ||
        (prev?.type === "keyword" && prev.text === "operator")
      )
        return out.emit(text, "entity.name.type.cs");
      if (!afterDot && f.kind === F.Members && isSym(nx, "(") && memberStart(prev)) {
        // a constructor
        paramsNext = true;
        return out.emit(text, "entity.name.function.cs");
      }
      if (has(s, "class-name") || s.outer.includes("constructor-invocation"))
        return out.emit(text, "entity.name.type.cs");
      if (
        !afterDot &&
        (f.kind === F.Members || f.kind === F.Block) &&
        (declares(prev) || (isSym(prev, ")") && tupleType(prevIndex)))
      ) {
        if (isSym(nx, "(")) paramsNext = true;
        else if (isSym(nx, "<")) typeParams = -1;
      }
      return out.emit(text, "entity.name.function.cs");
    }
    if (i <= typeChain) return out.emit(text, "entity.name.type.cs");
    if (isSym(nx, ".") && !afterDot && typeContext(i)) {
      return out.emit(text, "entity.name.type.cs");
    }
    // Prism's types in arguments and indexes that aren't (`f(a, out int b)?`, `x[p]`)
    const argType =
      (f.kind === F.Square || f.kind === F.Args) &&
      angle === 0 &&
      !isIdent(nx) &&
      !isSym(nx, "<") &&
      !isSym(nx, "[") &&
      !isSym(nx, ".") &&
      !(isSym(nx, "?") && isIdent(segs[next[next[i + 1]! + 1]!]));
    if ((has(s, "class-name") || has(s, "namespace")) && !argType) {
      if (isSym(nx, "."))
        return out.emit(
          text,
          afterDot ? "variable.other.object.property.cs" : "variable.other.object.cs",
        );
      return out.emit(text, "entity.name.type.cs");
    }
    if (s.type === "property") {
      if (f.kind === F.Enum) return out.emit(text, "entity.name.variable.enum-member.cs");
      if (eventDecl) {
        if (isSym(nx, "{")) pending = "accessors";
        return out.emit(text, "entity.name.variable.event.cs");
      }
      if (isSym(nx, "{") || isSym(nx, "=>")) {
        pending = "accessors";
        return out.emit(text, "entity.name.variable.property.cs");
      }
      if (f.kind === F.Members) {
        f.decl = 1;
        return out.emit(text, "entity.name.variable.field.cs");
      }
      if (f.kind === F.Paren) return out.emit(text, "entity.name.variable.tuple-element.cs");
    }
    if (f.kind === F.Params && (s.type === "parameter" || endsType(prev)) && !afterDot) {
      return out.emit(text, "entity.name.variable.parameter.cs");
    }
    if (s.type === "parameter" && isSym(nx, "=>"))
      return out.emit(text, "entity.name.variable.parameter.cs");
    if (
      isSym(nx, "=") &&
      f.kind === F.Args &&
      frames[frames.length - 2]?.kind === F.Attribute &&
      (isSym(prev, "(") || isSym(prev, ","))
    )
      return out.emit(text, "entity.name.variable.property.cs");
    if (isSym(nx, ":") && (f.kind === F.Args || f.kind === F.Square) && !afterDot)
      return out.emit(text, "entity.name.variable.parameter.cs");
    if (
      (f.kind === F.Tuple && !afterDot) ||
      (f.kind === F.Paren && isSym(nx, ":") && (isSym(prev, "(") || isSym(prev, ",")))
    )
      return out.emit(text, "entity.name.variable.tuple-element.cs");
    // a local declaration: `T name =`, `T name;`, `var name in`
    if (
      !afterDot &&
      (f.kind === F.Block || f.kind === F.Paren || f.kind === F.Args || f.kind === F.Members)
    ) {
      if (f.decl === 1 && (isSym(prev, ",") || declares(prev)))
        return out.emit(
          text,
          f.kind === F.Members ? "entity.name.variable.field.cs" : "entity.name.variable.local.cs",
        );
      if (
        declares(prev) &&
        (isSym(nx, "=") ||
          isSym(nx, ";") ||
          isSym(nx, ",") ||
          isSym(nx, ")") ||
          (nx?.type === "keyword" && nx.text === "in"))
      ) {
        if (!isSym(nx, ")") || f.kind === F.Paren || f.kind === F.Args) {
          f.decl = 1;
          return out.emit(
            text,
            f.kind === F.Members
              ? "entity.name.variable.field.cs"
              : "entity.name.variable.local.cs",
          );
        }
      }
    }
    // a type before a name
    if (!afterDot && isIdent(nx) && !(nx?.type === "keyword"))
      return out.emit(text, "entity.name.type.cs");
    if (isSym(nx, ":") && f.kind === F.Block && !caseLabel && ternaries === 0)
      return out.emit(text, "entity.name.label.cs");
    expression(text, nx, afterDot, i);
  }

  /**
   * Whether `A.B.C` at `i` is a type's name: a name follows the chain (`A.B c`), it follows `new`,
   * or it is an explicit interface's (`void A.B.F(`). Its names up to the type's end are types.
   */
  function typeContext(i: number): boolean {
    let j = i;
    let last = i;
    for (let k = 0; k < 24; k++) {
      const a = segs[next[j + 1]!];
      if (!isSym(a, ".")) break;
      const b = next[next[j + 1]! + 1]!;
      if (!isIdent(segs[b])) return false;
      last = j;
      j = b;
    }
    const after = segs[next[j + 1]!];
    if ((isIdent(after) && after!.type !== "keyword") || isNew(prev)) {
      typeChain = j;
      return true;
    }
    if (isSym(after, "(") && top().kind === F.Members && declares(prev)) {
      typeChain = last;
      return true;
    }
    return false;
  }

  function expression(text: string, nx: Segment | undefined, afterDot: boolean, i: number): void {
    if (
      isSym(nx, ".") ||
      isSym(nx, "?.") ||
      isSym(nx, "->") ||
      (isSym(nx, "?") && isSym(segs[next[i + 1]! + 1], "."))
    )
      return out.emit(
        text,
        afterDot ? "variable.other.object.property.cs" : "variable.other.object.cs",
      );
    if (
      isSym(nx, "[") ||
      isSym(nx, "?[") ||
      (isSym(nx, "?") && isSym(segs[next[next[i + 1]! + 1]!], "["))
    )
      return out.emit(text, "variable.other.object.property.cs");
    if (afterDot) return out.emit(text, "variable.other.object.property.cs");
    out.emit(text, "variable.other.readwrite.cs");
  }

  /** Whether the `(` at `i` holds a lambda's parameters: `(a, b) =>`. */
  function lambdaParams(i: number): boolean {
    const close = partner[i]!;
    return close >= 0 && isSym(segs[next[close + 1]!], "=>");
  }

  function symbol(s: Segment, nx: Segment | undefined, i: number): void {
    const text = s.text;
    const f = top();
    if (pattern && ENDS_PATTERN.has(text)) pattern = false;
    if (f.kind === F.SwitchExpr && text === ",") pattern = true;
    switch (text) {
      case "{": {
        let kind = F.Block;
        if (pending === "class" || pending === "namespace") kind = F.Members;
        else if (pending === "enum") kind = F.Enum;
        else if (pending === "accessors") kind = F.Accessors;
        else if (pending === "new") kind = F.Init;
        else if (pending === "switch-expr") kind = F.SwitchExpr;
        else if (f.kind === F.Paren || f.kind === F.Square || f.kind === F.Init || isSym(prev, "="))
          kind = F.Init;
        pending = "";
        directive = "";
        eventDecl = false;
        where = false;
        typeName = "";
        paramsNext = false;
        frames.push({ kind, decl: 0 });
        pattern = kind === F.SwitchExpr;
        out.emit(text, "punctuation.curlybrace.open.cs");
        return;
      }
      case "}":
        if (frames.length > 1) frames.pop();
        pending = "";
        caseLabel = false;
        out.emit(text, "punctuation.curlybrace.close.cs");
        return;
      case "(": {
        let kind = F.Paren;
        if (paramsNext && !headNext) kind = F.Params;
        else if (lambdaParams(i)) kind = F.Params;
        else if (
          !headNext &&
          (isIdent(prev) || isSym(prev, ">") || isSym(prev, "]") || isNew(prev)) &&
          prev?.type !== "keyword"
        )
          kind = F.Args;
        else if (
          isNew(prev) ||
          (prev?.type === "keyword" && (prev.text === "base" || prev.text === "this"))
        )
          kind = F.Args;
        else if (prev?.type === "keyword" && prev.text === "var") kind = F.Tuple;
        paramsNext = false;
        headNext = false;
        frames.push({ kind, decl: 0 });
        out.emit(text, "punctuation.parenthesis.open.cs");
        return;
      }
      case ")":
        if (
          frames.length > 1 &&
          (top().kind === F.Params ||
            top().kind === F.Paren ||
            top().kind === F.Args ||
            top().kind === F.Tuple)
        )
          frames.pop();
        out.emit(text, "punctuation.parenthesis.close.cs");
        return;
      case "[":
        if (prev?.type === "keyword" && prev.text === "this" && f.kind === F.Members) {
          frames.push({ kind: F.Params, decl: 0 });
          out.emit(text, "punctuation.squarebracket.open.cs");
          return;
        }
        frames.push({
          kind:
            prev === undefined ||
            ((f.kind === F.Members || f.kind === F.Enum) &&
              (isSym(prev, "{") || isSym(prev, ";") || isSym(prev, "}") || isSym(prev, "]"))) ||
            (f.kind === F.Params && (isSym(prev, "(") || isSym(prev, ",")))
              ? F.Attribute
              : F.Square,
          decl: 0,
        });
        out.emit(text, "punctuation.squarebracket.open.cs");
        return;
      case "]":
        if (top().kind === F.Params && isSym(nx, "{")) pending = "accessors";
        if (
          frames.length > 1 &&
          (top().kind === F.Attribute || top().kind === F.Square || top().kind === F.Params)
        )
          frames.pop();
        out.emit(text, "punctuation.squarebracket.close.cs");
        return;
      case ";":
        f.decl = 0;
        ternaries = 0;
        queryDepth = 0;
        eventDecl = false;
        directive = "";
        pending = "";
        where = false;
        out.emit(text, "punctuation.terminator.statement.cs");
        return;
      case ",":
        if (f.decl === 2) f.decl = 1;
        out.emit(text, "punctuation.separator.comma.cs");
        return;
      case ".":
        out.emit(text, "punctuation.accessor.cs");
        return;
      case "?.":
        out.emit("?", "keyword.operator.null-conditional.cs");
        out.emit(".", "punctuation.accessor.cs");
        return;
      case "->":
        out.emit(text, "punctuation.accessor.pointer.cs");
        return;
      case "::":
        out.emit(text, "punctuation.separator.coloncolon.cs");
        return;
      case "<":
        if (s.type === "punctuation" || typeParams === -1 || isGeneric(s)) {
          if (typeParams === -1) {
            typeParams = 1;
            declParams = true;
          } else if (typeParams > 0) typeParams++;
          angle++;
          out.emit(text, "punctuation.definition.typeparameters.begin.cs");
          return;
        }
        break;
      case ">":
        if (angle > 0 && (s.type === "punctuation" || typeParams > 0 || isGeneric(s))) {
          angle--;
          if (typeParams > 0) typeParams--;
          if (declParams && typeParams === 0) {
            declParams = false;
            if (isSym(nx, "(")) paramsNext = true;
          }
          out.emit(text, "punctuation.definition.typeparameters.end.cs");
          return;
        }
        break;
      case ":":
        if (caseLabel) {
          caseLabel = false;
          out.emit(text, "punctuation.separator.colon.cs");
          return;
        }
        if (ternaries > 0) {
          ternaries--;
          out.emit(text, "keyword.operator.conditional.colon.cs");
          return;
        }
        out.emit(text, "punctuation.separator.colon.cs");
        return;
      case "?":
        if (isSym(nx, "[") || (isSym(nx, ".") && nx === segs[i + 1])) {
          out.emit(text, "keyword.operator.null-conditional.cs");
          return;
        }
        if (
          endsType(prev) &&
          (isIdent(nx) || isSym(nx, ">") || isSym(nx, "[") || isSym(nx, ",") || isSym(nx, ")"))
        ) {
          out.emit(text, "punctuation.separator.question-mark.cs");
          return;
        }
        ternaries++;
        out.emit(text, "keyword.operator.conditional.question-mark.cs");
        return;
      case "=>":
        out.emit(text, "keyword.operator.arrow.cs");
        return;
      case "=":
        if (f.decl === 1) f.decl = 2;
        out.emit(text, "keyword.operator.assignment.cs");
        return;
    }
    if (text === "~" && f.kind === F.Members && isIdent(nx)) {
      paramsNext = true;
      return out.emit(text, "punctuation.tilde.cs");
    }
    out.emit(
      text,
      prev?.type === "keyword" && prev.text === "operator"
        ? "entity.name.function.cs"
        : operator(text),
    );
  }

  function isGeneric(s: Segment): boolean {
    return (
      s.outer.includes("generic") ||
      s.outer.includes("class-name") ||
      s.outer.includes("return-type") ||
      s.outer.includes("constructor-invocation") ||
      s.outer.includes("type-list")
    );
  }
};

function operator(text: string): string {
  switch (text) {
    case "<<":
    case ">>":
    case ">>>":
      return "keyword.operator.bitwise.shift.cs";
    case "==":
    case "!=":
      return "keyword.operator.comparison.cs";
    case "<=":
    case ">=":
    case "<":
    case ">":
      return "keyword.operator.relational.cs";
    case "!":
    case "&&":
    case "||":
      return "keyword.operator.logical.cs";
    case "&":
    case "^":
    case "|":
    case "~":
      return "keyword.operator.bitwise.cs";
    case "--":
      return "keyword.operator.decrement.cs";
    case "++":
      return "keyword.operator.increment.cs";
    case "+":
    case "-":
    case "*":
    case "/":
    case "%":
      return "keyword.operator.arithmetic.cs";
    case "??":
      return "keyword.operator.null-coalescing.cs";
    case "..":
      return "keyword.operator.range.cs";
    case "&=":
    case "|=":
    case "^=":
    case "<<=":
    case ">>=":
    case ">>>=":
      return "keyword.operator.assignment.compound.bitwise.cs";
  }
  if (text.length > 1 && text.endsWith("=")) return "keyword.operator.assignment.compound.cs";
  return "";
}

/** A string literal: `"…"`, `@"…"`, `"""…"""`, with its escapes. */
function stringScopes(text: string, out: Emitter): void {
  const k = "string.quoted.double.cs";
  if (text.startsWith('"""')) {
    let q = 0;
    while (q < text.length && text[q] === '"') q++;
    const closed = text.length >= 2 * q && text.endsWith('"'.repeat(q));
    out.emit(text.slice(0, q), k + " punctuation.definition.string.begin.cs");
    out.emit(text.slice(q, closed ? text.length - q : undefined), k);
    if (closed) out.emit(text.slice(text.length - q), k + " punctuation.definition.string.end.cs");
    return;
  }
  const verbatim = text[0] === "@";
  const open = verbatim ? 2 : 1;
  const closed = text.length > open && text.endsWith('"') && (!verbatim || closedVerbatim(text));
  out.emit(text.slice(0, open), k + " punctuation.definition.string.begin.cs");
  const body = text.slice(open, closed ? -1 : undefined);
  if (verbatim) verbatimEscapes(body, k, out);
  else escapes(body, k, out);
  if (closed) out.emit('"', k + " punctuation.definition.string.end.cs");
}

function closedVerbatim(text: string): boolean {
  // `""` inside is an escape: the last quote closes when the quotes before it pair up
  let n = 0;
  for (let i = text.length - 2; i >= 2 && text[i] === '"'; i--) n++;
  return n % 2 === 0;
}

function verbatimEscapes(body: string, k: string, out: Emitter): void {
  let start = 0;
  for (let i = 0; i + 1 < body.length; i++) {
    if (body[i] === '"' && body[i + 1] === '"') {
      out.emit(body.slice(start, i), k);
      out.emit('""', k + " constant.character.escape.cs");
      i++;
      start = i + 1;
    }
  }
  out.emit(body.slice(start), k);
}

function escapes(body: string, k: string, out: Emitter): void {
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== "\\") continue;
    let len = 2;
    const d = body[i + 1];
    if (d === "x") {
      len = 2;
      while (len < 6 && i + len < body.length && /[0-9a-fA-F]/.test(body[i + len]!)) len++;
    } else if (d === "u") len = 6;
    else if (d === "U") len = 10;
    len = Math.min(len, body.length - i);
    out.emit(body.slice(start, i), k);
    out.emit(body.slice(i, i + len), k + " constant.character.escape.cs");
    i += len - 1;
    start = i + 1;
  }
  out.emit(body.slice(start), k);
}

/** A piece of an interpolated string's text: `$"`, `$@"`, the text, the closing quote. */
function interpolatedText(text: string, out: Emitter): void {
  const k = "string.quoted.double.cs";
  let i = 0;
  if (text[0] === "$" || text[0] === "@") {
    while (i < text.length && (text[i] === "$" || text[i] === "@")) i++;
    let q = i;
    while (q < text.length && text[q] === '"') q++;
    out.emit(text.slice(0, q), k + " punctuation.definition.string.begin.cs");
    i = q;
  }
  let end = text.length;
  if (end > i && text.endsWith('"')) end--;
  const verbatim = text.includes("@") && i > 0;
  const body = text.slice(i, end);
  if (verbatim) verbatimEscapes(body, k, out);
  else escapes(body, k, out);
  if (end < text.length) out.emit(text.slice(end), k + " punctuation.definition.string.end.cs");
}

function number(text: string, out: Emitter): void {
  const t = text.toLowerCase();
  if (t.startsWith("0x") || t.startsWith("0b")) {
    const unit = t[1] === "x" ? "hex" : "binary";
    out.emit(text.slice(0, 2), "constant.numeric.other.preffix." + unit + ".cs");
    let end = text.length;
    while (end > 2 && /[uUlL]/.test(text[end - 1]!)) end--;
    digits(text.slice(2, end), "constant.numeric." + unit + ".cs", out);
    out.emit(text.slice(end), "constant.numeric.other.suffix.cs");
    return;
  }
  let end = text.length;
  while (end > 0 && /[uUlLfFdDmM]/.test(text[end - 1]!)) end--;
  const dot = text.indexOf(".");
  if (dot >= 0 && dot < end) {
    digits(text.slice(0, dot), "constant.numeric.decimal.cs", out);
    out.emit(".", "constant.numeric.other.separator.decimals.cs");
    digits(text.slice(dot + 1, end), "constant.numeric.decimal.cs", out);
  } else digits(text.slice(0, end), "constant.numeric.decimal.cs", out);
  out.emit(text.slice(end), "constant.numeric.other.suffix.cs");
}

/** Digits, with `_` separators between them. */
function digits(text: string, scope: string, out: Emitter): void {
  let start = 0;
  for (let i = 1; i < text.length - 1; i++) {
    if (text[i] !== "_" || text[i - 1] === "_" || text[i + 1] === "_") continue;
    out.emit(text.slice(start, i), scope);
    out.emit("_", scope + " constant.numeric.other.separator.thousands.cs");
    start = i + 1;
  }
  out.emit(text.slice(start), scope);
}

function comment(t: string, out: Emitter): void {
  if (t.startsWith("//")) {
    out.emit("//", "comment.line.double-slash.cs punctuation.definition.comment.cs");
    out.emit(t.slice(2), "comment.line.double-slash.cs");
    return;
  }
  const doc = t.startsWith("/**") && !t.startsWith("/**/");
  const k = doc ? "comment.block.documentation.cs" : "comment.block.cs";
  const open = doc ? 3 : 2;
  out.emit(t.slice(0, open), k + " punctuation.definition.comment.cs");
  const closed = t.endsWith("*/") && t.length >= open + 2;
  out.emit(t.slice(open, closed ? -2 : undefined), k);
  if (closed) out.emit("*/", k + " punctuation.definition.comment.cs");
}

/** Lines of `//` comments (`///` ones too, below a `//` one). */
function lineComments(t: string, out: Emitter): void {
  const k = "comment.line.double-slash.cs";
  let start = 0;
  let first = true;
  for (const line of t.split("\n")) {
    const at = line.indexOf("//");
    if (first && at >= 0) {
      out.emit(t.slice(start, start + at), k);
      out.emit("//", k + " punctuation.definition.comment.cs");
      out.emit(line.slice(at + 2), k);
      first = false;
    } else out.emit(line, k);
    start += line.length + 1;
    if (start <= t.length) out.emit("\n", k);
  }
}

/** `///` lines: the comment, its XML tags. */
function docComment(segs: Segment[], from: number, to: number, out: Emitter): void {
  const k = "comment.block.documentation.cs";
  const tag = k + " meta.tag.cs";
  let quote = false;
  for (let i = from; i <= to; i++) {
    const s = segs[i]!;
    const t = s.text;
    if (s.kind === SPACE) {
      out.space(t);
      continue;
    }
    if (!s.outer.includes("tag") && s.type !== "tag") {
      if (t === "/" && s.kind === CHAR) {
        // `///`: the comment's start
        let j = i;
        while (j + 1 <= to && segs[j + 1]!.text === "/" && j - i < 2) j++;
        const lead = i === from || segs[i - 1]!.kind === SPACE;
        out.emit(
          "/".repeat(j - i + 1),
          lead && j - i === 2 ? k + " punctuation.definition.comment.cs" : k,
        );
        i = j;
        continue;
      }
      out.emit(t, k);
      continue;
    }
    if (s.type === "tag") out.emit(t, tag + " entity.name.tag.cs entity.name.tag.localname.cs");
    else if (s.type === "attr-name")
      out.emit(t, tag + " entity.other.attribute-name.cs entity.other.attribute-name.localname.cs");
    else if (s.outer.endsWith("attr-value") || s.type === "attr-value") {
      if (t === "=") out.emit(t, tag + " punctuation.separator.equals.cs");
      else if (t === '"' || t === "'") {
        quote = !quote;
        out.emit(
          t,
          tag +
            " string.quoted.double.cs punctuation.definition.string." +
            (quote ? "begin" : "end") +
            ".cs",
        );
      } else out.emit(t, tag + " string.quoted.double.cs");
    } else if (s.type === "punctuation") out.emit(t, tag + " punctuation.definition.tag.cs");
    else out.emit(t, tag);
  }
}

/** A preprocessor line: `#region …`, `#if X`, `#pragma warning disable …`. */
function preprocessor(segs: Segment[], from: number, to: number, out: Emitter): void {
  const m = "meta.preprocessor.cs";
  let directive = "";
  for (let i = from; i <= to; i++) {
    const s = segs[i]!;
    const t = s.text;
    if (s.kind === SPACE) {
      out.emit(t, m);
      continue;
    }
    if (t === "#" && !directive) {
      out.emit(t, m + " punctuation.separator.hash.cs");
      continue;
    }
    if (!directive && s.kind !== CHAR) {
      directive = t;
      out.emit(t, m + " keyword.preprocessor." + t + ".cs");
      continue;
    }
    if (
      directive === "region" ||
      directive === "endregion" ||
      directive === "error" ||
      directive === "warning"
    ) {
      // the rest of the line: a message
      let rest = "";
      for (let j = i; j <= to; j++) rest += segs[j]!.text;
      out.emit(rest, m + " string.unquoted.preprocessor.message.cs");
      return;
    }
    if (s.kind === WORD || (s.kind === TOKEN && /^\w/.test(t))) {
      if (t === "true" || t === "false") out.emit(t, m + " constant.language.boolean." + t + ".cs");
      else if (directive === "pragma") out.emit(t, m + " keyword.preprocessor." + t + ".cs");
      else out.emit(t, m + " entity.name.variable.preprocessor.symbol.cs");
    } else if (t === "!" || t === "&&" || t === "||")
      out.emit(t, m + " keyword.operator.logical.cs");
    else if (t === "==" || t === "!=") out.emit(t, m + " keyword.operator.comparison.cs");
    else if (t === "(") out.emit(t, m + " punctuation.parenthesis.open.cs");
    else if (t === ")") out.emit(t, m + " punctuation.parenthesis.close.cs");
    else out.emit(t, m);
  }
}
