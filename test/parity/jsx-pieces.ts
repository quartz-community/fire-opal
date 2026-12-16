import fs from "node:fs";
import path from "node:path";
import { PIECES as JS } from "./javascript-pieces";
import { PIECES as MARKUP } from "./markup-pieces";
import { PIECES as TS } from "./typescript-pieces";

// JSX's own: tags with attributes in every form, spreads, `{…}` three levels deep, comments
// between attributes (`/*x*/`: one character), component names, fragments, text between tags.
const OWN = [
  "<",
  ">",
  "</",
  "/>",
  "<>",
  "</>",
  "<div>",
  "</div>",
  "<a b>",
  "<a b/>",
  "<a b />",
  "<A.B>",
  "<A.b>",
  "<a.B>",
  "<Foo>",
  "</Foo>",
  "<x:y>",
  "<a-b>",
  "<a $b>",
  ' c="d"',
  " c='d'",
  ' c="a\\"b"',
  " c=d",
  " c={d}",
  " c={{d}}",
  " c={{{d}}}",
  " c={{{{d}}}}",
  "{...p}",
  "{ ...p}",
  "{/*x*/...p}",
  "{...{a}}",
  "{x}",
  "{",
  "}",
  "=",
  "={",
  "//c\n",
  "/*x*/",
  "/**/",
  "/***/",
  "<a /*",
  "*/>",
  " /*ab*/ ",
  "<a /*x*/>",
  "<a /**/>",
  "<a /*x*/ b>",
  "<a //x\n b>",
  " /*x*/ ",
  "text",
  " text ",
  "&amp;",
  "a < b",
  "x<T>()",
  "Array<string>",
  "f<a>",
  "return <div>",
  "(<p>",
  "{cond && <b>}",
  "\n",
  " ",
  "\t",
];
// markup's inlined CSS and JavaScript in CDATA, and `={`: rare among this many pieces
const WEIGHTED = Array.from({ length: 8 }, () => [
  "<style>",
  "</style>",
  "<script>",
  "</script>",
  "<![CDATA[",
  "]]>",
  "={",
  " c={",
  "={x}",
  "<!DOCTYPE ",
  "<!doctype html>",
  "DOCTYPE",
  "doctype ",
  "#!",
  "#!/usr/bin/env node\n",
]).flat();
export const PIECES = [...JS, ...MARKUP, ...OWN, ...WEIGHTED];
export const TSX_PIECES = [...TS, ...MARKUP, ...OWN, ...WEIGHTED];

const root = path.join(import.meta.dirname, "../../node_modules");
function walk(dir: string, out: string[], ext: string): void {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out, ext);
    else if (e.name.endsWith(ext) && fs.statSync(p).size < 60_000) out.push(p);
  }
}
const js: string[] = [];
walk(root, js, ".js");
const ts: string[] = [];
walk(root, ts, ".ts");
/** JavaScript and TypeScript files (no JSX among the dependencies): the languages' other half. */
export const jsFiles = js
  .sort()
  .filter((_, i) => i % 97 === 0)
  .slice(0, 120);
export const tsFiles = ts
  .sort()
  .filter((_, i) => i % 11 === 0)
  .slice(0, 120);
