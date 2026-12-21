// Rich tokens for Bash and shell sessions (src/rich/bash.ts): the refinements, the cases they must
// leave alone, that they only add to Obsidian's tokens, and linear time.
import { describe, expect, it } from "vitest";
import { corpus } from "../parity/corpus";
import { PIECES } from "../parity/bash-pieces";
import { PIECES as SESSION_PIECES } from "../parity/shell-session-pieces";
import { refined, richGrowth, supersetSuite } from "./helpers";

/** The parity pieces, and what the refiner looks at: commands' places, words, skipped parts. */
const RICH_PIECES = [
  ...PIECES,
  "mytool",
  "my-tool",
  "./run.sh",
  "/usr/bin/env",
  "g++",
  "--dry-run",
  "--x-y=",
  "-v",
  " ",
  "\n",
  "\\\n",
  ";",
  ";;",
  ";&",
  "|",
  "||",
  "&&",
  "&",
  "|&",
  "!",
  "(",
  ")",
  "$(",
  "`",
  "{ ",
  " }",
  "[[ ",
  " ]]",
  "[ ",
  " ]",
  "X=1 ",
  "X=",
  "arr=(",
  "f() ",
  "function ",
  "if ",
  " then ",
  " do ",
  " done",
  " fi",
  "case $x in ",
  "a|b) ",
  " esac",
  "for x in ",
  "<<EOF\n",
  "<<\\EOF\n",
  "\nEOF\n",
  "<(",
  '"',
  "'",
  "$ ",
  "é",
];

supersetSuite("bash", RICH_PIECES, corpus("bash"), 10000);
supersetSuite(
  "shell-session",
  [...SESSION_PIECES, "$ ", "mytool ", "--dry-run", "\n", "| other", "$(sub)"],
  corpus("shell-session"),
);

const r = (code: string) => refined("bash", code);

describe("Bash refinements", () => {
  it("commands Prism doesn't know, where a command starts", () => {
    expect(r("mytool a b")).toEqual(["mytool:function"]);
    expect(r("a; b & c | d && e || f |& g")).toEqual([
      "a:function",
      "b:function",
      "c:function",
      "d:function",
      "e:function",
      "f:function",
      "g:function",
    ]);
    expect(r("if check; then run_it; elif other; then x; else y; fi")).toEqual([
      "check:function",
      "run_it:function",
      "other:function",
      "x:function",
      "y:function",
    ]);
    expect(r("while busy; do work; done\nuntil ready; do wait_more; done")).toEqual([
      "busy:function",
      "work:function",
      "ready:function",
      "wait_more:function",
    ]);
    expect(r("! failing\n{ grouped; }\n(sub)")).toEqual([
      "failing:function",
      "grouped:function",
      "sub:function",
    ]);
    expect(r("./configure --prefix=/usr\n/usr/local/bin/tool\napt-get2 x\ng++ -o a")).toEqual([
      "./configure:function",
      "/usr/local/bin/tool:function",
      "apt-get2:function",
      "g++:function",
    ]);
  });

  it("substitutions: $(…), backticks, in strings, process substitutions", () => {
    expect(r('x=$(first a) y=`second b` z="$(third c)"')).toEqual([
      "first:function",
      "second:function",
      "third:function",
    ]);
    expect(r("comm <(sorter a) <(sorter b)")).toEqual(["sorter:function", "sorter:function"]);
    expect(r("echo $(outer $(inner))")).toEqual(["outer:function", "inner:function"]);
  });

  it("assignments before a command", () => {
    expect(r("X=1 Y=$(gen) runit arg")).toEqual(["gen:function", "runit:function"]);
    expect(r("X=1\nY=2")).toEqual([]);
    expect(r("arr=(a\n b c)\nnext")).toEqual(["next:function"]);
  });

  it("function definitions Prism misses", () => {
    expect(r("f() (\n  body\n)")).toEqual(["f:function", "body:function"]);
    expect(r("function g (\n  x\n)")).toEqual(["g:function", "x:function"]);
    // Prism has those with a `{` body; their code is refined
    expect(r("h() { inner; }\nfunction k {\n  inner2\n}")).toEqual([
      "inner:function",
      "inner2:function",
    ]);
  });

  it("options Prism misses", () => {
    expect(r("tool --dry-run --log-level=3 -x;")).toEqual([
      "tool:function",
      "--dry-run:parameter",
      "--log-level:parameter",
      "-x:parameter",
    ]);
    expect(r("tool -x;\ntool2 -y|z")).toEqual([
      "tool:function",
      "-x:parameter",
      "tool2:function",
      "-y:parameter",
      "z:function",
    ]);
  });

  it("a shell prompt in a note", () => {
    expect(r("$ mytool --dry-run\n$ other")).toEqual([
      "mytool:function",
      "--dry-run:parameter",
      "other:function",
    ]);
  });

  it("leaves alone: arguments, wrappers' commands, glued words", () => {
    expect(r("mytool arg1 arg2")).toEqual(["mytool:function"]);
    // `sudo`, `xargs`, `time`: the command after them is an argument (as in tree-sitter)
    expect(r("sudo mything\nxargs other")).toEqual([]);
    expect(r("timer other")).toEqual(["timer:function"]);
    expect(r('foo"bar" x\nfoo$x y\nfoo:bar z\nfoo=1')).toEqual([]);
    expect(r("--opt x\n-v")).toEqual([]);
    expect(r("123 x")).toEqual([]);
  });

  it("leaves alone: tests, arrays, case patterns, for's words", () => {
    expect(r("[ a = b ] && [[ c == d ]] && ok")).toEqual(["ok:function"]);
    expect(
      r("case $1 in\n  start|-h|--help) run_start;;\n  stop) halt_it;;\n  *) other;;\nesac"),
    ).toEqual(["run_start:function", "halt_it:function", "other:function"]);
    expect(r("case $1 in\n  a) x ;&\n  b) y ;;\nesac")).toEqual(["x:function", "y:function"]);
    expect(r("for name in alpha beta; do use_it; done")).toEqual(["use_it:function"]);
    expect(r("local list=(\n  one\n  two\n)")).toEqual([]);
  });

  it("leaves alone: heredocs, continued lines, what Prism lost track of", () => {
    expect(r("cat <<EOF\nnot a command\nEOF\nafter")).toEqual(["after:function"]);
    // a here-document Prism doesn't see: plain up to its end
    expect(r("cat <<\\EOF\nnot a command\nEOF\nafter")).toEqual(["after:function"]);
    expect(r("mytool \\\n  arg \\\n  arg2")).toEqual(["mytool:function"]);
    // quotes in a substitution in quotes: Prism pairs the quotes after them wrongly, and the
    // first it leaves unpaired ends the refinements
    expect(r('first\nD="$(cd "$(dirname "$0")" && pwd)"\nlater x\necho "y"\nmore z')).toEqual([
      "first:function",
    ]);
    expect(r("x\\'s\nnext")).toEqual(["next:function"]);
  });

  it("shell sessions: the commands after the prompt", () => {
    expect(refined("shell-session", "$ mytool --dry-run\nsome output\n$ cd x && other")).toEqual([
      "mytool:function",
      "--dry-run:parameter",
      "other:function",
    ]);
  });
});

describe("Bash rich tokens: linear time", () => {
  richGrowth("bash", {
    commands: "a | b && c; ",
    substitutions: "$(a `b ",
    assignments: "X=1 ",
    arrays: "x=(a ",
    tests: "[[ a ",
    cases: "case x in a) b;; ",
    heredocs: "cat <<\\EOF\nx\n",
    "unclosed brackets": "( { [ ",
  });
});
