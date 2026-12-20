// Rich tokens for C#: what Prism's C# grammar leaves as plain text (clike.ts).
//
//   void F(int a, out T b, params T[] c)     a, b, c: parameter
//   (a, b) => …, x => …, catch (E e)         a, b, x, e: parameter
//   class A { int x, y = 1; T P { get; } }   x, y, P: property (fields, properties)
//   new T { P = 1 }, enum E { A, B }         P, A, B: property
//   (int a, string b) t                      a, b: property (a tuple's element names)
//   obj.Field, obj?.Field                    Field: property-access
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
    kind: (type) =>
      type === "comment"
        ? TokenKind.Space
        : type === "doc-comment" || type === "preprocessor"
          ? TokenKind.LineSpace
          : type === "expression"
            ? TokenKind.Code
            : type === "interpolation-string" || type === "interpolation"
              ? TokenKind.Holder
              : TokenKind.Unit,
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
  headerKeywords: new Set(["record", "delegate"]),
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
});
