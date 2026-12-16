import fs from "node:fs";
import path from "node:path";
import { PIECES as JS } from "./javascript-pieces";

// JavaScript's pieces and TypeScript's own: generics, decorators, type keywords, class names
// after `type`, keyof, builtins, and javadoclike tags in doc comments.
export const PIECES = [
  ...JS,
  "<",
  ">",
  "<T>",
  "<T, U>",
  "<A<B<C>>>",
  "<A<B<C<D>>>>",
  "Map<string, number>",
  "f<T>(",
  "g <T> (",
  "#p<T>(",
  "new X<T>()",
  "class C<T> ",
  "interface I ",
  "type T = ",
  "type {",
  "type *",
  "extends Base<T> ",
  "implements I, J ",
  "keyof T",
  "type keyof",
  "readonly",
  "declare",
  "abstract",
  "is",
  "asserts",
  "infer",
  "namespace N ",
  "module",
  "enum E ",
  "any",
  "unknown",
  "never",
  "number",
  "string",
  "boolean",
  "symbol",
  "Array",
  "Promise",
  "Function",
  "@Component",
  "@dec()",
  "@a.b",
  "x: number",
  "a?: T",
  "as const",
  " * @param x ",
  "/// @arg y",
  "/** @arguments z */",
];

const root = path.join(import.meta.dirname, "../../node_modules");
function walk(dir: string, out: string[]): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith(".ts") && fs.statSync(p).size < 60_000) out.push(p);
  }
}
const found: string[] = [];
walk(root, found);
export const files = found
  .sort()
  .filter((_, i) => i % 7 === 0)
  .slice(0, 300);
