// Rich tokens for C#: what Prism's C# grammar leaves as plain text (clike.ts).
//
//   void F(int a, out T b, params T[] c)     a, b, c: parameter
//   (a, b) => …, x => …, catch (E e)         a, b, x, e: parameter
//   int F(int a) => $"{a}"; class C(int x)   a, x: parameter (their uses too)
//   class A { int x, y = 1; T P { get; } }   x, y, P: property (fields, properties)
//   new T { P = 1 }, enum E { A, B }         P, A, B: property
//   (int a, string b) t, F(this (T a, T b) t) a, b: property (a tuple's element names)
//   obj.Field, obj?.Field                    Field: property-access
//   ((Node<T>) x), case int i when i > n:    Node, T: class-name (casts);  n: parameter (guards)
//
// Prism already has types (`class-name`), calls and declared methods (`function`), generic
// methods, named arguments (`x:`), attributes, `is`/`as` types, namespaces and interpolated
// strings (whose code is refined as code).
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

export const csharp = clike({
  lexicon: {
    ascii: asciiIdentifiers(),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
      "doc-comment": TokenKind.LineSpace,
      preprocessor: TokenKind.LineSpace,
      expression: TokenKind.Code,
      "interpolation-string": TokenKind.Holder,
      interpolation: TokenKind.Holder,
    },
  },
  postfix: false,
  typeKeywords: new Set([
    "bool",
    "byte",
    "char",
    "decimal",
    "double",
    "dynamic",
    "float",
    "int",
    "long",
    "object",
    "sbyte",
    "short",
    "string",
    "uint",
    "ulong",
    "ushort",
    "var",
    "void",
  ]),
  modifiers: new Set([
    "public",
    "private",
    "protected",
    "internal",
    "static",
    "readonly",
    "const",
    "abstract",
    "virtual",
    "override",
    "sealed",
    "extern",
    "unsafe",
    "volatile",
    "async",
    "partial",
    "new",
    "required",
    "fixed",
    "this",
    "params",
    "out",
    "ref",
    "in",
    "scoped",
  ]),
  classKeywords: new Set(["class", "interface", "struct", "record"]),
  enumKeywords: new Set(["enum"]),
  paramKeywords: new Set(["catch", "delegate"]),
  headerKeywords: new Set(["record", "delegate", "class", "struct"]),
  functionKeywords: none,
  typeNameKeywords: none,
  declKeywords: none,
  typeAfter: none,
  caseKeywords: new Set(["case"]),
  switchKeywords: new Set(["switch"]),
  imports: none,
  arrow: "=>",
  braceLambdas: false,
  namedArguments: false,
  trailingLambdas: false,
  genericCalls: false,
  methodReferences: false,
  lineStatements: false,
  newBody: "init",
  tuples: true,
  casts: true,
  parameterUses: true,
  caseGuards: new Set(["when"]),
  classParameters: true,
});
