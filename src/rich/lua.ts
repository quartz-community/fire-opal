// Rich tokens for Lua: what Prism's Lua grammar leaves as plain text.
//
//   function f(a, b, ...)            a, b: parameter (also `local function`, `function(…)`)
//   function obj.a:m(self_, x)       a: property-access;  x: parameter
//   t.x, t.x.y                       x, y: property-access
//   t:m "s", f "s", f [[s]]          m, f: function (a call with a string argument)
//   { key = v, [k] = v, v }          key: property (a table constructor's field name)
//
// Prism already has calls with parentheses or a table (`f(`, `t:m{`: `function`), keywords,
// strings, numbers and comments: those stay as they are. Loop variables, locals and labels stay
// plain.
//
// One pass over the units with a stack of brackets (a function's parameters, a table constructor,
// other). Every lookahead is the next unit: linear.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  isKeyword,
  isPunct,
  isText,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  // `--[[ … ]]` comments span lines; `--` ones don't (the engine tells them apart)
  kind: (type) => (type === "comment" ? TokenKind.Space : TokenKind.Unit),
};

const enum Role {
  Root,
  /** `function f(…)` */
  Params,
  /** `{ … }` */
  Table,
  /** anything else: a call's arguments, an index, a parenthesized expression */
  Other,
}

interface Frame {
  role: Role;
  close: number;
  /** Table: at the start of a field (after `{`, `,`, `;`). */
  fieldStart: boolean;
}

/** A string token on the same line: `f "s"` calls `f`. */
const stringArgument = (u: Unit | undefined): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "string" && !u.nl;

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [{ role: Role.Root, close: -1, fieldStart: false }];
  let prev: Unit | undefined;
  /** After `function`: its name (`a.b:c`), up to the parameters' `(`. */
  let header = false;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const fieldStart = f.fieldStart;
    f.fieldStart = false;

    if (u.kind === ID) {
      let cls: string | undefined;
      if (f.role === Role.Params) cls = "parameter";
      else if (isPunct(prev, ":") || stringArgument(next) || (header && isPunct(next, "(")))
        // `t:m "s"`: a method call (`:` is nothing else in an expression); `f "s"`: a call;
        // `function é(`: a name Prism's ASCII `\w` misses
        cls = "function";
      else if (isPunct(prev, ".")) cls = "property-access";
      else if (fieldStart && f.role === Role.Table && isText(next, "=")) cls = "property";
      if (cls !== undefined && !glued(u, host)) u.cls = cls;
      // the header goes on over the function's name
      prev = u;
      continue;
    }

    const t = u.text;
    if (u.kind === TOKEN && u.type === "punctuation") {
      if (t === "(" || t === "[" || t === "{") {
        const close = partner[i]!;
        const role =
          t === "{" ? Role.Table : t === "(" && header && close >= 0 ? Role.Params : Role.Other;
        stack.push({ role, close, fieldStart: role === Role.Table });
        header = false;
      } else if (t === ")" || t === "]" || t === "}") {
        if (partner[i]! >= 0) while (stack.length > 1) if (stack.pop()!.close === i) break;
        header = false;
      } else if (t === "," || t === ";") {
        if (f.role === Role.Table) f.fieldStart = true;
        header = false;
      } else if (t !== "." && t !== ":") header = false;
    } else if (isKeyword(u, "function")) {
      header = true;
    } else if (!(u.kind === TOKEN && u.type === "function")) {
      header = false;
    }
    prev = u;
  }
}

export const lua = refiner(LEXICON, classify);
