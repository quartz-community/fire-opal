// Rich tokens for Scala: what Prism's Scala grammar leaves as plain text (clike.ts). Prism has only
// the standard library's basic types (`builtin`) and keywords: the refiner finds the rest.
//
//   def f[A <: B](a: A, b: Int = 1)(implicit c: C[A]): R   f: function;  A, B, C, R: class-name
//                                                          a, b, c: parameter
//   case class P[T](x: Int) extends B(x) with I {          P, T, B, I: class-name;  x: parameter
//     val y: List[T] = …;  var z = 0                       y, z: property
//   xs.map(x => …), (a, b) => …, f(name = v)               x, a, b, name: parameter
//   def f(a: Int) = xs.map { x => a + x }, s"$a"           a, x: parameter (their uses too)
//   obj.field, obj.m(x), f[T](x), x.asInstanceOf[T]       field: property-access;  m, f: function
//   x match { case Some(v: Int) => …; case e: E => … }     Some, Int, E: class-name (patterns' types)
//   type T = Map[K, V];  enum E { case A, B }              T, Map, K, V: class-name;  A, B: property
//   def f(n: Int) = (1 to n) map { e: (A, B) => e }       n, e: parameter (`to n`: Prism's namespace)
//   package object P { val i = 1 }                         P: class-name;  i: property
//
// Locals, case patterns' bindings, infix calls (`a max b`) and imports stay plain.
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

export const scala = clike({
  lexicon: {
    ascii: asciiIdentifiers("$"),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
      "doc-comment": TokenKind.Space,
      expression: TokenKind.Code,
      "string-interpolation": TokenKind.Holder,
      interpolation: TokenKind.Holder,
    },
  },
  postfix: true,
  typeKeywords: none,
  modifiers: new Set([
    "abstract",
    "final",
    "sealed",
    "implicit",
    "lazy",
    "override",
    "private",
    "protected",
    "inline",
    "transparent",
    "opaque",
    "open",
    "infix",
    "using",
  ]),
  classKeywords: new Set(["class", "object", "trait", "enum", "given", "new"]),
  enumKeywords: none,
  paramKeywords: none,
  headerKeywords: new Set(["def", "class"]),
  functionKeywords: new Set(["def"]),
  typeNameKeywords: new Set(["class", "object", "trait", "enum", "type"]),
  declKeywords: new Set(["val", "var"]),
  typeAfter: new Set(["new"]),
  caseKeywords: new Set(["case"]),
  switchKeywords: none,
  imports: new Set(["import", "package", "export"]),
  arrow: "=>",
  braceLambdas: false,
  namedArguments: true,
  trailingLambdas: true,
  genericCalls: false,
  methodReferences: false,
  lineStatements: true,
  newBody: "class",
  tuples: false,
  casts: false,
  typeModifiers: new Set(["=>", "with", "forSome"]),
  headingKeywords: new Set(["extends", "derives"]),
  aliasKeywords: new Set(["type"]),
  declLists: true,
  enumCases: true,
  declaredNames: true,
  squareGenerics: true,
  curried: true,
  packagePaths: true,
  importGroups: true,
  infix: true,
  patternTypes: true,
  parameterUses: true,
  caseGuards: new Set(["if"]),
  classParameters: true,
});
