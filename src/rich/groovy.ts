// Rich tokens for Groovy and Gradle: what Prism's Groovy grammar leaves as plain text (clike.ts,
// with Java's declarations and Kotlin's closures).
//
//   def f(int a, b = 2) { a + b }               a, b: parameter (their uses too)
//   xs.each { v -> g(v) }, xs.collect { it }   v, it: parameter;  each, collect: function
//   println x, obj.method arg                  println, method: function (command calls)
//   apply plugin: 'java', f(name: v)           plugin, name: parameter (named arguments)
//   class A { String name; int x, y }          String: class-name;  name, x, y: property
//   static void main(String[] args)            String: class-name;  args: parameter
//   class A extends B implements C, D          D: class-name (Prism has the first after each keyword)
//   obj.field, obj?.field                      field: property-access
//
// Prism already has types after `class`, `new` and the like (`class-name`), calls with
// parentheses (`function`), keywords, annotations and string interpolations (whose code is refined
// as code). Gradle's grammar is Groovy's with other keywords (`apply`, `dependencies`).
import { asciiIdentifiers, TokenKind, type Lexicon } from "./engine";
import { clike, type CLike } from "./clike";

const none: ReadonlySet<string> = new Set();

const lexicon: Lexicon = {
  ascii: asciiIdentifiers(),
  hash: false,
  tokens: {
    comment: TokenKind.Space,
    shebang: TokenKind.LineSpace,
    "interpolation-string": TokenKind.Holder,
    interpolation: TokenKind.Holder,
    expression: TokenKind.Code,
  },
};

const groovyDialect: CLike = {
  lexicon,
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
    "def",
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
  ]),
  classKeywords: new Set(["class", "interface", "trait"]),
  enumKeywords: new Set(["enum"]),
  paramKeywords: new Set(["catch"]),
  headerKeywords: none,
  functionKeywords: none,
  typeNameKeywords: new Set(["class", "interface", "trait", "enum"]),
  declKeywords: none,
  typeAfter: none,
  caseKeywords: new Set(["case"]),
  switchKeywords: new Set(["switch"]),
  imports: new Set(["import", "package"]),
  arrow: "->",
  braceLambdas: true,
  namedArguments: false,
  trailingLambdas: true,
  genericCalls: false,
  methodReferences: false,
  lineStatements: true,
  newBody: "class",
  tuples: false,
  casts: true,
  parameterUses: true,
  implicitIt: true,
  labelArguments: true,
  heritageKeywords: new Set(["extends", "implements"]),
  commandCalls: none,
};

export const groovy = clike(groovyDialect);

export const gradle = clike({
  ...groovyDialect,
  // (Prism's Gradle keywords are few: `int`, `void`, `final` are plain words)
  typeKeywords: new Set([
    "def",
    "val",
    "boolean",
    "byte",
    "char",
    "short",
    "int",
    "long",
    "float",
    "double",
    "void",
  ]),
  modifiers: none,
  wordModifiers: new Set([
    "public",
    "private",
    "protected",
    "static",
    "final",
    "abstract",
    "transient",
    "volatile",
  ]),
  classKeywords: none,
  enumKeywords: none,
  paramKeywords: none,
  typeNameKeywords: none,
  caseKeywords: none,
  switchKeywords: none,
  imports: new Set(["import"]),
  reservedWords: new Set([
    "as",
    "assert",
    "break",
    "case",
    "catch",
    "class",
    "continue",
    "default",
    "do",
    "enum",
    "extends",
    "finally",
    "for",
    "implements",
    "in",
    "instanceof",
    "interface",
    "new",
    "null",
    "return",
    "super",
    "switch",
    "synchronized",
    "this",
    "throw",
    "throws",
    "trait",
    "try",
    "while",
  ]),
  heritageKeywords: none,
  commandCalls: new Set([
    "apply",
    "dependencies",
    "implementation",
    "plugins",
    "project",
    "repositories",
    "repository",
    "sourceSets",
    "tasks",
  ]),
});
