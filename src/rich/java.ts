// Rich tokens for Java: what Prism's Java grammar leaves as plain text (clike.ts).
//
//   void f(int a, final List<T> b, T... c)   a, b, c: parameter
//   catch (IOException | E e), (a, b) -> …   e, a, b: parameter
//   void f(int a) { g(a); x -> a + x; }     a, x: parameter (their uses too)
//   class A { private int x, y = 1; }        x, y: property (fields)
//   record P(int x, int y)                   x, y: parameter
//   obj.field, f (x)                         field: property-access;  f: function
//   @A(name = "v")                           name: parameter
//   enum E { a, b }                          a, b: property (Prism has the capitalised ones)
//
// Prism already has types with a capital letter (`class-name`), calls and declared methods
// (`function`), generics, annotations, constants and imports.
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

export const java = clike({
  lexicon: {
    ascii: asciiIdentifiers("$"),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
      "doc-comment": TokenKind.Space,
    },
  },
  postfix: false,
  typeKeywords: new Set([
    "boolean",
    "byte",
    "char",
    "short",
    "int",
    "long",
    "float",
    "double",
    "void",
    "var",
  ]),
  modifiers: new Set([
    "public",
    "private",
    "protected",
    "static",
    "final",
    "abstract",
    "native",
    "synchronized",
    "transient",
    "volatile",
    "strictfp",
    "default",
    "sealed",
    "non-sealed",
  ]),
  classKeywords: new Set(["class", "interface", "record"]),
  enumKeywords: new Set(["enum"]),
  paramKeywords: new Set(["catch"]),
  headerKeywords: new Set(["record"]),
  functionKeywords: none,
  typeNameKeywords: new Set(["class", "interface", "enum", "record"]),
  declKeywords: none,
  typeAfter: none,
  caseKeywords: new Set(["case"]),
  switchKeywords: new Set(["switch"]),
  imports: none,
  arrow: "->",
  braceLambdas: false,
  namedArguments: false,
  trailingLambdas: false,
  genericCalls: false,
  methodReferences: false,
  lineStatements: false,
  newBody: "class",
  tuples: false,
  casts: true,
  typeArguments: "generics",
  parameterUses: true,
  caseGuards: new Set(["when"]),
});
