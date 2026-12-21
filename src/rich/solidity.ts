// Rich tokens for Solidity: what Prism's Solidity grammar leaves as plain text (clike.ts).
//
//   function f(uint a, IERC20 t) returns (uint r) a, t, r: parameter (their uses too);  IERC20: class-name
//   event E(address indexed from, uint value)   value: parameter
//   contract C is A, B { uint public x; }       A, B: class-name;  x: property (state variables)
//   struct S { IERC20 t; }, enum E { a, b }      IERC20: class-name;  t, a, b: property
//   mapping(address => Info) balances;          Info: class-name;  balances: property
//   S memory s = S({a: 1}), x.call{value: v}()  S: class-name;  a, value: property
//   msg.sender, obj.field                       sender, field: property-access
//
// Prism already has the built-in types (`builtin`), contract, struct and enum names after their
// keywords, calls and declared functions (`function`) and keywords.
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

export const solidity = clike({
  lexicon: {
    ascii: asciiIdentifiers("$"),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
    },
  },
  postfix: false,
  typeKeywords: new Set(["mapping", "var"]),
  modifiers: new Set([
    "public",
    "private",
    "internal",
    "external",
    "constant",
    "payable",
    "pure",
    "view",
    "memory",
    "storage",
    "calldata",
    "indexed",
    "anonymous",
  ]),
  classKeywords: new Set(["contract", "interface", "library", "struct"]),
  enumKeywords: new Set(["enum"]),
  paramKeywords: new Set(["constructor", "returns"]),
  headerKeywords: new Set(["function", "modifier", "event"]),
  functionKeywords: new Set(["function", "modifier"]),
  typeNameKeywords: none,
  declKeywords: none,
  typeAfter: none,
  caseKeywords: none,
  switchKeywords: none,
  imports: new Set(["import", "pragma"]),
  arrow: undefined,
  braceLambdas: false,
  namedArguments: false,
  trailingLambdas: false,
  genericCalls: false,
  methodReferences: false,
  lineStatements: false,
  newBody: "class",
  tuples: false,
  casts: false,
  parameterUses: true,
  // (and `try`: a keyword Prism leaves plain, before an expression)
  wordModifiers: new Set(["immutable", "override", "virtual", "transient", "try"]),
  heritageKeywords: new Set(["is", "for"]),
  typeTokens: "builtin",
  postModifiers: true,
  typeCalls: new Set(["mapping", "function", "type", "override"]),
  structArguments: true,
  wordHeaders: new Set(["error"]),
  wordParams: new Set(["catch"]),
});
