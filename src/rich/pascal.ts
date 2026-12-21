// Rich tokens for Pascal (and Object Pascal): what Prism's Pascal grammar leaves as plain text (it
// has keywords, operators and literals, and colours no names).
//
//   WriteLn(x), Obj.Free(x), Randomize;   WriteLn, Free, Randomize: function (a call; a statement
//                                         that is a name alone calls it)
//   obj.Field                             Field: property-access (as JavaScript's `.x`)
//   procedure TFoo.Bar(var A, B: Integer) TFoo: class-name;  Bar: function;  A, B: parameter
//   function F: Real;  x: array of TFoo   Real, TFoo: class-name (types)
//   type TFoo = class(TBase) … end        TFoo, TBase: class-name
//     FName: string;  property Name …     FName, Name: property (fields, properties)
//   on E: Exception do                    Exception: class-name
//   Result := A + B                       A, B: parameter (a parameter's use: see "Parameter uses")
//
// Prism's keywords are case-insensitive, its word operators (`and`, `div`, …) aren't: `AND` is
// plain text, and stays so. Uses clauses, enumerations' values, variables, constants, labels and
// a property's accessors stay plain.
//
// One pass over the units with a stack of brackets (parameters, calls, enumerations, …), a stack
// of blocks closed by `end` (code: `begin`, `case`, `try`, `asm`; fields: `record`, `class`,
// `object`, `interface`) and a stack of routines. Every lookahead is the next unit or a bracket's
// partner: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    directive: TokenKind.Space,
  },
};

const enum Role {
  Root,
  /** a routine's parameters: `procedure P(…)`, a property's index `[…]` */
  Params,
  /** a call's arguments, a parenthesized expression, an index */
  Other,
  /** an enumeration `(Red, Green)`, a set or an array's bounds in a type: plain */
  Plain,
  /** a variant record's part `0: (a: Integer)`: fields */
  Fields,
  /** a record constant `(X: 1; Y: 2)`: fields and values */
  Values,
  /** a class's parents `class(TBase, IFoo)`: types */
  Parents,
}

interface Frame {
  role: Role;
  close: number;
  /** In a type: names are types. */
  typing: boolean;
  /** Params and Fields: 0 at a name, 1 after it, 2 in its type, 3 in its default. */
  state: number;
  /** Params: the routine's parameters are bound (it has a body). */
  bind: boolean;
  /** The names before a `:` (`A, B: Integer`), coloured at it. */
  pending: Unit[] | undefined;
}

function frame(role: Role, close: number, typing = false, bind = false): Frame {
  return { role, close, typing, state: 0, bind, pending: undefined };
}

const enum Kind {
  /** statements: `begin`, `case`, `try`, `asm`, `initialization` */
  Code,
  /** fields and methods: `record`, `class`, `object`, `interface` */
  Fields,
  /** an anonymous routine's header and declarations, in code (up to its `begin`) */
  Decl,
}

interface Block {
  kind: Kind;
  /** The routine whose body it is (its `end` ends the routine's scope). */
  routine: Routine | undefined;
  /** Fields: after a variant part's `of` (`case Tag: T of`): labels, then `(…)` of fields. */
  variant: boolean;
  /** The section around it, again after its `end`. */
  section: Section;
}

interface Routine {
  /** Where its bindings start. */
  mark: number;
  /** Its parameters are bound (it may have a body: not a method's or forward declaration). */
  bind: boolean;
  /** Its body has started. */
  started: boolean;
}

const enum Section {
  None,
  /** `var`, `threadvar`, `const`, `resourcestring`: names, `: type`, `= value` */
  Var,
  /** `type`: `Name = type` */
  Type,
  /** `uses`, `label`, `exports`: plain */
  Plain,
}

// ---- Parameter uses
//
// A name that is a visible parameter gets `parameter`, as its declaration does: from its routine's
// header to the end of its body (its declarations and the routines nested there see it), unless a
// nested routine's parameter or local declaration of the same name hides it. A routine without a
// body (a method's declaration in a class, one in a unit's `interface`, `forward`, `external`)
// binds nothing. Pascal is case-insensitive: names are compared in lower case. In a `with`
// statement a name may be a field of the record it opens: no parameter's use is coloured there.

/** The names in scope, in lower case (reused: one classify at a time). */
const scope = new Scope();

/** Keywords' texts in lower case (Prism's keywords are case-insensitive). */
const LOWER = new Map<string, string>();
function lower(s: string): string {
  let l = LOWER.get(s);
  if (l === undefined) {
    l = s.toLowerCase();
    if (LOWER.size < 4096) LOWER.set(s, l);
  }
  return l;
}

/** A keyword's text in lower case ("" for anything else). */
function kw(u: Unit | undefined): string {
  return u !== undefined && u.kind === TOKEN && u.type === "keyword" ? lower(u.text) : "";
}

const isPunct = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "punctuation" && u.text === text;
const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/** Words Prism leaves plain that are no names: its word operators in upper case, directives. */
const WORDS = new Set([
  "and",
  "as",
  "div",
  "in",
  "is",
  "mod",
  "not",
  "or",
  "shl",
  "shr",
  "xor",
  "sealed",
  "final",
  "reference",
  "winapi",
  "delayed",
  "readonly",
  "writeonly",
  "dispid",
  "automated",
  "unsafe",
  "constref",
  "contains",
  "requires",
  "package",
  "at",
  "align",
]);

/** A name that is no word Prism missed (`AND`, `sealed`): lower case only if it may be one. */
function isWordName(u: Unit, host: TokenStream): boolean {
  const len = u.end - u.offset;
  if (len < 2 || len > 9) return false;
  return WORDS.has(identifier(u, host).toLowerCase());
}

const ROUTINES = new Set(["procedure", "function", "constructor", "destructor", "operator"]);

/** Keywords that start a statement after them. */
const STATEMENT = new Set([
  "begin",
  "then",
  "else",
  "do",
  "repeat",
  "try",
  "finally",
  "except",
  "otherwise",
  "initialization",
  "finalization",
]);

/** Keywords that end a statement before them. */
const STATEMENT_END = new Set(["end", "else", "until", "except", "finally"]);

/** A property's specifiers (after them: an accessor's name, plain). */
const SPECIFIERS = new Set([
  "read",
  "write",
  "stored",
  "default",
  "index",
  "implements",
  "nodefault",
  "message",
  "name",
  "absolute",
]);

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const root = frame(Role.Root, -1);
  const stack: Frame[] = [root];
  const blocks: Block[] = [];
  const routines: Routine[] = [];
  scope.clear();

  let prev: Unit | undefined;
  let section = Section.None;
  /** At a declaration's start (a section's item, a field). */
  let item = false;
  /** A routine's header: 0 none, 1 at its name, 2 after it (parameters, result), its routine. */
  let header = 0;
  let headerRoutine: Routine | undefined;
  /** After a record's `case` (`case Tag: T of`): its `of` starts the variant part. */
  let variantCase = false;
  /** In a routine's name's `<…>`. */
  let generic = false;
  /** A unit's `interface` part: routines there have no body. */
  let interfacePart = false;
  /** `with` statements open: the blocks open at each (no parameter's use in them). */
  const withs: number[] = [];
  /** Between `with` and its `do`. */
  let withing = false;
  /** After `property`: its name, then its type and specifiers. */
  let property = 0;
  /** After a specifier (`read`): plain to the `;`. */
  let specifier = false;
  /** After `on` in an `except`: its variable or type (1), after its variable (2). */
  let handler = 0;
  /** After `program`, `unit`, `library`, `uses`, `label`, `goto`: plain to the `;`. */
  let plainLine = false;
  /** In code: an inline variable (`var x := 1`, `for var i`): its names hide parameters. */
  let inlineVar = false;

  const inCode = (): boolean => blocks.length > 0 && blocks[blocks.length - 1]!.kind === Kind.Code;
  const inFields = (): boolean =>
    blocks.length > 0 && blocks[blocks.length - 1]!.kind === Kind.Fields;
  const inDecl = (): boolean => blocks.length > 0 && blocks[blocks.length - 1]!.kind === Kind.Decl;
  /** A visible parameter of this lower-case name, now hidden. */
  const hide = (u: Unit): void => {
    if (scope.size === 0) return;
    const name = identifier(u, host).toLowerCase();
    if (scope.get(name) !== undefined) scope.bind(name, false, 0);
  };
  const endRoutine = (r: Routine): void => {
    const k = routines.lastIndexOf(r);
    if (k < 0) return;
    scope.unwind(routines[k]!.mark);
    routines.length = k;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    let f = stack[stack.length - 1]!;
    const next = units[i + 1];

    if (u.kind === ID) {
      let cls: string | undefined;
      const dotted = isPunct(prev, ".") && !isPunct(units[i - 2], ".");
      if (plainLine || specifier || isWordName(u, host)) {
        // plain
      } else if (header === 1) {
        // a routine's name: `TFoo.Bar`, `TFoo<T>.Bar`
        cls =
          generic || isPunct(next, ".") || (isOp(next, "<") && !genericName(i + 1))
            ? "class-name"
            : "function";
        if (cls === "function") header = 2;
      } else if (f.role === Role.Plain) {
        // an enumeration's value, an array's bound
      } else if (f.role === Role.Params && f.state === 0) {
        if (
          isPunct(next, ",") ||
          isPunct(next, ":") ||
          isPunct(next, ";") ||
          isPunct(next, ")") ||
          isPunct(next, "]") ||
          isOp(next, "=")
        ) {
          cls = "parameter";
          f.state = 1;
          if (f.bind) scope.bind(identifier(u, host).toLowerCase(), true, 0);
        }
      } else if (f.typing || f.role === Role.Parents) {
        cls = "class-name";
      } else if ((f.role === Role.Fields || f.role === Role.Values) && f.state === 0) {
        if (isPunct(next, ":")) cls = "property";
        else if (isPunct(next, ",")) (f.pending ??= []).push(u);
        f.state = isPunct(next, ",") ? 0 : 1;
      } else if (property === 1) {
        cls = "property";
        property = 2;
      } else if (handler === 1) {
        // `on E: Exception do`, `on Exception do`
        if (kw(next) === "do") {
          cls = "class-name";
          handler = 0;
        } else if (!isPunct(next, ":")) {
          handler = 0;
        } else {
          hide(u);
          handler = 2;
        }
      } else if (f === root && item && section === Section.Type && !inCode()) {
        // a type's name
        cls = "class-name";
        item = false;
      } else if (f === root && item && inFields()) {
        // a field's name (`A, B: T`): coloured at the `:`
        const b = blocks[blocks.length - 1]!;
        if (!b.variant) {
          if (isPunct(next, ":")) cls = "property";
          else if (isPunct(next, ",")) (f.pending ??= []).push(u);
        }
        if (!isPunct(next, ",")) item = false;
      } else if (f === root && item && section === Section.Var && !inCode()) {
        // a variable's, a constant's name: plain (a nested routine's hides a parameter)
        hide(u);
        if (!isPunct(next, ",")) item = false;
      } else if (inlineVar) {
        hide(u);
      } else if (dotted) {
        cls = "property-access";
      } else if (
        isPunct(next, "(") ||
        kw(prev) === "inherited" ||
        // a statement that is a name alone: a call
        (inCode() && f === root && startsStatement(prev) && endsStatement(next))
      ) {
        cls = "function";
      } else if (scope.size > 0 && withs.length === 0) {
        const b = scope.get(identifier(u, host).toLowerCase());
        if (b !== undefined && b.param) cls = "parameter";
      }
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      prev = u;
      continue;
    }

    if (u.kind !== TOKEN) {
      prev = u;
      continue;
    }
    const t = u.text;
    const k = kw(u);

    if (u.type === "punctuation") {
      if (t === "(" || t === "[") {
        const close = partner[i]!;
        if (close >= 0) {
          let fr: Frame;
          if (header === 2 && t === "(" && f === root) {
            fr = frame(Role.Params, close, false, headerRoutine?.bind === true);
          } else if (property === 2 && t === "[") {
            fr = frame(Role.Params, close);
          } else if (f.typing) {
            // `class(TBase)`: types; `= (Red, Green)`, `[0..9]`: plain
            const k2 = kw(prev);
            fr =
              t === "(" && (k2 === "class" || k2 === "interface" || k2 === "object")
                ? frame(Role.Parents, close)
                : frame(Role.Plain, close);
          } else if (f === root && section === Section.Type && !inCode() && isOp(prev, "=")) {
            fr = frame(Role.Plain, close);
          } else if (
            t === "(" &&
            (f.role === Role.Fields ||
              (f === root && inFields() && blocks[blocks.length - 1]!.variant))
          ) {
            fr = frame(Role.Fields, close);
          } else if (
            t === "(" &&
            (f.role === Role.Values ||
              (f === root && section === Section.Var && isOp(prev, "=") && !inCode()))
          ) {
            fr = frame(Role.Values, close);
          } else if (f.role === Role.Plain) {
            fr = frame(Role.Plain, close);
          } else fr = frame(Role.Other, close);
          stack.push(fr);
        }
      } else if (t === ")" || t === "]") {
        if (partner[i]! >= 0 && stack.length > 1) {
          const popped = stack.pop()!;
          f = stack[stack.length - 1]!;
          // after a class's parents: its fields
          if (popped.role === Role.Parents && f === root && inFields()) root.typing = false;
        }
      } else if (t === ":") {
        if (f.role === Role.Params || f.role === Role.Fields || f.role === Role.Values) {
          if (f.state <= 1) {
            f.state = 2;
            f.typing = f.role !== Role.Values;
            colourPending(f, "property");
          }
        } else if (f === root && !inCode()) {
          if (inFields() && blocks[blocks.length - 1]!.variant) {
            // a variant's label
          } else if (header === 2 || property === 2 || section === Section.Var || inFields()) {
            root.typing = true;
            colourPending(root, "property");
            item = false;
          }
        } else if (f === root && (handler === 2 || inlineVar)) {
          root.typing = true;
          handler = 0;
          inlineVar = false;
        }
      } else if (t === ";") {
        if (f.role === Role.Params || f.role === Role.Fields || f.role === Role.Values) {
          f.state = 0;
          f.typing = false;
          f.pending = undefined;
        } else if (f === root) {
          root.typing = false;
          root.pending = undefined;
          property = 0;
          specifier = false;
          plainLine = false;
          inlineVar = false;
          handler = 0;
          if (header === 2) {
            header = 0;
            // a routine without a body: its parameters go
            if (headerRoutine !== undefined && !headerRoutine.bind) endRoutine(headerRoutine);
          }
          if (!inCode()) item = true;
          // a `with`'s statement ends
          while (withs.length > 0 && withs[withs.length - 1]! >= blocks.length) withs.pop();
        }
      } else if (t === ",") {
        if ((f.role === Role.Fields || f.role === Role.Values) && f.state !== 2) f.state = 0;
        else if (f.role === Role.Params && f.state === 1) f.state = 0;
      }
    } else if (u.type === "operator") {
      if (t === "=") {
        if (f.role === Role.Params) {
          f.state = 3;
          f.typing = false;
        } else if (f === root && !inCode()) {
          if (section === Section.Type && !root.typing && !inFields()) {
            root.typing = true;
            item = false;
          } else {
            // a typed constant's value
            root.typing = false;
            item = false;
          }
        }
      } else if (t === ":=") {
        if (f === root) {
          root.typing = false;
          inlineVar = false;
        }
      } else if (t === "<" && header === 1) {
        // `TFoo<T>.Bar`
        generic = true;
      } else if (t === ">" && generic) {
        generic = false;
        if (!isPunct(next, ".")) header = 2;
      } else if (header === 1 && !generic) {
        // `operator +(a, b: T)`
        header = 2;
      }
    } else if (k !== "") {
      // `property Name`, `property Index`, `function Read(` (a name Prism has as a keyword)
      if (property === 1 && k !== "property") {
        property = 2;
        prev = u;
        continue;
      }
      if (header === 1 && !ROUTINES.has(k)) {
        header = 2;
        prev = u;
        continue;
      }
      if (ROUTINES.has(k)) {
        if (f.typing || (f === root && root.typing)) {
          // a procedural type: `procedure(x: Integer) of object`
          header = 2;
          headerRoutine = undefined;
          f.typing = false;
        } else {
          const r: Routine = {
            mark: scope.mark,
            bind: !inFields() && !interfacePart,
            started: false,
          };
          routines.push(r);
          headerRoutine = r;
          // an anonymous routine in code: its declarations, then its `begin`
          if (inCode())
            blocks.push({ kind: Kind.Decl, routine: undefined, variant: false, section });
          header = isPunct(next, "(") ? 2 : 1;
          section = Section.None;
          item = false;
        }
      } else if (k === "begin" || k === "asm" || k === "try" || k === "initialization") {
        // a routine's body starts at its `begin`
        let routine: Routine | undefined;
        if (
          (k === "begin" || k === "asm") &&
          blocks.length > 0 &&
          blocks[blocks.length - 1]!.kind === Kind.Decl
        )
          blocks.pop();
        if ((k === "begin" || k === "asm") && !inCode() && routines.length > 0) {
          const r = routines[routines.length - 1]!;
          if (r.bind && !r.started) {
            routine = r;
            r.started = true;
          }
        }
        blocks.push({ kind: Kind.Code, routine, variant: false, section });
        section = Section.None;
        header = 0;
        root.typing = false;
      } else if (k === "case") {
        if (inCode()) blocks.push({ kind: Kind.Code, routine: undefined, variant: false, section });
        else if (inFields() && f === root) {
          item = true;
          variantCase = true;
        }
      } else if (k === "of") {
        if (inFields() && f === root && variantCase) {
          variantCase = false;
          // a variant part: its labels, then `(…)` of fields
          blocks[blocks.length - 1]!.variant = true;
          root.typing = false;
        }
      } else if (k === "end") {
        if (blocks.length > 0) {
          const b = blocks.pop()!;
          if (b.routine !== undefined) endRoutine(b.routine);
          if (b.kind === Kind.Fields) section = b.section;
        }
        while (withs.length > 0 && withs[withs.length - 1]! > blocks.length) withs.pop();
        root.typing = false;
        item = !inCode();
        property = 0;
      } else if (k === "record" || k === "class" || k === "object" || k === "interface") {
        if (f.typing && f === root) {
          // a type's body (not `class of T`, `class;`, `class(TBase);`)
          const after = isPunct(next, "(") && partner[i + 1]! > i ? partner[i + 1]! + 1 : i + 1;
          const nx = units[after];
          if (!isPunct(nx, ";") && kw(nx) !== "of" && !(k === "class" && ROUTINES.has(kw(nx)))) {
            blocks.push({ kind: Kind.Fields, routine: undefined, variant: false, section });
            item = true;
            section = Section.None;
            if (after === i + 1) root.typing = false;
          }
        } else if (k === "interface" && !inCode()) {
          interfacePart = true;
        }
      } else if (k === "implementation") {
        interfacePart = false;
        section = Section.None;
      } else if (k === "var" || k === "threadvar" || k === "const" || k === "resourcestring") {
        if (inCode()) {
          if (f === root) {
            inlineVar = k === "var" || k === "const";
            root.typing = false;
          }
        } else if (f === root && (header === 0 || inDecl())) {
          header = 0;
          root.typing = false;
          section = Section.Var;
          item = true;
        }
      } else if (k === "type") {
        if (!inCode() && f === root && header === 0 && !root.typing) {
          section = inFields() ? Section.None : Section.Type;
          item = !inFields();
        }
      } else if (k === "uses" || k === "label" || k === "exports" || k === "program") {
        plainLine = true;
      } else if (k === "unit" || k === "library" || k === "goto") {
        plainLine = true;
      } else if (k === "property") {
        property = 1;
      } else if (k === "absolute" && f === root && property === 0) {
        // `p: PByte absolute x`: a variable's address
        root.typing = false;
      } else if (SPECIFIERS.has(k) && property === 2) {
        specifier = true;
        root.typing = false;
      } else if (k === "with") {
        withing = true;
      } else if (k === "on" && inCode() && (kw(prev) === "except" || isPunct(prev, ";"))) {
        handler = 1;
      } else if (k === "do" && f === root) {
        root.typing = false;
        handler = 0;
        // a `with`'s statement: its names may be fields
        if (withing) withs.push(blocks.length);
        withing = false;
      } else if (k === "forward" || k === "external") {
        // no body
        const r = routines[routines.length - 1];
        if (r !== undefined && !r.started && !inCode() && !inFields()) endRoutine(r);
      } else if (
        k === "private" ||
        k === "public" ||
        k === "protected" ||
        k === "published" ||
        k === "strict"
      ) {
        if (inFields()) item = true;
      } else if (k === "else" || k === "until" || k === "except" || k === "finally") {
        while (withs.length > 0 && withs[withs.length - 1]! >= blocks.length) withs.pop();
      }
    }
    prev = u;
  }

  /** `Name<T, U>` before a `(`, `;` or `:` (a generic routine's name), not `TFoo<T>.Bar`. */
  function genericName(lt: number): boolean {
    for (let k = lt + 1; k < lt + 16 && k < n; k++) {
      const x = units[k]!;
      if (isOp(x, ">")) return !isPunct(units[k + 1], ".");
      if (x.kind !== ID && !isPunct(x, ",") && !isPunct(x, ":") && !isPunct(x, ";")) return false;
    }
    return false;
  }

  function colourPending(f: Frame, cls: string): void {
    if (f.pending === undefined) return;
    for (const p of f.pending) if (!glued(p, host)) p.cls = cls;
    f.pending = undefined;
  }

  /** The unit before a name starts a statement: `begin`, `;`, `then`, `do`, … */
  function startsStatement(p: Unit | undefined): boolean {
    if (p === undefined || p.kind !== TOKEN) return false;
    if (p.type === "punctuation") return p.text === ";" || p.text === ":";
    return STATEMENT.has(kw(p));
  }

  /** The unit after a name ends a statement: `;`, `end`, `else`, `until`. */
  function endsStatement(x: Unit | undefined): boolean {
    if (x === undefined) return true;
    if (x.kind !== TOKEN) return false;
    if (x.type === "punctuation") return x.text === ";";
    return STATEMENT_END.has(kw(x));
  }
}

export const pascal = refiner(LEXICON, classify);
