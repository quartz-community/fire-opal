// Rich tokens for Erlang: Prism's Erlang grammar colours variables, calls and function names, and
// makes every other atom a token Obsidian leaves uncoloured. Some of those atoms are names of
// their own: the rich tokens wrap them.
//
//   #cart{items = X}, -record(cart,  cart: class-name (a record's name)
//   #cart{items = X}, {items = []}   items: property (a record's field, in a record or its definition)
//   Cart#cart.total                  total: property-access (a record's field read)
//   -export([add/2]), fun price/1    add, price: function (a function's reference)
//
// Other atoms (`ok`, `error`, modules in `lists:map`) stay as Obsidian has them.
//
// One pass over the units with a stack of brackets; every lookahead is the next units.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  isPunct,
  isText,
  type Lexicon,
  refiner,
  TOKEN,
  TokenKind,
  type Unit,
} from "./engine";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers("@"),
  hash: false,
  tokens: {
    comment: TokenKind.LineSpace,
  },
};

/** An atom token (`ok`, `'quoted'`): one Obsidian leaves uncoloured. */
const isAtom = (u: Unit | undefined): boolean =>
  u !== undefined && u.kind === TOKEN && (u.type === "atom" || u.type === "quoted-atom");

/** Two units touch: the first token ends where the second starts. */
const touch = (a: Unit | undefined, b: Unit | undefined): boolean =>
  a !== undefined && b !== undefined && a.kind === TOKEN && b.kind === TOKEN && a.at + 1 === b.at;

/** A frame: whether it is a record's fields (`#r{…}`, `-record(r, {…})`), at a field's start. */
interface Frame {
  close: number;
  fields: boolean;
  start: boolean;
}

function classify(units: Unit[], partner: Int32Array, _host: TokenStream): void {
  const n = units.length;
  const stack: Frame[] = [{ close: -1, fields: false, start: false }];
  /** In `-record(`: its first argument is the record's name, its tuple the fields. */
  let record = -1;

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const start = f.start;
    f.start = false;
    if (u.kind !== TOKEN) continue;
    const prev = units[i - 1];
    const next = units[i + 1];

    if (isAtom(u)) {
      if (isPunct(prev, "#") && touch(prev, u)) {
        // `#cart{`, `#cart.`, `Cart#cart`
        u.cls = "class-name";
      } else if (
        isPunct(prev, ".") &&
        touch(prev, u) &&
        isAtom(units[i - 2]) &&
        isPunct(units[i - 3], "#")
      ) {
        // `#cart.total`
        u.cls = "property-access";
      } else if (f.fields && start) {
        // a field: `items = …`, `items :: T`, or `items` alone in a definition
        if (isText(next, "=") || isPunct(next, ":") || isPunct(next, ",") || isPunct(next, "}"))
          u.cls = "property";
      } else if (record === stack.length && isPunct(prev, "(")) {
        u.cls = "class-name";
      } else if (isText(next, "/") && next!.kind === TOKEN && units[i + 2]?.type === "number") {
        // `add/2`: a function's reference
        u.cls = "function";
      }
      continue;
    }

    if (u.type === "function" && u.text === "record" && isText(prev, "-")) {
      record = stack.length + 1;
      continue;
    }
    if (u.type !== "punctuation") continue;
    const t = u.text;
    if (t === "(" || t === "[" || t === "{") {
      const close = partner[i]!;
      if (close < 0) continue;
      // `#cart{…}`, `Var#cart{…}`; in `-record(r, {…})` the tuple
      const fields =
        t === "{" && ((isAtom(prev) && isPunct(units[i - 2], "#")) || record === stack.length);
      stack.push({ close, fields, start: fields });
    } else if (t === ")" || t === "]" || t === "}") {
      if (partner[i]! >= 0 && stack.length > 1) {
        stack.pop();
        if (record > stack.length) record = -1;
      }
    } else if (t === "," && f.fields) {
      f.start = true;
    }
  }
}

export const erlang = refiner(LEXICON, classify);
