// Rich tokens for PHP: what Prism's PHP grammar leaves uncoloured. Prism already colours nearly
// every name in PHP (variables, `->property`, calls, type hints, `new`, constants, the first name
// after `extends` and `implements`), so this refiner is small:
//
//   Foo::bar(), Foo::BAZ, Foo::class    Foo: class-name (Prism's `scope` token, uncoloured)
//   f(name: 1)                          name: parameter (Prism's `argument-name`, uncoloured)
//   implements A, B, \C                 B, C: class-name (Prism has the first one)
//   function f(Foo ...$a, Bar &$b)      Foo, Bar: class-name (a type before `...$`, `&$`)
//   class A { use T, \N\U; }            T, N: class-name (traits; Prism's `package`, uncoloured)
//
// `self::`, `parent::` and `static::` already have their keyword's colour; `$x::` is a variable.
// `namespace` and `use` names (Prism's `package`) are left alone, as Python's imports are, but
// for a `use` directly in a class's, trait's or enum's body: its names are traits. PHP in
// markup (`<?php … ?>`) is refined as code of its own.
import type { TokenStream } from "../core/token";
import {
  asciiIdentifiers,
  glued,
  ID,
  isKeyword,
  isPunct,
  isText,
  type Lexicon,
  OTHER,
  refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  type Unit,
  uncoloured,
} from "./engine";

const LEXICON: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    "doc-comment": TokenKind.Space,
    php: TokenKind.Code,
  },
};

function classify(units: Unit[], partner: Int32Array, host: TokenStream): void {
  /** In the names after `implements` (or an interface's `extends`): up to the body's `{`. */
  let list = false;
  /** After `class`, `trait` or `enum`: its body is the next `{` (up to a `;`). */
  let declaring = false;
  /** The open `{`s: their closing `}`s' indices, negative for a class's body (`-1 - close`). */
  const braces: number[] = [];
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    const prev = units[i - 1];
    if (u.kind === ID) {
      const next = units[i + 1];
      if (
        (list && (isPunct(prev, ",") || isText(prev, "\\"))) ||
        // a parameter's type before a variadic or by-reference parameter
        ((isPunct(prev, "(") || isPunct(prev, ",")) &&
          (isText(next, "...") || isText(next, "&")) &&
          units[i + 2]?.type === "variable")
      ) {
        if (!glued(u, host)) u.cls = "class-name";
      }
      continue;
    }
    if (
      list &&
      !isPunct(u, ",") &&
      !(u.kind === OTHER && u.text === "\\") &&
      u.type !== "class-name"
    )
      list = false;
    if (u.kind !== TOKEN) continue;
    if (u.type === "punctuation") {
      const t = u.text;
      if (t === "{") {
        const close = partner[i]!;
        if (close >= 0) braces.push(declaring ? -1 - close : close);
        declaring = false;
      } else if (t === "}") {
        const top = braces[braces.length - 1];
        if (top !== undefined && (top === i || -1 - top === i)) braces.pop();
      } else if (t === ";") declaring = false;
      continue;
    }
    if (
      (isKeyword(u, "class") || isKeyword(u, "trait") || isKeyword(u, "enum")) &&
      !isText(prev, "::")
    )
      declaring = true;
    else if (isKeyword(u, "use")) {
      // a trait's use: directly in a class's body (not a closure's `use (`, a namespace's `use`)
      const next = units[i + 1];
      const top = braces[braces.length - 1];
      if (
        top !== undefined &&
        top < 0 &&
        next?.type === "package" &&
        uncoloured(tokenOf(next, host))
      ) {
        next.cls = "class-name";
        list = true;
        i++;
      }
    } else if (isKeyword(u, "implements") || isKeyword(u, "extends")) list = true;
    else if (u.type === "argument-name") u.cls = "parameter";
    else if (u.type === "scope") {
      // a class's name (not a keyword's), and not a variable's (`$x::`: Prism's scope after `$`)
      const content = tokenOf(u, host).content;
      const before = host[u.at - 1];
      if (
        typeof content !== "string" &&
        content.some((x) => typeof x === "string") &&
        !(typeof before === "string" && before.endsWith("$"))
      )
        u.cls = "class-name";
    }
  }
}

export const php = refiner(LEXICON, classify);
