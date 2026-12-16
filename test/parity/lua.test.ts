import { describe, expect, it } from "vitest";
import { lua } from "../../src/languages/lua";
import { tokenizerFor } from "../../src/languages";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./lua-pieces";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "lua", grammar: lua, pieces: PIECES, files: corpus("lua"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/lua.md, "Growth").
describe("Lua: tokenizing time grows linearly", () => {
  growth("lua", {
    // a long bracket that never closes: Prism's lazy body scans to the end at each `[`
    "long bracket openers, unclosed": "[[",
    "level-1 long bracket openers, unclosed": "[=[",
    "level-1 openers with level-0 closers": "[=[]]",
    "long brackets with a wrong-level closer": "[[x]=]",
    "long comments, unclosed, one per line": "--[[\n",
    "long comments closed at the wrong level": "--[==[\n]=]",
    "shebang lines opening a long bracket": "\n#![[",
    "long bracket openers and single quotes": "[['",
    "single quotes and long bracket openers": "'[[",
    "level-2 and level-0 openers": "[==[[[",
    "level-1 and level-2 openers": "[=[[==[",
    "long bracket openers, a line break and a comment holding a quote": '[[\n--"',
    // a string swallows the comment that starts inside it, and the rematch runs the comment
    // pattern over the rest
    "strings holding a line comment": '"--"',
    "strings holding a long comment opener": '"--[["',
    "single-quoted strings holding a quote and a comment": "'\"--'",
    "long strings holding a comment and a quote": '[[--"]]',
    "long comments holding a quote, unclosed": '--[["\n',
    "long bracket openers and quotes": '[["',
    "quotes and long bracket openers": '"[[',
  });
});

/** Long brackets of levels 1 to `levels`, each closed (`[=[x]=]`, `[==[x]==]`, …), one per line. */
const levels = (prefix: string, levels: number) => {
  let text = "";
  for (let k = 1; k <= levels; k++) text += `${prefix}[${"=".repeat(k)}[x]${"=".repeat(k)}]\n`;
  return text;
};

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

// Many distinct levels, closed: a closer table per level would cost O(n·levels), about n^1.5
// (Prism is linear here). 4x the levels is about 16x the text: linear ~16x the time, n^1.5 ~64x.
describe("Lua: long brackets of many levels", () => {
  const run = tokenizerFor("lua")!;
  for (const [name, prefix] of [
    ["strings", ""],
    ["comments", "--"],
  ] as const) {
    it(`${name}: Prism's tokens`, () => {
      const text = levels(prefix, 40);
      const r = compareLanguage(text, lua, "lua");
      expect(r.ours).toEqual(r.theirs);
    });
    it(`${name}: time grows linearly`, () => {
      const small = levels(prefix, 180);
      const large = levels(prefix, 720);
      run(large); // warm up
      let a = Infinity;
      let b = Infinity;
      for (let i = 0; i < 5; i++) {
        a = Math.min(
          a,
          cpu(() => run(small)),
        );
        b = Math.min(
          b,
          cpu(() => run(large)),
        );
      }
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(32);
    }, 180_000);
  }
});
