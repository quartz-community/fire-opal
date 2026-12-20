// Rich tokens for Kotlin: what Prism's Kotlin grammar leaves as plain text (clike.ts). Prism has
// no types in Kotlin: the refiner finds them.
//
//   fun <T> T.f(a: Int = 1, b: (T) -> Unit): R?   T, Int, Unit, R: class-name;  a, b: parameter
//   class C<T>(val x: Int) : Base(x), I<T> {       C, T, Int, I: class-name;  x: parameter
//     val y: List<String> = …                       y: property;  List, String: class-name
//   x as T, x is T, f<T>()                         T: class-name;  f: function
//   f(name = v), { a, b: T -> }                    name, a, b: parameter
//   fun f(a: Int) = a + run { it }, "$a"           a, it: parameter (their uses too)
//   obj.prop, obj?.prop, run { }, X::f             prop: property-access;  run, f: function
//   enum class E { A, B }                          A, B: property
//
// Prism already has calls and declared functions (`function`), keywords, annotations, labels and
// string templates (whose code is refined as code). Imports are left alone.
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

export const kotlin = clike({
  lexicon: {
    ascii: asciiIdentifiers(),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
      expression: TokenKind.Code,
      "string-literal": TokenKind.Holder,
      interpolation: TokenKind.Holder,
    },
  },
  postfix: true,
  typeKeywords: none,
  modifiers: new Set([
    "public",
    "private",
    "protected",
    "internal",
    "abstract",
    "final",
    "open",
    "override",
    "sealed",
    "data",
    "inner",
    "inline",
    "noinline",
    "crossinline",
    "tailrec",
    "operator",
    "infix",
    "external",
    "suspend",
    "lateinit",
    "const",
    "vararg",
    "expect",
    "actual",
    "annotation",
    "companion",
    "reified",
  ]),
  classKeywords: new Set(["class", "interface", "object"]),
  enumKeywords: new Set(["enum"]),
  paramKeywords: new Set(["catch", "constructor", "set"]),
  headerKeywords: new Set(["fun", "class"]),
  functionKeywords: new Set(["fun"]),
  typeNameKeywords: new Set(["class", "interface", "object", "typealias"]),
  declKeywords: new Set(["val", "var"]),
  typeAfter: new Set(["as", "is"]),
  caseKeywords: none,
  switchKeywords: new Set(["when"]),
  imports: new Set(["import", "package"]),
  arrow: undefined,
  braceLambdas: true,
  namedArguments: true,
  trailingLambdas: true,
  genericCalls: true,
  methodReferences: true,
  lineStatements: true,
  newBody: "class",
  tuples: false,
  casts: false,
  parameterUses: true,
  expressionCases: true,
  implicitIt: true,
  initializerParameters: true,
});
