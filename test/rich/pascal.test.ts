// Rich tokens for Pascal (src/rich/pascal.ts): the refinements, the cases they must leave alone,
// that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/pascal-pieces";
import { params, refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: routines, sections, types, blocks. */
const RICH_PIECES = [
  ...PIECES,
  "procedure P(",
  "function F(",
  "function TFoo.Bar(",
  "constructor Create(",
  "procedure(",
  "var A, B: Integer",
  "const C: Real = 1.0",
  "): Integer;",
  "; virtual;",
  "; forward;",
  "begin",
  "end",
  "end;",
  "end.",
  "type",
  "TFoo = class(TBase)",
  "TRec = record",
  "TColor = (Red, Green);",
  "case Tag: Integer of",
  "0: (a: Integer);",
  "property Name: string read FName write FName;",
  "private",
  "var",
  "const",
  "X: array[0..9] of Integer;",
  "uses SysUtils;",
  "interface",
  "implementation",
  "with R do ",
  "try",
  "except",
  "on E: Exception do ",
  "WriteLn(",
  "Randomize;",
  "Obj.Field",
  "inherited Create;",
  "x := ",
  " AND ",
  "NOT (",
  "(",
  ")",
  "[",
  "]",
  ":",
  ";",
  ",",
  ".",
  "=",
  "x",
  "X",
  "\n",
];

supersetSuite("pascal", RICH_PIECES, corpus("pascal"), 10000);

describe("Pascal refinements", () => {
  const pas = (code: string) => refined("pascal", code);
  it("calls (with or without brackets), members, `inherited`", () => {
    expect(pas("begin WriteLn(P.X); Randomize; Obj.Free; inherited Create; end.")).toEqual([
      "WriteLn:function",
      "X:property-access",
      "Randomize:function",
      "Free:property-access",
      "Create:function",
    ]);
  });
  it("routines: names, parameters, result types; a method's class", () => {
    expect(pas("function TFoo.Sum(A, B: Integer; var C: Real = 1.0): Integer;")).toEqual([
      "TFoo:class-name",
      "Sum:function",
      "A:parameter",
      "B:parameter",
      "Integer:class-name",
      "C:parameter",
      "Real:class-name",
      "Integer:class-name",
    ]);
    expect(pas("function Read(var Buffer; Count: Longint): Longint;")).toEqual([
      "Buffer:parameter",
      "Count:parameter",
      "Longint:class-name",
      "Longint:class-name",
    ]);
  });
  it("types: sections, records, classes, properties, variants; enumerations stay plain", () => {
    expect(
      pas(
        "type\n  TColor = (Red, Green);\n  TFoo = class(TBase)\n  private\n    FName, FAlt: string;\n  public\n    property Name: TName read FName;\n  end;\n  TRec = record\n    case Tag: Integer of\n      0: (A, B: Real);\n  end;\nvar L: TList<Integer>;",
      ),
    ).toEqual([
      "TColor:class-name",
      "TFoo:class-name",
      "TBase:class-name",
      "FName:property",
      "FAlt:property",
      "TName:class-name",
      "TRec:class-name",
      "Tag:property",
      "Integer:class-name",
      "A:property",
      "B:property",
      "Real:class-name",
      "TList:class-name",
      "Integer:class-name",
    ]);
  });
  it("exception handlers; upper-case word operators and directives stay plain", () => {
    expect(pas("begin try X; except on E: EError do Y; on EOther do Z; end end.")).toEqual([
      "X:function",
      "EError:class-name",
      "Y:function",
      "EOther:class-name",
      "Z:function",
    ]);
    expect(pas("begin if A AND NOT (B) then C := D end.")).toEqual([]);
    expect(pas("program P(output);\nuses SysUtils, Classes;\nlabel 1;\nbegin goto 1 end.")).toEqual(
      [],
    );
  });
});

describe("Pascal parameter uses", () => {
  const p = (code: string) => params("pascal", code);
  it("in the routine's declarations, body and nested routines; case-insensitive", () => {
    expect(
      p(
        "procedure P(Value: Integer);\nvar X: Integer;\n  procedure Q; begin X := VALUE end;\nbegin Q(value) end;\nValue",
      ),
    ).toBe(
      "procedure P([Value]: Integer);\nvar X: Integer;\n  procedure Q; begin X := [VALUE] end;\nbegin Q([value]) end;\nValue",
    );
  });
  it("hidden by a nested routine's own names; none in `with` or bodiless routines", () => {
    expect(
      p("procedure P(A: Integer);\n  procedure Q(A: Real); begin X := A end;\nbegin X := A end;"),
    ).toBe(
      "procedure P([A]: Integer);\n  procedure Q([A]: Real); begin X := [A] end;\nbegin X := [A] end;",
    );
    expect(
      p(
        "procedure P(A: Integer);\n  procedure Q; var A: Real; begin X := A end;\nbegin X := A end;",
      ),
    ).toBe(
      "procedure P([A]: Integer);\n  procedure Q; var A: Real; begin X := A end;\nbegin X := [A] end;",
    );
    expect(p("procedure P(R, A: Integer); begin with R do A := 1; A := 2 end;")).toBe(
      "procedure P([R], [A]: Integer); begin with [R] do A := 1; [A] := 2 end;",
    );
    expect(
      p("type T = class procedure M(A: Integer); end;\nprocedure F(B: Integer); forward;\nA B"),
    ).toBe(
      "type T = class procedure M([A]: Integer); end;\nprocedure F([B]: Integer); forward;\nA B",
    );
  });
  it("anonymous routines", () => {
    expect(p("begin F := function(X: Integer): Integer begin Result := X end; X end.")).toBe(
      "begin F := function([X]: Integer): Integer begin Result := [X] end; X end.",
    );
  });
});

describe("Pascal: linear time", () => {
  richGrowth("pascal", {
    "nested calls": "F(G(",
    "unclosed brackets": "(",
    routines: "procedure P(A: Integer); begin A end;\n",
    "nested routines": "procedure P(A: Integer);\n",
    blocks: "begin case x of try ",
    records: "type T = record A: record ",
    members: "a.b.c ",
    withs: "with a do ",
  });
});
