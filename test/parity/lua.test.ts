import { describe } from "vitest";
import { lua } from "../../src/languages/lua";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./lua-pieces";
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
