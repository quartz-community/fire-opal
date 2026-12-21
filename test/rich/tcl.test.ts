// Rich tokens for Tcl (src/rich/tcl.ts): the refinements, the cases they must leave alone, that
// they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/tcl-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: commands, scripts' braces, parameters. */
const RICH_PIECES = [
  ...PIECES,
  "proc f {a {b 1}} {",
  "proc f args {",
  "if {",
  "} else {",
  "} elseif {",
  "while 1 {",
  "foreach x $l {",
  "namespace eval ns {",
  "expr {abs($x)}",
  "mycmd ",
  "mycmd x\n",
  "[mycmd ",
  "; ",
  ";",
  "set l {a b}",
  "switch $x {a {b}}",
  '"',
  '"multi\nline"',
  "#",
  "# c\n",
  "-bg #fff \\\n",
  "\\\n",
  "{# }",
  "::ns::cmd ",
  ".w.b ",
  "{",
  "}",
  "[",
  "]",
  "(",
  ")",
  "1",
  "$x",
  "\n",
  " ",
  "é",
];

supersetSuite("tcl", RICH_PIECES, corpus("tcl"), 10000);

describe("Tcl refinements", () => {
  const r = (code: string) => refined("tcl", code);
  it("commands' names: at a line's start, after `;`, in `[…]`", () => {
    expect(r("myhelper $msg; log_it info\nreport [format_list $args]")).toEqual([
      "myhelper:function",
      "log_it:function",
      "report:function",
      "format_list:function",
    ]);
    // (`if`, `set`, … after `;`: Prism's keywords elsewhere, plain)
    expect(r("set a 1; puts $a; set b 2")).toEqual(["puts:function"]);
  });
  it("scripts' braces: `proc`, `if`, `while`, `foreach`, `namespace eval`, …", () => {
    expect(r("if $x then { run } elseif {$y} { go } else { stop }")).toEqual([
      "run:function",
      "go:function",
      "stop:function",
    ]);
    expect(r("while 1 { step }\nforeach x $l { show $x }\nnamespace eval ns { init }")).toEqual([
      "step:function",
      "show:function",
      "init:function",
    ]);
    expect(r("catch { risky } err\ndict for {k v} $d { use $k }")).toEqual([
      "risky:function",
      "use:function",
    ]);
  });
  it("parameters, math functions", () => {
    expect(r('proc greet {name {greeting "Hello"} args} {}\nproc f w {}')).toEqual([
      "name:parameter",
      "greeting:parameter",
      "args:parameter",
      "w:parameter",
    ]);
    expect(r("set y [expr {abs($x) + int(2.5)}]")).toEqual(["abs:function", "int:function"]);
  });
  it("leaves alone: data braces, arguments, quoted lines, qualified and widget names", () => {
    expect(r("lappend l {foo bar}\nswitch $x { a { doit } }\nset d {alpha\nbeta gamma}")).toEqual(
      [],
    );
    expect(r('puts "multi\nline words here"\nttk::button .b -text hi\n.b configure -x 1')).toEqual(
      [],
    );
    // (a command Prism knows is a call after `;`, where Prism leaves it plain)
    expect(r("array set a {x 1}; lindex $l end")).toEqual(["lindex:function"]);
  });
  it("leaves alone: comments' lines, and the rest where a `#` broke the brackets", () => {
    expect(r("# a comment \\\nnot code\nfoo x\nbar -bg #fff \\\n  baz q")).toEqual([
      "foo:function",
      "bar:function",
    ]);
    expect(r("switch $x {\n{# } { doit }\n}\nqux")).toEqual([]);
  });
});

describe("Tcl: linear time", () => {
  richGrowth("tcl", {
    "nested scripts": "if {$x} {\n",
    "nested commands": "[f ",
    "data braces": "{a ",
    procs: "proc f {a {b 1}} {\n g $a\n}\n",
    commands: "f x; g y\n",
    quotes: '"a\n',
    expressions: "expr {abs(",
  });
});
