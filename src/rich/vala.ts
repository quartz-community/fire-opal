// Rich tokens for Vala: what Prism's Vala grammar leaves as plain text (clike.ts, as C#'s).
//
//   void f (int a, Foo? b, owned Bar c)        a, b, c: parameter (their uses too)
//   (a, b) => { … }, x => x, catch (Error e)   a, b, x, e: parameter
//   class A : Object, I { int x; string P { get; } }  I: class-name;  x, P: property
//   HashMap<string, Foo> m;, Gee.List<T> f ()   HashMap, Foo: class-name
//   Object (application: app)                  application: parameter
//   obj.field, enum E { a, b }                 field: property-access;  a, b: property
//
// Prism already has most types (`class-name`: a capitalised name before another), the built-in
// ones (keywords), calls and declared methods (`function`), constants and template strings.
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

export const vala = clike({
  lexicon: {
    ascii: asciiIdentifiers(),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
      "template-string": TokenKind.Holder,
      interpolation: TokenKind.Code,
    },
  },
  postfix: false,
  typeKeywords: new Set([
    "bool",
    "char",
    "double",
    "float",
    "int",
    "int8",
    "int16",
    "int32",
    "int64",
    "long",
    "short",
    "size_t",
    "ssize_t",
    "string",
    "uchar",
    "uint",
    "uint8",
    "uint16",
    "uint32",
    "uint64",
    "ulong",
    "unichar",
    "ushort",
    "var",
    "void",
    "dynamic",
  ]),
  modifiers: new Set([
    "public",
    "private",
    "protected",
    "internal",
    "static",
    "abstract",
    "virtual",
    "override",
    "async",
    "const",
    "extern",
    "inline",
    "owned",
    "unowned",
    "weak",
    "ref",
    "out",
    "params",
    "volatile",
    "signal",
  ]),
  // (a namespace holds declarations, as a class does)
  classKeywords: new Set(["class", "interface", "struct", "namespace"]),
  enumKeywords: new Set(["enum", "errordomain"]),
  paramKeywords: new Set(["catch", "delegate"]),
  headerKeywords: new Set(["delegate"]),
  functionKeywords: none,
  typeNameKeywords: new Set(["errordomain"]),
  declKeywords: none,
  typeAfter: none,
  caseKeywords: new Set(["case"]),
  switchKeywords: new Set(["switch"]),
  imports: none,
  arrow: "=>",
  braceLambdas: false,
  namedArguments: false,
  trailingLambdas: false,
  genericCalls: true,
  methodReferences: false,
  lineStatements: false,
  newBody: "init",
  tuples: false,
  casts: true,
  parameterUses: true,
  labelArguments: true,
  // (`public Window.with_label (string l)`: a named constructor)
  thisParams: true,
  heritageKeywords: new Set(["throws"]),
  operatorGenerics: true,
  colonHeritage: true,
});
