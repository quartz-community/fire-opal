import { describe } from "vitest";
import { qml } from "../../src/languages/qml";
import { PIECES } from "./qml-pieces";
import { corpus } from "./corpus";
import { growth } from "../growth-helper";
import { paritySuite } from "./suite";

paritySuite({ prism: "qml", grammar: qml, pieces: PIECES, files: corpus("qml"), cases: 10000 });

// Quadratic (or worse) in Prism: each `:` tries the JavaScript expression, whose regex scans an
// unclosed comment, string or group to the end before failing, and strings and comments that
// swallow each other cause rematches. Linear here (comment ends, line ends and group ends are
// lookups or memoized scans).
describe("qml: linear where Prism is quadratic", () => {
  growth("qml", {
    "expressions starting an unclosed comment": "x: /*",
    "expressions with an unclosed group and comment": "x: (/*",
    "expressions of a number before an unclosed comment and a quote": 'x: 1/*"',
    "expressions with a string holding a comment opener": 'x: "/*"',
    "expressions with a string before a line comment": 'x: "//',
    "expressions with a group before a line comment": "x: (//",
    "a block opener before an unclosed comment": ":{/*",
    "a string opener before an expression with an unclosed comment": '"x: /*',
    "comments holding a quote, then a property": '/*"*/:',
    "imports and properties after an unclosed comment": "/*import 'foo.js' as Foo\nwidth: 100;",
  });
});
