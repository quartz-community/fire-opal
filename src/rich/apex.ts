// Rich tokens for Apex: what Prism's Apex grammar leaves as plain text (clike.ts, as Java's).
//
//   void f(Integer a, List<Account> b)        a, b: parameter (their uses too)
//   catch (DmlException e)                    e: parameter
//   class A { private Integer x, y = 1; }      x, y: property (fields)
//   public String name { get; set; }           name: property
//   obj.field, rec?.Name, f (x)                field, Name: property-access;  f: function
//   @AuraEnabled(cacheable = true)             cacheable: parameter
//   enum Season { WINTER, summer }             summer: property (Prism has the capitalised ones)
//
// Prism already has types (`class-name`, the built-in ones as keywords, case-insensitive), calls
// and declared methods (`function`) and SOQL queries (`sql`, left alone).
import { asciiIdentifiers, TokenKind } from "./engine";
import { clike } from "./clike";

const none: ReadonlySet<string> = new Set();

/** Apex's keywords are case-insensitive: each as written in lowercase, capitalised and uppercase. */
function anyCase(words: string[], extra: string[] = []): ReadonlySet<string> {
  const out = new Set(extra);
  for (const w of words) {
    out.add(w);
    out.add(w[0]!.toUpperCase() + w.slice(1));
    out.add(w.toUpperCase());
  }
  return out;
}

export const apex = clike({
  lexicon: {
    ascii: asciiIdentifiers(),
    hash: false,
    tokens: {
      comment: TokenKind.Space,
    },
  },
  postfix: false,
  // (Prism's keywords: the built-in types, `List<T>` aside, which Prism's `class-name` holds)
  typeKeywords: anyCase(
    [
      "blob",
      "boolean",
      "date",
      "datetime",
      "decimal",
      "double",
      "exception",
      "integer",
      "long",
      "object",
      "string",
      "time",
      "void",
      "sobject",
      "list",
      "map",
      "set",
    ],
    ["DateTime", "SObject", "sObject"],
  ),
  modifiers: anyCase(
    [
      "public",
      "private",
      "protected",
      "global",
      "static",
      "final",
      "abstract",
      "virtual",
      "override",
      "transient",
      "testmethod",
      "webservice",
      "with sharing",
      "without sharing",
      "inherited sharing",
    ],
    ["testMethod", "webService"],
  ),
  classKeywords: anyCase(["class", "interface"]),
  enumKeywords: anyCase(["enum"]),
  paramKeywords: anyCase(["catch"]),
  headerKeywords: none,
  functionKeywords: none,
  typeNameKeywords: anyCase(["class", "interface", "enum"]),
  declKeywords: none,
  typeAfter: none,
  caseKeywords: anyCase(["when"]),
  switchKeywords: none,
  imports: none,
  arrow: undefined,
  braceLambdas: false,
  namedArguments: false,
  trailingLambdas: false,
  genericCalls: false,
  methodReferences: false,
  lineStatements: false,
  newBody: "class",
  tuples: false,
  casts: true,
  parameterUses: true,
  heritageKeywords: anyCase(["extends", "implements"]),
  keywordGenerics: true,
});
