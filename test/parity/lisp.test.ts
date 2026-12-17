import { describe } from "vitest";
import { lisp } from "../../src/languages/lisp";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./lisp-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "lisp", grammar: lisp, pieces: PIECES, files: corpus("lisp"), cases: 10000 });

// Inputs where Prism's tokenizing grows faster than the text and ours must stay linear (Prism's
// times in docs/languages/lisp.md, "Growth").
describe("Lisp: tokenizing time grows linearly", () => {
  growth("lisp", {
    // unclosed strings whose quotes are escaped: every `"` fails at the end of the text (ours
    // skips the quotes a failed scan passed)
    "unclosed strings with escaped quotes": '"\\',
    // a line comment runs over the strings after it; each string swallows a comment and the
    // comment is matched again to the line's end (ours looks the end up)
    "strings holding a comment opener": '";"',
    "comments holding a string opener": ';"\n"',
    // greedy defuns and lambdas swallowing the tokens in their argument lists, then unclosed
    "defuns over a nested group, then a string": '(defun f ((a) "',
    "lambdas, then an unclosed string": '(lambda (x) "',
    // each lambda swallows the boolean in its argument list: the patterns before it again
    "lambdas over a boolean": "(lambda (t) x)",
    "defuns nested in argument lists": "(defun f (a (b (c (d (e (f (g)))))))",
    "unclosed groups": "((((((((",
  });
});
