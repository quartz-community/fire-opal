// Rich tokens for Objective-C (src/rich/c.ts, C's refiner with an `objc` dialect): the
// refinements, the cases they must leave alone, that they only add to Obsidian's tokens, and
// linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/objectivec-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: classes, methods, messages, blocks. */
const RICH_PIECES = [
  ...PIECES,
  "@interface Foo : Bar <P>\n",
  "@interface Foo (Cat)\n",
  "@implementation Foo {\n",
  "@protocol P <NSObject>\n",
  "@end\n",
  "@class A, B;",
  "@property (nonatomic, copy) ",
  "NSString *name;",
  "- (void)",
  "+ (instancetype)",
  "run:(int)n ",
  "with:(NSString *)s ",
  " {",
  ";",
  "[obj ",
  "sel:",
  "x ",
  "]",
  "[[A alloc] init]",
  "^(int x) {",
  "^{",
  "void (^cb)(int)",
  "@autoreleasepool {",
  "@try {",
  "@catch (NSException *e) {",
  "for (id o in xs) ",
  "case 1: ",
  " ? a : b",
  "(id)",
  "@[",
  "@{",
  "a[i]",
  "{",
  "}",
  "(",
  ")",
  "[",
  ":",
  "é",
];

supersetSuite("objectivec", RICH_PIECES, corpus("objectivec"));

describe("Objective-C refinements", () => {
  const m = (code: string) => refined("objectivec", code);
  it("classes, categories, protocols, forward declarations", () => {
    expect(m("@interface Foo<T> : NSObject <NSCopying, P>\n@end")).toEqual([
      "Foo:class-name",
      "T:class-name",
      "NSObject:class-name",
      "NSCopying:class-name",
      "P:class-name",
    ]);
    // (a category's name stays plain; Prism has `Foo (` as a function)
    expect(m("@interface Foo (Cat) <P>\n@end")).toEqual(["P:class-name"]);
    expect(m("@protocol P <NSObject>\n@end\n@class A, B;")).toEqual([
      "P:class-name",
      "NSObject:class-name",
      "A:class-name",
      "B:class-name",
    ]);
  });
  it("instance variables, properties", () => {
    expect(m("@implementation Foo {\n  NSString *_name;\n  int _n;\n}\n@end")).toEqual([
      "Foo:class-name",
      "NSString:class-name",
      "_name:property",
      "_n:property",
    ]);
    expect(
      m("@property (nonatomic, copy) NSString *name;\n@property (readonly) NSInteger a, b;"),
    ).toEqual([
      "NSString:class-name",
      "name:property",
      "NSInteger:class-name",
      "a:property",
      "b:property",
    ]);
    expect(m("@property (copy) void (^done)(BOOL ok);")).toEqual([
      "done:property",
      "BOOL:class-name",
      "ok:parameter",
    ]);
  });
  it("methods: selector parts, types, parameters and their uses", () => {
    expect(
      m("- (NSString *)join:(NSArray<NSString *> *)xs with:(id)sep {\n  return sep;\n}"),
    ).toEqual([
      "NSString:class-name",
      "join:function",
      "NSArray:class-name",
      "NSString:class-name",
      "xs:parameter",
      "with:function",
      "id:class-name",
      "sep:parameter",
      "sep:parameter",
    ]);
    expect(m("+ (instancetype)shared;\n- (void)run:(int)n NS_REQUIRES_SUPER;")).toEqual([
      "instancetype:class-name",
      "shared:function",
      "run:function",
      "n:parameter",
    ]);
    // a block type's parameter after its type
    expect(m("- (void)load:(void (^)(BOOL finished))done;")).toEqual([
      "load:function",
      "BOOL:class-name",
      "done:parameter",
    ]);
    // a method after the instance variables
    expect(
      params("objectivec", "@implementation A {\n  int x;\n}\n- (void)f:(int)a { g(a); }\n@end"),
    ).toBe("@implementation A {\n  int x;\n}\n- (void)f:(int)[a] { g([a]); }\n@end");
  });
  it("message sends: the selector's parts", () => {
    expect(m("[obj setValue:v forKey:k];")).toEqual(["setValue:function", "forKey:function"]);
    expect(m('x = [[Foo alloc] initWithName:@"a" size:2];')).toEqual([
      "alloc:function",
      "initWithName:function",
      "size:function",
    ]);
    expect(m("if (ok) [self start]; else [super stop];")).toEqual([
      "start:function",
      "stop:function",
    ]);
    expect(m("n = (NSUInteger)[xs count]; s = [(NSString *)x length];")).toEqual([
      "NSUInteger:class-name",
      "count:function",
      "NSString:class-name",
      "length:function",
    ]);
    expect(
      m("[xs enumerateObjectsUsingBlock:^(id obj, NSUInteger i, BOOL *stop) { use(obj); }];"),
    ).toEqual([
      "enumerateObjectsUsingBlock:function",
      "id:class-name",
      "obj:parameter",
      "NSUInteger:class-name",
      "i:parameter",
      "BOOL:class-name",
      "stop:parameter",
      "obj:parameter",
    ]);
    expect(m("[funcs addObject:[^{ return 1; } copy]];")).toEqual([
      "addObject:function",
      "copy:function",
    ]);
  });
  it("blocks, `@catch`, fast enumeration, `case` labels", () => {
    expect(params("objectivec", "int (^add)(int, int) = ^(int a, int b) { return a + b; };")).toBe(
      "int (^add)(int, int) = ^(int [a], int [b]) { return [a] + [b]; };",
    );
    expect(m("@try { f(); } @catch (NSException *e) { [e reason]; }")).toEqual([
      "NSException:class-name",
      "e:parameter",
      "e:parameter",
      "reason:function",
    ]);
    expect(m('for (NSString *s in names) { NSLog(@"%@", s); }')).toEqual(["NSString:class-name"]);
    expect(params("objectivec", "void f(int c) { switch (c) { case 1: g(c); break; } }")).toBe(
      "void f(int [c]) { switch ([c]) { case 1: g([c]); break; } }",
    );
    // Prism's Objective-C has no `class-name`: struct names are ours
    expect(m("struct Point { int x; }; struct Point p;")).toEqual([
      "Point:class-name",
      "x:property",
      "Point:class-name",
    ]);
  });
  it("leaves alone: indexes, literals, receivers, ternaries, casts' operands, `@` words", () => {
    expect(m("x = a[i]; y = b[i][j]; z = @[a, b]; w = @{k: v};")).toEqual([]);
    expect(m("int a[N] = { [0] = 1, [K] = 2 };")).toEqual([]);
    expect(m("r = [x foo:c ? d : e];")).toEqual(["foo:function"]);
    expect(m("s = [x foo:(int)y];")).toEqual(["foo:function"]);
    expect(m("@synthesize name = _name; @selector(foo:bar:); @import Foo.Bar;")).toEqual([
      "Bar:property-access",
    ]);
    expect(m("label: x = 1; @autoreleasepool { int y = 1; }")).toEqual([]);
    expect(m("a * b; x = (a) - b;")).toEqual([]);
  });
});

describe("Objective-C rich tokens: linear time", () => {
  richGrowth("objectivec", {
    "nested messages": "[[a b:",
    "unclosed messages": "[a b:c ",
    methods: "- (void)a:(int)x b:(id)y ",
    "method bodies": "- (void)a:(int)x { [x b]; }\n",
    blocks: "^(int x) { ^{ ",
    "interface headers": "@interface A : B <C> {\n",
    properties: "@property (nonatomic) A *b;\n",
    "class lists": "@class A, ",
  });
});
