// Rich tokens for JavaScript, TypeScript and their JSX dialects: types, property keys, parameters,
// property access and function-valued names, which Prism leaves as plain text.
//
// One left-to-right pass over the code's units with a stack of open brackets, each knowing what
// it holds (parameters, an object literal, a class or interface body, a type, …). Every lookahead
// is O(1) (the next significant unit, a bracket's partner) or bounded (`ARROW_SCAN`), so it is
// linear.
import { isIdPart, isIdStart, isSpace } from "../core/chars";
import type { Token, TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isIdText,
  isKeyword,
  isPunct,
  isText,
  isWord,
  type Lexicon,
  refiner,
  type Refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  type Unit,
  uncoloured,
} from "./engine";
import { Scope } from "./scope";

export interface Dialect {
  /** TypeScript's types: annotations, `as`, generics, interfaces, type aliases. */
  types: boolean;
}

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers("$"),
  hash: true,
  tokens: {
    comment: TokenKind.Space,
    "doc-comment": TokenKind.Space,
    hashbang: TokenKind.Space,
    interpolation: TokenKind.Code,
    script: TokenKind.Code,
    "template-string": TokenKind.Holder,
    tag: TokenKind.Holder,
    "interpolation-punctuation": TokenKind.Skip,
    "script-punctuation": TokenKind.Skip,
  },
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
  /** Its text (also for a name Prism colours: `function-variable`). */
  declText: string;
  /** The next identifier names a type (`enum X`, `namespace X`). */
  typeName: boolean;
  /** An `import`/`export` statement: its `{` lists names. */
  importStatement: boolean;
  /** The params a `)` just closed (for a return type). */
  closedParams: Frame | undefined;
  arrow: boolean;
  // ---- scopes (see "Parameter uses" below)
  /** Where the bindings made in it start in `trail` (unwound when it closes); -1: they outlive it. */
  mark: number;
  /** The function whose code it is (an id: bindings record theirs, for `var`). */
  fn: number;
  /** Bindings waiting for their body (a function's parameters before its `{` or `=>`), or -1. */
  bodyMark: number;
  /** The function those are the parameters of. */
  bodyFn: number;
  /** Concise arrow bodies (`x => x + 1`) in it: their bindings from here, or -1. */
  concise: number;
  /**
   * Conditionals (`?`) open in it (since its last concise body started): a `:` ends one, not the
   * body, and `x :` is a value, not a key or a label.
   */
  ternary: number;
  /** Params and patterns: its names don't bind parameters (`catch (e)`, a declaration). */
  local: boolean;
  /** `var` (function-scoped) in this declaration. */
  declVar: boolean;
  /** Params opened inside a type (a function type's): no body. */
  inType: boolean;
  /**
   * An object literal whose shorthand names are properties: not one glued to an operator
   * (`a={b}`, `+{b}`), as JSX that Prism doesn't take for JSX writes its attributes and text.
   */
  shorthand: boolean;
  /** Where the functions' names bound in it start in `funcs`' trail. */
  fmark: number;
}

function frame(role: Role, close: number, type = TypeFrom.None): Frame {
  return {
    mark: 0,
    fn: 0,
    bodyMark: -1,
    bodyFn: 0,
    concise: -1,
    ternary: 0,
    local: false,
    declVar: false,
    inType: false,
    shorthand: true,
    fmark: 0,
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
    declText: "",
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

// ---- Parameter uses
//
// A name in a function's code that refers to one of its parameters (or an outer function's) gets
// `parameter`, as its declaration does, the way TypeScript's own classification has it. Scopes are
// the bracket frames: a binding is pushed on `trail` and on its name's chain in `scope`, and a
// frame unwinds the trail to its `mark` when it closes, so each binding is made and undone once
// (linear). A function's parameters are bound in its `(…)` (a default value sees the parameters
// before it); when the `)` closes they wait (`bodyMark`) for the body: the `{` after it (and its
// return type) takes them, `=>` without a `{` starts a concise body, which ends at `,`, `;`, `:`,
// its frame's end or a line break that ends the statement. Ending a parameter's scope early leaves
// names plain; a declaration's scope ends late (a `for (const x …)` head's names stay to the
// end of the block around the loop): never a wrong colour where unsure.
//
// Declarations that shadow a visible name (and only those: others can't hide a parameter) are
// bound too, as non-parameters: `let`/`const`/`var` (and their patterns), `function` and `class`
// names, `catch (e)`. `var` redeclaring the current function's own parameter is the parameter
// (TypeScript has it so); `var` shadowing an outer function's parameter makes that parameter plain
// for the rest of its scope (`var` is function-scoped, the frames are blocks). Not coloured as
// uses: member names (`a.x`), object keys and shorthand properties (`{ x: 1 }`, `{ x }`:
// TypeScript classifies the shorthand as a property), labels, class bodies (field initialisers
// included), types (but `typeof x`, `x is T`, `asserts x`). Hoisting (a use before a `function` or `var` in
// the same block) is not modelled. Code in its own stream (`${…}`, JSX's `{…}` attributes) gets the
// parameters visible where it is (`envs`), up to `ENV_MAX` names.
//
// Functions' names are bound the same way, in `funcs` (so the parameters' scope stays as small
// as it was): a `function f` declaration (a statement's, not an expression's) and a `const`/`let`/
// `var` bound to a function (`const f = (…) => …`, without a type: TypeScript goes by a type, and
// a function type with properties is a variable to it), from there to the end of the frame they are
// in; a use (`xs.map(f)`, `export default f`) gets `function`, as TypeScript has it. A parameter or
// local of the same name in `scope` hides it (a declaration shadows a visible function as it does a
// parameter): `scope` is looked up first. Uses before the declaration (hoisting), and in a code
// token's own stream, stay plain.

/** The names in scope (reused: one classify at a time); a binding's owner is its function. */
const scope = new Scope();
/** The parameters visible at a code token's stream (`${…}`), for its own classify. */
const envs = new WeakMap<TokenStream, string[]>();
/** At most this many visible names are handed to a code token's stream. */
const ENV_MAX = 64;
/** The functions' names in scope. */
const funcs = new Scope();

const bind = (name: string, param: boolean, fn: number) => scope.bind(name, param, fn);
const unwind = (mark: number) => scope.unwind(mark);

/** A declaration's name (`let x`, `function x`): shadows what it hides (only if it hides one). */
function shadow(name: string, fn: number, isVar: boolean): void {
  const b = scope.get(name);
  if (b === undefined) {
    if (funcs.size > 0 && funcs.get(name) !== undefined) bind(name, false, fn);
    return;
  }
  if (isVar && b.param) {
    if (b.owner === fn) return; // the function's own parameter, redeclared
    b.param = false;
  }
  bind(name, false, fn);
}

/** A token's name (`function` tokens hold their name in a nested stream), or "". */
function tokenName(t: Token): string {
  let c = t.content;
  while (typeof c !== "string") {
    if (c.length !== 1) return "";
    const x = c[0]!;
    c = typeof x === "string" ? x : x.content;
  }
  return isIdText(c) ? c : "";
}

/**
 * The names a Prism `parameter` token binds (JavaScript's: the whole list, `a, { b, c: d } = {},
 * ...e`): names in its plain text, but keys (`c:`) and default values.
 */
function paramNames(t: Token, out: string[]): void {
  const items = typeof t.content === "string" ? [t.content] : t.content;
  let depth = 0;
  /** In a default value opened at this depth (-1: none). */
  let dflt = -1;
  /** A name seen, bound unless a `:` follows (a key). */
  let pending = "";
  const end = (key: boolean) => {
    if (pending !== "" && !key) out.push(pending);
    pending = "";
  };
  const punct = (c: string) => {
    if (c === ":") end(true);
    else end(false);
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth < dflt) dflt = -1;
    } else if (c === "=" && dflt < 0) dflt = depth;
    else if (c === "," && depth === dflt) dflt = -1;
  };
  for (const item of items) {
    if (typeof item !== "string") {
      if (typeof item.content === "string") {
        const c = item.content;
        if (c === ":" || c === "=" || c === "," || (c.length === 1 && "()[]{}".includes(c)))
          punct(c);
        else end(false);
      } else end(false);
      continue;
    }
    let k = 0;
    while (k < item.length) {
      const c = item.charCodeAt(k);
      if (isIdStart(c)) {
        const s = k;
        k++;
        while (k < item.length && isIdPart(item.charCodeAt(k))) k++;
        end(false);
        if (dflt < 0) pending = item.slice(s, k);
      } else {
        if (!isSpace(c)) punct(item[k]!);
        k++;
      }
    }
  }
  end(false);
}

/** Hands the parameters visible now to the code streams inside a token (`${…}`, `{…}`). */
function handOver(t: Token): void {
  if (typeof t.content === "string") return;
  const kind = LEXICON.tokens[t.type];
  if (kind === TokenKind.Code) {
    const names = scope.parameters(ENV_MAX);
    if (names?.length) envs.set(t.content, names);
  } else if (kind === TokenKind.Holder) {
    for (const x of t.content) if (typeof x !== "string") handOver(x);
  }
}

/** Whether a line break before `u` (after `prev`) ends the statement (as far as a body goes). */
function lineEnds(prev: Unit | undefined, u: Unit): boolean {
  if (prev === undefined) return true;
  if (prev.kind !== ID) {
    const p = prev.text;
    if (
      prev.type === "operator" ||
      prev.type === "arrow" ||
      p === "(" ||
      p === "[" ||
      p === "{" ||
      p === "," ||
      p === "." ||
      p === ":" ||
      p === "?"
    )
      return false;
    // JSX goes on (an element's lines)
    if (
      (prev.type === "tag" || prev.type === "plain-text") &&
      u.kind === TOKEN &&
      (u.type === "tag" || u.type === "plain-text" || u.text === "{")
    )
      return false;
  }
  if (u.kind !== ID) {
    const t = u.text;
    if (t === "." || t === "?.") return false;
    if (u.type === "operator" && t !== "!" && t !== "~" && t !== "++" && t !== "--") return false;
  }
  return true;
}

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
    if (isKeyword(u, "function")) {
      // not one called at once (`function () { … }()`) or a member's (`.bind(…)`)
      let j = k + 1;
      if (isText(units[j], "*")) j++;
      if (units[j] !== undefined && !isPunct(units[j], "(")) j++;
      const close = isPunct(units[j], "(") ? partner[j]! : -1;
      const end = close >= 0 && isPunct(units[close + 1], "{") ? partner[close + 1]! : -1;
      if (end < 0) return true;
      const after = units[end + 1];
      return !isPunct(after, "(") && !isText(after, ".") && !isText(after, "?.");
    }
    if (isPunct(u, "(")) return arrowAt(k);
    // (`x =>`: JavaScript's `x` is a Prism `parameter`)
    return (u.kind === ID || u.type === "parameter") && isText(units[k + 1], "=>");
  };

  /** Whether the unit before a `{` or a line break ends a type (as `T` does, `T |` doesn't). */
  const typeComplete = (u: Unit | undefined): boolean =>
    u !== undefined && !(u.kind !== ID && TYPE_INCOMPLETE.has(u.text));

  const stack: Frame[] = [frame(Role.Block, -1)];
  let prev: Unit | undefined;
  let prev2: Unit | undefined;

  // scopes: the parameters visible where this stream's code is (`${…}`), if any
  scope.clear();
  funcs.clear();
  const env = envs.get(host);
  if (env !== undefined) for (const name of env) bind(name, true, -1);
  /** The last function's id. */
  let fns = 0;
  /** Opens a frame inside the current one (its bindings start here). */
  const open = (fr: Frame): void => {
    fr.mark = scope.mark;
    fr.fmark = funcs.mark;
    fr.fn = stack[stack.length - 1]!.fn;
    stack.push(fr);
  };
  /** Opens a destructuring pattern: its names bind as the frame it is in has them, and outlive it. */
  const openPattern = (role: Role, close: number, parent: Frame): void => {
    const p = frame(role, close);
    p.local = role === Role.DeclPattern || parent.local;
    p.declVar = parent.declVar;
    open(p);
    p.mark = -1;
  };
  /** Binds a parameter (or, in a frame of local names, a local) in frame `fr`. */
  const bindParam = (fr: Frame, name: string): void => {
    if (fr.local) shadow(name, fr.fn, fr.declVar);
    else bind(name, true, fr.fn);
  };
  /** A parameter of an arrow function without brackets (`x =>`): its body is next. */
  const arrowParam = (fr: Frame, name: string): void => {
    if (fr.bodyMark < 0) {
      fr.bodyMark = scope.mark;
      fr.bodyFn = ++fns;
    }
    bind(name, true, fr.bodyFn);
  };
  /** Whether a name at unit `i` is a value (could be a use), not a key, label or member. */
  const valueAt = (
    f: Frame,
    memberStart: boolean,
    prev: Unit | undefined,
    next: Unit | undefined,
  ) =>
    (f.role === Role.Block ||
      f.role === Role.Other ||
      (f.role === Role.Object && !memberStart) ||
      f.state === 2) &&
    f.role !== Role.Index &&
    (!isText(next, ":") || f.ternary > 0 || isKeyword(prev, "case")) &&
    !isKeyword(prev, "break") &&
    !isKeyword(prev, "continue");
  /** The class of a use of a visible parameter or function (an identifier), or undefined. */
  const nameUse = (u: Unit): string | undefined => {
    if (scope.size > 0) {
      const b = scope.lookup(u, host);
      if (b !== undefined) return b.param && !glued(u, host) ? "parameter" : undefined;
    }
    return funcs.size > 0 && funcs.lookup(u, host) !== undefined && !glued(u, host)
      ? "function"
      : undefined;
  };
  /** The same for a name in a token (`maybe-class-name`). */
  const tokenUse = (name: string): string | undefined => {
    const b = scope.size > 0 ? scope.get(name) : undefined;
    if (b !== undefined) return b.param ? "parameter" : undefined;
    return funcs.size > 0 && funcs.get(name) !== undefined ? "function" : undefined;
  };
  /** Whether the `function` keyword at `k` starts a declaration (not an expression). */
  const declarationAt = (k: number): boolean => {
    let p = units[k - 1];
    if (isKeyword(p, "async")) p = units[--k - 1];
    if (p === undefined || isKeyword(p, "export") || isKeyword(p, "default")) return true;
    if (isKeyword(p, "declare") || isPunct(p, ";") || isPunct(p, "{") || isPunct(p, "}"))
      return true;
    return units[k]!.nl && lineEnds(p, units[k]!);
  };
  /** Binds a declared function's name in frame `fr`. */
  const declareFunction = (fr: Frame, name: string): void => {
    shadow(name, fr.fn, false);
    funcs.bind(name, false, fr.fn);
  };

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
    // the end of concise arrow bodies (and their parameters' scopes)
    if (f.type === TypeFrom.None) {
      if (t === "?" && u.type === "operator") f.ternary++;
      else if (t === ":" && f.ternary > 0) {
        // a conditional's `:` (in a concise body: `x => x ? a : b`)
        f.ternary--;
      } else if (
        f.concise >= 0 &&
        (t === "," ||
          t === ";" ||
          t === ":" ||
          (u.nl && (f.role === Role.Block || f.role === Role.ClassBody) && lineEnds(prev, u)))
      ) {
        unwind(f.concise);
        f.concise = -1;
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
        for (;;) {
          popped = stack.pop()!;
          funcs.unwind(popped.fmark);
          if (popped.concise >= 0) unwind(popped.concise);
          if (popped.bodyMark >= 0) unwind(popped.bodyMark);
          if (popped.close === i) break;
          if (popped.mark >= 0) unwind(popped.mark);
        }
        const parent = stack[stack.length - 1]!;
        if (popped.role === Role.Params && !popped.inType) {
          // the parameters wait for the body
          if (parent.bodyMark < 0) parent.bodyMark = popped.mark;
          parent.bodyFn = popped.fn;
        } else if (popped.mark >= 0) unwind(popped.mark);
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
        if (isKeyword(prev, "typeof") || isKeyword(next, "is") || isKeyword(prev, "asserts")) {
          // a value (`typeof x`, `x is T`, `asserts x`)
          const cls = nameUse(u);
          if (cls !== undefined) u.cls = cls;
        } else if (f.role === Role.Index && isKeyword(next, "in")) {
          u.cls = "class-name";
        } else {
          u.cls = "class-name";
        }
      } else if (u.kind === TOKEN && uncoloured(tokenOf(u, host)) && isIdText(u.text)) {
        if (!isKeyword(u) && u.type !== "operator") u.cls = "class-name";
      } else if (t === "<") {
        open(frame(Role.Angle, -1, TypeFrom.Inherit));
      } else if (t === ">" || t === ">>" || t === ">>>") {
        for (let k = t.length; k > 0 && stack[stack.length - 1]!.role === Role.Angle; k--)
          stack.pop();
      } else if (isPunct(u, "(")) {
        if (arrowAt(i)) {
          const p = frame(Role.Params, partner[i]!);
          p.arrow = true;
          p.inType = true;
          open(p);
        } else open(frame(Role.Other, partner[i]!, TypeFrom.Inherit));
      } else if (isPunct(u, "[")) {
        open(frame(Role.Other, partner[i]!, TypeFrom.Inherit));
      } else if (isPunct(u, "{")) {
        open(frame(Role.TypeBody, partner[i]!));
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- outside types
    // parameters waiting for a body that doesn't come (`declare function f(a): T`, a signature)
    if (f.bodyMark >= 0 && t !== "=>" && t !== "{" && (t !== ":" || !dialect.types)) {
      unwind(f.bodyMark);
      f.bodyMark = -1;
    }
    if (
      u.kind === ID ||
      (u.kind === TOKEN && (u.type === "function" || u.type === "generic-function"))
    ) {
      const id = u.kind === ID;
      u.flag =
        (isKeyword(prev) && (prev!.text === "function" || MODIFIERS.has(prev!.text))) ||
        // (a generator's `*`, not a product's)
        (isText(prev, "*") &&
          (isKeyword(prev2, "function") ||
            isKeyword(prev2, "async") ||
            isWord(prev2, host, "async"))) ||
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
          // (`catch (e)`'s is a variable, as its uses are)
          if (!f.local) u.cls = "parameter";
          f.state = 1;
          bindParam(f, identifier(u, host));
        } else if (f.role === Role.Index && f.state === 0) {
          if (isKeyword(next, "in")) u.cls = "class-name";
          // (an index signature's `[k: T]`, not a computed name's `[Symbol.iterator]`)
          else if (isText(next, ":")) u.cls = "parameter";
          f.state = 1;
        } else if (
          (f.role === Role.ParamPattern || f.role === Role.DeclPattern) &&
          (f.state === 0 || f.state === 3)
        ) {
          if (f.state === 0 && isText(next, ":")) {
            u.cls = "property";
            f.state = 3;
          } else {
            if (f.role === Role.ParamPattern && !f.local) u.cls = "parameter";
            f.state = 1;
            bindParam(f, identifier(u, host));
          }
        } else if (isText(next, "=>")) {
          u.cls = "parameter";
          arrowParam(f, identifier(u, host));
        } else if (f.role === Role.Object && memberStart && isText(next, ":")) {
          u.cls = functionValueAt(i + 1) ? "function" : "property";
        } else if (
          f.role === Role.Object &&
          f.shorthand &&
          memberStart &&
          (isText(next, ",") || f.close === i + 1)
        ) {
          // a shorthand property (`{ a, b }`): a property to TypeScript, a function's name a
          // function (as a key bound to a function is)
          u.cls = nameUse(u) === "function" ? "function" : "property";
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
          f.declText = identifier(u, host);
          f.decl = 2;
          if (scope.size > 0 || funcs.size > 0) shadow(f.declText, f.fn, f.declVar);
        } else if (isKeyword(prev, "function")) {
          if (declarationAt(i - 1)) declareFunction(f, identifier(u, host));
          else if (scope.size > 0 || funcs.size > 0) shadow(identifier(u, host), f.fn, false);
        } else if (scope.size > 0 || funcs.size > 0) {
          if (isKeyword(prev, "class")) shadow(identifier(u, host), f.fn, false);
          else if (!u.flag && valueAt(f, memberStart, prev, next)) {
            const cls = nameUse(u);
            if (cls !== undefined) u.cls = cls;
          }
        }
      } else if (
        isKeyword(prev, "function") ||
        (isText(prev, "*") && isKeyword(prev2, "function"))
      ) {
        // a function declaration's name (Prism's `function`)
        const name = tokenName(tokenOf(u, host));
        const k = isText(prev, "*") ? i - 2 : i - 1;
        if (name && declarationAt(k)) declareFunction(f, name);
        else if (name && (scope.size > 0 || funcs.size > 0)) shadow(name, f.fn, false);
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
        if (declares) {
          f.decl = 1;
          f.declText = "";
          f.declVar = k === "var";
        } else if (k === "interface" && dialect.types) f.pending = Role.TypeBody;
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
      else if (isText(prev, "*") && isKeyword(prev2, "function")) role = Role.Params;
      // (a name Prism colours otherwise: `function Date(…)`)
      else if (isKeyword(prev2, "function") && prev!.kind === TOKEN && isIdText(prev!.text))
        role = Role.Params;
      // a computed member name's method (`[Symbol.iterator](…)`), a call or construct signature
      // (`(x: T): U`, `new (x: T): U`)
      else if (
        (f.role === Role.ClassBody || f.role === Role.TypeBody) &&
        (isPunct(prev, "]") ? memberKey : memberStart && f.role === Role.TypeBody)
      )
        role = Role.Params;
      else if (f.role === Role.TypeBody && isKeyword(prev, "new")) role = Role.Params;
      else if (isName(prev) && prev!.flag) role = Role.Params;
      else if (isText(prev, "?") && isName(prev2) && prev2!.flag) role = Role.Params;
      else if (arrowAt(i)) {
        role = Role.Params;
        arrow = true;
      } else if (f.role === Role.Params && f.state === 0) role = Role.Other;
      const p = frame(role, close);
      p.arrow = arrow;
      open(p);
      if (role === Role.Params) {
        p.fn = ++fns;
        p.local = isKeyword(prev, "catch");
      } else if (isKeyword(prev, "for") || (isKeyword(prev, "await") && isKeyword(prev2, "for")))
        p.mark = -1; // a loop's names: to the end of the block around it
      f.memberStart = false;
    } else if (isPunct(u, "[")) {
      const close = partner[i]!;
      if (
        (f.role === Role.Params || f.role === Role.ParamPattern) &&
        (f.state === 0 || f.state === 3)
      )
        openPattern(Role.ParamPattern, close, f);
      else if (
        (f.decl === 1 && f.role !== Role.Params) ||
        (f.role === Role.DeclPattern && (f.state === 0 || f.state === 3))
      )
        openPattern(Role.DeclPattern, close, f);
      else if (
        (f.role === Role.TypeBody || f.role === Role.ClassBody) &&
        memberStart &&
        dialect.types &&
        !isText(prev, "*")
      )
        open(frame(Role.Index, close));
      else open(frame(Role.Other, close));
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
      if (role === Role.ParamPattern || role === Role.DeclPattern) openPattern(role, close, f);
      else {
        const body = frame(role, close);
        if (role === Role.Object && prev!.type === "operator" && prev!.at + 1 === u.at)
          body.shorthand = false;
        open(body);
        if (f.bodyMark >= 0) {
          // a function's body: its parameters' scope
          body.mark = f.bodyMark;
          body.fn = f.bodyFn;
          f.bodyMark = -1;
        }
      }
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
      if (f.declText !== "" && f.decl !== 0 && functionValueAt(i)) {
        if (f.declName !== undefined) f.declName.cls ??= "function";
        // (not `const f: T = …`: TypeScript goes by the type, a component's `QuartzComponent`
        // with its properties is a variable to it)
        if (f.decl !== 3) declareFunction(f, f.declText);
      }
      f.declName = undefined;
      f.declText = "";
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
      if (f.declList) {
        f.decl = 1;
        f.declText = "";
      }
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
      // a member's capitalised name (TSX's `maybe-class-name`, which Obsidian leaves uncoloured)
      if (
        memberStart &&
        (f.role === Role.Object
          ? isText(next, ":") || (f.shorthand && (isText(next, ",") || f.close === i + 1))
          : (f.role === Role.ClassBody || f.role === Role.TypeBody) &&
            (isText(next, ":") || (isText(next, "?") && isText(units[i + 2], ":")))) &&
        uncoloured(tokenOf(u, host))
      )
        u.cls = "property";
      // a name Obsidian already colours (`function-variable`, `constant`, …) where a binding goes
      if (
        (f.role === Role.Params ||
          f.role === Role.Index ||
          f.role === Role.ParamPattern ||
          f.role === Role.DeclPattern) &&
        (f.state === 0 || f.state === 3)
      ) {
        const key =
          isText(next, ":") && f.state === 0 && f.role !== Role.Params && f.role !== Role.Index;
        if (!key && f.role !== Role.Index) {
          bindParam(f, u.text);
          // (TSX's capitalised `maybe-class-name`, which Obsidian leaves uncoloured)
          if (f.role !== Role.DeclPattern && !f.local && uncoloured(tokenOf(u, host)))
            u.cls = "parameter";
        }
        f.state = key ? 3 : 1;
      } else if (f.decl === 1) {
        f.declText = u.text;
        if (scope.size > 0 || funcs.size > 0) shadow(u.text, f.fn, f.declVar);
      } else if ((scope.size > 0 || funcs.size > 0) && isKeyword(prev, "class"))
        shadow(u.text, f.fn, false);
      else if (
        (scope.size > 0 || funcs.size > 0) &&
        !isText(prev, ".") &&
        !isText(prev, "?.") &&
        valueAt(f, memberStart, prev, next) &&
        uncoloured(tokenOf(u, host))
      ) {
        const cls = tokenUse(u.text);
        if (cls !== undefined) u.cls = cls;
      }
      if (f.decl === 1) f.decl = 2;
      if ((f.role === Role.ClassBody || f.role === Role.TypeBody) && memberStart)
        f.memberKey = true;
      f.memberStart = false;
    } else if (t === "=>") {
      // an arrow function's body: a block takes its parameters, else a concise body
      if (f.bodyMark >= 0 && !isPunct(next, "{")) {
        if (f.concise < 0) f.concise = f.bodyMark;
        f.bodyMark = -1;
        // (a `?` before it, `c ? x => y : z`, isn't the body's: its `:` ends the body)
        f.ternary = 0;
      }
      f.memberStart = false;
      if (f.decl === 1) f.decl = 0;
    } else if (u.kind === TOKEN && u.type === "parameter") {
      // JavaScript's parameter lists Prism takes whole (`(a, { b } = {})`, `x =>`)
      if (f.role === Role.Other && isPunct(prev, "(") && f.close === i + 1) {
        // (a function's, after a name the refiner doesn't know for one: `function F(x)`; not
        // a call's `x =>` argument, `f(x => x, y)`, whose token is the arrow's parameter only)
        f.role = Role.Params;
        f.fn = ++fns;
      }
      if (f.role === Role.Params || isText(next, "=>")) {
        const names: string[] = [];
        paramNames(tokenOf(u, host), names);
        for (const name of names)
          if (f.role === Role.Params) bindParam(f, name);
          else arrowParam(f, name);
      }
      f.memberStart = false;
    } else if (f.decl === 1 && u.kind === TOKEN && u.type === "function-variable") {
      // `const f = x => …` (Prism's `function-variable`): a function's name
      f.declText = tokenName(tokenOf(u, host));
      f.decl = 2;
      if (f.declText !== "" && (scope.size > 0 || funcs.size > 0))
        shadow(f.declText, f.fn, f.declVar);
    } else {
      if (scope.size > 0 && u.kind === TOKEN && u.text === "") handOver(tokenOf(u, host));
      // (a generator method's `*` keeps its member's start)
      if (t !== "*" || !memberStart) f.memberStart = false;
      if (f.decl === 1) f.decl = 0;
    }
    prev2 = prev;
    prev = u;
  }
}
