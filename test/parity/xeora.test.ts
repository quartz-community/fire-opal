import { describe } from "vitest";
import { xeora } from "../../src/languages/xeora";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./xeora-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "xeora",
  grammar: xeora,
  pieces: PIECES,
  files: corpus("xeora"),
  cases: 10000,
});

// docs/languages/xeora.md has the timings, ours and Prism's
describe("xeora: tokenizing time grows linearly", () => {
  growth("xeora", {
    // every `$` after an `=`: each block function's arguments run to the end of the text (the
    // first `$` not after an `=` is memoized on the whole text)
    "block functions whose $ follow an =": "=$XF:{a?b,c",
    "block functions with = values whose $ follow an =": "=$XF:{a?b,=x",
    // markup's tags without a `>` between the directives
    "unclosed tags after block opens": "$C:a:{<p ",
    // markup's greedy types and unclosed tags inside Xeora (a reviewer's list)
    "unclosed prologs before a $": "<?$",
    "unclosed comments and prologs": "<!--<?",
    "unclosed prologs and comments": "<?<!--",
    "unclosed prologs and CDATA": "<?<![CDATA[",
    "unclosed styles with calls": "<style>$F:",
    "unclosed scripts with calls": "<script>$F:",
    "doctype subsets with unclosed comments": "<!DOCTYPE x [<!--",
    "doctype subsets with unclosed prologs": "<!DOCTYPE x [<?",
    "unclosed attribute values": '<p a="',
    "unclosed attribute values with calls": "<p a='$F:a?b,c",
    "unclosed tags with block calls": "<p $XF:{a?b,c",
    "block calls with @ items and an =": "$XF:{a?b,@a.b=",
    // check-language's growth search: unclosed doctype subsets after inline directives
    "unclosed doctype subsets after directives": "$C#1[Parent]:Ctl$<!DOCTYPE x [",
  });
});
