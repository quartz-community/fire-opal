// Rich tokens for F#: what Prism's F# grammar leaves as plain text. Prism already colours
// keywords, literals, attributes, types after `name:` and `type`/`of`/`new`/`inherit`/`interface`
// (`class-name`), and `name(` (`function`):
//
//   module A.B, open System.IO      A, B, System, IO: class-name
//   let rec f (x: int) y : int list =   f: function;  x, y: parameter;  list: class-name
//   member this.Area(scale) = …     this, scale: parameter;  Area: Prism's function
//   member _.Name = name, member val Count = 0 with get, set   Name, Count: property
//   fun x y -> …                    x, y: parameter
//   type Shape = | Circle of radius: float | Square of float   Circle, Square: class-name;
//                                   radius: property
//   type Point = { X: float; Y: float }, { X = 1.0; Y = 2.0 }  X, Y: property
//   p.X, xs.Length                  X, Length: property-access
//   printfn "%d" x, List.map f xs   printfn, map: function (an application's function)
//   x + y                           x, y: parameter (a parameter's use)
//
// An application's function is the first of the names in a row on one line in an expression
// (`f g x`: `g` is an argument); a name alone (`g`, `x |> g`) stays plain, as do names a pattern
// binds (`let x =`, `| Some x ->`), union cases in patterns and values qualified by a module or a
// type (`Math.PI`).
//
// A parameter is visible in its function's code: the rest of the header's line and the lines
// indented past it (F#'s offside rule), within the bracket the function is in. A name a pattern or
// a `let` binds that is a parameter's makes the parameter plain for the rest of its function
// (its scope can be shorter, but never longer). One pass over the units with a stack of brackets
// and a stack of functions' scopes; every lookahead is the next units or a bracket's partner:
// linear.
import { isLineTerminator } from "../core/chars";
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
import { type Binding, Scope } from "./scope";

const LEXICON: Lexicon = {
  // (`x'` is a name; `'T` a type parameter)
  ascii: (() => {
    const t = asciiIdentifiers();
    t[0x27] = 3;
    return t;
  })(),
  hash: false,
  tokens: { comment: TokenKind.Space, annotation: TokenKind.Space, preprocessor: TokenKind.Space },
};

// ---- helpers

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/** A capitalised name (a module, a type, a union case, a member). */
function capitalised(u: Unit, host: TokenStream): boolean {
  const c = (host[u.at] as string).charCodeAt(u.offset);
  if (c < 0x80) return c >= 0x41 && c <= 0x5a;
  const s = String.fromCharCode(c);
  return s !== s.toLowerCase();
}

/** `_`: no name. */
const isUnderscore = (u: Unit, host: TokenStream): boolean =>
  u.end - u.offset === 1 && (host[u.at] as string).charCodeAt(u.offset) === 0x5f;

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
    case "class-name":
    case "function":
      return true;
    case "punctuation":
      return u.text === ")" || u.text === "]" || u.text === "}";
    case "keyword":
      return u.text === "null" || u.text === "end";
  }
  return false;
}

/**
 * The unit starts an argument of an application (`f x`, `f (…)`, `f "s"`, `f [1]`; `f -1`: a `-`
 * after a space and before its operand, which F# reads as a sign).
 */
function startsArgument(u: Unit | undefined, host: TokenStream, next?: Unit): boolean {
  if (u === undefined || u.nl) return false;
  if (u.kind === TOKEN && u.type === "operator" && u.text === "-" && next !== undefined) {
    const before = host[u.at - 1];
    if (typeof before !== "string" || !before.endsWith(" ")) return false;
    return next.kind === ID
      ? next.at === u.at + 1 && next.offset === 0
      : next.kind === TOKEN && next.type === "number" && next.at === u.at + 1;
  }
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  switch (u.type) {
    case "number":
    case "string":
    case "char":
    case "boolean":
    case "function":
      return true;
    case "punctuation":
      return u.text === "(" || u.text === "[";
    case "keyword":
      return u.text === "null";
  }
  return false;
}

/**
 * The column of a unit that starts a line, or -1 if unknown: the spaces and tabs before it, back
 * to the line break in the plain text before it.
 */
function indent(units: Unit[], i: number, host: TokenStream): number {
  const u = units[i]!;
  let s: string;
  let k: number;
  if (u.kind === ID) {
    s = host[u.at] as string;
    k = u.offset;
  } else if (u.kind === TOKEN) {
    const before = host[u.at - 1];
    if (typeof before !== "string") return u.at === 0 ? 0 : -1;
    s = before;
    k = s.length;
  } else return -1;
  let col = 0;
  while (k > 0) {
    const c = s.charCodeAt(k - 1);
    if (c === 0x20 || c === 0x09) {
      col++;
      k--;
    } else if (isLineTerminator(c)) return col;
    else return -1;
  }
  return u.at === 0 ? col : -1;
}

/** Keywords that end a type definition's body (a class's members, the next definition). */
const MEMBERS = new Set([
  "member",
  "override",
  "default",
  "abstract",
  "static",
  "let",
  "do",
  "new",
  "inherit",
  "val",
  "interface",
  "with",
  "class",
  "struct",
  "end",
  "type",
  "module",
  "open",
  "namespace",
  "exception",
]);

/** Keywords that start a binding's header (`let`, `use`, their `!`s, `and`). */
const LETS = new Set(["let", "let!", "use", "use!", "and!"]);

/** Keywords a header goes on over (`let rec inline private f`). */
const MODIFIERS = new Set(["rec", "inline", "private", "internal", "public", "mutable"]);

// ---- the frames, headers and scopes

const enum Brace {
  /** A bracket that isn't a `{`. */
  None,
  /** `{ X = 1 }`: a record (or a record pattern). */
  Record,
  /** `type R = { X: int }`. */
  RecordType,
  /** `seq { … }`, `{ new I with … }`: code. */
  Code,
}

interface Frame {
  close: number;
  brace: Brace;
  /** A record's: at the start of a field. */
  fieldStart: boolean;
  /** A type (after a `:`), and the depth of its `<…>`. */
  type: boolean;
  angles: number;
  /** A header's bracket: its names are the parameters (or a pattern's) of `owner`. */
  owner: Header | undefined;
  /** A type that ends with its `<…>` (`let f<'T>`); one that ends at `->` (`:? T ->`). */
  generic: boolean;
  single: boolean;
}

const enum HeaderKind {
  Let,
  Member,
  Fun,
  /** `type C(x: int) =`: the primary constructor's parameters. */
  Type,
}

interface Header {
  kind: HeaderKind;
  /** 0 before its name, 1 after it, 2 in the parameters, 3 a pattern (`let a, b =`). */
  atoms: number;
  /** The name's unit (-1 none). */
  name: number;
  /** `member this.M`: the self name. */
  self: string | undefined;
  params: string[];
  /** The column of its line, and its bracket. */
  col: number;
  frame: number;
}

/** A function's code: its parameters are visible to a line at or left of `col`, in its bracket. */
interface Body {
  col: number;
  frame: number;
  mark: number;
  /** A `let`'s (its `in` ends it). */
  let: boolean;
}

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  scope.clear();
  const frames: Frame[] = [];
  const open = (close: number, brace: Brace): Frame => {
    const f: Frame = {
      close,
      brace,
      fieldStart: brace === Brace.Record || brace === Brace.RecordType,
      type: false,
      angles: 0,
      owner: undefined,
      generic: false,
      single: false,
    };
    frames.push(f);
    return f;
  };
  let frame = open(-1, Brace.None);
  const bodies: Body[] = [];
  const endBodies = (keep: (b: Body) => boolean): void => {
    while (bodies.length > 0 && !keep(bodies[bodies.length - 1]!)) scope.unwind(bodies.pop()!.mark);
  };
  /** The header being read (up to its `=` or `->`). */
  let header: Header | undefined;
  /** In a match's or a `function`'s pattern (up to its `->`); a `match` waiting for its `with`. */
  let pattern = false;
  let matching = 0;
  /** A `for`'s names (up to `in` or `=`). */
  let looping = false;
  /** After `module`, `open`, `namespace`: a path, to the end of the line. */
  let path = false;
  /** A type definition: its line's column, and where it is (0 the name, 1 its body). */
  let typeDef = -1;
  let typeBody = false;
  /** The current line's column (-1 unknown), and the line's before it. */
  let lineCol = 0;
  let prevLineCol = -1;
  /** The path the name after a `.` is in: its head starts an application. */
  let pathHead = false;
  /** `member val X`: the property's name next. */
  let memberVal = false;

  /** A name a pattern binds: a visible parameter of that name is plain from here on. */
  const binds = (u: Unit): void => {
    if (scope.size === 0) return;
    const b: Binding | undefined = scope.lookup(u, host);
    if (b !== undefined) b.param = false;
  };
  const exitType = (): void => {
    frame.type = false;
    frame.angles = 0;
    frame.generic = false;
    frame.single = false;
  };
  /** The header's parameters become visible: its body starts. */
  const startBody = (h: Header): void => {
    const body: Body = {
      col: h.col,
      frame: h.frame,
      mark: scope.mark,
      let: h.kind === HeaderKind.Let,
    };
    bodies.push(body);
    if (h.self !== undefined) scope.bind(h.self, true, 0);
    for (const p of h.params) scope.bind(p, true, 0);
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const prev = units[i - 1];
    const next = units[i + 1];
    const fieldStart = frame.fieldStart;
    frame.fieldStart = false;

    // ---- a line's start: the functions, headers and definitions it ends
    if (u.nl || i === 0) {
      prevLineCol = lineCol;
      lineCol = indent(units, i, host);
      path = false;
      if (lineCol < 0) endBodies(() => false);
      else endBodies((b) => b.col < lineCol);
      if (header !== undefined && (lineCol < 0 || lineCol <= header.col)) header = undefined;
      if (typeDef >= 0 && (lineCol < 0 || lineCol <= typeDef) && !isOp(u, "|")) typeDef = -1;
      // (a type goes on over a line only after `->` or `*`)
      if (frame.type && !isOp(prev, "->") && !isOp(prev, "*") && !isOp(u, "->")) exitType();
      if (frame.brace === Brace.Record || frame.brace === Brace.RecordType) frame.fieldStart = true;
    }
    const lineStart = frame.fieldStart;
    frame.fieldStart = false;

    if (u.kind === ID) {
      name: {
        if (glued(u, host)) break name;
        const cap = capitalised(u, host);
        const afterDot = isPunct(prev, ".");
        if (afterDot) {
          const seg = units[i - 2];
          u.flag = seg === undefined || seg.kind !== ID || seg.flag;
        } else {
          u.flag = !cap;
          // (a line that isn't indented past the one before starts an expression of its own)
          pathHead = !endsAtom(prev) || (u.nl && lineCol >= 0 && lineCol <= prevLineCol);
        }
        if (path) {
          u.cls = "class-name";
          break name;
        }
        if (frame.type) {
          // a type's name (`int list`, `Map<string, T>`); `x: int -> …` in a signature: a name
          // (a union case's field: `of a: int * b: int`)
          if (!isPunct(next, ":")) u.cls = "class-name";
          else if (typeDef >= 0 && typeBody && frame.owner === undefined) u.cls = "property";
          break name;
        }
        if (frame.brace === Brace.RecordType) {
          if (isPunct(next, ":")) u.cls = "property";
          break name;
        }
        if (typeDef >= 0 && !typeBody && frame.owner === undefined && header === undefined) {
          // a type's name or parameter (`and B`, `type T<'a>`)
          u.cls = "class-name";
          break name;
        }
        if (typeDef >= 0 && typeBody && frame.owner === undefined) {
          // a union's case, an alias's type; `Circle of radius: float`: a field
          u.cls = isPunct(next, ":") ? "property" : "class-name";
          break name;
        }
        if (memberVal) {
          memberVal = false;
          u.cls = "property";
          break name;
        }
        // a record's field (`{ X = 1 }`, `{ r with X = 1 }`, a pattern's `{ X = p }`)
        if ((fieldStart || lineStart) && frame.brace === Brace.Record && isOp(next, "=")) {
          u.cls = "property";
          break name;
        }
        if ((fieldStart || lineStart) && frame.brace === Brace.Record && cap && isPunct(next, "."))
          frame.fieldStart = true;
        if (looping) {
          binds(u);
          break name;
        }

        // ---- a header's name: a function's, a member's, a parameter
        const h =
          frame.owner ??
          (header !== undefined && header.frame === frames.length - 1 ? header : undefined);
        // (`member this.M`: the name after the self name's `.`)
        const memberName =
          afterDot && h !== undefined && h.kind === HeaderKind.Member && h.atoms === 0;
        if (
          h !== undefined &&
          (!afterDot || memberName) &&
          !(memberName && frame.owner !== undefined)
        ) {
          if (isUnderscore(u, host)) {
            if (frame.owner === undefined && h.atoms < 2) {
              if (h.atoms === 0 && h.kind === HeaderKind.Let) h.atoms = 3;
              else if (h.kind === HeaderKind.Let && h.atoms === 1) {
                h.atoms = 2;
                if (h.name >= 0) units[h.name]!.cls = "function";
              } else if (h.kind === HeaderKind.Member && h.atoms === 0 && isPunct(next, "."))
                h.atoms = 0;
            }
            break name;
          }
          if (frame.owner !== undefined) {
            // a header's bracket: a parameter, a pattern's name, a case (`(Some x)`), a type
            if (cap && (startsArgument(next, host, units[i + 2]) || isPunct(next, "."))) break name;
            if (h.atoms === 3 || (h.kind === HeaderKind.Let && h.atoms < 2)) binds(u);
            else {
              u.cls = "parameter";
              h.params.push(identifier(u, host));
            }
            break name;
          }
          if (h.kind === HeaderKind.Member && h.atoms === 0) {
            if (isPunct(next, ".") && !afterDot) {
              // `member this.M`: the self name
              h.self = identifier(u, host);
              u.cls = "parameter";
            } else {
              h.atoms = 1;
              h.name = i;
              // a property (`member x.P = …`, `with get`), else a method
              u.cls = isOp(next, "=") || isKeyword(next, "with") ? "property" : "function";
            }
            break name;
          }
          if (h.kind === HeaderKind.Let && h.atoms === 0) {
            h.atoms = 1;
            h.name = i;
            binds(u);
            break name;
          }
          if (h.atoms === 1 && h.kind === HeaderKind.Let) {
            h.atoms = 2;
            if (h.name >= 0) units[h.name]!.cls = "function";
          }
          if (h.atoms === 3) {
            binds(u);
            break name;
          }
          u.cls = "parameter";
          h.params.push(identifier(u, host));
          break name;
        }
        if (pattern) {
          if (!afterDot && !cap) binds(u);
          break name;
        }

        // ---- an expression's name
        if (afterDot) {
          if (u.flag && units[i - 2] !== undefined && units[i - 2]!.kind !== OTHER) {
            // a value's member (`p.X`, `xs.Length`, `(f x).Y`)
            u.cls = "property-access";
          } else if (pathHead && startsArgument(next, host, units[i + 2])) u.cls = "function";
          break name;
        }
        if (pathHead && startsArgument(next, host, units[i + 2]) && !isOp(prev, "?")) {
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

    if (u.kind === OTHER) continue;
    const t = u.text;

    // ---- a type: what it goes on over
    if (frame.type) {
      let stays = false;
      if (u.type === "punctuation")
        stays =
          t === "(" ||
          t === ")" ||
          t === "[" ||
          t === "]" ||
          t === "." ||
          t === ":" ||
          (t === "," && frame.angles > 0);
      else if (u.type === "operator") {
        stays =
          (t === "->" && !frame.single) ||
          t === "*" ||
          t === "<" ||
          t === ">" ||
          t === "?" ||
          t === "^";
        if (t === "<") frame.angles++;
        else if (t === ">" && frame.angles > 0 && --frame.angles === 0 && frame.generic) {
          // (`let f<'T>`: the parameters after it)
          exitType();
          continue;
        }
      } else if (u.type === "class-name") stays = true;
      else if (u.type === "keyword") stays = t === "of";
      if (!stays) exitType();
    }

    if (u.type === "punctuation") {
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        if (close < 0) continue;
        const outerType = frame.type;
        const h = header !== undefined && header.frame === frames.length - 1 ? header : undefined;
        const outerOwner = frame.owner;
        const outerTypeDef = typeDef >= 0 && typeBody && frame.owner === undefined;
        // `let (|Even|Odd|) n`: an active pattern's name
        if (
          t === "(" &&
          h !== undefined &&
          h.kind === HeaderKind.Let &&
          h.atoms === 0 &&
          next !== undefined &&
          next.kind === TOKEN &&
          next.type === "operator"
        ) {
          h.atoms = 1;
          h.name = -1;
          i = close;
          continue;
        }
        const brace =
          t !== "{"
            ? Brace.None
            : outerTypeDef || outerType
              ? Brace.RecordType
              : prev !== undefined && prev.kind === TOKEN && prev.type === "computation-expression"
                ? Brace.Code
                : isKeyword(next, "new")
                  ? Brace.Code
                  : Brace.Record;
        const f = open(close, brace);
        if (outerType || (outerTypeDef && t !== "{")) f.type = true;
        else if (outerOwner !== undefined) f.owner = outerOwner;
        else if ((h !== undefined && t !== "{") || (h !== undefined && brace === Brace.Record)) {
          // a header's bracket: its parameters, or a pattern
          if (h.kind === HeaderKind.Let && h.atoms === 1) {
            h.atoms = 2;
            if (h.name >= 0) units[h.name]!.cls = "function";
          } else if (h.kind === HeaderKind.Let && h.atoms === 0) h.atoms = 3;
          else if (h.kind === HeaderKind.Member && h.atoms === 0) h.atoms = 2;
          f.owner = h;
        }
        frame = f;
      } else if (t === ")" || t === "]" || t === "}") {
        const o = partner[i]!;
        if (o >= 0 && o < i)
          for (let k = frames.length - 1; k >= 1; k--)
            if (frames[k]!.close === i) {
              frames.length = k;
              frame = frames[k - 1]!;
              // (the functions in it end with it)
              endBodies((b) => b.frame < k);
              if (header !== undefined && header.frame >= k) header = undefined;
              break;
            }
      } else if (t === ":") {
        frame.type = true;
        frame.angles = 0;
        if (
          header !== undefined &&
          header.frame === frames.length - 1 &&
          header.atoms === 1 &&
          header.kind === HeaderKind.Member &&
          header.name >= 0
        )
          units[header.name]!.cls = "function";
      } else if (t === ";") {
        if (frame.brace === Brace.Record || frame.brace === Brace.RecordType)
          frame.fieldStart = true;
      } else if (
        t === "," &&
        frame.owner === undefined &&
        header !== undefined &&
        header.frame === frames.length - 1 &&
        header.kind === HeaderKind.Let &&
        header.atoms === 1
      ) {
        header.atoms = 3;
      } else if (t === "." && (fieldStart || lineStart)) frame.fieldStart = true;
      continue;
    }

    if (u.type === "function" && header !== undefined && header.frame === frames.length - 1) {
      // `let f(x) =`: Prism's function, the header's name
      if (header.kind === HeaderKind.Let && header.atoms === 0) {
        header.atoms = 1;
        header.name = -1;
      }
      continue;
    }

    if (u.type === "operator") {
      if (t === "=") {
        if (frame.owner !== undefined) {
          // (a record pattern's field: after it, the pattern)
        } else if (
          header !== undefined &&
          header.frame === frames.length - 1 &&
          header.kind !== HeaderKind.Fun
        ) {
          const h = header;
          header = undefined;
          if (
            h.kind === HeaderKind.Let &&
            h.atoms === 1 &&
            h.name >= 0 &&
            (isKeyword(next, "fun") || isKeyword(next, "function"))
          )
            units[h.name]!.cls = "function";
          // (a `let` without parameters too: its `in` ends it)
          if (h.params.length > 0 || h.self !== undefined || h.kind === HeaderKind.Let)
            startBody(h);
          if (h.kind === HeaderKind.Type) typeBody = true;
        } else if (typeDef >= 0 && !typeBody) typeBody = true;
      } else if (t === "->") {
        if (
          header !== undefined &&
          header.kind === HeaderKind.Fun &&
          header.frame === frames.length - 1
        ) {
          const h = header;
          header = undefined;
          startBody(h);
        } else pattern = false;
      } else if (t === "|") {
        // a match's case (not `[| … |]`, `{| … |}`, an active pattern's `(|A|B|)`)
        const array =
          (prev !== undefined &&
            prev.kind === TOKEN &&
            prev.type === "punctuation" &&
            (prev.text === "[" || prev.text === "{" || prev.text === "(")) ||
          (next !== undefined &&
            next.kind === TOKEN &&
            next.type === "punctuation" &&
            (next.text === "]" || next.text === "}" || next.text === ")"));
        if (array) {
          if (fieldStart) frame.fieldStart = true;
        } else if (typeDef < 0 || !typeBody) pattern = true;
      } else if (
        t === "<" &&
        header !== undefined &&
        header.frame === frames.length - 1 &&
        header.atoms === 1
      ) {
        // `let f<'T>`: type parameters
        frame.type = true;
        frame.angles = 1;
        frame.generic = true;
      } else if (t === ":>" || t === ":?>" || t === ":?") {
        // (one type: `| :? T -> …`)
        frame.type = true;
        frame.angles = 0;
        frame.single = true;
      }
      continue;
    }

    if (u.type !== "keyword") continue;
    // ---- keywords
    if (typeDef >= 0 && typeBody && MEMBERS.has(t) && frame.owner === undefined) typeDef = -1;
    if (LETS.has(t) || (t === "and" && typeDef < 0)) {
      header = {
        kind: HeaderKind.Let,
        atoms: 0,
        name: -1,
        self: undefined,
        params: [],
        col: lineCol,
        frame: frames.length - 1,
      };
      pattern = false;
      continue;
    }
    if (MODIFIERS.has(t)) continue;
    switch (t) {
      case "member":
      case "override":
      case "default":
      case "abstract":
        if (
          header === undefined ||
          header.kind !== HeaderKind.Member ||
          header.atoms > 0 ||
          header.self !== undefined
        )
          header = {
            kind: HeaderKind.Member,
            atoms: 0,
            name: -1,
            self: undefined,
            params: [],
            col: lineCol,
            frame: frames.length - 1,
          };
        pattern = false;
        break;
      case "static":
        break;
      case "val":
        if (header !== undefined && header.kind === HeaderKind.Member) {
          header = undefined;
          memberVal = true;
        }
        break;
      case "new":
        if (isPunct(next, "("))
          header = {
            kind: HeaderKind.Member,
            atoms: 2,
            name: -1,
            self: undefined,
            params: [],
            col: lineCol,
            frame: frames.length - 1,
          };
        break;
      case "fun":
        header = {
          kind: HeaderKind.Fun,
          atoms: 2,
          name: -1,
          self: undefined,
          params: [],
          col: lineCol,
          frame: frames.length - 1,
        };
        break;
      case "function":
        pattern = true;
        break;
      case "match":
      case "match!":
      case "try":
        matching++;
        break;
      case "with":
        if (matching > 0) {
          matching--;
          pattern = true;
        } else if (frame.brace === Brace.Record) frame.fieldStart = true;
        else if (header !== undefined && header.kind === HeaderKind.Member) header = undefined;
        break;
      case "when":
        pattern = false;
        break;
      case "for":
        looping = true;
        break;
      case "in": {
        // `let x = … in`: the `let`'s value ends (a `for … in`'s is the loop's)
        const b = bodies[bodies.length - 1];
        if (!looping && b !== undefined && b.let && b.frame === frames.length - 1) {
          bodies.pop();
          scope.unwind(b.mark);
        }
        looping = false;
        break;
      }
      case "do":
        looping = false;
        break;
      case "type":
        // (`open type M`: a path)
        if (path) break;
        typeDef = lineCol;
        typeBody = false;
        // `type C(x: int) =`: the primary constructor
        if (
          next !== undefined &&
          next.kind === TOKEN &&
          next.type === "class-name" &&
          isPunct(units[i + 2], "(")
        )
          header = {
            kind: HeaderKind.Type,
            atoms: 2,
            name: -1,
            self: undefined,
            params: [],
            col: lineCol,
            frame: frames.length - 1,
          };
        break;
      case "and":
        // (a type definition's next one)
        typeBody = false;
        break;
      case "module":
      case "open":
      case "namespace":
        path = true;
        break;
    }
  }
}

export const fsharp = refiner(LEXICON, classify);
