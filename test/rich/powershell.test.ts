// Rich tokens for PowerShell (src/rich/powershell.ts): the refinements, the cases they must leave
// alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/powershell-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: types, members, commands, blocks. */
const RICH_PIECES = [
  ...PIECES,
  "[System.IO.File]",
  "[int[]]",
  "[List[string]]",
  "[Parameter(Mandatory = $true)]",
  "[ValidateSet('a', 'b')]",
  "[OutputType([bool])]",
  "::",
  "::Parse(",
  "$a",
  "$env:",
  ".Name",
  ".Trim(",
  "mytool ",
  "-Force",
  " -Path ",
  "-f ",
  "@{ ",
  "Key = ",
  "@(",
  "$(",
  "& ",
  "= ",
  "| ",
  "; ",
  "{ ",
  " }",
  "(",
  ")",
  "[",
  "]",
  "function Build ",
  "filter F ",
  "class Foo : Bar ",
  "enum E ",
  "Run(",
  "switch ($x) ",
  "default ",
  "foreach ($x in ",
  "param(",
  "return ",
  "`\n",
  "PS C:\\> ",
  "\n",
  "é",
];

supersetSuite("powershell", RICH_PIECES, corpus("powershell"), 10000);

const r = (code: string) => refined("powershell", code);

describe("PowerShell refinements", () => {
  it("types: type literals, generics, attributes, casts", () => {
    expect(r("[System.IO.File]::ReadAllText($p)")).toEqual([
      "System:class-name",
      "IO:class-name",
      "File:class-name",
      "ReadAllText:function",
    ]);
    expect(r("[Math]::PI; [int[]]$a = [List[string]]::new()")).toEqual([
      "Math:class-name",
      "PI:property-access",
      "int:class-name",
      "List:class-name",
      "string:class-name",
      "new:function",
    ]);
    expect(r("[Parameter(Mandatory = $true)][string]$Name")).toEqual([
      "Parameter:class-name",
      "string:class-name",
    ]);
    // a string in it: Prism's `namespace` stops short; the `[…]` is a type still
    expect(r("[ValidateSet('a', 'b')]\n[OutputType([bool])]")).toEqual([
      "ValidateSet:class-name",
      "OutputType:class-name",
      "bool:class-name",
    ]);
    expect(r("[char][int]$x")).toEqual(["char:class-name", "int:class-name"]);
  });

  it("members and method calls", () => {
    expect(r("$a.Length; $a.Substring(1).Trim().Split(',')")).toEqual([
      "Length:property-access",
      "Substring:function",
      "Trim:function",
      "Split:function",
    ]);
    expect(r('$_.Name; "x".Length; $env:PATH.Split(";"); (Get-Date).Year')).toEqual([
      "Name:property-access",
      "Length:property-access",
      "Split:function",
      "Year:property-access",
    ]);
    // a member Prism took for a keyword (`Data`) is still read from
    expect(r("$this.data.Count")).toEqual(["Count:property-access"]);
    expect(r('"total: $($list.Count)"')).toEqual(["Count:property-access"]);
  });

  it("commands and their parameters", () => {
    expect(r("mytool -Force -Path $p arg")).toEqual([
      "mytool:function",
      "Force:parameter",
      "Path:parameter",
    ]);
    expect(r("Get-ChildItem -Recurse | Where-Object { mycheck $_ }")).toEqual([
      "Recurse:parameter",
      "mycheck:function",
    ]);
    expect(r("$x = mytool; if (mycheck) { & other -Quiet }")).toEqual([
      "mytool:function",
      "mycheck:function",
      "other:function",
      "Quiet:parameter",
    ]);
    expect(r("& $exe --version -v; .\\setup.exe -Silent")).toEqual([
      "v:parameter",
      "Silent:parameter",
    ]);
    expect(r("foreach ($line in Get-Content -LiteralPath $f) { }")).toEqual([
      "LiteralPath:parameter",
    ]);
    expect(r("return mytool")).toEqual(["mytool:function"]);
  });

  it("definitions: functions, classes, enums, methods", () => {
    expect(r("function Build { param($x) }\nfilter Only { }")).toEqual([
      "Build:function",
      "Only:function",
    ]);
    expect(r("class Foo : Bar { [string] $Name; Foo() { } [void] Run([int]$n) { } }")).toEqual([
      "Foo:class-name",
      "Bar:class-name",
      "string:class-name",
      "Foo:function",
      "void:class-name",
      "Run:function",
      "int:class-name",
    ]);
    expect(r("enum Color { Red; Green }")).toEqual(["Color:class-name"]);
  });

  it("hashtables' keys", () => {
    expect(r("$h = @{ Key = 1; Other = 'x'\n  Third = @{ Inner = 2 } }")).toEqual([
      "Key:property",
      "Other:property",
      "Third:property",
      "Inner:property",
    ]);
  });

  it("a prompt in a note", () => {
    expect(r("PS C:\\> mytool -Force\nPS> other")).toEqual([
      "mytool:function",
      "Force:parameter",
      "other:function",
    ]);
  });

  it("leaves alone: arguments, operators, switch conditions, indexes, keywords' names", () => {
    expect(r("mytool name other")).toEqual(["mytool:function"]);
    // an operator in an expression, not a command's parameter
    expect(r("$s = '{0}' -f $x; $a = ($b -ceq $c)")).toEqual([]);
    expect(r("switch ($x) { default { go } abc { } }")).toEqual(["go:function"]);
    expect(r("$a[abc]; $h[key]")).toEqual([]);
    // `-Class`, `-Function`: parameters Prism took for keywords; their values stay plain
    expect(r("Get-WmiObject -Class Win32_OS; Set-Handler -Function Paste")).toEqual([]);
    expect(r("ping www.example.com; msbuild /p:Config=Release")).toEqual([
      "ping:function",
      "msbuild:function",
    ]);
    expect(r("Do-Thing -X")).toEqual([]);
    expect(r("C:\\tools\\x.exe")).toEqual([]);
  });

  it("leaves alone: what follows a quote Prism didn't pair", () => {
    expect(r('first\n$a = "x" + \'\nlater')).toEqual(["first:function"]);
  });
});

describe("PowerShell rich tokens: linear time", () => {
  richGrowth("powershell", {
    commands: "mytool -Force | ",
    members: "$a.b.c(",
    types: "[System.Collections.Generic.List[string]]::new(",
    "unclosed type": "[Parameter(",
    hashtables: "@{ Key = @{ ",
    blocks: "if ($x) { function F { ",
    "unclosed brackets": "( { [ ",
    switches: "switch ($x) { a { ",
  });
});
