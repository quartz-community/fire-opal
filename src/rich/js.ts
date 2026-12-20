// Rich tokens for JavaScript, TypeScript and their JSX dialects: types, property keys, parameters,
// property access and function-valued names, which Prism leaves as plain text.
//
// One left-to-right pass over the code's units with a stack of open brackets, each knowing what
// it holds (parameters, an object literal, a class or interface body, a type, …). Every lookahead
// is O(1) (the next significant unit, a bracket's partner) or bounded (`ARROW_SCAN`), so it is
// linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  ID,
  isIdText,
  isKeyword,
  isPunct,
  isText,
  type Lexicon,
  refiner,
  type Refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  type Unit,
  uncoloured,
} from "./engine";

export interface Dialect {
  /** TypeScript's types: annotations, `as`, generics, interfaces, type aliases. */
  types: boolean;
}

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers("$"),
  hash: true,
  kind: (type) =>
    type === "comment" || type === "doc-comment" || type === "hashbang"
      ? TokenKind.Space
      : type === "interpolation" || type === "script"
        ? TokenKind.Code
        : type === "template-string" || type === "tag"
          ? TokenKind.Holder
          : type === "interpolation-punctuation" || type === "script-punctuation"
            ? TokenKind.Skip
            : TokenKind.Unit,
};

const MODIFIERS = new Set([
  "public",
  "private",
  "protected",
  "readonly",
  "static",
  "abstract",
  "override",
  "declare",
  "async",
  "get",
  "set",
  "accessor",
]);

/** Keywords that start a statement (and so end a declaration list). */
const STATEMENTS = new Set([
  "if",
  "for",
  "while",
  "do",
  "return",
  "function",
  "class",
  "interface",
  "type",
  "import",
  "export",
  "enum",
  "switch",
  "throw",
  "try",
]);

/** What comes before an object literal's `{` (anything else makes it a block). */
const OBJECT_AFTER = new Set([
  "=",
  "(",
  ",",
  ":",
  "?",
  "[",
  "||",
  "&&",
  "??",
  "...",
  "!",
  "return",
  "yield",
  "await",
  "default",
  "in",
  "of",
  "typeof",
  "void",
  "+",
  "-",
  "||=",
  "&&=",
  "??=",
]);

/** After these a type isn't finished (a `{` opens a type literal, a line break continues). */
const TYPE_INCOMPLETE = new Set([
  ":",
  "|",
  "&",
  "<",
  ",",
  "(",
  "[",
  "{",
  "=>",
  "=",
  "?",
  ".",
  "?.",
  "extends",
  "implements",
  "keyof",
  "typeof",
  "infer",
  "is",
  "as",
  "satisfies",
  "readonly",
  "unique",
  "new",
  "asserts",
]);

/** A line starting with these continues the type on the line before. */
const TYPE_CONTINUES = new Set(["|", "&", ".", "?.", "?", ":", "=>", "<", ">", "extends", "is"]);

/** How far past a `)` the refiner looks for an arrow function's `=>` (after a return type). */
const ARROW_SCAN = 64;

/** Bracket roles. */
const enum Role {
  Block,
  Object,
  ClassBody,
  TypeBody,
  EnumBody,
  Params,
  ParamPattern,
  DeclPattern,
  Index,
  Import,
  Other,
  Angle,
}

/** Where a type started (what ends it). */
const enum TypeFrom {
  None,
  /** inside a bracket opened in a type: ends with the bracket */
  Inherit,
  /** `x: T` */
  Annotation,
  /** `(…): T` of a function */
  Return,
  /** `(…): T =>` of an arrow function: `=>` ends it */
  ArrowReturn,
  /** `extends`/`implements` in a heading: `,` doesn't end it */
  Heading,
  /** `type X = T`, `x as T`, `x satisfies T` */
  Other,
}

interface Frame {
  role: Role;
  /** The index of the unit that closes it, or -1. */
  close: number;
  type: TypeFrom;
  /** Params and patterns: 0 at a binding, 1 after one, 2 in a default value, 3 after a key. */
  state: number;
  /** Bodies: at the start of a member. */
  memberStart: boolean;
  /** Bodies: the unit before was a member's name. */
  memberKey: boolean;
  /** The body the next `{` opens. */
  pending: Role | undefined;
  /** `const`/`let`/`var`: 1 before the name, 2 after it. */
  decl: number;
  /** In a `const`/`let`/`var` statement: a `,` starts another declarator. */
  declList: boolean;
  /** The name the declarator declares (it gets the function colour if bound to a function). */
  declName: Unit | undefined;
  /** The next identifier names a type (`enum X`, `namespace X`). */
  typeName: boolean;
  /** An `import`/`export` statement: its `{` lists names. */
  importStatement: boolean;
  /** The params a `)` just closed (for a return type). */
  closedParams: Frame | undefined;
  arrow: boolean;
}

function frame(role: Role, close: number, type = TypeFrom.None): Frame {
  return {
    role,
    close,
    type,
    state: 0,
    memberStart:
      role === Role.ClassBody ||
      role === Role.TypeBody ||
      role === Role.EnumBody ||
      role === Role.Object,
    memberKey: false,
    pending: undefined,
    decl: 0,
    declList: false,
    declName: undefined,
    typeName: false,
    importStatement: false,
    closedParams: undefined,
    arrow: false,
  };
}

/** The refiner for a JavaScript-like language. */
function jsRefiner(dialect: Dialect): Refiner {
  return refiner(LEXICON, (units, partner, host) => classify(units, partner, dialect, host));
}

/** JavaScript and JSX. */
export const javascript = jsRefiner({ types: false });
/** TypeScript and TSX. */
export const typescript = jsRefiner({ types: true });

const isName = (u: Unit | undefined) =>
  u !== undefined &&
  (u.kind === ID || (u.kind === TOKEN && (u.type === "function" || u.type === "generic-function")));

function classify(units: Unit[], partner: Int32Array, dialect: Dialect, host: TokenStream): void {
  const n = units.length;

  /** `(` at `i` starts an arrow function's parameters: `) =>` or `): T =>`. */
  const arrowAt = (i: number): boolean => {
    const close = partner[i]!;
    if (close < 0) return false;
    const next = units[close + 1];
    if (isText(next, "=>")) return true;
    if (!dialect.types || !isText(next, ":")) return false;
    let depth = 0;
    for (let k = close + 2; k < n && k < close + 2 + ARROW_SCAN; k++) {
      const u = units[k]!;
      if (u.kind === ID) continue;
      const t = u.text;
      if (t === "=>" && depth === 0) return true;
      if (t === "(" || t === "[" || t === "<" || (t === "{" && depth > 0)) depth++;
      else if (t === ")" || t === "]" || t === "}" || t === ">") depth--;
      else if (t === ">>") depth -= 2;
      else if (t === "{" || t === ";" || t === "=") return false;
      if (depth < 0) return false;
    }
    return false;
  };

  /** The value after `:`/`=` at `i` is a function: `function`, `(…) =>`, `x =>`. */
  const functionValueAt = (i: number): boolean => {
    let k = i + 1;
    if (isKeyword(units[k], "async")) k++;
    const u = units[k];
    if (!u) return false;
    if (isKeyword(u, "function")) return true;
    if (isPunct(u, "(")) return arrowAt(k);
    return u.kind === ID && isText(units[k + 1], "=>");
  };

  /** Whether the unit before a `{` or a line break ends a type (as `T` does, `T |` doesn't). */
  const typeComplete = (u: Unit | undefined): boolean =>
    u !== undefined && !(u.kind !== ID && TYPE_INCOMPLETE.has(u.text));

  const stack: Frame[] = [frame(Role.Block, -1)];
  let prev: Unit | undefined;
  let prev2: Unit | undefined;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    let f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const t = u.kind === ID ? "" : u.text;

    // ---- the end of a type
    if (f.type !== TypeFrom.None && f.type !== TypeFrom.Inherit) {
      const ends =
        t === ";" ||
        (t === "," && f.type !== TypeFrom.Heading) ||
        t === "=" ||
        t === "&&" ||
        t === "||" ||
        t === "??" ||
        (t === "=>" && f.type === TypeFrom.ArrowReturn) ||
        (t === "{" && typeComplete(prev)) ||
        (u.nl && typeComplete(prev) && !TYPE_CONTINUES.has(t));
      if (ends) {
        // a function's body after its return type
        if (t === "{" && (f.type === TypeFrom.Return || f.type === TypeFrom.ArrowReturn))
          f.pending ??= Role.Block;
        f.type = TypeFrom.None;
      }
    }
    // a declaration list ends with its line (unless the line ends in `,`)
    if (u.nl && f.declList && typeComplete(prev) && f.type === TypeFrom.None) f.declList = false;
    // a member starts on a new line in a body
    if (
      u.nl &&
      f.type === TypeFrom.None &&
      (f.role === Role.ClassBody || f.role === Role.TypeBody) &&
      typeComplete(prev)
    ) {
      f.memberStart = true;
    }

    const inType = f.type !== TypeFrom.None;
    const memberStart = f.memberStart;
    const memberKey = f.memberKey;
    f.memberKey = false;
    const closed = f.closedParams;
    f.closedParams = undefined;

    // ---- closing brackets
    if (u.kind === TOKEN && u.type === "punctuation" && (t === ")" || t === "]" || t === "}")) {
      if (partner[i]! >= 0) {
        let popped: Frame;
        do popped = stack.pop()!;
        while (popped.close !== i);
        const parent = stack[stack.length - 1]!;
        if (popped.role === Role.Params) parent.closedParams = popped;
        if (popped.role === Role.ParamPattern || popped.role === Role.DeclPattern) {
          if (
            parent.role === Role.Params ||
            parent.role === Role.ParamPattern ||
            parent.role === Role.DeclPattern
          )
            parent.state = 1;
          if (parent.decl === 1) parent.decl = 2;
        }
        if (popped.role === Role.Index) parent.memberKey = true;
        if (t === "}" && (parent.role === Role.ClassBody || parent.role === Role.TypeBody))
          parent.memberStart = true;
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    if (inType) {
      // ---- inside a type
      if (u.kind === ID) {
        if (isKeyword(prev, "typeof") || isKeyword(next, "is")) {
          // a value (`typeof x`, `x is T`)
        } else if (f.role === Role.Index && isKeyword(next, "in")) {
          u.cls = "class-name";
        } else {
          u.cls = "class-name";
        }
      } else if (u.kind === TOKEN && uncoloured(tokenOf(u, host)) && isIdText(u.text)) {
        if (!isKeyword(u) && u.type !== "operator") u.cls = "class-name";
      } else if (t === "<") {
        stack.push(frame(Role.Angle, -1, TypeFrom.Inherit));
      } else if (t === ">" || t === ">>" || t === ">>>") {
        for (let k = t.length; k > 0 && stack[stack.length - 1]!.role === Role.Angle; k--)
          stack.pop();
      } else if (isPunct(u, "(")) {
        if (arrowAt(i)) {
          const p = frame(Role.Params, partner[i]!);
          p.arrow = true;
          stack.push(p);
        } else stack.push(frame(Role.Other, partner[i]!, TypeFrom.Inherit));
      } else if (isPunct(u, "[")) {
        stack.push(frame(Role.Other, partner[i]!, TypeFrom.Inherit));
      } else if (isPunct(u, "{")) {
        stack.push(frame(Role.TypeBody, partner[i]!));
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- outside types
    if (
      u.kind === ID ||
      (u.kind === TOKEN && (u.type === "function" || u.type === "generic-function"))
    ) {
      const id = u.kind === ID;
      u.flag =
        (isKeyword(prev) && (prev!.text === "function" || MODIFIERS.has(prev!.text))) ||
        isText(prev, "*") ||
        ((f.role === Role.ClassBody || f.role === Role.TypeBody || f.role === Role.Object) &&
          memberStart);
      if (
        id &&
        dialect.types &&
        u.end - u.offset === 9 &&
        (host[u.at] as string).startsWith("satisfies", u.offset) &&
        prev !== undefined &&
        !isText(prev, ".")
      ) {
        // not a keyword in Obsidian's Prism (1.30 predates it): `x satisfies T`
        f.type = TypeFrom.Other;
      } else if (id) {
        if (isText(prev, ".") || isText(prev, "?.")) {
          u.cls = "property-access";
        } else if (f.role === Role.Params && f.state === 0) {
          u.cls = "parameter";
          f.state = 1;
        } else if (f.role === Role.Index && f.state === 0) {
          if (isKeyword(next, "in")) u.cls = "class-name";
          else u.cls = "parameter";
          f.state = 1;
        } else if (
          (f.role === Role.ParamPattern || f.role === Role.DeclPattern) &&
          (f.state === 0 || f.state === 3)
        ) {
          if (f.state === 0 && isText(next, ":")) {
            u.cls = "property";
            f.state = 3;
          } else {
            if (f.role === Role.ParamPattern) u.cls = "parameter";
            f.state = 1;
          }
        } else if (isText(next, "=>")) {
          u.cls = "parameter";
        } else if (f.role === Role.Object && memberStart && isText(next, ":")) {
          u.cls = functionValueAt(i + 1) ? "function" : "property";
        } else if ((f.role === Role.ClassBody || f.role === Role.TypeBody) && memberStart) {
          const nt = next && next.kind !== ID ? next.text : "";
          if (nt === ":" || nt === "=") {
            u.cls = functionValueAt(i + 1) ? "function" : "property";
            f.memberKey = true;
          } else if (nt === "?" || nt === "!") {
            u.cls = isPunct(units[i + 2], "(")
              ? "function"
              : functionValueAt(i + 2)
                ? "function"
                : "property";
            f.memberKey = true;
          } else if (nt === ";" || nt === "}" || nt === "," || !next || next.nl) {
            u.cls = "property";
          }
        } else if (f.role === Role.EnumBody && memberStart) {
          u.cls = "property";
        } else if (f.typeName) {
          u.cls = "class-name";
        } else if (f.decl === 1) {
          // `const f = (…) => …` (Prism's function-variable misses typed parameters) and
          // `const f: T = (…) => …`: a function, decided at the `=`
          f.declName = u;
          f.decl = 2;
        }
      }
      f.typeName = false;
      if (f.role !== Role.Params && f.role !== Role.Index) f.memberStart = false;
      prev2 = prev;
      prev = u;
      continue;
    }

    if (isKeyword(u)) {
      const k = u.text;
      if (MODIFIERS.has(k)) {
        // keeps a member's or parameter's start
      } else {
        f.memberStart = false;
        const declares = k === "const" || k === "let" || k === "var" || k === "using";
        if (declares) f.declList = true;
        else if (STATEMENTS.has(k)) f.declList = false;
        if (declares) f.decl = 1;
        else if (k === "interface" && dialect.types) f.pending = Role.TypeBody;
        else if (k === "class") f.pending = Role.ClassBody;
        else if (k === "enum") {
          f.pending = Role.EnumBody;
          f.typeName = dialect.types;
        } else if ((k === "namespace" || k === "module") && dialect.types) f.typeName = true;
        else if (k === "import" || k === "export") f.importStatement = true;
        else if (
          (k === "extends" || k === "implements") &&
          dialect.types &&
          f.pending !== undefined
        )
          f.type = TypeFrom.Heading;
        else if (
          (k === "as" || k === "satisfies") &&
          dialect.types &&
          f.role !== Role.Import &&
          !isText(prev, "*") &&
          !f.importStatement
        )
          f.type = TypeFrom.Other;
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    if (isPunct(u, "(")) {
      const close = partner[i]!;
      let role = Role.Other;
      let arrow = false;
      if (isKeyword(prev, "function") || isKeyword(prev, "catch")) role = Role.Params;
      else if (isName(prev) && prev!.flag) role = Role.Params;
      else if (isText(prev, "?") && isName(prev2) && prev2!.flag) role = Role.Params;
      else if (arrowAt(i)) {
        role = Role.Params;
        arrow = true;
      } else if (f.role === Role.Params && f.state === 0) role = Role.Other;
      const p = frame(role, close);
      p.arrow = arrow;
      stack.push(p);
      f.memberStart = false;
    } else if (isPunct(u, "[")) {
      const close = partner[i]!;
      if (
        (f.role === Role.Params || f.role === Role.ParamPattern) &&
        (f.state === 0 || f.state === 3)
      )
        stack.push(frame(Role.ParamPattern, close));
      else if (
        (f.decl === 1 && f.role !== Role.Params) ||
        (f.role === Role.DeclPattern && (f.state === 0 || f.state === 3))
      )
        stack.push(frame(Role.DeclPattern, close));
      else if (
        (f.role === Role.TypeBody || f.role === Role.ClassBody) &&
        memberStart &&
        dialect.types
      )
        stack.push(frame(Role.Index, close));
      else stack.push(frame(Role.Other, close));
      f.memberStart = false;
    } else if (isPunct(u, "{")) {
      const close = partner[i]!;
      let role: Role;
      if (f.pending !== undefined) {
        role = f.pending;
        f.pending = undefined;
      } else if (
        (f.role === Role.Params || f.role === Role.ParamPattern) &&
        (f.state === 0 || f.state === 3)
      )
        role = Role.ParamPattern;
      else if (
        (f.decl === 1 && f.role !== Role.Params) ||
        (f.role === Role.DeclPattern && (f.state === 0 || f.state === 3))
      )
        role = Role.DeclPattern;
      else if (
        f.importStatement &&
        (isKeyword(prev, "import") ||
          isKeyword(prev, "export") ||
          isKeyword(prev, "type") ||
          isText(prev, ","))
      )
        role = Role.Import;
      else if (prev !== undefined && prev.kind !== ID && OBJECT_AFTER.has(prev.text))
        role = Role.Object;
      else role = Role.Block;
      stack.push(frame(role, close));
      f.memberStart = false;
      f.importStatement = false;
    } else if (t === ":") {
      if (dialect.types) {
        if ((f.role === Role.Params || f.role === Role.Index) && f.state === 1)
          f.type = TypeFrom.Annotation;
        else if ((f.role === Role.ClassBody || f.role === Role.TypeBody) && memberKey)
          f.type = TypeFrom.Annotation;
        else if (f.decl === 2) {
          f.type = TypeFrom.Annotation;
          f.decl = 3;
        } else if (closed !== undefined && isPunct(prev, ")"))
          f.type = closed.arrow ? TypeFrom.ArrowReturn : TypeFrom.Return;
      }
      if (f.role === Role.ParamPattern || f.role === Role.DeclPattern) {
        if (f.state !== 3) f.state = 3;
      }
      f.memberStart = false;
    } else if (t === "?" || t === "!") {
      // optional parameter or member: keeps its state
      if (f.role === Role.ClassBody || f.role === Role.TypeBody) f.memberKey = memberKey;
    } else if (t === "=") {
      if (
        f.role === Role.Params ||
        f.role === Role.ParamPattern ||
        f.role === Role.DeclPattern ||
        f.role === Role.Index
      )
        f.state = 2;
      if (dialect.types && prev?.type === "class-name" && isKeyword(prev2, "type"))
        f.type = TypeFrom.Other;
      if (f.declName !== undefined && f.decl !== 0 && functionValueAt(i))
        f.declName.cls ??= "function";
      f.declName = undefined;
      f.decl = 0;
      f.memberStart = false;
    } else if (t === ",") {
      if (
        f.role === Role.Params ||
        f.role === Role.ParamPattern ||
        f.role === Role.DeclPattern ||
        f.role === Role.Index
      )
        f.state = 0;
      if (
        f.role === Role.Object ||
        f.role === Role.TypeBody ||
        f.role === Role.EnumBody ||
        f.role === Role.ClassBody
      )
        f.memberStart = true;
      if (f.declList) f.decl = 1;
    } else if (t === ";") {
      f.decl = 0;
      f.declList = false;
      f.pending = undefined;
      f.importStatement = false;
      if (f.role === Role.ClassBody || f.role === Role.TypeBody) f.memberStart = true;
    } else if (
      t === "..." &&
      (f.role === Role.Params || f.role === Role.ParamPattern || f.role === Role.DeclPattern)
    ) {
      // a rest element: still at a binding
    } else if (u.kind === TOKEN && u.type === "decorator") {
      // keeps a member's or parameter's start
    } else if (u.kind === TOKEN && isIdText(u.text)) {
      // a name Obsidian already colours (`function-variable`, `constant`, …) where a binding goes
      if (
        (f.role === Role.Params ||
          f.role === Role.Index ||
          f.role === Role.ParamPattern ||
          f.role === Role.DeclPattern) &&
        (f.state === 0 || f.state === 3)
      )
        f.state =
          isText(next, ":") && f.state === 0 && f.role !== Role.Params && f.role !== Role.Index
            ? 3
            : 1;
      if (f.decl === 1) f.decl = 2;
      if ((f.role === Role.ClassBody || f.role === Role.TypeBody) && memberStart)
        f.memberKey = true;
      f.memberStart = false;
    } else {
      f.memberStart = false;
      if (f.decl === 1) f.decl = 0;
    }
    prev2 = prev;
    prev = u;
  }
}
