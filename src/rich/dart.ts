// Rich tokens for Dart: what Prism's Dart grammar leaves as plain text (clike.ts).
//
//   void f(int a, [int? b = 1], {required T c})   a, b, c: parameter;  int: class-name
//   A(this.x, {super.key}), A.named(this.y)       x, key, y: parameter
//   class A { final int x; String? y; T z = 1; }  x, y, z: property (fields; `int`: class-name)
//   int get area => …, enum E { a, b }            area, a, b: property
//   f(name: v), xs.forEach((x) { … }), (a) => …   name, x, a: parameter
//   obj.field, obj?.field, obj..field = 1          field: property-access
//   List<int>, <num>[], class A<T extends num>     int, num: class-name (in Prism's `generics`)
//   class _A extends _B with _M implements int   _A, _B, _M, int: class-name (and `on _E`)
//   int Function(String, int b) f                 int, String: class-name;  b, f: parameter
//   operator []=(K k, V v), void set(K k), A._(x)  k, v, x: parameter;  get y => 1: y property
//   int f(int a) => a + g((v) => v * a), '$a'    a, v: parameter (their uses too)
//   A(this.x) : y = x { f(x); }                   x: parameter (in the initializer list only)
//   Future<(int, {bool b})> f(), <(int, T)>[]      int, bool, T: class-name (record types)
//
// Prism already has types with a capital letter (`class-name`), calls and declared functions
// (`function`), generics, metadata and string interpolations (whose code is refined as code).
// Imports, locals and case patterns stay plain.
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

export const dart = clike({
  lexicon: {
    ascii: asciiIdentifiers("$"),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
      expression: TokenKind.Code,
      "string-literal": TokenKind.Holder,
      interpolation: TokenKind.Holder,
    },
  },
  postfix: false,
  typeKeywords: new Set(["void", "var", "dynamic", "final", "const"]),
  modifiers: new Set([
    "static",
    "late",
    "required",
    "covariant",
    "external",
    "abstract",
    "factory",
    "sealed",
    "base",
    "interface",
  ]),
  classKeywords: new Set(["class", "mixin", "extension"]),
  enumKeywords: new Set(["enum"]),
  paramKeywords: new Set(["catch"]),
  headerKeywords: none,
  functionKeywords: none,
  typeNameKeywords: new Set(["class", "mixin", "enum", "extension", "typedef"]),
  declKeywords: none,
  typeAfter: none,
  caseKeywords: new Set(["case"]),
  switchKeywords: new Set(["switch"]),
  imports: new Set(["import", "export", "part", "library"]),
  arrow: "=>",
  braceLambdas: false,
  namedArguments: false,
  trailingLambdas: false,
  genericCalls: true,
  methodReferences: false,
  lineStatements: false,
  newBody: "class",
  tuples: false,
  casts: false,
  labelArguments: true,
  bodyKeywords: new Set(["async", "async*", "sync*"]),
  splitArrow: true,
  optionalParams: true,
  thisParams: true,
  blockLambdas: true,
  cascades: true,
  nullable: true,
  wordModifiers: new Set(["required", "late", "sealed", "base"]),
  returnTypes: true,
  forDeclarations: true,
  typeOperators: new Set(["as", "is", "is!"]),
  annotation: "metadata",
  accessors: new Set(["get", "set"]),
  typeArguments: "generics",
  heritageKeywords: new Set(["extends", "with", "implements", "on"]),
  recordTypes: true,
  functionTypes: true,
  privateTypes: true,
  parameterUses: true,
});
