// Opal's own LilyPond grammar (src/textmate/grammars-src/lilypond.tmLanguage.json), with its own
// Scheme subset for # and $: scopes of representative music, Prism's name ly, the test text
// (fixtures/lilypond/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./hand-grammar";

const S = ".lilypond";
const { leaf, scopeOf } = await grammarHelpers("ly");

describe("lilypond grammar: scopes", () => {
  it("commands, contexts, assignments, notes", () => {
    const code =
      "melody = \\relative c'' {\n  \\key g \\major \\time 3/4\n  bes8.( c) d4-> e\\p\\< f\\! | <c e g>2~ r\n}\n\\new Staff \\with { instrumentName = \"Vl\" } { \\override Staff.TimeSignature.color = #red \\melody }\n";
    expect(leaf(code, "melody")).toBe("entity.name.variable" + S);
    expect(leaf(code, "relative")).toBe("keyword.control" + S);
    expect(leaf(code, "\\", 0, false)).toBe("punctuation.definition.keyword" + S);
    expect(leaf(code, "''", 0, false)).toBe("keyword.operator.octave" + S);
    expect(leaf(code, "major")).toBe("support.constant.mode" + S);
    expect(leaf(code, "3/4", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "bes", 0, false)).toBe("constant.other.note" + S);
    expect(leaf(code, "8", 0, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "(", 0, false)).toBe("punctuation.definition.slur" + S);
    expect(leaf(code, "->", 0, false)).toBe("keyword.operator.articulation" + S);
    expect(leaf(code, "p", 0)).toBe("keyword.other.dynamic" + S);
    expect(leaf(code, "\\<", 0, false)).toBe("keyword.operator" + S);
    expect(leaf(code, "|", 0, false)).toBe("keyword.operator.bar-check" + S);
    expect(leaf(code, "~", 0, false)).toBe("keyword.operator.tie" + S);
    expect(leaf(code, "r")).toBe("constant.other.note" + S);
    expect(leaf(code, "Staff")).toBe("entity.name.type.context" + S);
    expect(leaf(code, "instrumentName")).toBe("variable.other.property" + S);
    expect(leaf(code, "Staff", 1)).toBe("entity.name.type" + S);
    expect(leaf(code, "TimeSignature")).toBe("entity.name.type" + S);
    expect(leaf(code, "color")).toBe("variable.other.property" + S);
    expect(leaf(code, "red")).toBe("variable.other.scheme" + S);
    expect(scopeOf(code, "red")).toContain("meta.embedded.scheme" + S);
    expect(leaf(code, "melody", 1)).toBe("support.function" + S);
  });

  it("embedded Scheme, LilyPond in Scheme", () => {
    const code =
      '#(define (avg a b) (/ (+ a b) 2)) % c\ntagline = ##f\nx = #\'(0.5 . 0.5)\ny = #"str"\nfn = #(define-music-function (m) (ly:music?) #{ \\tweak color #blue $m #})\n\\score { }\n';
    expect(leaf(code, "#", 0, false)).toBe("punctuation.definition.scheme" + S);
    expect(leaf(code, "define")).toBe("keyword.control.scheme" + S);
    expect(leaf(code, "avg")).toBe("support.function.scheme" + S);
    expect(leaf(code, "/", 0, false)).toBe("support.function.scheme" + S);
    expect(leaf(code, "2")).toBe("constant.numeric.scheme" + S);
    expect(leaf(code, " c", 0, false)).toBe("comment.line.percentage" + S);
    expect(leaf(code, "#f", 0, false)).toBe("constant.language.boolean.scheme" + S);
    expect(leaf(code, "'", 0, false)).toBe("keyword.operator.quote.scheme" + S);
    expect(leaf(code, "0.5", 0, false)).toBe("constant.numeric.scheme" + S);
    expect(leaf(code, "str")).toBe("string.quoted.double.scheme" + S);
    expect(leaf(code, "define-music-function", 0, false)).toBe("keyword.control.scheme" + S);
    expect(leaf(code, "tweak")).toBe("keyword.control" + S);
    expect(scopeOf(code, "tweak")).toContain("meta.embedded.lilypond" + S);
    expect(leaf(code, "#}", 0, false)).toBe("punctuation.section.embedded.end.scheme" + S);
    expect(leaf(code, "score")).toBe("keyword.control" + S);
    expect(scopeOf(code, "score")).not.toContain("meta.embedded");
  });

  it("comments and strings", () => {
    const code = '%{ block\n%}\n% line\n\\header { title = "A \\"B\\"" }\n';
    expect(leaf(code, " block", 0, false)).toBe("comment.block" + S);
    expect(leaf(code, " line", 0, false)).toBe("comment.line.percentage" + S);
    expect(leaf(code, "title")).toBe("variable.other.property" + S);
    expect(leaf(code, '\\"', 0, false)).toBe("constant.character.escape" + S);
  });

  coversFixture("lilypond", "lilypond/minuet.ly");
});

linearTime("lilypond", {
  "a long music line": "c'4.( d8-> e\\p) <c e g>2~ | ",
  "nested blocks": "\\new Staff { << ",
  "nested scheme": "#(define (f x) (g ",
  "unclosed strings": '\\header { title = "a ',
  "unclosed block comments": "%{ a ",
  lines: "  \\override Staff.Stem.color = #red % c\n",
});
