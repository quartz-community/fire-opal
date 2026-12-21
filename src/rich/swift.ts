// Rich tokens for Swift: what Prism's Swift grammar leaves as plain text (clike.ts).
//
//   func f(_ a: Int, label b: [T] = []) -> R   a, label, b: parameter (an argument label too)
//   init(x: Int), subscript(i: Int) -> T       x, i: parameter
//   f(x: 1), super.init(frame: r)              x, frame: parameter (argument labels)
//   { a, b in }, { [weak self] (a: T) -> R in } a, b: parameter (closures)
//   f(to b: Int) { g(b, "\(b)") }, { $0 + 1 }  b, $0: parameter (uses; newValue, oldValue too)
//   case n, .a(n), let x where x > n:          n: parameter (expression patterns, guards)
//   struct S { let x: Int; var y = 1 }         x, y: property (a type's members)
//   enum E { case a, b(Int) }                  a, b: property (enum cases)
//   obj.prop, .red, xs.map { }, f<T>(x)        prop, red: property-access;  map, f: function
//
// Prism already has types with a capital letter (`class-name`), calls and declared functions
// (`function`), keywords, attributes and string interpolations (whose code is refined as code).
// Imports are left alone; locals, case patterns and labels stay plain. A name before `{` in a
// condition (`if x {`, `for x in xs {`, `switch x {`) is no trailing closure's call.
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

export const swift = clike({
  lexicon: {
    ascii: asciiIdentifiers(),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
      interpolation: TokenKind.Code,
      "string-literal": TokenKind.Holder,
    },
  },
  postfix: true,
  typeKeywords: none,
  modifiers: new Set([
    "public",
    "private",
    "fileprivate",
    "internal",
    "open",
    "final",
    "static",
    "override",
    "mutating",
    "nonmutating",
    "lazy",
    "weak",
    "unowned",
    "dynamic",
    "optional",
    "required",
    "convenience",
    "indirect",
    "prefix",
    "postfix",
    "infix",
    "isolated",
    "nonisolated",
    "inout",
  ]),
  classKeywords: new Set(["class", "struct", "enum", "protocol", "extension", "actor"]),
  enumKeywords: none,
  paramKeywords: new Set(["set", "willSet", "didSet"]),
  headerKeywords: new Set(["func", "init", "subscript"]),
  functionKeywords: new Set(["func", "init", "subscript"]),
  typeNameKeywords: new Set([
    "class",
    "struct",
    "enum",
    "protocol",
    "actor",
    "typealias",
    "associatedtype",
  ]),
  declKeywords: new Set(["let", "var"]),
  typeAfter: new Set(["as", "is"]),
  caseKeywords: new Set(["case"]),
  switchKeywords: none,
  imports: new Set(["import"]),
  arrow: undefined,
  braceLambdas: true,
  namedArguments: false,
  trailingLambdas: true,
  genericCalls: true,
  methodReferences: false,
  lineStatements: true,
  newBody: "class",
  tuples: false,
  casts: false,
  typeModifiers: new Set([
    "some",
    "inout",
    "throws",
    "rethrows",
    "async",
    "Any",
    "Self",
    "Type",
    "Protocol",
  ]),
  headingKeywords: none,
  returnArrow: "->",
  lambdaArrow: "in",
  argumentLabels: true,
  dottedKeywords: true,
  labelArguments: true,
  declLists: true,
  classModifier: true,
  enumCases: true,
  conditionKeywords: new Set(["if", "guard", "while", "for", "switch", "catch"]),
  parameterUses: true,
  caseGuards: new Set(["where"]),
  expressionPatterns: true,
  accessorValues: true,
  shortArguments: "short-argument",
});
