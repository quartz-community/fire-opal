// Rich tokens for OCaml: what Prism's OCaml grammar leaves as plain text. Prism colours keywords,
// literals, operators, labels (`~x`), type variables (`'a`) and polymorphic variants; every other
// name is plain:
//
//   List.map, Some x, Not_found        List, Some, Not_found: class-name (modules, constructors,
//                                      exceptions: OCaml's capitalised names are nothing else)
//   let rec f x (y : int) ?(z = 1) =   f: function;  x, y, z: parameter;  int: class-name
//   fun x (a, b) -> …                  x, a, b: parameter
//   type t = { a : int; mutable b : t list }   t, int, list: class-name;  a, b: property
//   val f : int -> int                 f: function (a function's type);  int: class-name
//   r.a, { a = 1 }, { r with a }       a: property-access;  a: property
//   f x, List.iter g l, o#m            f, iter, m: function (an application's function)
//   x + 1                              x: parameter (a parameter's use)
//
// An application's function is the first of the names in a row on one line in an expression
// (`f g x`: `g` is an argument); a name alone (`g`, `x |> g`) stays plain. Names that a pattern
// binds (`let x =`, `| Some x ->`), punned fields (`{ x }`: a field and a variable at once),
// values qualified by a module (`List.length`) and anything in attributes (`[@@deriving show]`)
// and extensions stay plain.
//
// One pass over the units with a stack of frames (brackets, `begin`/`struct`/`sig`/`object` …
// `end`, `do` … `done`) and a stack of constructs in them (`let`, `fun`, `match`, `if`) that
// knows where each one's names start and end. Every lookahead is a bracket's partner or the
// next units: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  identifier,
  isKeyword,
  isPunct,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

const LEXICON: Lexicon = {
  // (a name goes on over `'`: `x'` is a name of its own)
  ascii: (() => {
    const t = asciiIdentifiers();
    t[0x27] = 2;
    return t;
  })(),
  hash: false,
  tokens: { comment: TokenKind.Space },
};

// ---- helpers

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/** A capitalised name (a module, a constructor, an exception). */
function capitalised(u: Unit, host: TokenStream): boolean {
  const c = (host[u.at] as string).charCodeAt(u.offset);
  if (c < 0x80) return c >= 0x41 && c <= 0x5a;
  const s = String.fromCharCode(c);
  return s !== s.toLowerCase();
}

/** The unit ends an atom of an expression: a name or an application's argument after it. */
function endsAtom(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  switch (u.type) {
    case "number":
    case "string":
    case "char":
    case "boolean":
    case "variant":
    case "label":
    case "type-variable":
    case "directive":
      return true;
    case "punctuation":
      return u.text === ")" || u.text === "]" || u.text === "}";
    case "operator-like-punctuation":
      return u.text === "|]" || u.text === ">}";
    case "keyword":
      return u.text === "end" || u.text === "done" || NAME_KEYWORDS.has(u.text);
  }
  return false;
}

/** Prism's keywords that OCaml's names may be (`value`, `where`: Camlp4's revised syntax). */
const NAME_KEYWORDS = new Set(["value", "where"]);

/** The unit starts an argument of an application (`f x`, `f (…)`, `f "s"`, `f ~x`, `f !r`). */
function startsArgument(u: Unit | undefined, next: Unit | undefined): boolean {
  if (u === undefined || u.nl) return false;
  if (u.kind === ID) return true;
  // (a number Prism leaves plain: `1n`, `0x1L`)
  if (u.kind === OTHER) return u.text >= "0" && u.text <= "9";
  switch (u.type) {
    case "number":
    case "string":
    case "char":
    case "boolean":
    case "variant":
    case "label":
      return true;
    case "punctuation":
      if (u.text === "(" || u.text === "{") return true;
      // (not an attribute: `x [@attr]`)
      return u.text === "[" && !attribute(next);
    case "operator-like-punctuation":
      return u.text === "[|";
    case "keyword":
      return NAME_KEYWORDS.has(u.text);
    case "operator":
      // `!r`, `?x`
      return (
        (u.text === "!" || u.text === "?") &&
        next !== undefined &&
        (next.kind === ID || (u.text === "!" && isPunct(next, "(")))
      );
  }
  return false;
}

/** After a `[`: an attribute or an extension (`[@inline]`, `[@@deriving …]`, `[%expr …]`). */
const attribute = (u: Unit | undefined): boolean =>
  u !== undefined &&
  u.kind === TOKEN &&
  u.type === "operator" &&
  (u.text.charCodeAt(0) === 0x40 || u.text.charCodeAt(0) === 0x25);

/** Keywords a type goes on over (`'a as 'b`, `A of int`, `type a.`, `(module S)`). */
const TYPE_KEYWORDS = new Set([
  "of",
  "as",
  "and",
  "private",
  "nonrec",
  "type",
  "module",
  "constraint",
]);

/** Operators a type has (`->`, `*`, objects' `<` `>` `..`, `?x:` labels, `:>`). */
const TYPE_OPERATORS = new Set(["->", "*", "<", ">", "..", "?", ":>"]);
/** And those a type definition has besides (`=`, `|`, variance, `+=`, `:=`). */
const DEFINITION_OPERATORS = new Set(["=", "|", "+", "-", "+=", ":=", "!", "and"]);

/** Keywords that start an item (a structure's, a signature's, an object's). */
const ITEMS = new Set([
  "let",
  "type",
  "module",
  "open",
  "include",
  "external",
  "val",
  "class",
  "exception",
  "method",
  "initializer",
  "inherit",
]);

/** Keywords after which an expression starts (a `let` there is an expression's). */
const EXPRESSION_KEYWORDS = new Set([
  "in",
  "then",
  "else",
  "begin",
  "do",
  "when",
  "if",
  "match",
  "try",
  "while",
  "lazy",
  "assert",
  "to",
  "downto",
  "with",
  "function",
]);

// ---- the frames and constructs

const enum Type {
  None,
  /** After a `:` (`(x : t)`, `val x : t`): ends at `=`, `;`, `,`, `|`, an expression. */
  Annotation,
  /** `type t = …`: a definition (variants, `=`, `|`). */
  Definition,
  /** A bracket in a type: types to its end. */
  Inner,
}

const enum Group {
  /** An expression. */
  None,
  /** A function's parameters (a pattern): its names are parameters. */
  Params,
  /** A pattern whose names bind (`let (a, b) =`, a match case): plain. */
  Pattern,
  /** Nothing (`object (self)`). */
  Ignore,
}

interface Frame {
  /** The unit that closes it: a bracket's partner, or -1 for a keyword's block. */
  close: number;
  /** A keyword's block: `end` or `done` (`""` for a bracket). */
  closer: string;
  /** `{`. */
  brace: boolean;
  /** How many constructs were open when it opened (its own are the ones after). */
  base: number;
  /** Where its bindings start. */
  mark: number;
  type: Type;
  /** The annotation ends at `->` (`fun x : t -> …`). */
  arrowEnds: boolean;
  /** A record type's or a record's `{`: at the start of a field. */
  fieldStart: boolean;
  /** A record type's `{`: its fields are declarations. */
  fields: boolean;
  /** A pattern's bracket: what its names are, and the construct they belong to. */
  group: Group;
  owner: Construct | undefined;
  /** A pattern's `(`: after a `=` (`?(x = 1)`: a default, an expression). */
  defaulted: boolean;
}

const enum Kind {
  Let,
  Fun,
  Method,
  Class,
  Match,
  If,
}

const enum State {
  /** Let, Fun, Method, Class: the header; Match: the matched expression; If: the condition. */
  Head,
  /** Let: after `=` (a function's parameters bound); If: `then`. */
  Value,
  /** Let: after `in`; If: `else`. */
  Body,
  /** Match: a case's pattern. */
  Pattern,
  /** Match: a case's guard (`when`). */
  Guard,
  /** Match: a case's expression. */
  Case,
}

interface Construct {
  kind: Kind;
  state: State;
  /** Where its bindings start (a Match: the current case's). */
  mark: number;
  /** Let's header: 0 before its first atom, 1 after its name, 2 in the parameters, 3 a pattern. */
  atoms: number;
  /** The function's name (a unit index) or -1. */
  name: number;
  /** The parameters' names (bound at the `=` or `->`). */
  params: string[];
  /** The names its pattern binds (a `let`'s after `in`, a case's at its `->`): those that hide. */
  names: string[];
  rec: boolean;
  /** `let open M in`, `let module M = … in`: no names of its own. */
  opaque: boolean;
}

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

/** How far back `innermost` searches the constructs of a frame. */
const SEARCH = 256;

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  scope.clear();
  /** Parameters' uses given up (see `innermost`). */
  let lost = false;
  const frames: Frame[] = [];
  const constructs: Construct[] = [];
  const open = (close: number, closer: string, brace: boolean): Frame => {
    const f: Frame = {
      close,
      closer,
      brace,
      base: constructs.length,
      mark: scope.mark,
      type: Type.None,
      arrowEnds: false,
      fieldStart: false,
      fields: false,
      group: Group.None,
      owner: undefined,
      defaulted: false,
    };
    frames.push(f);
    return f;
  };
  let frame = open(-1, "", false);
  /** Ends the constructs from `k` on (in the current frame). */
  const end = (k: number): void => {
    if (constructs.length <= k) return;
    scope.unwind(constructs[k]!.mark);
    constructs.length = k;
  };
  /** Closes the frames from `k` on. */
  const closeFrames = (k: number): void => {
    if (k < 1 || k >= frames.length) return;
    const f = frames[k]!;
    constructs.length = f.base;
    scope.unwind(f.mark);
    frames.length = k;
    frame = frames[k - 1]!;
  };
  /**
   * The innermost construct of the current frame of a kind (in a state, or any), or -1. A search
   * past SEARCH constructs gives up the parameters' uses for the rest of the code (`lost`): only
   * text no one writes nests so many, and searching it again for each unit would be quadratic.
   */
  const innermost = (kind: Kind, state?: State, also?: State): number => {
    if (lost) return -1;
    const stop = Math.max(frame.base, constructs.length - SEARCH);
    for (let k = constructs.length - 1; k >= stop; k--) {
      const c = constructs[k]!;
      if (c.kind === kind && (state === undefined || c.state === state || c.state === also))
        return k;
    }
    if (stop > frame.base) {
      lost = true;
      scope.clear();
    }
    return -1;
  };
  const top = (): Construct | undefined =>
    constructs.length > frame.base ? constructs[constructs.length - 1] : undefined;
  const construct = (kind: Kind, state: State): Construct => {
    const c: Construct = {
      kind,
      state,
      mark: scope.mark,
      atoms: 0,
      name: -1,
      params: [],
      names: [],
      rec: false,
      opaque: false,
    };
    constructs.push(c);
    return c;
  };
  /** Binds names that hide a visible parameter (not parameters). */
  const hide = (names: string[]): void => {
    if (scope.size === 0 || lost) return;
    for (const name of names) if (scope.get(name) !== undefined) scope.bind(name, false, 0);
  };
  /** The header the current unit is in (its names are parameters or a pattern's), if any. */
  const header = (): Construct | undefined => {
    const c = top();
    if (c === undefined) return undefined;
    if (c.kind === Kind.Match) return c.state === State.Pattern ? c : undefined;
    if (c.kind === Kind.If || c.state !== State.Head || c.opaque) return undefined;
    return c;
  };
  /** A `val`'s or `external`'s name: `function` when its type is a function's (`->`). */
  let valName = -1;
  let valFrame = -1;
  /** A `for`'s variable (bound at its `do`). */
  let loopName: string | undefined;
  let looping = false;
  /** After `new` / `inherit` / `class`: a class's name. */
  let className = false;
  /** The path the name after a `.` is in: a value's (a field) or a module's. */
  let pathHead = false;

  const exitType = (): void => {
    frame.type = Type.None;
    frame.arrowEnds = false;
    if (valFrame === frames.length - 1) valName = -1;
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const prev = units[i - 1];
    const next = units[i + 1];
    const fieldStart = frame.fieldStart;
    frame.fieldStart = false;

    // ---- a type: what it goes on over
    if (frame.type !== Type.None && u.kind !== ID) {
      const t = u.text;
      let stays = false;
      if (u.kind === TOKEN) {
        switch (u.type) {
          case "punctuation":
            stays =
              t === "(" ||
              t === "[" ||
              t === "{" ||
              t === ")" ||
              t === "]" ||
              t === "}" ||
              t === "." ||
              t === "#" ||
              t === ":" ||
              t === "_" ||
              (t === "," && frame.type === Type.Inner);
            break;
          case "operator":
            stays = TYPE_OPERATORS.has(t) && !(t === "->" && frame.arrowEnds);
            if (!stays && frame.type !== Type.Annotation) stays = DEFINITION_OPERATORS.has(t);
            if (frame.type === Type.Inner && (t === "=" || t === "+" || t === "-" || t === "!"))
              stays = false;
            break;
          case "operator-like-punctuation":
            stays = t === "[<" || t === "[>";
            break;
          case "keyword":
            // (`(type a)`, `: type a.`, `(module S)`; elsewhere `type` and `module` start items)
            stays =
              TYPE_KEYWORDS.has(t) &&
              (t === "type" || t === "module" ? isPunct(prev, "(") || isPunct(prev, ":") : true);
            break;
          case "type-variable":
          case "variant":
          case "label":
            stays = true;
            break;
        }
      }
      if (!stays) exitType();
      else if (
        u.kind === TOKEN &&
        u.type === "operator" &&
        t === "->" &&
        valFrame === frames.length - 1 &&
        valName >= 0
      ) {
        units[valName]!.cls = "function";
        valName = -1;
      }
    }

    if (u.kind === ID) {
      name: {
        if (glued(u, host)) break name;
        const cap = capitalised(u, host);
        const afterDot = isPunct(prev, ".");
        // the path the name is in (`a.b`, `M.x`): its head is a value (a field after it) or not
        let fieldOfValue = false;
        if (afterDot) {
          const seg = units[i - 2];
          fieldOfValue = seg === undefined || seg.kind !== ID || seg.flag;
          u.flag = fieldOfValue || !cap;
        } else {
          u.flag = !cap;
          // (`f !r x`, `f ?x`: an argument; `!f x` applies `!f`)
          pathHead = !endsAtom(prev) && !labelled(units, i) && !isOp(prev, "!") && !isOp(prev, "?");
        }
        // `let%ext`, `match%lwt`: the extension's name
        if (isOp(prev, "%") && isKeyword(units[i - 2])) break name;

        if (className) {
          className = false;
          u.cls = "class-name";
          break name;
        }
        if (frame.type !== Type.None) {
          // a type's name (`int`, `M.t`, `t list`); `x:int -> …` and `< m : int >`: labels
          if (cap || !isPunct(next, ":")) u.cls = "class-name";
          break name;
        }
        if (frame.fields) {
          // a record type's field (`mutable x : t`)
          if (!cap && isPunct(next, ":")) u.cls = "property";
          else if (cap) u.cls = "class-name";
          if (cap && isPunct(next, ".")) frame.fieldStart = fieldStart;
          break name;
        }
        if (cap) {
          u.cls = "class-name";
          if (fieldStart && isPunct(next, ".")) frame.fieldStart = true;
          break name;
        }
        if (valName === -2) {
          // `val x`, `external x`: its name
          valName = isPunct(next, ":") ? i : -1;
          valFrame = frames.length - 1;
          break name;
        }
        // a record's field (`{ x = 1 }`, `{ r with M.x = 1 }`, a pattern's `{ x = p }`)
        if (fieldStart && frame.brace && isOp(next, "=")) {
          u.cls = "property";
          break name;
        }
        if (afterDot && fieldOfValue) {
          u.cls = "property-access";
          break name;
        }
        if (isPunct(prev, "#") && endsAtom(units[i - 2])) {
          // `o#m`: a method
          u.cls = "function";
          break name;
        }
        if (looping) {
          looping = false;
          loopName = identifier(u, host);
          break name;
        }

        // ---- a pattern's name: a parameter, or a name it binds
        const h = frame.group !== Group.None ? frame.owner : header();
        if (h !== undefined && !afterDot && !(frame.group !== Group.None && frame.defaulted)) {
          if (frame.group === Group.Ignore) break name;
          // `?x:p`: a label (the pattern after it binds)
          if (isPunct(next, ":") && isOp(prev, "?")) break name;
          if (
            frame.group === Group.None &&
            h.atoms < 2 &&
            h.kind !== Kind.Fun &&
            h.kind !== Kind.Match
          ) {
            if (h.atoms === 0) {
              // the header's first name: a `let`'s function or pattern, a method, a class
              if (h.kind === Kind.Let) {
                h.atoms = 1;
                h.name = i;
                h.names.push(identifier(u, host));
              } else {
                h.atoms = 2;
                u.cls = h.kind === Kind.Method ? "function" : "class-name";
              }
              break name;
            }
            // a `let`'s second atom: the first was a function's name
            h.atoms = 2;
            if (h.name >= 0) units[h.name]!.cls = "function";
          }
          const group =
            frame.group !== Group.None
              ? frame.group
              : h.kind === Kind.Match || h.atoms === 3
                ? Group.Pattern
                : Group.Params;
          // a punned field (`{ x }`): a field and a variable at once, plain
          const punned = frame.brace && fieldStart;
          const name = identifier(u, host);
          if (group === Group.Params && !punned) {
            u.cls = "parameter";
            h.params.push(name);
          } else h.names.push(name);
          break name;
        }

        // ---- an expression's name
        if (afterDot) {
          // `List.map f`: a module's function, applied
          if (pathHead && startsArgument(next, units[i + 2])) u.cls = "function";
          break name;
        }
        if (pathHead && startsArgument(next, units[i + 2])) {
          u.cls = "function";
          break name;
        }
        if (scope.size > 0) {
          const b = scope.lookup(u, host);
          if (b !== undefined && b.param) u.cls = "parameter";
        }
      }
      continue;
    }

    // (a `val`'s name, a class's: the next unit)
    if (valName === -2 && !isKeyword(u)) valName = -1;
    if (className && !isKeyword(u)) className = false;
    if (u.kind === OTHER) continue;
    const t = u.text;

    if (u.type === "punctuation") {
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        if (t === "[" && attribute(next)) {
          // an attribute or an extension: nothing in it
          if (close > i) i = close;
          continue;
        }
        const h = header();
        // `let ( + ) a b`, `let ( let* ) x f`: an operator's name
        if (
          t === "(" &&
          close > i &&
          h !== undefined &&
          (h.kind === Kind.Let || h.kind === Kind.Method) &&
          h.atoms === 0 &&
          frame.group === Group.None &&
          next !== undefined &&
          next.kind === TOKEN &&
          !isPunct(next, "(") &&
          !isPunct(next, ")") &&
          next.type !== "punctuation"
        ) {
          h.atoms = 1;
          h.name = -1;
          i = close;
          continue;
        }
        const outer = frame;
        if (close < 0) {
          // an unpaired bracket: no frame (the units go on in this one)
          continue;
        }
        const f = open(close, "", t === "{");
        if (outer.type !== Type.None) {
          if (t === "{") {
            f.fields = true;
            f.fieldStart = true;
          } else f.type = Type.Inner;
        } else if (outer.group !== Group.None && !outer.defaulted) {
          f.group = outer.group;
          f.owner = outer.owner;
          f.fieldStart = t === "{";
        } else if (h !== undefined) {
          // a header's bracket: a pattern (a `let`'s first atom), parameters, a class's `['a]`
          if (h.kind === Kind.Let && h.atoms === 1) {
            h.atoms = 2;
            if (h.name >= 0) units[h.name]!.cls = "function";
          } else if (h.kind === Kind.Let && h.atoms === 0) h.atoms = 3;
          f.group =
            h.kind === Kind.Match || h.atoms === 3
              ? Group.Pattern
              : h.kind === Kind.Class && h.atoms === 0
                ? Group.Ignore
                : Group.Params;
          f.owner = h;
          f.fieldStart = t === "{";
        } else if (isKeyword(prev, "object")) f.group = Group.Ignore;
        else f.fieldStart = t === "{";
        frame = f;
      } else if (t === ")" || t === "]" || t === "}") {
        const o = partner[i]!;
        if (o >= 0 && o < i) {
          for (let k = frames.length - 1; k >= 1; k--)
            if (frames[k]!.close === i) {
              closeFrames(k);
              break;
            }
        }
      } else if (t === "_") {
        // `let _ =`: a pattern; `let f _ =`: a parameter
        const h = header();
        if (h !== undefined && h.kind === Kind.Let && frame.group === Group.None) {
          if (h.atoms === 0) h.atoms = 3;
          else if (h.atoms === 1) {
            h.atoms = 2;
            if (h.name >= 0) units[h.name]!.cls = "function";
          }
        }
      } else if (t === ".") {
        // `{ M.x = 1 }`: the field's path
        if (fieldStart) frame.fieldStart = true;
      } else if (t === ",") {
        const h = header();
        if (h !== undefined && h.kind === Kind.Let && frame.group === Group.None && h.atoms === 1)
          h.atoms = 3;
      } else if (t === "::") {
        const h = header();
        if (h !== undefined && h.kind === Kind.Let && frame.group === Group.None && h.atoms === 1)
          h.atoms = 3;
      } else if (t === ";") {
        if (frame.brace || isBracket(units, frame)) {
          end(frame.base);
          if (frame.brace) frame.fieldStart = true;
        } else {
          // `if c then a; b`: the `if` ends
          let k = constructs.length;
          while (k > frame.base && constructs[k - 1]!.kind === Kind.If) k--;
          end(k);
        }
      } else if (t === ";;") {
        end(frame.base);
      } else if (t === ":") {
        const label =
          (prev !== undefined && prev.kind === TOKEN && prev.type === "label") ||
          (prev !== undefined && prev.kind === ID && isOp(units[i - 2], "?"));
        if (!label && frame.type === Type.None) {
          frame.type = Type.Annotation;
          const h = top();
          frame.arrowEnds = h !== undefined && h.kind === Kind.Fun && h.state === State.Head;
        }
      }
      continue;
    }

    if (u.type === "label") {
      // `~x`: a parameter in a header (`~x:p`: a label, the pattern after it binds)
      const h = frame.group !== Group.None ? frame.owner : header();
      if (h !== undefined && !(frame.group !== Group.None && frame.defaulted)) {
        if (frame.group === Group.None && h.kind === Kind.Let && h.atoms === 1) {
          h.atoms = 2;
          if (h.name >= 0) units[h.name]!.cls = "function";
        }
        const params =
          frame.group !== Group.None
            ? frame.group === Group.Params
            : h.kind !== Kind.Match && h.atoms !== 3 && (h.kind !== Kind.Let || h.atoms === 2);
        if (params && !isPunct(next, ":")) h.params.push(t.slice(1));
      }
      continue;
    }

    if (u.type === "operator" && t !== "and") {
      if (t === "=") {
        const h = top();
        if (frame.group !== Group.None && !frame.brace) frame.defaulted = true;
        else if (
          h !== undefined &&
          h.state === State.Head &&
          frame.group === Group.None &&
          (h.kind === Kind.Let || h.kind === Kind.Method || h.kind === Kind.Class)
        ) {
          h.state = State.Value;
          if (!h.opaque) {
            if (!lost) for (const p of h.params) scope.bind(p, true, 0);
            if (h.rec) hide(h.names);
            // `let f = fun x -> …`: a function
            if (
              h.atoms === 1 &&
              h.name >= 0 &&
              (isKeyword(next, "fun") || isKeyword(next, "function"))
            )
              units[h.name]!.cls = "function";
          }
        }
      } else if (t === ":>") {
        // `(x :> t)`: a coercion's type
        if (frame.type === Type.None) frame.type = Type.Annotation;
      } else if (t === "->") {
        const h = top();
        if (h !== undefined && h.kind === Kind.Fun && h.state === State.Head) {
          h.state = State.Value;
          if (!lost) for (const p of h.params) scope.bind(p, true, 0);
        } else {
          const k = innermost(Kind.Match);
          if (
            k >= 0 &&
            (constructs[k]!.state === State.Pattern || constructs[k]!.state === State.Guard)
          ) {
            end(k + 1);
            const m = constructs[k]!;
            if (m.state === State.Pattern) hide(m.names);
            m.state = State.Case;
          }
        }
      } else if (t === "|") {
        const k = innermost(Kind.Match);
        if (k >= 0 && constructs[k]!.state === State.Case) {
          end(k + 1);
          const m = constructs[k]!;
          scope.unwind(m.mark);
          m.state = State.Pattern;
          m.names.length = 0;
        }
      }
      continue;
    }

    // (Prism's `and` is an operator)
    if (u.type !== "keyword" && t !== "and") continue;
    // ---- keywords
    if (NAME_KEYWORDS.has(t)) {
      // a name: a `let`'s second atom makes it a function's (`let f value =`)
      const h = header();
      if (h !== undefined && h.kind === Kind.Let && h.atoms === 1 && frame.group === Group.None) {
        h.atoms = 2;
        if (h.name >= 0) units[h.name]!.cls = "function";
      }
      continue;
    }
    if (ITEMS.has(t) && itemStart(units, i, t)) end(frame.base);
    switch (t) {
      case "let": {
        const c = construct(Kind.Let, State.Head);
        if (isKeyword(next, "open") || isKeyword(next, "module") || isKeyword(next, "exception"))
          c.opaque = true;
        break;
      }
      case "rec": {
        const h = top();
        if (h !== undefined && h.kind === Kind.Let && h.state === State.Head) h.rec = true;
        break;
      }
      case "and": {
        if (frame.type !== Type.None) break;
        const k = innermost(Kind.Let, State.Value);
        if (k >= 0) {
          end(k + 1);
          const c = constructs[k]!;
          scope.unwind(c.mark);
          c.state = State.Head;
          c.atoms = 0;
          c.name = -1;
          c.params = [];
        }
        break;
      }
      case "in": {
        const k = innermost(Kind.Let, State.Head, State.Value);
        if (k >= 0) {
          end(k + 1);
          const c = constructs[k]!;
          scope.unwind(c.mark);
          if (!c.opaque) hide(c.names);
          c.state = State.Body;
        }
        break;
      }
      case "fun":
        construct(Kind.Fun, State.Head);
        break;
      case "function": {
        const c = construct(Kind.Match, State.Pattern);
        c.mark = scope.mark;
        break;
      }
      case "match":
      case "try":
        construct(Kind.Match, State.Head);
        break;
      case "with": {
        const k = innermost(Kind.Match);
        if (k >= 0 && constructs[k]!.state === State.Head) {
          end(k + 1);
          const m = constructs[k]!;
          m.state = State.Pattern;
          m.mark = scope.mark;
        } else if (frame.brace) frame.fieldStart = true;
        break;
      }
      case "when": {
        const k = innermost(Kind.Match);
        if (k >= 0 && constructs[k]!.state === State.Pattern) {
          const m = constructs[k]!;
          hide(m.names);
          m.state = State.Guard;
        }
        break;
      }
      case "if":
        construct(Kind.If, State.Head);
        break;
      case "then": {
        const k = innermost(Kind.If, State.Head);
        if (k >= 0) {
          end(k + 1);
          constructs[k]!.state = State.Value;
        }
        break;
      }
      case "else": {
        const k = innermost(Kind.If, State.Value);
        if (k >= 0) {
          end(k + 1);
          constructs[k]!.state = State.Body;
        }
        break;
      }
      case "for":
        looping = true;
        loopName = undefined;
        break;
      case "do": {
        looping = false;
        open(-1, "done", false);
        frame = frames[frames.length - 1]!;
        if (loopName !== undefined) hide([loopName]);
        loopName = undefined;
        break;
      }
      case "begin":
      case "struct":
      case "sig":
      case "object":
        open(-1, "end", false);
        frame = frames[frames.length - 1]!;
        break;
      case "end":
      case "done":
        // (the innermost frame only: a bracket still open, or another keyword's block, makes it
        // out of place)
        if (frame.closer === t) closeFrames(frames.length - 1);
        break;
      case "type":
        if (frame.type === Type.None) frame.type = Type.Definition;
        frame.arrowEnds = false;
        break;
      case "of":
        if (frame.type === Type.None) frame.type = Type.Annotation;
        break;
      case "val":
      case "external":
        valName = -2;
        break;
      case "method": {
        construct(Kind.Method, State.Head);
        break;
      }
      case "class":
        if (!isKeyword(next, "type")) construct(Kind.Class, State.Head);
        break;
      case "new":
      case "inherit":
        className = true;
        break;
    }
  }
}

/** `~f:g x`, `?f:g x`: the name after a label's `:` is the argument (no application). */
function labelled(units: Unit[], i: number): boolean {
  const c = units[i - 1];
  if (!isPunct(c, ":")) return false;
  const l = units[i - 2];
  return (
    l !== undefined &&
    ((l.kind === TOKEN && l.type === "label") || (l.kind === ID && isOp(units[i - 3], "?")))
  );
}

/** A `[`'s frame (its `;` separates elements). */
function isBracket(units: Unit[], frame: Frame): boolean {
  return frame.close >= 0 && !frame.brace && units[frame.close]!.text === "]";
}

/**
 * A keyword that starts an item there: what comes before it can't go on into it (an expression's
 * end, a structure's start). A `let` after `=`, `in`, `->`, an operator … is an expression's; a
 * `type` after `(` (`(type a)`), `with`, `module`; a `module` / `open` / `exception` after `let`.
 */
function itemStart(units: Unit[], i: number, t: string): boolean {
  const prev = units[i - 1];
  if (prev === undefined) return true;
  if (prev.kind === ID) return true;
  if (prev.kind !== TOKEN) return false;
  if (t === "let") {
    if (prev.type === "operator") return prev.text === ">" || prev.text === "..";
    if (prev.type === "punctuation")
      return prev.text === ")" || prev.text === "]" || prev.text === "}" || prev.text === ";;";
    if (prev.type === "operator-like-punctuation") return prev.text === "|]" || prev.text === ">}";
    if (prev.type === "keyword") return !EXPRESSION_KEYWORDS.has(prev.text) && prev.text !== "let";
    return true;
  }
  if (prev.type === "keyword")
    return !(
      prev.text === "let" ||
      prev.text === "with" ||
      prev.text === "and" ||
      prev.text === "module" ||
      prev.text === "class" ||
      prev.text === "exception"
    );
  if (prev.type === "punctuation")
    return !(prev.text === "(" || prev.text === ":" || prev.text === "|" || prev.text === ".");
  if (prev.type === "operator")
    return !(prev.text === "|" || prev.text === "=" || prev.text === "->");
  return true;
}

export const ocaml = refiner(LEXICON, classify);
