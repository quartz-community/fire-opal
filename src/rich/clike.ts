// Rich tokens for C-like languages (Java, C#, Kotlin, Swift, Dart, Scala, Apex, Solidity, Groovy,
// Gradle, Vala, D; C and C++ have c.ts): one classifier, driven by a `CLike` dialect of keyword
// sets and switches, for what their Prism grammars leave as plain text:
//
//   obj.field, obj?.field            field: property-access (as JavaScript's `.x`)
//   f (x), obj.m(x)                  f, m: function (where Prism misses one: a space, beyond ASCII)
//   void f(int a, final T b)         a, b: parameter (and a lowercase type: class-name)
//   fun f(a: Int = 1): T             a: parameter;  Int, T: class-name (`postfix` dialects)
//   (a, b) -> …,  x => …,  { a -> } a, b, x: parameter (lambdas)
//   class A { int x, y = 1; T z; }   x, y, z: property (fields; C#'s `T P { get; }` too)
//   class A { val x: T }             x: property (`postfix`: `val`/`var` in a class body)
//   enum E { A, B }                  A, B: property (as TypeScript's enum members)
//   f(name = v), @A(name = v)        name: parameter (`namedArguments`; annotations always)
//   new T { P = 1 }                  P: property (C#'s object initializers)
//   (int a, string b) t              a, b: property (C#'s tuple element names)
//   f<T>(…), x as T, fun T.f()       f: function;  T: class-name (`postfix` dialects)
//
// What Prism tokenizes stays as it is. Where a name's role is unclear (a label, a case pattern,
// a local variable, a comparison that might be a generic), it stays plain.
//
// One pass over the units with a stack of brackets, each knowing what it holds (statements, a
// class body, declared parameters, call arguments, a type, …). Every lookahead is the next unit,
// a bracket's partner or bounded (`SCAN`): linear.
import type { Token, TokenStream } from "../core/token";
import {
  glued,
  ID,
  identifier as nameOf,
  isWord,
  isIdText,
  isKeyword,
  isPunct,
  isText,
  type Lexicon,
  nameAll,
  OTHER,
  refiner,
  type Refiner,
  TOKEN,
  TokenKind,
  tokenOf,
  uncoloured,
  type Unit,
} from "./engine";
import { Scope } from "./scope";

/** A C-like language: its keywords, and which constructs it has. */
export interface CLike {
  lexicon: Lexicon;
  /**
   * `name: Type` (Kotlin, Swift, Scala): parameters, variables and return types are annotated,
   * and the refiner finds the types (`class-name`). Otherwise `Type name` (Java, C#, C, Dart):
   * Prism finds most types, and a name after a type is declared.
   */
  postfix: boolean;
  /** Keyword tokens that are types (`int`, `void`): a name after one is declared. */
  typeKeywords: ReadonlySet<string>;
  /** Keywords that keep a member's or parameter's start (`public`, `final`, `out`, `vararg`). */
  modifiers: ReadonlySet<string>;
  /** Keywords after which the next `{` opens a class body (`class`, `interface`, `object`). */
  classKeywords: ReadonlySet<string>;
  /** Keywords after which the next `{` opens an enum body (its members are `property`). */
  enumKeywords: ReadonlySet<string>;
  /** Keywords whose `(` right after them holds declared parameters (`catch`). */
  paramKeywords: ReadonlySet<string>;
  /** Keywords after which the first `(` holds declared parameters (`record`; `fun`, `class`). */
  headerKeywords: ReadonlySet<string>;
  /** `postfix`: of `headerKeywords`, those that declare a function (`fun`): `): T` returns T. */
  functionKeywords: ReadonlySet<string>;
  /** Keywords whose next name is a type's Prism misses (`class X`, `typealias X`). */
  typeNameKeywords: ReadonlySet<string>;
  /** `postfix`: keywords that declare a variable (`val`, `var`): a name, then `: Type`. */
  declKeywords: ReadonlySet<string>;
  /** `postfix`: keywords a type follows (`as`, `is`). */
  typeAfter: ReadonlySet<string>;
  /** Keywords a case label follows: plain up to its `:` or arrow (`case`). */
  caseKeywords: ReadonlySet<string>;
  /** Keywords whose `{` holds arms `pattern -> value` (`switch`, `when`): no lambdas there. */
  switchKeywords: ReadonlySet<string>;
  /** Statements left alone to their end (Kotlin's `import`; Java's are Prism's namespaces). */
  imports: ReadonlySet<string>;
  /** A lambda's arrow after its parameters: `(a, b) ->`, `x =>` (Java `->`, C# `=>`). */
  arrow: string | undefined;
  /** Lambdas in braces: `{ a, b -> … }` (Kotlin). */
  braceLambdas: boolean;
  /** `f(name = value)`: a named argument (Kotlin). Annotations' arguments are, regardless. */
  namedArguments: boolean;
  /** `name {` calls `name` with a lambda (Kotlin). */
  trailingLambdas: boolean;
  /** `name<T>(…)`, with `<` and `>` operators: a generic call (Kotlin). */
  genericCalls: boolean;
  /** `X::m`: `m` is a function. */
  methodReferences: boolean;
  /** Statements end with their line (Kotlin). */
  lineStatements: boolean;
  /** `new T(…) {`: an anonymous class's body (Java: `class`), an object initializer (C#: `init`). */
  newBody: "class" | "init";
  /** `(int a, string b) name`: a tuple type's element names are `property` (C#). */
  tuples: boolean;
  /** `(T) x`, `(T[]) x`, `(a.T) x`: a cast's type (Java, C#). */
  casts: boolean;

  // ---- opt-in switches (left out: off), for Swift, Dart and Scala

  /** Tokens in a type that don't end it (default: the keywords `in`, `out`, `suspend`, `dynamic`, `reified`). */
  typeModifiers?: ReadonlySet<string>;
  /** `postfix`: keywords that start a class header's supertypes (default: `where`; Scala `extends`). */
  headingKeywords?: ReadonlySet<string>;
  /** Keywords whose name is followed by `=` and a type (default: `typealias`; Scala `type`). */
  aliasKeywords?: ReadonlySet<string>;
  /** `postfix`: the arrow before a function's return type (Swift: `) throws -> T`, `{ (a) -> T in`). */
  returnArrow?: string;
  /** A brace lambda's parameters end with this (default `->`; Swift `in`): `{ [weak self] a, b in`. */
  lambdaArrow?: string;
  /** `postfix`: `func f(label name: T, _ x: T)`: a parameter's argument label, `parameter` too (Swift). */
  argumentLabels?: boolean;
  /** A keyword after `.` names a member (`super.init(x: 1)`): it declares nothing (Swift). */
  dottedKeywords?: boolean;
  /** `f(name: value)`: a labelled argument, `parameter` (Swift, Dart). */
  labelArguments?: boolean;
  /** `let a, b: T`, `var x = 1, y = 2`: a declaration's `,` declares another name (Swift, Scala). */
  declLists?: boolean;
  /** `class func`, `class var`: a class keyword before a function or a variable is a modifier (Swift). */
  classModifier?: boolean;
  /** `case a, b(T)` in a type's body: enum cases, `property` (Swift; Scala 3's enums). */
  enumCases?: boolean;
  /** Keywords whose condition runs to the next `{` (`if x {`): no trailing lambda in it (Swift). */
  conditionKeywords?: ReadonlySet<string>;
  /** Keywords between a function's parameters and its body (`() async {`) (Dart). */
  bodyKeywords?: ReadonlySet<string>;
  /** `=>` is two operator tokens, `=` and `>` (Dart). */
  splitArrow?: boolean;
  /** `{ … }` and `[ … ]` in a parameter list hold named and optional parameters (Dart). */
  optionalParams?: boolean;
  /** `this.x`, `super.x` in a parameter list: an initialising parameter, `parameter` (Dart). */
  thisParams?: boolean;
  /** `(a, b) { … }` as an argument: a lambda's parameters (Dart). */
  blockLambdas?: boolean;
  /** `..x`, `?..x`: a cascade's member, `property-access` (Dart). */
  cascades?: boolean;
  /** `int? x`: a nullable type before a declared name (Dart). */
  nullable?: boolean;
  /** Words Prism leaves plain that are modifiers (Dart's `required`, `late`; 9 letters at most). */
  wordModifiers?: ReadonlySet<string>;
  /** `int f(`, `int get x`: a name before a function's name (Prism's `function`) or `get` is a type (Dart). */
  returnTypes?: boolean;
  /** `for (int i = 0; …)`: a loop's variables are declared as in a block (Dart). */
  forDeclarations?: boolean;
  /** Operators a type follows (Dart's `as`, `is`, `is!`): the name after one is `class-name`. */
  typeOperators?: ReadonlySet<string>;
  /** Keywords before a getter's or setter's name (Dart's `get`, `set`). */
  accessors?: ReadonlySet<string>;
  /** The token type of annotations, `@A`, `@A(…)` (default `annotation`; Dart's `metadata`). */
  annotation?: string;
  /** `def f`: the name after a function keyword is a `function` (Scala; Prism has Kotlin's). */
  declaredNames?: boolean;
  /** `f[T](x)`, `class C[T]`, `List[Int]`: type arguments in square brackets (Scala). */
  squareGenerics?: boolean;
  /** `java.util.List`, `mutable.Map[K, V]`: a type's lowercase qualifiers are packages, plain (Scala). */
  packagePaths?: boolean;
  /** `import a.{B => C}`: brackets in an import are left alone too (Scala). */
  importGroups?: boolean;
  /** `xs map (f)`, `a max b`: a name right after an operand is an infix method's, plain (Scala). */
  infix?: boolean;
  /** `def f(a: A)(b: B)`, `class C(a: A)(b: B)`: more parameter lists follow the first (Scala). */
  curried?: boolean;
  /**
   * Case patterns end with the arrow only (`case x: T =>`): their `: T` types and `Name(`
   * extractors are `class-name`, the rest stays plain; `case class` is no pattern (Scala).
   */
  patternTypes?: boolean;
  /**
   * The token type of Prism's type arguments (`generics`: `List<int>`, `<int>[]`): the names it
   * leaves plain in one are types, `class-name` (Dart's `int`, `num`; Java's `INPUTS`), unless it
   * is a comparison's (`a < b, c > d`, Dart's `i < n && j > m`) (Java, Dart).
   */
  typeArguments?: string;
  /** Keywords before supertypes (Dart's `extends`, `with`, `implements`, `on`): their names are types. */
  heritageKeywords?: ReadonlySet<string>;
  /**
   * `T Function(int, String s)`: Prism's `Function` and a `(` make a function type, whose lone
   * names are types and whose return type comes before it (Dart).
   */
  functionTypes?: boolean;
  /** `_E.x` in a case label: `_` and a capital letter make a private type's name (Dart). */
  privateTypes?: boolean;
  /** A parameter's uses in its function's code are `parameter` too (see "Parameter uses"). */
  parameterUses?: boolean;
  /** `class C(int x) {`: a class's parameters are visible in its whole body (C#'s primary constructors). */
  classParameters?: boolean;
  /** Case labels are expressions, binding nothing (Kotlin's `when { a > b -> }`): their names are uses. */
  expressionCases?: boolean;
  /** `{ it + 1 }`: a lambda without parameters has `it` (Kotlin). */
  implicitIt?: boolean;
  /** The token type of a closure's implicit parameters (Swift's `short-argument`, `$0`): `parameter`. */
  shortArguments?: string;
  /** `set { newValue }`, `willSet { newValue }`, `didSet { oldValue }`: an accessor's implicit parameter (Swift). */
  accessorValues?: boolean;
  /**
   * `class C(x: Int) : B(x) { val y = x; init { f(x) } }`: a class's parameters are visible in its
   * header, its properties' initializers and `init` blocks, not in its functions and lambdas (Kotlin).
   */
  initializerParameters?: boolean;
  /**
   * `Future<(int, {bool b})> f(`, `<(int, String)>[]`: type arguments with record types, which
   * Prism leaves as operators and punctuation; their names are types, a record's field names
   * plain (Dart).
   */
  recordTypes?: boolean;
  /**
   * Words that start a case label's guard (`case x if a > b =>`, Swift's `case let x where x > n:`,
   * Java's and C#'s `case Foo f when f.x > n`): an expression, whose names are uses.
   */
  caseGuards?: ReadonlySet<string>;
  /**
   * A case pattern's names are expressions (`case n:`, `case ..<n:`, `case .a(n)`) unless the
   * label binds with `let` or `var`: then they are its variables, hiding parameters (Swift).
   */
  expressionPatterns?: boolean;
  /** `List<Id>`, `Map<Id, T>.class`: a type keyword's `<…>` holds types (Apex's, Prism's operators). */
  keywordGenerics?: boolean;
  /** The token type of built-in types' names (Solidity's `builtin`: `uint256`, `address`): a name after one is declared. */
  typeTokens?: string;
  /**
   * Solidity's declarations: modifiers between a type and its name (`T public x`, `S memory s`),
   * array types (`T[] memory a`, `T[2][] b`) and qualified types (`L.T memory c`) before a name;
   * names between a function's parameters and its body are its modifiers' (`) public onlyOwner {`).
   */
  postModifiers?: boolean;
  /** Words Prism leaves plain that start a declaration with parameters (Solidity's `error E(uint a)`). */
  wordHeaders?: ReadonlySet<string>;
  /** Words Prism leaves plain whose `(…)`, or their name's, hold parameters (Solidity's `catch (bytes r)`, `catch Error(string r)`). */
  wordParams?: ReadonlySet<string>;
  /** Keywords whose `(…)` is a type (Solidity's `mapping(address => T)`): its names are types. */
  typeCalls?: ReadonlySet<string>;
  /**
   * `S({a: 1})`, `x.call{value: v}(…)`, `new C{salt: s}()`: braces of named values, whose names
   * before a `:` are `property` (Solidity).
   */
  structArguments?: boolean;
  /**
   * `println x`, `apply plugin: 'java'`, `obj.method arg`: a call without parentheses at a
   * statement's start (Groovy): a lowercase name and an argument on its line (`T x` with a capital
   * letter declares); the keywords given are command names too (Gradle's `apply`). Its `name:`
   * arguments are `parameter` (with `labelArguments`).
   */
  commandCalls?: ReadonlySet<string>;
  /**
   * Words Prism leaves plain that are keywords (Gradle's `return`, `for`, `new`; 12 letters at
   * most): never a name; `class`, `interface`, `trait`, `enum` start a type's declaration.
   */
  reservedWords?: ReadonlySet<string>;
  /**
   * `List<T> x`, `Map<K, V>[] f(`: a capitalised type whose type arguments are Prism's operators,
   * before a declared name or a method's (Vala; Groovy's `commandCalls` have it too).
   */
  operatorGenerics?: boolean;
  /** `class A : B, C {`: a type's supertypes after `:` (Vala). */
  colonHeritage?: boolean;
  /**
   * `T f(T)(T a)`, `struct S(T) {`: a template's parameters before a function's or after a type's
   * name are types; `this(int a)` in a class body is a constructor's (D).
   */
  templateParams?: boolean;
  /** `to!string(x)`, `map!(f)`: a name before `!` is a template's instance, `function` (D). */
  bangTemplates?: boolean;
}

/** `typeModifiers`' default: keywords in a Kotlin type. */
const TYPE_MODIFIERS: ReadonlySet<string> = new Set(["in", "out", "suspend", "dynamic", "reified"]);
const WHERE: ReadonlySet<string> = new Set(["where"]);
const TYPEALIAS: ReadonlySet<string> = new Set(["typealias"]);

/** How far the refiner looks for a lambda's arrow, or for the end of a generic's `<…>`. */
const SCAN = 48;

const enum Role {
  /** statements: a method's body, the top level */
  Block,
  ClassBody,
  EnumBody,
  /** declared parameters: `void f(…)`, `catch (…)`, `(a, b) ->`, `{ a, b ->` */
  Params,
  /** a call's arguments */
  Call,
  /** C#'s `new T { … }` */
  Init,
  /** `switch (x) { … }`, `when { … }` */
  Switch,
  /** anything else (an expression in parentheses, an index, a C# tuple type) */
  Other,
}

const enum Type {
  None,
  /** inside a bracket opened in a type: ends with the bracket */
  Inherit,
  /** `a: T` of a parameter or a variable: ends at `,`, `=`, the line's end */
  Annotation,
  /** `): T` of a function: ends at `{`, `=`, the line's end */
  Return,
  /** a class header's supertypes `: A, B<C>`: ends at `{`, the line's end */
  Heading,
  /** one type, after `as`, `is` */
  One,
}

interface Frame {
  role: Role;
  close: number;
  type: Type;
  /** `<` nesting in the type */
  angle: number;
  /** Params and Call: 0 at a parameter (an argument), 1 after its name, 2 in a default value. */
  state: number;
  /** Bodies and blocks: at the start of a member or a statement. */
  start: boolean;
  /**
   * A declaration: 0 none yet, 1 after its type (`postfix`: after `val`), 2 after a field's
   * name, 3 in its value, 4 a method's (no fields).
   */
  decl: number;
  /** The declaration declares fields: a `,` starts another one. */
  fields: boolean;
  /** The body the next `{` opens. */
  pending: Role | undefined;
  /** The next `(` holds declared parameters: 1 a function's, 2 another's (`class C(`). */
  header: number;
  /** The next name is a type's (`class X`). */
  typeName: boolean;
  /** `typealias X =`: a type follows the `=`. */
  alias: boolean;
  /** A case label, a switch arm's pattern: plain. */
  label: boolean;
  /** Left alone to the statement's end (an import). */
  skip: boolean;
  /** Call: opened by `new T(` (its `{` is a body). Params: a function's. Other: a tuple type. */
  flag: boolean;
  /** `case a, b` in a type's body: enum cases (`enumCases`). */
  entries: boolean;
  /** In a condition up to its `{` (`conditionKeywords`). */
  cond: boolean;
  /** A function's parameters just closed: its `returnArrow` may follow. */
  returns: boolean;
  /** Square type arguments `[A, B: C]`: every name in them is a type (`squareGenerics`). */
  square: boolean;
  /** Params: a function type's (`Function(int, String s)`): a lone name is a type. */
  types: boolean;
  /** Where the bindings made in it start (unwound when it closes). */
  mark: number;
  /** Bindings waiting for a body (a function's parameters) or in an expression body: from here, or -1. */
  bound: number;
  /** `bound` holds a function's parameters, waiting for its body (`throws A, B {`): a `,` keeps them. */
  waiting: boolean;
  /** Params: its names are a function's or a lambda's, bound for the body after it. */
  binds: boolean;
  /** `val x = x`, `if let a = a, b = b`: locals that hide parameters from the statement's end. */
  hide: string[] | null;
  /** Dart's initialising formals (`A(this.x) : y = x`): parameters in the initializer list only. */
  inits: string[] | null;
  /** A function's body or a lambda (`initializerParameters`: a class's parameters aren't seen in it). */
  fn: boolean;
  /** `initializerParameters`: the class whose parameters it binds (its header) or waits with (0 none). */
  classId: number;
  /** In a command call's arguments (`commandCalls`): `name:` is a named argument. */
  command: boolean;
}

// ---- Parameter uses (`parameterUses`)
//
// A name in a function's or a lambda's code that refers to one of its parameters (or an enclosing
// function's) gets `parameter`, as its declaration does. Scopes are the bracket frames: a binding is
// pushed on the scope's trail, and a frame unwinds the trail to its `mark` when it closes, so each
// binding is made and undone once (linear). Parameters are bound in their `(…)` (a default value
// sees the ones before it); when the `)` closes they wait in the frame around it (`bound`,
// `waiting`) for the body: the `{` after it takes them (`throws A, B {`, `: base(a) {` before it),
// an arrow or `=` starts an expression body, which ends at the frame's `,`, `;`, its end or (with
// `lineStatements`) a line that ends the statement. A lambda's `x ->` binds in the frame it is in,
// to the same ends. Ending a parameter's scope early leaves names plain: never a wrong colour where
// unsure.
//
// Declarations that hide a visible parameter (and only those) are bound too, as non-parameters, to
// the end of their block (`int x`, `var x`, `Foo x` in a pattern); one in a bracket other than a
// block (`for (int x …)`) makes the parameter plain for the rest of its scope. Not coloured as uses:
// members (`a.x`), labels (`x:`, `break x`), case patterns, declared names. Code in its own stream
// (C#'s `{…}` in interpolated strings) gets the parameters visible where it is (`envs`).

/** The names in scope (reused: one classify at a time). */
const scope = new Scope();
/** The parameters visible at a code token's stream, for its own classify. */
const envs = new WeakMap<TokenStream, string[]>();
/** At most this many visible names are handed to a code token's stream. */
const ENV_MAX = 64;

function frame(role: Role, close: number, type = Type.None): Frame {
  return {
    role,
    close,
    type,
    angle: 0,
    state: 0,
    start:
      role === Role.Block ||
      role === Role.ClassBody ||
      role === Role.EnumBody ||
      role === Role.Init,
    decl: 0,
    fields: false,
    pending: undefined,
    header: 0,
    typeName: false,
    alias: false,
    label: false,
    skip: false,
    flag: false,
    entries: false,
    cond: false,
    returns: false,
    square: false,
    types: false,
    mark: scope.mark,
    bound: -1,
    waiting: false,
    binds: role === Role.Params,
    hide: null,
    inits: null,
    fn: false,
    classId: 0,
    command: false,
  };
}

// What a keyword is to `keyword()`: the dialect's sets it is in, as bits (one lookup, not one per set).
const MODIFIER = 1;
const CLASS = 2;
const FUNCTION = 4;
const DECL = 8;
const IMPORT = 16;
const TYPE = 32;
const CONDITION = 64;
const ENUM = 128;
const HEADER = 256;
const TYPE_NAME = 512;
const ALIAS = 1024;
const TYPE_AFTER = 2048;
const CASE = 4096;
const HEADING = 8192;
const HERITAGE = 16384;

function keywordBits(d: CLike): Map<string, number> {
  const bits = new Map<string, number>();
  const add = (set: ReadonlySet<string> | undefined, bit: number) => {
    if (set) for (const k of set) bits.set(k, (bits.get(k) ?? 0) | bit);
  };
  add(d.modifiers, MODIFIER);
  add(d.classKeywords, CLASS);
  add(d.functionKeywords, FUNCTION);
  add(d.declKeywords, DECL);
  add(d.imports, IMPORT);
  add(d.typeKeywords, TYPE);
  add(d.conditionKeywords, CONDITION);
  add(d.enumKeywords, ENUM);
  add(d.headerKeywords, HEADER);
  add(d.typeNameKeywords, TYPE_NAME);
  add(d.aliasKeywords ?? TYPEALIAS, ALIAS);
  add(d.typeAfter, TYPE_AFTER);
  add(d.caseKeywords, CASE);
  add(d.headingKeywords ?? WHERE, HEADING);
  add(d.heritageKeywords, HERITAGE);
  return bits;
}

/** Whether an identifier unit is one of a few words (without slicing its name). */
function isWordOf(u: Unit, host: TokenStream, words: ReadonlySet<string>): boolean {
  const length = u.end - u.offset;
  for (const w of words) if (w.length === length && isWord(u, host, w)) return true;
  return false;
}

/**
 * A dialect with every switch present, in one order: the same shape for every language, so that
 * `classify`'s reads of `d` stay monomorphic where several C-like languages are refined (as in a
 * site's build). A dialect object of its own shape each made them megamorphic: Java's classifier
 * took twice as long.
 */
function complete(d: CLike): CLike {
  return {
    lexicon: d.lexicon,
    postfix: d.postfix,
    typeKeywords: d.typeKeywords,
    modifiers: d.modifiers,
    classKeywords: d.classKeywords,
    enumKeywords: d.enumKeywords,
    paramKeywords: d.paramKeywords,
    headerKeywords: d.headerKeywords,
    functionKeywords: d.functionKeywords,
    typeNameKeywords: d.typeNameKeywords,
    declKeywords: d.declKeywords,
    typeAfter: d.typeAfter,
    caseKeywords: d.caseKeywords,
    switchKeywords: d.switchKeywords,
    imports: d.imports,
    arrow: d.arrow,
    braceLambdas: d.braceLambdas,
    namedArguments: d.namedArguments,
    trailingLambdas: d.trailingLambdas,
    genericCalls: d.genericCalls,
    methodReferences: d.methodReferences,
    lineStatements: d.lineStatements,
    newBody: d.newBody,
    tuples: d.tuples,
    casts: d.casts,
    typeModifiers: d.typeModifiers,
    headingKeywords: d.headingKeywords,
    aliasKeywords: d.aliasKeywords,
    returnArrow: d.returnArrow,
    lambdaArrow: d.lambdaArrow,
    argumentLabels: d.argumentLabels,
    dottedKeywords: d.dottedKeywords,
    labelArguments: d.labelArguments,
    declLists: d.declLists,
    classModifier: d.classModifier,
    enumCases: d.enumCases,
    conditionKeywords: d.conditionKeywords,
    bodyKeywords: d.bodyKeywords,
    splitArrow: d.splitArrow,
    optionalParams: d.optionalParams,
    thisParams: d.thisParams,
    blockLambdas: d.blockLambdas,
    cascades: d.cascades,
    nullable: d.nullable,
    wordModifiers: d.wordModifiers,
    returnTypes: d.returnTypes,
    forDeclarations: d.forDeclarations,
    typeOperators: d.typeOperators,
    accessors: d.accessors,
    annotation: d.annotation,
    declaredNames: d.declaredNames,
    squareGenerics: d.squareGenerics,
    packagePaths: d.packagePaths,
    importGroups: d.importGroups,
    infix: d.infix,
    curried: d.curried,
    patternTypes: d.patternTypes,
    typeArguments: d.typeArguments,
    heritageKeywords: d.heritageKeywords,
    functionTypes: d.functionTypes,
    privateTypes: d.privateTypes,
    parameterUses: d.parameterUses,
    classParameters: d.classParameters,
    expressionCases: d.expressionCases,
    implicitIt: d.implicitIt,
    initializerParameters: d.initializerParameters,
    accessorValues: d.accessorValues,
    shortArguments: d.shortArguments,
    recordTypes: d.recordTypes,
    caseGuards: d.caseGuards,
    expressionPatterns: d.expressionPatterns,
    keywordGenerics: d.keywordGenerics,
    typeTokens: d.typeTokens,
    postModifiers: d.postModifiers,
    wordHeaders: d.wordHeaders,
    wordParams: d.wordParams,
    commandCalls: d.commandCalls,
    reservedWords: d.reservedWords,
    operatorGenerics: d.operatorGenerics,
    colonHeritage: d.colonHeritage,
    templateParams: d.templateParams,
    bangTemplates: d.bangTemplates,
    typeCalls: d.typeCalls,
    structArguments: d.structArguments,
  } satisfies Record<keyof CLike, unknown>;
}

/** A refiner for a C-like language. */
export function clike(dialect: CLike): Refiner {
  const d = complete(dialect);
  const bits = keywordBits(d);
  return refiner(d.lexicon, (units, partner, host) => classify(d, bits, units, partner, host));
}

const isOp = (u: Unit | undefined, text: string): boolean =>
  u !== undefined && u.kind === TOKEN && u.type === "operator" && u.text === text;

/**
 * The index of the `>` that closes the `<` at `i`, if what is between them can be type arguments
 * (names, `.`, `,`, `?`, `*`, nested `<…>`, `in`/`out`; with `params`, also `:` bounds and
 * `reified`), within `SCAN` units; -1 otherwise (`a < b && c > d` is a comparison).
 */
export function angleClose(
  units: Unit[],
  i: number,
  params: boolean,
  types?: ReadonlySet<string>,
): number {
  let depth = 0;
  const n = units.length;
  for (let k = i; k < n && k < i + SCAN; k++) {
    const u = units[k]!;
    if (u.kind === ID) continue;
    const t = u.text;
    if (t === "<") depth++;
    else if (t === ">") {
      if (--depth === 0) return k;
    } else if (!(
      t === "," ||
      t === "." ||
      t === "?" ||
      t === "*" ||
      (params && t === ":") ||
      (u.kind === TOKEN &&
        ((u.type === "keyword" &&
          (t === "in" ||
            t === "out" ||
            (params && t === "reified") ||
            // (Vala's `f<string> (`)
            (types !== undefined && types.has(t)))) ||
          u.type === "class-name" ||
          u.type === "annotation"))
    ))
      return -1;
  }
  return -1;
}

/**
 * Whether the `{` at `i` starts a lambda with parameters: `{ a, (b, c): T ->`, within `SCAN`.
 * With another arrow (Swift's `in`), also a capture list, a return type and `_`:
 * `{ [weak self] (a: T, _) -> R in`.
 */
function braceLambdaAt(
  units: Unit[],
  partner: Int32Array,
  i: number,
  arrow?: string,
  types?: ReadonlySet<string>,
): boolean {
  const close = partner[i]!;
  let depth = 0;
  for (let k = i + 1; k < units.length && k < i + SCAN && k !== close; k++) {
    const u = units[k]!;
    if (u.kind === ID) continue;
    const t = u.text;
    if (arrow !== undefined) {
      if (t === arrow && u.type === "keyword") return depth === 0 && k > i + 1;
      if (t === "[" || t === "(" || t === "<") depth++;
      else if (t === "]" || t === ")" || t === ">") depth--;
      else if (!(
        t === "," ||
        t === ":" ||
        t === "." ||
        t === "?" ||
        t === "->" ||
        t === "_" ||
        u.type === "class-name" ||
        (u.type === "keyword" &&
          (t === "weak" || t === "unowned" || t === "self" || t === "throws" || t === "async")) ||
        // (`[x = y]` in a capture list)
        (depth > 0 && t === "=")
      ))
        return false;
      if (depth < 0) return false;
      continue;
    }
    if (t === "->") return depth === 0 && k > i + 1;
    // (Groovy's typed `{ int a, String[] b ->`)
    if (
      types !== undefined &&
      ((u.type === "keyword" && (types.has(t) || t === "null")) ||
        t === "[" ||
        t === "]" ||
        // (default values: `{ a, b = 0 ->`, `{ i, j = i + 1 ->`)
        (u.type === "operator" && t !== "->") ||
        u.type === "number" ||
        u.type === "string" ||
        u.type === "boolean")
    )
      continue;
    if (t === "(" || t === "<") depth++;
    else if (t === ")" || t === ">") depth--;
    else if (!(t === "," || t === ":" || t === "." || t === "?")) return false;
    if (depth < 0) return false;
  }
  return false;
}

/** How many type arguments `t` closes: `>` 1, `>>` 2, `>?` and `>!` 1 (Swift's); 0 otherwise. */
function closers(t: string): number {
  let k = 0;
  while (k < t.length && t.charCodeAt(k) === 0x3e) k++;
  for (let m = k; m < t.length; m++) {
    const c = t.charCodeAt(m);
    if (c !== 0x3f && c !== 0x21) return 0;
  }
  return k;
}

/** A space or a tab or a line break. */
const isSpaceCode = (c: number): boolean => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;

/** A unit an operand may end with: a name, a literal, a closing bracket (`a <`, `f(x) <`). */
function operandEnd(u: Unit): boolean {
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  return (
    t === "number" ||
    t === "string" ||
    t === "boolean" ||
    t === "constant" ||
    (t === "punctuation" && (u.text === ")" || u.text === "]"))
  );
}

/** A name before a `(`: plain, or Prism's `function`, `class-name` (a constructor's). */
function isName(u: Unit | undefined): boolean {
  return (
    u !== undefined &&
    (u.kind === ID ||
      (u.kind === TOKEN &&
        (u.type === "function" || u.type === "class-name" || u.type === "generic-method")))
  );
}

/** The unit before a `(` makes it a call: a name, a call's or index's result, `this`, `super`. */
function callee(u: Unit | undefined): boolean {
  if (u === undefined) return false;
  if (u.kind === ID) return true;
  if (u.kind !== TOKEN) return false;
  const t = u.type;
  return (
    t === "function" ||
    t === "class-name" ||
    t === "generic-method" ||
    t === "constructor-invocation" ||
    (t === "keyword" && (u.text === "this" || u.text === "super" || u.text === "base")) ||
    (t === "punctuation" && (u.text === ")" || u.text === "]")) ||
    (t === "operator" && u.text === ">")
  );
}

function classify(
  d: CLike,
  bits: Map<string, number>,
  units: Unit[],
  partner: Int32Array,
  host: TokenStream,
): void {
  const n = units.length;
  const postfix = d.postfix;
  const uses = d.parameterUses === true;
  scope.clear();
  if (uses) {
    const env = envs.get(host);
    if (env !== undefined) for (const name of env) scope.bind(name, true, 0);
  }
  const stack: Frame[] = [frame(Role.Block, -1)];
  /** Function bodies and lambdas open (`initializerParameters`). */
  let fns = 0;
  /** The frame whose statement is a `guard` (its `let x` hides from the statement's end, not in its `{`). */
  let guard: Frame | undefined;
  /** The frame whose case pattern has reached its guard (Scala's `case x if a > 0 =>`): an expression. */
  let caseGuard: Frame | undefined;
  /** The frame of the last case label, its depth in the stack, and whether it binds (`case let`). */
  let labelFrame: Frame | undefined;
  let labelDepth = 0;
  let labelBinds = false;
  /** `initializerParameters`: each class's body (once open) and `fns` where it is, by its id. */
  const classBodies: Array<Frame | undefined> = [undefined];
  const classFns: number[] = [0];
  let prev: Unit | undefined;
  let prev2: Unit | undefined;
  /** The frame a bracket just closed (for the unit right after it). */
  let closed: Frame | undefined;
  /** A generic call's type arguments (`f<T>(`) and type parameters (`fun <T>`) end here. */
  let typeUntil = -1;
  /** The last infix method's name (`infix`: `1 to n`): the name after it is an operand. */
  let infixAt = -1;
  /** The `)` of the last template's parameters (`templateParams`): a function's `(` follows. */
  let templateEnd = -1;

  /** A unit that ends a type, so that a name after it is declared (`int`, `T`, `T[]`, `T...`). */
  const typeEnd = (k: number, depth = 0): boolean => {
    const u = units[k];
    if (u === undefined) return false;
    if (u.kind === ID) return u.cls === "class-name";
    if (u.kind !== TOKEN) return false;
    const t = u.type;
    if (t === "class-name" || t === "generics" || t === "return-type") return true;
    if (t === "keyword")
      return (
        d.typeKeywords.has(u.text) ||
        // `S memory s` (`postModifiers`)
        (d.postModifiers === true &&
          d.modifiers.has(u.text) &&
          depth < 4 &&
          typeEnd(k - 1, depth + 1))
      );
    if (t === d.typeTokens) return true;
    // `Future<(int, int)>` (`recordTypes`: the closing operator is flagged)
    if (t === "operator" && u.flag) return true;
    // D's `T*`
    if (d.templateParams === true && t === "operator" && u.text === "*")
      return depth < 4 && typeEnd(k - 1, depth + 1);
    // `T?` (`nullable`)
    if (d.nullable && t === "operator" && u.text === "?")
      return depth < 4 && typeEnd(k - 1, depth + 1);
    if (t === "punctuation") {
      if (u.text === "]") {
        // `T[]`, `T[,]` (not `a[i]`)
        const o = partner[k]!;
        return (
          o >= 0 &&
          depth < 4 &&
          // (Solidity's `T[2]`)
          (o === k - 1 || isPunct(units[k - 1], ",") || d.postModifiers === true) &&
          typeEnd(o - 1, depth + 1)
        );
      }
      // `T...`
      if (u.text === ".") return isText(units[k - 1], ".") && isText(units[k - 2], ".");
      // `mapping(K => V)` (`typeCalls`)
      if (u.text === ")" && d.typeCalls !== undefined) {
        const o = partner[k]!;
        if (o > 0 && typeCall(units[o - 1])) return true;
      }
      // `Function(int)` (`functionTypes`)
      if (u.text === ")" && d.functionTypes === true) {
        const o = partner[k]!;
        return o > 0 && functionType(o - 1);
      }
    }
    return false;
  };

  /** Whether the unit before a line break leaves the statement open (`a +`, `x.`, `val`). */
  const open = (u: Unit | undefined): boolean => {
    if (u === undefined || u.kind === ID) return false;
    if (u.kind === TOKEN && u.type !== "operator" && u.type !== "punctuation")
      return (
        u.type === "keyword" &&
        !(
          u.text === "this" ||
          u.text === "null" ||
          u.text === "super" ||
          u.text === "return" ||
          u.text === "break" ||
          u.text === "continue"
        )
      );
    const t = u.text;
    return !(
      t === ")" ||
      t === "]" ||
      t === "}" ||
      t === "?" ||
      t === "!!" ||
      t === "++" ||
      t === "--" ||
      t === ">" ||
      t === ";"
    );
  };
  /** The `)` at `k` closes an `if`'s, a `while`'s or a `for`'s condition. */
  const condition = (k: number): boolean => {
    const o = partner[k]!;
    if (o <= 0) return false;
    const w = units[o - 1]!;
    return (
      w.kind === TOKEN &&
      w.type === "keyword" &&
      (w.text === "if" || w.text === "while" || w.text === "for")
    );
  };
  /** A keyword, or a word Prism leaves plain, whose `(…)` is a type (`typeCalls`: `mapping(`, `type(`). */
  const typeCall = (u: Unit | undefined): boolean =>
    u !== undefined &&
    d.typeCalls !== undefined &&
    (u.kind === TOKEN
      ? (u.type === "keyword" || u.type === "function") && d.typeCalls.has(u.text)
      : u.kind === ID && u.end - u.offset <= 9 && isWordOf(u, host, d.typeCalls));
  /** Whether a unit at a line's start continues the line before (`.x`, `?: y`, `&& z`). */
  const continues = (u: Unit): boolean => {
    if (u.kind === ID) return false;
    const t = u.text;
    return (
      t === "." ||
      t === "?." ||
      t === "?:" ||
      t === "&&" ||
      t === "||" ||
      t === "?" ||
      t === ":" ||
      t === "->" ||
      t === "=" ||
      t === "as" ||
      t === "{"
    );
  };

  /** A field's name is followed by `=`, `;`, `,`, `[]`, or (C#) a property's `{`, `=>`. */
  const declares = (i: number): boolean => {
    const next = units[i + 1];
    if (next === undefined) return true;
    // (Groovy's `String name` at a line's end)
    if (next.nl && d.lineStatements && !postfix) return true;
    if (next.kind === ID) return false;
    const t = next.text;
    return (
      t === "=" ||
      t === ";" ||
      t === "," ||
      t === "{" ||
      t === "=>" ||
      (t === "[" && isPunct(units[i + 2], "]"))
    );
  };

  /** A keyword between a function's parameters and its body (`bodyKeywords`: Dart's `async`). */
  const bodyKeyword = (k: number): boolean =>
    d.bodyKeywords !== undefined &&
    ((isKeyword(units[k]) && d.bodyKeywords.has(units[k]!.text)) ||
      // (D's `) @safe {`, `) in {`)
      (d.templateParams === true && (units[k]?.type === d.annotation || isOp(units[k], "in"))));

  /** `int? x` (`nullable`): a type, `?` and a declared name (`=`, `;`, `,` or a bracket after it). */
  const nullableName = (i: number): boolean => {
    if (d.nullable !== true || !isOp(units[i + 1], "?") || units[i + 2]?.kind !== ID) return false;
    const a = units[i + 3];
    return (
      a === undefined ||
      isOp(a, "=") ||
      isText(a, ";") ||
      isText(a, ",") ||
      isPunct(a, ")") ||
      isPunct(a, "}") ||
      isPunct(a, "]")
    );
  };

  /**
   * `returnTypes`: what follows a name makes it a type: a function's name and its `(` (`int f(`,
   * `bool Function(`), `get`, a declared constant Prism took for a type (`int N = 1`), each also
   * after a nullable's `?` (`int? f(`).
   */
  const typeBefore = (i: number): boolean => {
    let k = i + 1;
    if (isOp(units[k], "?")) k++;
    const n = units[k];
    if (n === undefined || n.kind !== TOKEN) return false;
    if (n.type === "function" || n.type === "class-name") {
      if (isPunct(units[k + 1], "(")) return true;
      return n.type === "class-name" && k === i + 1 && declares(k);
    }
    return n.type === "keyword" && d.accessors !== undefined && d.accessors.has(n.text);
  };

  /** A unit an operand ends with (`infix`): a name, a literal, a closing bracket. */
  const operand = (k: number): boolean => {
    const u = units[k];
    if (u === undefined) return false;
    if (u.kind === ID) return true;
    if (u.kind !== TOKEN) return false;
    const t = u.type;
    if (t === "punctuation") {
      if (u.text === "]") return true;
      // (`if (c) f(x)`: a condition's parenthesis ends no operand; `x <- (a) until b` does)
      if (u.text !== ")" || partner[k]! <= 0) return false;
      const o = units[partner[k]! - 1]!;
      return !isKeyword(o) || o.text === "<-" || o.text === "=>" || o.text === "=";
    }
    return (
      t === "number" ||
      t === "string" ||
      t === "char" ||
      t === "boolean" ||
      t === "builtin" ||
      t === "symbol" ||
      t === "triple-quoted-string" ||
      t === "string-interpolation"
    );
  };

  /**
   * `public x`, `memory s`, `public immutable x` at `k` (`postModifiers`): modifiers, then a name
   * (within 4 units).
   */
  const postModifier = (k: number): boolean => {
    if (d.postModifiers !== true) return false;
    for (let m = k; m < n && m < k + 4; m++) {
      const u = units[m]!;
      if (u.kind === TOKEN && u.type === "keyword" && d.modifiers.has(u.text)) continue;
      if (
        u.kind === ID &&
        d.wordModifiers !== undefined &&
        u.end - u.offset <= 9 &&
        isWordOf(u, host, d.wordModifiers)
      )
        continue;
      return m > k && u.kind === ID;
    }
    return false;
  };

  /**
   * A declared name from `k`, after a type (`postModifiers`): `x`, `public x`, `[] memory x`,
   * `[2][] x` (array brackets nested at most 4 deep).
   */
  const declaredAfter = (k: number, depth = 0): boolean => {
    const u = units[k];
    if (u === undefined) return false;
    if (u.kind === ID) return true;
    if (isPunct(u, "[")) {
      const c = partner[k]!;
      return c > k && depth < 4 && declaredAfter(c + 1, depth + 1);
    }
    return postModifier(k);
  };
  /** `T public x`, `T[] memory a`, `L.T memory c` at `i` (`postModifiers`): a type before a declared name. */
  const typeBeforeName = (i: number): boolean => {
    if (d.postModifiers !== true) return false;
    const next = units[i + 1];
    if (next === undefined || next.kind === ID) return false;
    if (isText(next, "."))
      return units[i + 2]?.kind === ID && !isText(units[i - 1], ".") && declaredAfter(i + 3);
    return declaredAfter(i + 1);
  };

  /** `T[] x`, `T[][] x` at `i` (`commandCalls`: Prism leaves Groovy's types plain): an array type before a name. */
  const arrayBeforeName = (i: number): boolean => {
    if (d.commandCalls === undefined && d.operatorGenerics !== true) return false;
    const k = arrayEnd(i + 1);
    return k > i + 1 && units[k]?.kind === ID;
  };
  /** The unit after `[]`s from `k` (at most 4). */
  const arrayEnd = (k: number): number => {
    for (let m = 0; m < 4 && isPunct(units[k], "[") && partner[k] === k + 1; m++) k += 2;
    return k;
  };
  /**
   * `List<Map<K, V>> x`, `Point[] f(`, `String f(` at `i` (`commandCalls`): a capitalised type,
   * its type arguments (Prism's operators; `>>` closes two) and `[]`s, before a declared name or a
   * method's: the index of the type arguments' last unit (`i` without them); -1 otherwise.
   */
  const groovyType = (i: number): number => {
    const u = units[i]!;
    if (
      (d.commandCalls === undefined && d.operatorGenerics !== true) ||
      !(
        capital(u) ||
        // (Gradle's `int`, `void`: words in Prism's Gradle)
        (d.reservedWords !== undefined &&
          u.end - u.offset <= 7 &&
          isWordOf(u, host, d.typeKeywords))
      )
    )
      return -1;
    // (`GLib.List<T>`: a qualified type's capitalised parts)
    let head = i;
    for (let m = 0; m < 4 && isText(units[head + 1], ".") && units[head + 2]?.kind === ID; m++) {
      if (!capital(units[head + 2]!)) return -1;
      head += 2;
    }
    let end = head;
    if (isOp(units[head + 1], "<")) {
      let depth = 0;
      end = -1;
      for (let k = head + 1; k < n && k < head + SCAN; k++) {
        const u = units[k]!;
        if (u.kind === ID) continue;
        const t = u.text;
        if (t === "<" && u.type === "operator") depth++;
        else if (u.type === "operator" && closers(t) > 0) {
          depth -= closers(t);
          if (depth <= 0) {
            if (depth === 0) end = k;
            break;
          }
        } else if (!(
          t === "," ||
          t === "." ||
          t === "?" ||
          u.type === "class-name" ||
          // (Vala's `List<weak T>`, `Map<string, int>`; Groovy's `<T extends A>`)
          u.type === "keyword"
        ))
          break;
      }
      if (end < 0) return -1;
    }
    // (Vala's `T? x`, `T* p`, `T*[] a`)
    let q = end + 1;
    for (let m = 0; m < 2 && (isOp(units[q], "?") || isOp(units[q], "*")); m++) q++;
    const k = arrayEnd(q);
    const a = units[k];
    if (a === undefined || a.nl) return -1;
    if (a.kind === ID) return end > i || k > end + 1 ? Math.max(end, k - 1) : -1;
    return a.type === "function" && isPunct(units[k + 1], "(") ? end : -1;
  };

  /** A unit that starts a command call's argument (`commandCalls`): a name, a literal, `new`, ` [`. */
  const commandArgument = (k: number): boolean => {
    const u = units[k]!;
    if (u.kind === ID) return true;
    if (u.kind !== TOKEN) return false;
    const t = u.type;
    if (t === "keyword")
      return (
        u.text === "new" ||
        u.text === "this" ||
        u.text === "null" ||
        u.text === "super" ||
        d.commandCalls!.has(u.text)
      );
    if (t === "punctuation") return u.text === "[" && spaced(u);
    return (
      t === "string" ||
      t === "interpolation-string" ||
      t === "number" ||
      t === "boolean" ||
      t === "class-name" ||
      (t === "function" && isPunct(units[k + 1], "("))
    );
  };

  /** `_A`: a private type's name (`privateTypes`). */
  const privateType = (u: Unit): boolean => {
    const s = host[u.at] as string;
    if (s.charCodeAt(u.offset) !== 0x5f || u.end - u.offset < 2) return false;
    const c = s.charCodeAt(u.offset + 1);
    return c >= 0x41 && c <= 0x5a;
  };

  /** `Function(` at `k` (`functionTypes`): Prism's `Function` and its parameters. */
  const functionType = (k: number): boolean => {
    const u = units[k];
    if (
      u === undefined ||
      u.kind !== TOKEN ||
      u.type !== "class-name" ||
      !isPunct(units[k + 1], "(")
    )
      return false;
    // (Dart's class names hold their text: `["Function"]`)
    const content = tokenOf(u, host).content;
    return (
      content === "Function" ||
      (typeof content !== "string" && content.length === 1 && content[0] === "Function")
    );
  };

  /** `operator +`, `operator []=` before the unit at `k`: an operator's name. */
  const operatorBefore = (k: number): boolean => {
    for (let m = k - 1; m >= 0 && m >= k - 4; m--) {
      const u = units[m]!;
      if (isKeyword(u, "operator")) return m < k - 1;
      if (!(u.kind === OTHER || u.type === "operator" || isPunct(u, "[") || isPunct(u, "]")))
        return false;
    }
    return false;
  };

  /**
   * `_List<T> x`, `box<T> f(`, `_List<T> this.x` (`typeArguments`): a name Prism leaves plain,
   * its type arguments right after it, and a declared name (`a < b > c` compares nothing).
   */
  const genericHead = (i: number): boolean => {
    const g = units[i + 1];
    if (d.typeArguments === undefined || g === undefined || g.type !== d.typeArguments)
      return false;
    const u = units[i]!;
    if (g.at !== u.at + 1 || u.end !== (host[u.at] as string).length) return false;
    const a = units[i + 2];
    return (
      a !== undefined &&
      (a.kind === ID || isKeyword(a, "this") || (d.returnTypes === true && typeBefore(i + 1)))
    );
  };

  /**
   * The `>` closing an annotation's type arguments at `k` (`@A<T Function(U)>(`), within `SCAN`
   * (bracketed function types skipped); -1 otherwise.
   */
  const annotationAngle = (k: number): number => {
    let depth = 0;
    for (let m = k; m < n && m < k + SCAN; m++) {
      const u = units[m]!;
      if (isOp(u, "<")) depth++;
      else if (isOp(u, ">")) {
        if (--depth === 0) return m;
      } else if (isPunct(u, "(") || isPunct(u, "[")) {
        if (partner[m]! < m) return -1;
        m = partner[m]!;
      } else if (!(u.kind === ID || u.type === "class-name" || isText(u, ",") || isText(u, "?")))
        return -1;
    }
    return -1;
  };

  /** A name that starts with a capital letter (`A`-`Z`). */
  const capital = (u: Unit): boolean => {
    const c = (host[u.at] as string).charCodeAt(u.offset);
    return c >= 0x41 && c <= 0x5a;
  };

  /** A lambda's arrow at `k` (`->`, `=>`; Dart's `=` `>`). */
  const arrowAt = (k: number): boolean =>
    d.arrow !== undefined &&
    (isText(units[k], d.arrow) ||
      (d.splitArrow === true && isOp(units[k], "=") && isOp(units[k + 1], ">")));
  const typeModifiers = d.typeModifiers ?? TYPE_MODIFIERS;
  const annotation = d.annotation ?? "annotation";

  /** A brace lambda's parameters (`{ a: T -> }`: the `->` ends the type). */
  const braced = (f: Frame): boolean => f.close >= 0 && isPunct(units[partner[f.close]!], "{");

  /** The `(` of `@A(` (an annotation's arguments). */
  const annotationArguments = (f: Frame): boolean => {
    const o = f.close >= 0 ? partner[f.close]! : -1;
    return o > 0 && units[o - 1]!.kind === TOKEN && units[o - 1]!.type === "annotation";
  };

  /** A parameter's name: bound in its `(…)`, or (a lambda's `x ->`) in the frame it is in. */
  const declare = (u: Unit, f: Frame, lambda: boolean, i = -1): void => {
    if (!uses || glued(u, host)) return;
    // (a lambda's at a block's start, Scala's `{ x =>`: to the block's end)
    if (
      lambda &&
      f.bound < 0 &&
      !(f.role === Role.Block && f.close >= 0 && partner[f.close] === i - 1)
    )
      f.bound = scope.mark;
    scope.bind(nameOf(u, host), true, f.classId);
  };
  /** Whether a parameter's binding is visible here (a class's: not in its functions, lambdas). */
  const visible = (owner: number): boolean => {
    if (owner === 0) return true;
    const body = classBodies[owner];
    return classFns[owner] === fns && (body === undefined || body.decl !== 4);
  };
  /** The frame's waiting or expression-body bindings end (a statement's end: a local it declared hides). */
  const release = (f: Frame): void => {
    if (f.bound >= 0) {
      scope.unwind(f.bound);
      f.bound = -1;
    }
    f.waiting = false;
    f.classId = 0;
    f.inits = null;
    if (f.hide !== null) {
      for (const name of f.hide) scope.bind(name, false, 0);
      f.hide = null;
    }
    if (guard === f) guard = undefined;
  };
  /** A constructor's body starts: its initialising formals are its fields there (`this.x`). */
  const initsEnd = (f: Frame): void => {
    if (f.inits === null) return;
    for (const name of f.inits) scope.bind(name, false, 0);
    f.inits = null;
  };
  /** Hands the parameters visible now to the code streams inside a token. */
  const handOver = (t: Token): void => {
    if (typeof t.content === "string") return;
    const kind = d.lexicon.tokens[t.type];
    if (kind === TokenKind.Code) {
      const names = scope.parameters(ENV_MAX, visible);
      if (names !== undefined && names.length > 0) envs.set(t.content, names);
    } else if (kind === TokenKind.Holder) {
      for (const x of t.content) if (typeof x !== "string") handOver(x);
    }
  };

  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    const f = stack[stack.length - 1]!;
    const next = units[i + 1];
    const t = u.kind === ID ? "" : u.text;
    const justClosed = closed;
    closed = undefined;

    // ---- a statement's start at a line's start (Kotlin)
    if (
      d.lineStatements &&
      u.nl &&
      f.type !== Type.Inherit &&
      (f.role === Role.Block ||
        f.role === Role.ClassBody ||
        f.role === Role.EnumBody ||
        f.role === Role.Switch) &&
      f.angle === 0 &&
      i > typeUntil &&
      // (an import ends with its line: `import a.*`)
      (f.skip ||
        (!open(prev) &&
          !continues(u) &&
          // (`if (c)\n  x`: the condition's statement goes on)
          !(prev === units[i - 1] && isPunct(prev, ")") && condition(i - 1)) &&
          // (Scala's `class A(x: T)\n  extends B with C {`: the header goes on)
          !(
            d.headingKeywords !== undefined &&
            d.headingKeywords.size > 0 &&
            isKeyword(u) &&
            (d.headingKeywords.has(u.text) || typeModifiers.has(u.text))
          )))
    ) {
      f.type = Type.None;
      f.decl = 0;
      f.header = 0;
      f.typeName = false;
      f.alias = false;
      f.skip = false;
      f.start = true;
      f.pending = undefined;
      f.label = false;
      f.entries = false;
      f.cond = false;
      f.returns = false;
      f.command = false;
      if (f.role === Role.Switch) f.label = true;
      // (Groovy's enum constants end with their line: members follow)
      if (f.role === Role.EnumBody && d.commandCalls !== undefined && !isPunct(prev, "{"))
        f.role = Role.ClassBody;
      if (caseGuard === f) caseGuard = undefined;
      // (`if (c) a\n else b`: the expression goes on)
      if (uses && !isKeyword(u, "else")) release(f);
    }

    // ---- the end of a type
    if (f.type !== Type.None && f.type !== Type.Inherit && f.type !== Type.One) {
      const k = u.kind === TOKEN && u.type === "keyword" ? t : "";
      if (
        // (Scala's `=>` in a function type: a keyword `typeModifiers` keeps)
        (!(d.typeModifiers !== undefined && k !== "" && typeModifiers.has(k) && t === "=>") &&
          f.angle === 0 &&
          ((t === "," && f.type !== Type.Heading) ||
            t === "=" ||
            t === ";" ||
            t === "{" ||
            t === "=>" ||
            (t === "->" && f.role === Role.Params && braced(f)))) ||
        (k !== "" &&
          !typeModifiers.has(k) &&
          // (Apex's `implements A, System.Comparable`: a keyword qualifies a supertype)
          !(f.type === Type.Heading && d.heritageKeywords !== undefined && isText(next, ".")))
      ) {
        f.type = Type.None;
        f.angle = 0;
      }
    }
    if (f.type === Type.One && f.angle === 0 && u.kind !== ID && t !== "<" && t !== ".") {
      // `as? T`: the `?` before the type; `is T?`: after it
      if (!(t === "?" && (isKeyword(prev) || isText(prev, ">") || prev?.kind === ID))) {
        f.type = Type.None;
      }
    }

    // ---- closing brackets
    if (u.kind === TOKEN && u.type === "punctuation" && (t === ")" || t === "]" || t === "}")) {
      if (partner[i]! >= 0 && stack.length > 1) {
        let popped: Frame;
        do {
          popped = stack.pop()!;
          if (uses) {
            if (popped.fn) fns--;
            const around = stack[stack.length - 1]!;
            if (
              popped.close === i &&
              popped.role === Role.Params &&
              popped.binds &&
              (around.role === Role.Params ||
                (around.role === Role.Block &&
                  around.close >= 0 &&
                  partner[around.close] === partner[i]! - 1))
            ) {
              // Dart's `{required int a}`, `[int b]`, Kotlin's `{ (a, b) ->`: the list's own;
              // Scala's `{ (a, b) =>`: the block's
              if (popped.inits !== null) (around.inits ??= []).push(...popped.inits);
            } else if (popped.close === i && popped.role === Role.Params && popped.binds) {
              // a function's or a lambda's parameters: they wait for its body
              if (popped.bound >= 0) scope.unwind(popped.bound);
              if (around.bound < 0) around.bound = popped.mark;
              around.waiting = true;
              around.classId = popped.classId;
              around.inits = popped.inits;
            } else scope.unwind(popped.mark);
          }
        } while (popped.close !== i && stack.length > 1);
        const parent = stack[stack.length - 1]!;
        closed = popped;
        if (d.returnArrow !== undefined && popped.role === Role.Params && popped.flag)
          parent.returns = true;
        if (t === "}" && parent.type === Type.None) {
          // a method's, a property's or a nested class's body: the next member starts
          parent.start = true;
          parent.decl = 0;
          parent.fields = false;
        }
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    // (Scala's `package a.b {`: a package's code; `import a.{B, C}` stays an import)
    if (f.skip && d.importGroups === true && isPunct(u, "{") && spaced(u)) f.skip = false;
    if (f.skip) {
      if (t === ";") f.skip = false;
      else if (
        u.kind === TOKEN &&
        u.type === "punctuation" &&
        (t === "(" || t === "[" || t === "{")
      ) {
        const fr = frame(Role.Other, partner[i]!);
        fr.skip = d.importGroups === true;
        stack.push(fr);
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    // ---- Prism's type arguments: their plain names are types
    if (d.typeArguments !== undefined && u.kind === TOKEN && u.type === d.typeArguments)
      typeArguments(i, u);

    // ---- a type (and a generic call's type arguments)
    if (i <= typeUntil || f.type !== Type.None) {
      if (u.kind === ID) {
        // (`(x: Int) -> R`: a function type's parameter name)
        if (
          !(f.type === Type.Inherit && isText(next, ":") && !f.square) &&
          // (`mapping(address owner => uint)`: a key's name, `typeCalls`)
          !(f.flag && f.type === Type.Inherit && typeEnd(i - 1)) &&
          // (Solidity's `using L for T global;`)
          !(d.postModifiers === true && f.type === Type.Heading && typeEnd(i - 1)) &&
          !(d.packagePaths && isText(next, ".") && !capital(u)) &&
          // (`(int a, {bool b})`: a record's field names)
          !(
            d.recordTypes === true &&
            (isText(next, ",") || isPunct(next, ")") || isPunct(next, "}")) &&
            prev !== undefined &&
            (prev.kind === ID ||
              prev.type === "class-name" ||
              isText(prev, "?") ||
              closers(prev.text) > 0)
          ) &&
          !glued(u, host)
        )
          u.cls = "class-name";
        if (f.type === Type.One && f.angle === 0 && !isText(next, ".") && !isText(next, "<"))
          if (!isText(next, "?") || isText(units[i + 2], ".")) f.type = Type.None;
      } else if (t === "<") {
        if (i > typeUntil) f.angle++;
      } else if (closers(t) > 0) {
        // `>`, and Swift's `>>`, `>?`, `>!` (one operator each)
        if (i > typeUntil) f.angle = Math.max(0, f.angle - closers(t));
        if (
          f.type === Type.One &&
          f.angle === 0 &&
          !isText(next, ".") &&
          !isText(next, "?") &&
          t === ">"
        )
          f.type = Type.None;
      } else if (
        isPunct(u, "(") &&
        f.type === Type.Heading &&
        (isName(prev) || (d.squareGenerics && isPunct(prev, "]")))
      ) {
        // `: Base(x)`: the superclass constructor's arguments
        stack.push(frame(Role.Call, partner[i]!));
      } else if (isPunct(u, "(") || isPunct(u, "[")) {
        const fr = frame(Role.Other, partner[i]!, Type.Inherit);
        fr.square = d.squareGenerics === true && t === "[";
        fr.flag = typeCall(prev);
        stack.push(fr);
      } else if (isPunct(u, "{")) {
        stack.push(frame(Role.Block, partner[i]!));
      }
      prev2 = prev;
      prev = u;
      continue;
    }

    if (uses && u.kind === TOKEN) {
      if (u.text === "" && scope.size > 0) handOver(tokenOf(u, host));
      // Swift's `$0`: a closure's parameter, a token Obsidian leaves uncoloured
      else if (u.type === d.shortArguments && uncoloured(tokenOf(u, host))) u.cls = "parameter";
    }
    if (u.kind === ID) identifier(i, u, f, next);
    else if (u.kind === TOKEN && u.type === "keyword") keyword(i, u, f, next);
    else if (isPunct(u, "(")) paren(i, f, justClosed);
    else if (isPunct(u, "{")) brace(i, f, justClosed);
    else if (isPunct(u, "[")) {
      const close = partner[i]!;
      if (
        close >= 0 &&
        (units[i + 1]?.type === "attribute" ||
          // Vala's `[CCode (cname = "x")]` before a member (Prism's `class-name`)
          (d.colonHeritage === true &&
            f.start &&
            units[i + 1]?.type === "class-name" &&
            (f.role === Role.ClassBody || f.role === Role.Block)))
      ) {
        // a C# attribute `[A(…)]`, Prism's: the member or parameter starts after it
        prev2 = prev;
        prev = units[close]!;
        i = close;
        continue;
      }
      if (
        d.squareGenerics &&
        (isName(prev) || prev?.type === "builtin" || prev?.type === annotation)
      ) {
        // `f[T]`, `class C[T]`, `List[Int]`: type arguments, every name in them a type
        const fr = frame(Role.Other, close, Type.Inherit);
        fr.square = true;
        stack.push(fr);
        f.start = false;
        prev2 = prev;
        prev = u;
        continue;
      }
      // C#'s indexer `T this[int i]`
      const indexer = f.role === Role.ClassBody && f.decl === 1 && isKeyword(prev, "this");
      // Dart's optional parameters `f(a, [int b = 1])`
      const optional = d.optionalParams === true && f.role === Role.Params && f.state === 0;
      // Swift's subscripts take labelled arguments: `a[row: 1]`
      const subscript =
        d.labelArguments === true &&
        !optional &&
        (callee(prev) ||
          isKeyword(prev, "self") ||
          (prev !== undefined && prev.type === d.shortArguments));
      const fr = frame(
        indexer || optional ? Role.Params : subscript ? Role.Call : Role.Other,
        close,
      );
      if (d.patternTypes && caseGuard !== f) fr.label = f.label;
      stack.push(fr);
      if (indexer) f.decl = 4;
      if (!(f.state === 0 && f.role === Role.Params)) f.start = false;
    } else if (u.kind === TOKEN && u.type === annotation) {
      // `@A`, `@A(…)`, `@A<T Function(U)>(…)`: the member or parameter starts after it
      const o = isOp(next, "<") ? annotationAngle(i + 1) + 1 : i + 1;
      if (o > i && isPunct(units[o], "(") && partner[o]! >= 0) {
        stack.push(frame(Role.Call, partner[o]!));
        prev2 = units[o - 1];
        prev = units[o];
        i = o;
        continue;
      }
    } else other(i, u, f, justClosed);
    prev2 = prev;
    prev = u;
  }

  // ---- identifiers
  function identifier(i: number, u: Unit, f: Frame, next: Unit | undefined): void {
    if (
      d.wordModifiers !== undefined &&
      // (Solidity's are reserved words: `override {`)
      (next?.kind === ID ||
        isKeyword(next) ||
        next?.type === "class-name" ||
        d.postModifiers === true) &&
      u.end - u.offset <= 9 &&
      isWordOf(u, host, d.wordModifiers)
    )
      return; // keeps the start
    if (
      f.label &&
      d.caseGuards !== undefined &&
      caseGuard !== f &&
      (prev?.kind === ID || isPunct(prev, ")")) &&
      u.end - u.offset <= 5 &&
      isWordOf(u, host, d.caseGuards)
    ) {
      // Java's `case Foo f when f.x > n ->`: the guard, an expression
      caseGuard = f;
      f.start = false;
      return;
    }
    if (
      (d.wordParams !== undefined || d.wordHeaders !== undefined || d.typeCalls !== undefined) &&
      u.end - u.offset <= 9 &&
      ((d.wordParams !== undefined && isWordOf(u, host, d.wordParams) && isPunct(next, "(")) ||
        (d.wordParams !== undefined &&
          isWordOf(u, host, d.wordParams) &&
          isName(next) &&
          isPunct(units[i + 2], "(")) ||
        (d.wordHeaders !== undefined &&
          f.start &&
          isWordOf(u, host, d.wordHeaders) &&
          isName(next)) ||
        (isPunct(next, "(") && typeCall(u)))
    ) {
      // (Solidity's `catch (`, `catch Error(`, `error E(`: keywords Prism leaves plain; the start is kept)
      u.flag = f.start;
      return;
    }
    if (
      d.reservedWords !== undefined &&
      u.end - u.offset <= 12 &&
      isWordOf(u, host, d.reservedWords)
    ) {
      // Gradle's `return x`, `for (…)`, `class A {`: a keyword Prism leaves plain
      if (isWord(u, host, "class") || isWord(u, host, "interface") || isWord(u, host, "trait")) {
        f.pending = Role.ClassBody;
        f.typeName = true;
      } else if (isWord(u, host, "enum")) {
        f.pending = Role.EnumBody;
        f.typeName = true;
      }
      f.start = false;
      u.flag = false;
      return;
    }
    let cls: string | undefined;
    /** Groovy's `List<T> x`, `String f(` (`commandCalls`). */
    const gt = groovyType(i);
    const dotted =
      (isText(prev, ".") && !isText(prev2, ".")) ||
      isText(prev, "?.") ||
      // Dart's cascades `..x`, `?..x` (not a spread `...x`)
      (d.cascades === true &&
        isText(prev, ".") &&
        isText(prev2, ".") &&
        !isText(units[i - 3], "."));
    const call =
      (isPunct(next, "(") && !(d.lineStatements && next!.nl)) ||
      // D's `to!string(x)`, `map!(f)`
      (d.bangTemplates === true && isOp(next, "!") && !spaced(next!)) ||
      (d.trailingLambdas &&
        !f.cond &&
        isPunct(next, "{") &&
        !next!.nl &&
        // `a infix {`: an infix function's name, no call of its own
        !(
          prev !== undefined &&
          !u.nl &&
          (prev.kind === ID || isPunct(prev, ")") || isPunct(prev, "}") || isPunct(prev, "]"))
        ));
    const start = f.start;
    f.start = false;
    u.flag = start;
    /** A name this declares (no use). */
    let declared = false;
    if (
      f.typeName &&
      (next?.kind === ID || next?.type === "class-name" || isKeyword(next, "const")) &&
      isWord(u, host, "type")
    ) {
      // Dart's `extension type X(int v)`: the name follows
    } else if (f.typeName && isOp(next, "=") && !f.alias && d.templateParams === true) {
      // D's `enum x = 1`: a constant
      f.typeName = false;
      f.pending = undefined;
    } else if (f.typeName) {
      // `class X`, `class X<T>`
      cls = "class-name";
      f.typeName = false;
      if (isOp(next, "<")) typeUntil = Math.max(typeUntil, angleClose(units, i + 1, true));
    } else if (
      d.thisParams &&
      f.role === Role.ClassBody &&
      (start || isKeyword(prev, "const")) &&
      isText(next, ".") &&
      isName(units[i + 2]) &&
      isPunct(units[i + 3], "(")
    ) {
      // Dart's named constructor `_Impl._(`, `PCG32.seeded(`: its class's name
      cls = "class-name";
    } else if (d.enumCases && f.entries && start) {
      // `case a, b(T)`: enum cases
      cls = "property";
    } else if (
      d.declaredNames &&
      f.header === 1 &&
      isKeyword(prev) &&
      d.functionKeywords.has(prev!.text)
    ) {
      // `def f`
      cls = "function";
    } else if (
      postfix &&
      (f.decl === 1 || f.header === 1) &&
      !dotted &&
      // right after `val`, `fun`, `fun <T>` (`if let a, b.c(`, `!b.c`: an expression)
      (isKeyword(prev) || isText(prev, ">")) &&
      (isText(next, ".") || isOp(next, "<") || (isText(next, "?") && isText(units[i + 2], ".")))
    ) {
      // `val T.x`, `fun T.f()`, `fun List<T>.f()`: the receiver's type
      cls = "class-name";
      if (isOp(next, "<")) typeUntil = Math.max(typeUntil, angleClose(units, i + 1, false));
    } else if (
      postfix &&
      f.decl === 1 &&
      d.declLists &&
      isText(prev, ",") &&
      (isText(next, ".") || isText(next, "?.") || isPunct(next, "("))
    ) {
      // Swift's `if let a, b.c(a)`: an expression after the declaration's `,`
      f.decl = 3;
      if (call) cls = "function";
    } else if (postfix && f.decl === 1) {
      // `val x`: a field in a class body, a local elsewhere
      if (d.patternTypes && isPunct(next, "(")) {
        // Scala's `val Some(x) = …`: an extractor
        if (capital(u)) cls = "class-name";
      } else if (f.role === Role.ClassBody) cls = "property";
      else if (uses && scope.size > 0) {
        const b = scope.lookup(u, host);
        // `val x = x`: the local hides the parameter after its declaration (in a pattern,
        // `case .a(let x)`, for the rest of the parameter's scope)
        if (b !== undefined && b.param) {
          if (f.role === Role.Block) (f.hide ??= []).push(nameOf(u, host));
          else b.param = false;
        }
      }
      declared = true;
      f.decl = 2;
    } else if (
      d.thisParams &&
      f.role === Role.Params &&
      f.state === 0 &&
      dotted &&
      (isKeyword(prev2, "this") || isKeyword(prev2, "super"))
    ) {
      // `A(this.x)`: a parameter that initialises a field (visible in the initializer list)
      cls = "parameter";
      f.state = 1;
      if (uses && !glued(u, host) && isKeyword(prev2, "this")) {
        declare(u, f, false);
        (f.inits ??= []).push(nameOf(u, host));
      }
    } else if (
      d.postModifiers === true &&
      f.role === Role.Params &&
      f.state === 0 &&
      (dotted ? !isText(prev2, ")") : !typeEnd(i - 1))
    ) {
      // Solidity's `(IERC20 t)`, `returns (T[] memory, L.T)`: a name with no type before it is a type
      cls = "class-name";
    } else if (f.role === Role.Params && f.state === 0 && !dotted) {
      if (postfix) {
        if (
          isText(next, ":") ||
          isText(next, ",") ||
          isText(next, "->") ||
          isOp(next, "=") ||
          i + 1 === f.close ||
          (d.lambdaArrow !== undefined && isText(next, d.lambdaArrow))
        ) {
          cls = "parameter";
          f.state = 1;
          declare(u, f, false);
        } else if (
          d.argumentLabels &&
          (next?.kind === ID ||
            next?.type === "omit" ||
            (next?.type === "class-name" && isText(units[i + 2], ":")))
        ) {
          // `label name: T`: the argument label
          cls = "parameter";
        }
      } else if (
        f.types &&
        !typeEnd(i - 1) &&
        (isText(next, ",") || i + 1 === f.close || isText(next, "?"))
      ) {
        // `Function(int, String?)`: a function type's parameters' types
        cls = "class-name";
        f.state = 1;
      } else if (
        isText(next, ",") ||
        isOp(next, "=") ||
        i + 1 === f.close ||
        (isPunct(next, "[") &&
          isPunct(units[i + 2], "]") &&
          !typeBeforeName(i) &&
          !arrayBeforeName(i)) ||
        // (Groovy's `{ a, b -> }`)
        (d.braceLambdas && isText(next, "->") && braced(f)) ||
        // (Dart's old default `{bool b: false}`)
        (d.optionalParams === true && isText(next, ":") && braced(f))
      ) {
        cls = "parameter";
        f.state = 1;
        declare(u, f, false);
      } else if (d.optionalParams && isPunct(next, "(") && f.close >= 0) {
        // Dart's `void f(void action(K key))`: a function-typed parameter
        cls = "parameter";
        declare(u, f, false);
      } else if (
        next?.kind === ID ||
        nullableName(i) ||
        (d.returnTypes && typeBefore(i)) ||
        genericHead(i) ||
        typeBeforeName(i) ||
        arrayBeforeName(i) ||
        gt >= 0 ||
        // Dart's `A(int this.x, T super.y)`
        (d.thisParams === true &&
          (isKeyword(next, "this") || isKeyword(next, "super")) &&
          isText(units[i + 2], "."))
      ) {
        cls = "class-name";
      }
    } else if (f.label && caseGuard !== f) {
      // a case label: its pattern's names stay plain
      if (dotted) cls = call ? "function" : "property-access";
      else if (d.privateTypes && isText(next, ".") && privateType(u)) cls = "class-name";
      // (Scala's `case Some(x)`: an extractor's type)
      else if (d.patternTypes && isPunct(next, "(") && capital(u)) cls = "class-name";
    } else if (
      d.infix &&
      !dotted &&
      !u.nl &&
      prev === units[i - 1] &&
      infixAt !== i - 1 &&
      operand(i - 1)
    ) {
      // `xs map (f)`: an infix method's name stays plain (the name after it is an operand)
      infixAt = i;
    } else if (
      d.labelArguments &&
      ((f.role === Role.Call && f.state === 0) ||
        // Groovy's `apply plugin: 'java'`, `f a, key: v`
        (f.command &&
          (isText(prev, ",") ||
            prev?.cls === "function" ||
            (isKeyword(prev) && d.commandCalls!.has(prev!.text))))) &&
      !dotted &&
      isText(next, ":")
    ) {
      // `f(name: value)`
      cls = "parameter";
    } else if (
      d.accessors !== undefined &&
      !dotted &&
      !call &&
      isKeyword(prev) &&
      d.accessors.has(prev!.text)
    ) {
      // Dart's `get x =>`, `get x {`: a getter (`set x(`: a setter's call colour)
      cls = "property";
    } else if (
      d.postModifiers === true &&
      f.waiting &&
      !dotted &&
      !call &&
      (isPunct(next, "{") || isText(next, ";") || next?.kind === ID || isKeyword(next))
    ) {
      // `) public onlyOwner {`: a modifier's invocation
      cls = "function";
    } else if (
      d.commandCalls !== undefined &&
      !call &&
      f.role === Role.Block &&
      (start || (dotted && prev2 !== undefined && prev2.kind === ID && prev2.flag)) &&
      next !== undefined &&
      !next.nl &&
      commandArgument(i + 1) &&
      !(gt >= 0 && !dotted) &&
      // (Gradle's `int x`: Prism's Groovy keywords are plain)
      !(
        d.reservedWords !== undefined &&
        u.end - u.offset <= 7 &&
        isWordOf(u, host, d.typeKeywords)
      ) &&
      !(next.kind === ID && ((capital(u) && !dotted) || isOp(units[i + 2], "=")))
    ) {
      // Groovy's `println x`, `obj.method arg`: a command call
      cls = "function";
      f.command = true;
    } else if (
      f.command &&
      !dotted &&
      !u.nl &&
      prev !== undefined &&
      prev.kind === TOKEN &&
      (prev.type === "string" ||
        prev.type === "interpolation-string" ||
        prev.type === "number" ||
        prev.type === "boolean") &&
      next !== undefined &&
      !next.nl &&
      commandArgument(i + 1)
    ) {
      // Groovy's command chain `id "a" version "1"`: `version` is called on `id`'s result
      cls = "function";
    } else if (call) {
      cls = "function";
    } else if (d.functionTypes && !dotted && functionType(i + 1)) {
      // `int Function(`, `void Function()?`: a function type's return type
      cls = "class-name";
    } else if (
      d.typeOperators !== undefined &&
      prev?.type === "operator" &&
      d.typeOperators.has(prev.text) &&
      !isText(next, ".")
    ) {
      // `x as int`, `x is double`
      cls = "class-name";
    } else if (d.squareGenerics && isPunct(next, "[")) {
      // `f[T](x)`, `x.asInstanceOf[T]`: a generic method
      cls = "function";
    } else if (d.genericCalls && isOp(next, "<") && genericCall(i)) {
      cls = "function";
    } else if (
      d.returnTypes &&
      next?.type === "generics" &&
      isPunct(units[i + 2], "(") &&
      !units[i + 2]!.nl
    ) {
      // Dart's `f<T>(`: Prism's `generics`, then the arguments
      cls = "function";
    } else if (
      !postfix &&
      f.role === Role.ClassBody &&
      (f.decl === 1 ||
        // Groovy's `private static final x = 1`: modifiers, no type
        (d.commandCalls !== undefined &&
          f.decl === 0 &&
          gt < 0 &&
          !isPunct(next, "[") &&
          isKeyword(prev) &&
          d.modifiers.has(prev!.text))) &&
      !dotted &&
      declares(i)
    ) {
      cls = "property";
      f.decl = 2;
      f.fields = true;
    } else if (
      dotted &&
      !postfix &&
      f.role === Role.ClassBody &&
      f.decl === 1 &&
      (isPunct(next, "{") || isText(next, "=>"))
    ) {
      // C#'s `bool ICollection.IsSynchronized { get … }`: a property's name
      cls = "property";
      f.decl = 2;
    } else if (dotted) {
      cls = "property-access";
    } else if (d.methodReferences && isText(prev, "::")) {
      cls = "function";
    } else if (d.methodReferences && postfix && isText(next, "::") && capital(u)) {
      // `T::class`, `T::f` (`x::class`, `x::f` take a value's)
      cls = "class-name";
    } else if (
      d.patternTypes &&
      start &&
      f.role === Role.Block &&
      f.close >= 0 &&
      partner[f.close] === i - 1 &&
      isText(next, ":") &&
      typedLambda(i + 2) > 0
    ) {
      // Scala's `{ x: (A, B) => …`: a lambda's typed parameter (its type up to the arrow)
      cls = "parameter";
      declare(u, f, true, i);
      typeUntil = Math.max(typeUntil, typedLambda(i + 2) - 1);
    } else if (arrowAt(i + 1) && !(start && isWord(u, host, "init"))) {
      // (C#'s `init => …` is an accessor)
      cls = "parameter";
      declare(u, f, true, i);
    } else if (
      f.role === Role.Call &&
      isOp(next, "=") &&
      ((f.state === 0 && (d.namedArguments || annotationArguments(f))) ||
        // Apex's `@A(a=1 b='x')`: no commas
        // (Prism's `class-name` may hold the value before it: `required=false label=`)
        (prev !== undefined &&
          (operandEnd(prev) || prev.type === "class-name") &&
          annotationArguments(f)))
    ) {
      cls = "parameter";
    } else if (
      f.role === Role.Init &&
      start &&
      (isOp(next, "=") || (d.structArguments === true && isText(next, ":")))
    ) {
      cls = "property";
    } else if (f.role === Role.EnumBody && start) {
      cls = "property";
    } else if (
      f.role === Role.Other &&
      f.flag &&
      typeEnd(i - 1) &&
      (isText(next, ",") || i + 1 === f.close)
    ) {
      // `(int a, string b) t`: a tuple's element names
      cls = "property";
    } else if (
      !postfix &&
      (((next?.kind === ID ||
        nullableName(i) ||
        (d.returnTypes && typeBefore(i)) ||
        genericHead(i) ||
        typeBeforeName(i) ||
        arrayBeforeName(i) ||
        gt >= 0) &&
        (((f.role === Role.Block || (d.returnTypes && f.role === Role.Switch && !f.label)) &&
          (start ||
            // Dart's `final int x`
            (d.returnTypes === true && isKeyword(prev) && d.typeKeywords.has(prev!.text)))) ||
          (f.role === Role.ClassBody && f.decl <= 1) ||
          // Solidity's `(T memory a, U b) = …`
          (d.postModifiers === true &&
            f.role === Role.Other &&
            (isPunct(prev, "(") || isText(prev, ","))))) ||
        (f.role === Role.ClassBody &&
          f.decl <= 1 &&
          (isKeyword(next, "operator") || isKeyword(next, "this") || keywordName(i + 1))))
    ) {
      // `T name`: a type Prism misses (it finds those with a capital letter)
      cls = "class-name";
    }
    if (uses && scope.size > 0 && !dotted) {
      if (cls === undefined) {
        if (!declared) cls = use(i, u, f, next, start);
      } else if (cls === "property" && f.role === Role.ClassBody) {
        // a field of a class inside the function (`new T() { int a; }`): its members' `a`
        const b = scope.lookup(u, host);
        if (b !== undefined && b.param) scope.bind(nameOf(u, host), false, 0);
      }
    }
    if (cls === "class-name" && gt > i) typeUntil = Math.max(typeUntil, gt);
    // (a piece of a name Prism split is no name: its class is dropped, its role kept)
    if (cls !== undefined && !glued(u, host)) u.cls = cls;
    if (f.role === Role.Call) f.state = 1;
    if (!postfix && f.role === Role.ClassBody && cls === "class-name" && f.decl <= 1) f.decl = 1;
  }

  /**
   * A plain name where parameters are visible: `parameter` if it is one's use; a declaration that
   * hides one binds (see "Parameter uses").
   */
  function use(
    i: number,
    u: Unit,
    f: Frame,
    next: Unit | undefined,
    start: boolean,
  ): string | undefined {
    const b = scope.lookup(u, host);
    if (b === undefined || !visible(b.owner)) return undefined;
    // (a case pattern, a parameter list's types, a label `x:`, `break x`)
    // Scala's `x <- xs`: a generator's variable (to be sure, for the rest of the parameter's scope)
    if (d.patternTypes === true && isText(next, "<-")) {
      b.param = false;
      return undefined;
    }
    if (f.label && d.patternTypes === true && caseGuard !== f) {
      // `case x =>`, `case Some(x) if …`, `case (a, b)`: a pattern's variable
      if (
        (isKeyword(prev, "case") || isPunct(prev, "(") || isText(prev, ",")) &&
        (next === undefined ||
          isKeyword(next, "=>") ||
          isKeyword(next, "if") ||
          isText(next, ",") ||
          isPunct(next, ")") ||
          isText(next, ":") ||
          isText(next, "@"))
      )
        b.param = false;
      return undefined;
    }
    if (d.expressionPatterns === true) {
      if (
        labelBinds &&
        labelFrame !== undefined &&
        labelFrame.label &&
        caseGuard !== labelFrame &&
        stack[labelDepth - 1] === labelFrame
      ) {
        // `case let .a(x)`, `case .a(let x), .b(x)`: the label's variables (to be sure, for the
        // rest of the parameter's scope); without `let`, `case n:` and `case .a(n)` are uses
        b.param = false;
        return undefined;
      }
    } else if (f.label && d.expressionCases !== true && caseGuard !== f) {
      // `case int x`, `case var x`: a pattern's variable hides the parameter (to be sure, for the
      // rest of its scope)
      if (
        postfix
          ? isKeyword(prev, "let") || isKeyword(prev, "var")
          : typeEnd(i - 1) || prev?.kind === ID
      )
        b.param = false;
      return undefined;
    }
    if (f.role === Role.Params && f.state === 0) return undefined;
    // Dart's `A(x) : x = x {`: an initializer's field
    if (f.waiting && isOp(next, "=") && (isText(prev, ":") || isText(prev, ","))) return undefined;
    if (start && isText(next, ":")) return undefined;
    if (
      isKeyword(prev) &&
      (prev!.text === "break" || prev!.text === "continue" || prev!.text === "goto")
    )
      return undefined;
    if (
      postfix &&
      isKeyword(next, "in") &&
      (isKeyword(prev, "for") || (isPunct(prev, "(") && isKeyword(units[i - 2], "for")))
    ) {
      // `for (x in xs)`: hides the parameter (for the rest of its scope, to be sure)
      b.param = false;
      return undefined;
    }
    if (!postfix && localDeclaration(i, f, next)) {
      // `int x = …`, `var x`, `Foo x` (a pattern): hides the parameter (in a `for (…)`'s
      // declarations, for the rest of its scope)
      if (b.param) {
        if (f.role === Role.Block && (f.close < 0 || isPunct(units[f.close], "}")))
          scope.bind(nameOf(u, host), false, 0);
        else b.param = false;
      }
      return undefined;
    }
    if (!postfix && f.role === Role.Other && (isText(next, ",") || i + 1 === f.close)) {
      // `var (a, b) = r`: a pattern's variables
      const o = partner[f.close]!;
      if (
        o > 0 &&
        isPunct(units[o], "(") &&
        isKeyword(units[o - 1]) &&
        d.typeKeywords.has(units[o - 1]!.text)
      ) {
        b.param = false;
        return undefined;
      }
    }
    return b.param ? "parameter" : undefined;
  }

  /** `T x =`, `var x;`, `T x,`, `T x)`, `T x :`, `T x in`: a name a type declares. */
  function localDeclaration(i: number, f: Frame, next: Unit | undefined): boolean {
    if (!typeEnd(i - 1)) return false;
    if (next === undefined) return true;
    if (next.kind === ID) return false;
    const t = next.text;
    return (
      t === "=" ||
      t === ";" ||
      t === "," ||
      t === ")" ||
      (t === ":" && f.role !== Role.Block) ||
      t === "in" ||
      t === "&&" ||
      t === "||"
    );
  }

  /**
   * The operator closing type arguments with a record type at the `<` at `i` (`recordTypes`),
   * after a type's name (`Future<(int, int)>`) or where an operand starts (`<(int, int)>[]`), and
   * before a declared name or a literal; -1 otherwise. Within `SCAN`: names, types, `,`, `?`, `.`,
   * brackets, nested `<…>` (`>>` closes two).
   */
  function recordAngle(i: number): number {
    const p = units[i - 1];
    const before = host[units[i]!.at - 1];
    const glue =
      typeof before !== "string" ||
      (before.length > 0 && !isSpaceCode(before.charCodeAt(before.length - 1)));
    const literal =
      isPunct(units[i + 1], "(") &&
      (p === undefined ||
        isOp(p, "=") ||
        isPunct(p, "(") ||
        isPunct(p, "[") ||
        isText(p, ",") ||
        isText(p, ":") ||
        isKeyword(p, "return"));
    if (!literal && !(glue && p !== undefined && (p.type === "class-name" || p.kind === ID)))
      return -1;
    let angle = 0;
    let depth = 0;
    let record = false;
    for (let k = i; k < n && k < i + SCAN; k++) {
      const u = units[k]!;
      if (u.kind === ID) continue;
      const t = u.text;
      if (u.kind === TOKEN && (u.type === "class-name" || u.type === "generics")) continue;
      if (t === "<") angle++;
      else if (closers(t) > 0 && u.type === "operator") {
        if (depth !== 0) return -1;
        angle -= closers(t);
        if (angle < 0) return -1;
        if (angle === 0) {
          if (!record) return -1;
          const a = units[k + 1];
          return a !== undefined &&
            (literal
              ? isPunct(a, "[") || isPunct(a, "{") || isPunct(a, "(")
              : a.kind === ID || a.type === "function" || isText(a, "?"))
            ? k
            : -1;
        }
      } else if (t === "(" || t === "{") {
        if (t === "(") record = true;
        depth++;
      } else if (t === ")" || t === "}") {
        if (--depth < 0) return -1;
      } else if (!(
        t === "," ||
        t === "?" ||
        t === "." ||
        (u.kind === TOKEN && u.type === "keyword" && (t === "void" || t === "dynamic"))
      ))
        return -1;
    }
    return -1;
  }

  /**
   * Prism's type arguments `<…>` (`typeArguments`): their plain names are `class-name`, unless
   * they are a comparison's: after an operand and a space (`a < b, c > d`), or with `&&` in them
   * (Dart's grammar takes `i < n && j > m` for type arguments).
   */
  function typeArguments(i: number, u: Unit): void {
    const content = tokenOf(u, host).content;
    if (typeof content === "string") return;
    const before = host[u.at - 1];
    if (
      typeof before === "string" &&
      before.length > 0 &&
      isSpaceCode(before.charCodeAt(before.length - 1)) &&
      i > 0 &&
      operandEnd(units[i - 1]!)
    )
      return;
    for (let k = 0; k + 1 < content.length; k++) {
      const a = content[k]!;
      const b = content[k + 1]!;
      if (
        typeof a !== "string" &&
        typeof b !== "string" &&
        a.type === "operator" &&
        b.type === "operator" &&
        a.content === "&" &&
        b.content === "&"
      )
        return;
    }
    nameAll(content, d.lexicon.ascii, "class-name");
  }

  /** `f<T>(`, `f<T> {`: a generic call (its type arguments up to `typeUntil`). */
  function genericCall(i: number): boolean {
    const c = angleClose(
      units,
      i + 1,
      false,
      d.operatorGenerics === true ? d.typeKeywords : undefined,
    );
    const after = c >= 0 ? units[c + 1] : undefined;
    if (
      after === undefined ||
      after.nl ||
      !(isPunct(after, "(") || (d.trailingLambdas && isPunct(after, "{")))
    )
      return false;
    typeUntil = c;
    return true;
  }

  /**
   * The arrow after a typed lambda parameter's type from `k` (Scala's `{ x: (A, B) =>`): names,
   * types, `.`, `,`, `?`, brackets (a function type's `=>` in them), within `SCAN`; -1 otherwise
   * (`{ x: Int }` ascribes a type).
   */
  function typedLambda(k: number): number {
    let depth = 0;
    for (let m = k; m < n && m < k + SCAN; m++) {
      const u = units[m]!;
      if (u.kind === ID) continue;
      const t = u.text;
      if (t === d.arrow && u.type === "keyword") {
        if (depth === 0) return m > k ? m : -1;
      } else if (t === "(" || t === "[") depth++;
      else if (t === ")" || t === "]") {
        if (--depth < 0) return -1;
      } else if (!(
        t === "." ||
        t === "," ||
        t === "?" ||
        u.type === "class-name" ||
        u.type === "builtin"
      ))
        return -1;
    }
    return -1;
  }

  /** `remove(`: a keyword (not a modifier or a type) and a `(`, a method's name in a class body. */
  function keywordName(k: number): boolean {
    const u = units[k];
    if (u === undefined || !isKeyword(u) || !isPunct(units[k + 1], "(")) return false;
    const t = u.text;
    return (
      ((bits.get(t) ?? 0) & (MODIFIER | TYPE)) === 0 &&
      t !== "this" &&
      t !== "base" &&
      t !== "super" &&
      t !== "operator" &&
      t !== "new"
    );
  }

  /** A unit after a type's keyword that makes the keyword a name (`extension,`, `extension in`). */
  function named(next: Unit): boolean {
    if (next.kind === ID) return false;
    const t = next.text;
    if (next.type === "keyword") return t === "in" || t === "is" || t === "as";
    return t === "," || t === ")" || t === ";" || t === "]" || t === "=" || t === ".";
  }

  function keyword(i: number, u: Unit, f: Frame, next: Unit | undefined): void {
    const k = u.text;
    // (Scala's `=>` keyword: a lambda's expression body starts)
    if (uses && k === d.arrow && f.bound >= 0) f.waiting = false;
    const is = bits.get(k) ?? 0;
    // Gradle's `apply plugin: 'java'`: a keyword as a command call's name
    if (
      d.commandCalls !== undefined &&
      f.start &&
      f.role === Role.Block &&
      d.commandCalls.has(k) &&
      next !== undefined &&
      !next.nl
    )
      f.command = true;
    if (f.label && d.caseGuards !== undefined && caseGuard !== f && d.caseGuards.has(k)) {
      // `case x if …`, `case let x where …`: the guard, an expression
      caseGuard = f;
      f.start = false;
      return;
    }
    if (f.label && (k === "let" || k === "var")) labelBinds = true;
    if (d.patternTypes && f.label && k === d.arrow) {
      // Scala's `case x: T =>`: the pattern ends
      if (caseGuard === f) caseGuard = undefined;
      f.label = false;
      f.type = Type.None;
      return;
    }
    if (d.lambdaArrow !== undefined && k === d.lambdaArrow && f.role === Role.Params && braced(f)) {
      // Swift's `{ a, b in`: the closure's parameters end, statements follow
      f.role = Role.Block;
      f.start = true;
      // (destructured `{ (a, b) in`: to the closure's end)
      f.bound = -1;
      f.waiting = false;
      return;
    }
    // `Foo.class`, `T::class`: a class literal, no declaration
    if (k === "class" && (isText(prev, ".") || isText(prev, "::"))) return;
    if ((is & (CLASS | TYPE_NAME | ENUM)) !== 0 && next !== undefined && named(next)) {
      // Dart's `f(a, extension, b)`, `for (final extension in xs)`; C#'s `where T : class, new()`:
      // a contextual keyword as a name or a constraint, no declaration
      f.start = false;
      return;
    }
    if (postfix && f.role === Role.Params && f.state === 0 && isText(next, ":")) {
      // Kotlin's `data: T`, `override: T`: a keyword as a parameter's name (its type follows)
      f.state = 1;
      return;
    }
    if ((is & MODIFIER) !== 0) return; // keeps the start
    if (
      d.classModifier &&
      (is & CLASS) !== 0 &&
      isKeyword(next) &&
      ((bits.get(next!.text) ?? 0) & (FUNCTION | DECL)) !== 0
    )
      return;
    if (d.enumCases && k === "case" && f.role === Role.ClassBody) {
      // `case a, b`: enum cases (Scala's `case class X` names a class)
      f.entries = true;
      f.start = true;
      return;
    }
    if (f.start && (is & IMPORT) !== 0) {
      // (Scala's `package object X {`: an object)
      if (!(d.packagePaths === true && next !== undefined && packageObject(next))) f.skip = true;
      return;
    }
    if ((is & TYPE) !== 0) {
      if (d.keywordGenerics === true && isOp(next, "<"))
        // `List<Id> x`, `(Map<Id, T>) y`: its type arguments
        typeUntil = Math.max(typeUntil, angleClose(units, i + 1, false));
      f.start = false;
      if (f.role === Role.ClassBody && f.decl <= 1) f.decl = 1;
      return;
    }
    if (
      (is & HERITAGE) !== 0 &&
      !isText(prev, ".") &&
      !isText(prev, "?.") &&
      (next?.kind === ID ||
        next?.type === "class-name" ||
        // (Solidity's `is ERC20("T", "T"), Ownable`)
        (next?.type === "function" && isPunct(units[i + 2], "(")) ||
        // (Apex's `implements System.Comparable`)
        (isKeyword(next) && isText(units[i + 2], ".")))
    ) {
      // `extends _Base`, `implements int, _I`, `on _E catch`: supertypes up to the `{`
      f.start = false;
      f.type = Type.Heading;
      f.angle = 0;
      return;
    }
    f.start = false;
    if ((is & CONDITION) !== 0 && f.role !== Role.Params) {
      f.cond = true;
      if (k === "guard") guard = f;
    }
    if (
      f.role === Role.Params &&
      f.state === 0 &&
      postfix &&
      (is & DECL) === 0 &&
      // (Swift's `for name: T`: a keyword as an argument label)
      !(d.argumentLabels && next?.kind === ID)
    )
      f.state = 1;
    if ((is & CLASS) !== 0 && f.pending !== Role.EnumBody) f.pending = Role.ClassBody;
    if ((is & ENUM) !== 0) f.pending = Role.EnumBody;
    if ((is & HEADER) !== 0 && !(d.dottedKeywords && isText(prev, ".")))
      // (a record's: 3, its parameters bind nothing; `record struct` stays one)
      f.header = (is & FUNCTION) !== 0 ? 1 : f.header === 3 || k === "record" ? 3 : 2;
    if ((is & TYPE_NAME) !== 0) {
      f.typeName = true;
      f.alias = (is & ALIAS) !== 0;
    }
    if (postfix && (is & DECL) !== 0 && f.role !== Role.Params) f.decl = 1;
    if (postfix && (is & TYPE_AFTER) !== 0) {
      f.type = Type.One;
      f.angle = 0;
    }
    if (
      (is & CASE) !== 0 &&
      !(d.patternTypes && (isKeyword(next, "class") || isKeyword(next, "object")))
    ) {
      f.label = true;
      labelFrame = f;
      labelDepth = stack.length;
      labelBinds = false;
      if (caseGuard === f) caseGuard = undefined;
    }
    if (postfix && (is & HEADING) !== 0) {
      f.type = Type.Heading;
      f.angle = 0;
    }
    if (postfix && f.header === 1 && isOp(next, "<")) {
      // `fun <T : A> f(`
      typeUntil = Math.max(typeUntil, angleClose(units, i + 1, true));
    }
  }

  function paren(i: number, f: Frame, justClosed: Frame | undefined): void {
    const close = partner[i]!;
    let role = Role.Other;
    let type = Type.None;
    let flag = false;
    // (Dart's `f<T>(`: the name before Prism's `generics`)
    const generic =
      prev?.type === "generics" &&
      isName(prev2) &&
      // (Java's `new Iterator<T>() {`: an anonymous class's)
      (d.returnTypes === true || isKeyword(units[i - 3], "new"));
    const p = generic ? prev2 : prev;
    const p2 = generic ? units[i - 3] : prev2;
    /** Where `p` is. */
    const at = generic ? i - 2 : i - 1;
    // Swift's `super.init(`: a member's call
    const member = d.dottedKeywords === true && isKeyword(p) && isText(p2, ".");
    let types = false;
    /** Params: its names are bound for a body (not a class's header, a function type's). */
    let binds = true;
    let classId = 0;
    if (close < 0) {
      role = Role.Other;
    } else if (d.templateParams === true && i === templateEnd + 1) {
      // D's `T f(T)(T a)`: the function's parameters after its template's
      role = Role.Params;
      flag = true;
    } else if (
      d.templateParams === true &&
      (f.role === Role.Block || f.role === Role.ClassBody) &&
      isName(p) &&
      ((isPunct(units[close + 1], "(") && typeEnd(at - 1)) ||
        (f.pending !== undefined && (p!.type === "function" || p!.cls === "class-name")))
    ) {
      // D's `T f(T)(…)`, `struct S(T) {`: a template's parameters
      type = Type.Inherit;
      if (isPunct(units[close + 1], "(")) templateEnd = close;
    } else if (d.templateParams === true && isKeyword(p, "this") && f.role === Role.ClassBody) {
      // D's `this(int a) {`: a constructor
      role = Role.Params;
      flag = true;
    } else if (typeCall(p)) {
      // `mapping(address => T)`: a type
      type = Type.Inherit;
      flag = true;
    } else if (d.functionTypes && functionType(i - 1)) {
      // `Function(int a, String)`: a function type's parameters
      role = Role.Params;
      types = true;
    } else if (member) {
      role = Role.Call;
    } else if (d.forDeclarations && isKeyword(p, "for")) {
      // `for (int i = 0; …)`: declarations as in a block
      role = Role.Block;
    } else if (isKeyword(p) && d.paramKeywords.has(p!.text)) {
      role = Role.Params;
    } else if (
      d.wordParams !== undefined &&
      ((p?.kind === ID && p.end - p.offset <= 9 && isWordOf(p, host, d.wordParams)) ||
        (isName(p) &&
          p2?.kind === ID &&
          p2.end - p2.offset <= 9 &&
          isWordOf(p2, host, d.wordParams)))
    ) {
      // Solidity's `catch (bytes memory reason)`, `catch Error(string memory reason)`
      role = Role.Params;
    } else if (d.postModifiers === true && f.waiting && callee(p)) {
      // Solidity's `) public onlyOwner(a) {`: a modifier's invocation
      role = Role.Call;
    } else if (
      d.wordHeaders !== undefined &&
      isName(p) &&
      p2?.kind === ID &&
      p2.flag &&
      p2.end - p2.offset <= 9 &&
      isWordOf(p2, host, d.wordHeaders)
    ) {
      // Solidity's `error E(uint a);`: parameters of no code
      role = Role.Params;
      binds = false;
    } else if (f.header !== 0 && (postfix || isName(p))) {
      // `fun f(`, `class C(`, `record R(`
      role = Role.Params;
      flag = f.header === 1;
      binds =
        f.header === 1 ||
        (f.header === 2 && (d.classParameters === true || d.initializerParameters === true));
      if (uses && f.header === 2 && d.initializerParameters === true) {
        classBodies.push(undefined);
        classFns.push(fns);
        classId = classFns.length - 1;
      }
      f.header = 0;
    } else if (
      d.curried &&
      justClosed !== undefined &&
      justClosed.role === Role.Params &&
      isPunct(p, ")") &&
      !arrowAt(close + 1)
    ) {
      // `def f(a: A)(b: B)`: another parameter list
      role = Role.Params;
      flag = justClosed.flag;
    } else if (d.enumCases && f.entries && p?.kind === ID && p.cls === "property") {
      // `case b(Int, x: T)`: an enum case's associated values (types; their labels plain)
      type = Type.Inherit;
    } else if (postfix && f.role === Role.Params && f.state === 0) {
      // `{ (a, b) -> }`: destructured
      role = Role.Params;
    } else if (arrowAt(close + 1) && !f.label) {
      // `(a, b) ->`: a lambda's
      role = Role.Params;
    } else if (d.optionalParams && f.role === Role.Params && f.state === 0 && isName(p)) {
      // Dart's `void action(K key)`: a function-typed parameter's parameters
      role = Role.Params;
      binds = false;
      if (uses && p!.kind === TOKEN) {
        // (`T f(E e)`: Prism's `function`, a parameter's name)
        const name = tokenOf(p!, host).content;
        if (typeof name === "string" && name.length > 0) scope.bind(name, true, f.classId);
      }
    } else if (
      d.blockLambdas &&
      ((f.role === Role.Call && f.state === 0) || isOp(p, "=") || isKeyword(p, "return")) &&
      (isPunct(units[close + 1], "{") || bodyKeyword(close + 1))
    ) {
      // Dart's `f((a, b) { … })`, `() async { … }`, `x = (v) { … }`
      role = Role.Params;
    } else if (
      d.thisParams &&
      p2?.kind === ID &&
      isName(p) &&
      isKeyword(units[at - 2], "extension") &&
      isWord(p2, host, "type")
    ) {
      // Dart's `extension type X(int v)`: its representation, a field
      role = Role.Params;
      binds = false;
    } else if (
      d.thisParams &&
      f.role === Role.ClassBody &&
      isText(p2, ".") &&
      isName(units[at - 2]) &&
      units[at - 2]!.flag
    ) {
      // Dart's named constructors `A._(`, `A.named(`
      role = Role.Params;
    } else if (
      !postfix &&
      f.role === Role.ClassBody &&
      f.decl === 1 &&
      (isName(p) || (keywordName(at) && typeEnd(at - 1)))
    ) {
      // `void f(`, `T I.f (`, `C(`: a method's or a constructor's (a type or a name, then `(`);
      // C#'s `T remove(`: a contextual keyword as a method's name
      role = Role.Params;
    } else if (
      d.accessors !== undefined &&
      isKeyword(p) &&
      d.accessors.has(p!.text) &&
      !isText(p2, ".") &&
      !isText(p2, "?.") &&
      (f.role === Role.ClassBody ||
        (f.role === Role.Block &&
          (isPunct(units[close + 1], "{") || arrowAt(close + 1) || bodyKeyword(close + 1))))
    ) {
      // Dart's `void set(String k, V v) {`: a method named `set` (a setter names itself: `set x(`)
      role = Role.Params;
    } else if (
      !postfix &&
      isName(p) &&
      (f.role === Role.ClassBody || f.role === Role.Block) &&
      // (`x = const Foo(a: 1)`: a value)
      f.decl !== 3 &&
      !(f.role === Role.Block && isKeyword(p2, "const")) &&
      ((typeEnd(at - 1) && !(p2?.type === "generics" && isText(units[at - 2], "."))) ||
        (isKeyword(p2) && d.modifiers.has(p2!.text)) ||
        p2?.type === "annotation" ||
        (p!.flag && (f.role === Role.ClassBody || (d.returnTypes === true && !generic))) ||
        isKeyword(p2, "operator") ||
        (d.accessors !== undefined && isKeyword(p2) && d.accessors.has(p2!.text))) &&
      // a local function has a body (`cond ? f(x) : y` is no declaration)
      (f.role === Role.ClassBody ||
        isPunct(units[close + 1], "{") ||
        isText(units[close + 1], "=>") ||
        isKeyword(units[close + 1], "throws") ||
        (d.splitArrow === true && arrowAt(close + 1)) ||
        bodyKeyword(close + 1) ||
        // (Dart's `external void f(int a);`; C#'s `static extern bool F(int a);`)
        (isText(units[close + 1], ";") &&
          typeEnd(at - 1) &&
          (d.returnTypes === true || isKeyword(units[at - 2], "extern"))))
    ) {
      // `void f(`, `public C(`
      role = Role.Params;
    } else if (!postfix && operatorBefore(i) && f.role === Role.ClassBody) {
      // `operator +(`, `operator []=(`
      role = Role.Params;
    } else if (
      (callee(p) &&
        // (C#'s extension method `F(this (T a, T b) t)`: a tuple type, no call of `this`)
        !(d.tuples && f.role === Role.Params && f.state === 0 && isKeyword(p, "this"))) ||
      (p?.kind === TOKEN && p.type === "annotation") ||
      // Gradle's `project(path: ':a')`: a keyword as a function's name
      (d.commandCalls !== undefined && isKeyword(p) && d.commandCalls.has(p!.text)) ||
      // Dart's `http.get(u, headers: h)`
      (d.accessors !== undefined && isKeyword(p) && d.accessors.has(p!.text))
    ) {
      role = Role.Call;
      flag = isKeyword(p2, "new") || p?.type === "constructor-invocation";
    } else if (
      d.tuples &&
      (((f.role === Role.Block || f.role === Role.ClassBody) && f.start) ||
        (f.role === Role.Params && f.state === 0 && (p === undefined || !isName(p)))) &&
      isName(units[close + 1])
    ) {
      // `(int a, string b) t`, `(int a, int b) F()`, `F((int a, T v) t, this (T a, T b) u)`: a
      // tuple type
      flag = true;
    } else if (d.casts) {
      cast(i, close);
    }
    const fr = frame(role, close, type);
    fr.flag = flag;
    fr.types = types;
    fr.binds = role === Role.Params && binds && !types;
    fr.classId = classId;
    // (Scala's `case Some(Foo(x))`: the pattern goes on; not in its guard)
    if (d.patternTypes && caseGuard !== f) fr.label = f.label;
    stack.push(fr);
    // (a field's `mapping(…)` type: no method's)
    if (f.role === Role.ClassBody && f.decl < 3 && !types && !(flag && type === Type.Inherit))
      f.decl = 4;
    if (role === Role.Call) f.state = 1;
    f.start = false;
  }

  /**
   * `(T) x`, `(T[]) x`, `(a.T) x`: a cast's type, when what follows the `)` can only start an
   * operand (a name, a literal, `(`, a keyword but `as`/`is`/`instanceof`, `!`, `~`), as C#'s and
   * Java's grammars decide (`(a) + b`, `(a) - b` are no casts).
   */
  function cast(i: number, close: number): void {
    if (close - i > 16) return;
    // an operand's place: after an operator, `(`, `,`, `return` (not `if (x) y`)
    const p = prev;
    if (
      p !== undefined &&
      !(p.kind === TOKEN && p.type === "operator") &&
      !(
        p.kind !== ID &&
        (p.text === "(" || p.text === "," || p.text === "[" || p.text === ":" || p.text === "?")
      ) &&
      !(
        isKeyword(p) &&
        (p.text === "return" || p.text === "throw" || p.text === "yield" || p.text === "await")
      )
    )
      return;
    /** `(A<B, int>) x` (C#: Prism's operators): type arguments' depth. */
    let angle = 0;
    for (let k = i + 1; k < close; k++) {
      const u = units[k]!;
      const b = units[k - 1]!;
      if (u.kind === ID) {
        if (!(k === i + 1 || isText(b, ".") || (angle > 0 && (isOp(b, "<") || isText(b, ",")))))
          return;
      } else if (isOp(u, "<") && b.kind === ID) angle++;
      else if (angle > 0 && u.type === "operator" && closers(u.text) > 0) angle -= closers(u.text);
      else if (
        !(isText(u, ".") && k > i + 1 && k < close - 1 && units[k + 1]!.kind === ID) &&
        !(isPunct(u, "[") && isPunct(units[k + 1], "]")) &&
        !(isPunct(u, "]") && isPunct(b, "[")) &&
        !(
          angle > 0 &&
          (isText(u, ",") || isText(u, "?") || (isKeyword(u) && d.typeKeywords.has(u.text)))
        )
      )
        return;
      if (angle < 0) return;
    }
    if (angle !== 0) return;
    if (units[i + 1]!.kind !== ID && !isText(units[i + 1], ".")) return;
    const after = units[close + 1];
    if (after === undefined) return;
    if (after.kind === TOKEN) {
      const t = after.type;
      if (t === "keyword") {
        if (after.text === "as" || after.text === "is" || after.text === "instanceof") return;
      } else if (t === "operator") {
        if (after.text !== "!" && after.text !== "~") return;
      } else if (t === "punctuation") {
        if (after.text !== "(") return;
      } else if (
        t !== "number" &&
        t !== "string" &&
        t !== "char" &&
        t !== "boolean" &&
        t !== "function" &&
        t !== "class-name" &&
        t !== "constant" &&
        t !== "interpolation-string"
      )
        return;
    } else if (after.kind !== ID) return;
    for (let k = i + 1; k < close; k++) {
      const u = units[k]!;
      if (u.kind === ID && !glued(u, host)) u.cls = "class-name";
    }
  }

  function brace(i: number, f: Frame, justClosed: Frame | undefined): void {
    const close = partner[i]!;
    let role = Role.Block;
    const before = isPunct(prev, ")") && partner[i - 1]! >= 0 ? units[partner[i - 1]! - 1] : prev;
    if (d.optionalParams && f.role === Role.Params && f.state === 0) {
      // Dart's named parameters `f(a, {required int b})`
      role = Role.Params;
    } else if (f.pending !== undefined) {
      role = f.pending;
    } else if (
      d.structArguments === true &&
      (isPunct(prev, "(") ||
        ((prev?.kind === ID || prev?.type === "function") && isText(prev2, ".")) ||
        (prev?.type === "class-name" && isKeyword(prev2, "new")))
    ) {
      // `S({a: 1})`, `x.call{value: v}(…)`, `new C{salt: s}()`
      role = Role.Init;
    } else if (
      justClosed !== undefined &&
      justClosed.role === Role.Call &&
      justClosed.flag &&
      isPunct(prev, ")")
    ) {
      role = d.newBody === "class" ? Role.ClassBody : Role.Init;
    } else if (
      d.newBody === "init" &&
      (isKeyword(prev, "new") || prev?.type === "constructor-invocation" || isKeyword(prev, "with"))
    ) {
      role = Role.Init;
    } else if (isKeyword(before) && d.switchKeywords.has(before!.text)) {
      role = Role.Switch;
    } else if (
      d.braceLambdas &&
      braceLambdaAt(
        units,
        partner,
        i,
        d.lambdaArrow,
        postfix || d.commandCalls === undefined ? undefined : d.typeKeywords,
      )
    ) {
      role = Role.Params;
    }
    const cond = f.cond;
    f.pending = undefined;
    f.header = 0;
    f.typeName = false;
    f.start = false;
    f.cond = false;
    f.returns = false;
    const fr = frame(role, close);
    if (f.bound >= 0 && f.waiting) {
      // a function's body (a class's): its parameters' scope
      fr.mark = f.bound;
      f.bound = -1;
      f.waiting = false;
      initsEnd(f);
      if (f.classId !== 0) {
        if (role === Role.ClassBody) classBodies[f.classId] = fr;
      } else fr.fn = true;
    }
    f.classId = 0;
    if (role === Role.Params && d.braceLambdas) fr.fn = true;
    if (
      d.implicitIt === true &&
      uses &&
      role === Role.Block &&
      !fr.fn &&
      (prev?.kind === ID ||
        prev?.type === "function" ||
        isOp(prev, "=") ||
        isOp(prev, ">") ||
        isPunct(prev, "(") ||
        isText(prev, ",") ||
        isKeyword(prev, "return") ||
        (isPunct(prev, ")") && justClosed !== undefined && justClosed.role === Role.Call))
    ) {
      // a lambda without parameters: `it`
      scope.bind("it", true, 0);
      fr.fn = true;
    }
    if (uses && f.hide !== null && cond && guard !== f) {
      // `if let x = x {`: the local in the block
      for (const name of f.hide) scope.bind(name, false, 0);
      f.hide = null;
    }
    if (d.accessorValues === true && uses && isKeyword(prev)) {
      const k = prev!.text;
      if (k === "set" || k === "willSet") scope.bind("newValue", true, 0);
      else if (k === "didSet") scope.bind("oldValue", true, 0);
    }
    if (fr.fn && uses) fns++;
    // C#'s switch expressions (`=>`) and Kotlin's `when` start with an arm's pattern; Java's and
    // C#'s switch statements with `case`
    if (role === Role.Switch) fr.label = d.arrow !== "->";
    stack.push(fr);
  }

  /** Whether plain space comes right before a token (`package a {`, not `import a.{`). */
  function spaced(u: Unit): boolean {
    const before = host[u.at - 1];
    return (
      typeof before === "string" &&
      before.length > 0 &&
      isSpaceCode(before.charCodeAt(before.length - 1))
    );
  }

  /** Prism's `namespace` token `object` after Scala's `package`. */
  function packageObject(u: Unit): boolean {
    if (u.kind !== TOKEN || u.type !== "namespace") return false;
    const c = tokenOf(u, host).content;
    return typeof c === "string" ? c === "object" : c.length === 1 && c[0] === "object";
  }

  function other(i: number, u: Unit, f: Frame, justClosed: Frame | undefined): void {
    const t = u.text;
    if (
      uses &&
      d.packagePaths === true &&
      u.type === "namespace" &&
      scope.size > 0 &&
      prev?.kind === ID &&
      isWord(prev, host, "to")
    ) {
      // Scala's `1 to n`: Prism's Java namespace after `to`, a name: a parameter's use
      const t = tokenOf(u, host);
      const c = typeof t.content === "string" ? t.content : t.content[0];
      if (typeof c === "string" && (t.content.length === 1 || typeof t.content === "string")) {
        const b = isIdText(c) ? scope.get(c) : undefined;
        if (b !== undefined && b.param && visible(b.owner) && uncoloured(t)) u.cls = "parameter";
      }
    }
    if (d.packagePaths === true && isKeyword(prev, "package") && packageObject(u)) {
      // `package object X {`: an object's name and body
      f.pending = Role.ClassBody;
      f.typeName = true;
      f.start = false;
      return;
    }
    if (d.recordTypes === true && t === "<" && u.type === "operator" && i > typeUntil) {
      const c = recordAngle(i);
      if (c > 0) {
        // `Future<(int, int)> f(`, `Map<K, (A, B)> m;`, `<(int, String)>[]`: types up to `c`
        typeUntil = c;
        units[c]!.flag = true;
        if (f.role === Role.ClassBody && f.decl <= 1) f.decl = 1;
        f.start = false;
        return;
      }
    }
    if (uses && (f.bound >= 0 || f.hide !== null)) {
      // the end of an expression body; its start (a function's parameters wait no more)
      if (t === ";" || (t === "," && !f.waiting && f.hide === null)) release(f);
      else if (
        t === "=>" ||
        t === d.arrow ||
        // (`fun f() = x`; Dart's `=>` is `=` `>`, its `A(x) : y = x {` an initializer list)
        (t === "=" && (postfix || (d.splitArrow === true && isOp(units[i + 1], ">"))))
      ) {
        f.waiting = false;
        initsEnd(f);
      }
    }
    if (t === ";") {
      f.start = true;
      f.command = false;
      f.decl = 0;
      f.fields = false;
      f.pending = undefined;
      f.header = 0;
      f.typeName = false;
      f.label = false;
      if (caseGuard === f) caseGuard = undefined;
      f.entries = false;
      f.cond = false;
      f.returns = false;
      // Java's enum constants end with a `;`: members follow
      if (f.role === Role.EnumBody) f.role = Role.ClassBody;
      return;
    }
    if (t === ",") {
      if (f.role === Role.Params || f.role === Role.Call) f.state = 0;
      if ((f.fields || (d.declLists && postfix)) && (f.decl === 2 || f.decl === 3)) f.decl = 1;
      if (f.role === Role.EnumBody || f.role === Role.Init || f.entries) f.start = true;
      if (f.role === Role.Switch && d.arrow === "=>") f.label = true;
      return;
    }
    if (t === "=" && u.type === "operator") {
      if (f.label && d.splitArrow && isOp(units[i + 1], ">")) {
        // Dart's `case x =>`, `x => …` in a switch expression: the pattern ends
        f.label = false;
        if (caseGuard === f) caseGuard = undefined;
        return;
      }
      f.returns = false;
      if (f.role === Role.Params) f.state = 2;
      if (f.decl === 1 || f.decl === 2) f.decl = 3;
      if (f.alias) {
        // `typealias X = T`
        f.type = Type.Annotation;
        f.angle = 0;
        f.alias = false;
      }
      f.start = false;
      f.header = 0;
      return;
    }
    if (f.label && d.patternTypes) {
      // Scala's `case x: T =>`: the type (the pattern ends with the arrow; `a +: as` is no type)
      if (t === ":" && prev?.kind === ID) {
        f.type = Type.One;
        f.angle = 0;
      }
      return;
    }
    if (f.label && (t === ":" || t === "->" || t === "=>")) {
      f.label = false;
      if (caseGuard === f) caseGuard = undefined;
      return;
    }
    if (
      d.returnArrow !== undefined &&
      t === d.returnArrow &&
      (f.returns || (f.role === Role.Params && braced(f)))
    ) {
      // Swift's `) throws -> T`, `{ (a: T) -> R in`
      f.returns = false;
      f.type = Type.Return;
      f.angle = 0;
      return;
    }
    if (
      d.optionalParams === true &&
      t === ":" &&
      f.role === Role.Params &&
      f.state === 1 &&
      prev?.cls === "parameter"
    ) {
      // Dart's `{bool b: false}`: the default value
      f.state = 2;
      return;
    }
    if (d.labelArguments && t === ":" && f.role === Role.Call && prev?.cls === "parameter") {
      // `f(name: value)`: the value starts an argument of its own
      f.state = 0;
      return;
    }
    if (
      t === "->" &&
      d.lambdaArrow === undefined &&
      f.role === Role.Params &&
      d.braceLambdas &&
      f.close >= 0 &&
      isPunct(units[partner[f.close]!], "{")
    ) {
      // a brace lambda's parameters end: statements follow
      f.role = Role.Block;
      f.start = true;
      f.bound = -1;
      f.waiting = false;
      return;
    }
    if (d.colonHeritage === true && t === ":" && f.pending === Role.ClassBody) {
      // Vala's `class A : B, C {`
      f.type = Type.Heading;
      f.angle = 0;
      f.typeName = false;
      return;
    }
    if (postfix && t === ":") {
      if (f.role === Role.Params && f.state === 1) {
        f.type = Type.Annotation;
      } else if (f.decl === 2) {
        f.type = Type.Annotation;
        f.decl = 3;
      } else if (
        justClosed !== undefined &&
        justClosed.role === Role.Params &&
        justClosed.flag &&
        isPunct(prev, ")")
      ) {
        f.type = Type.Return;
      } else if (d.declaredNames && f.header === 1) {
        // Scala's `def f: T`, `def f[A]: T`
        f.type = Type.Return;
        f.header = 0;
      } else if (f.pending !== undefined) {
        f.type = Type.Heading;
        f.header = 0;
        f.typeName = false;
      } else return;
      f.angle = 0;
      return;
    }
    if (f.role === Role.Params && f.state === 0) return; // `T...`, `T?`, `*`: before the name
    f.typeName = false;
    if (u.kind === TOKEN) {
      if (u.type === "comment" || u.type === "preprocessor") return;
      if (u.type === "function" || u.type === "generic-method" || u.type === "class-name")
        u.flag = f.start;
      if (f.role === Role.ClassBody && !postfix && f.decl <= 1 && typeEnd(i)) {
        f.decl = 1;
        f.start = false;
        return;
      }
    }
    f.start = false;
  }
}
