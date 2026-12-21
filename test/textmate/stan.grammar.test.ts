// Opal's own Stan grammar (src/textmate/grammars-src/stan.tmLanguage.json): scopes of
// representative programs, the test text (fixtures/stan/, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./hand-grammar";

const S = ".stan";
const { leaf, scopeOf } = await grammarHelpers("stan");

describe("stan grammar: scopes", () => {
  it("program blocks, types, constraints", () => {
    const code =
      "data {\n  int<lower=1> N;\n  vector<lower=-1, upper=1>[3] rho;\n}\ntransformed parameters {\n  real<offset=mu, multiplier=s> x;\n}\ngenerated quantities { }\n";
    expect(leaf(code, "data")).toBe("keyword.other.block" + S);
    expect(leaf(code, "transformed parameters", 0, false)).toBe("keyword.other.block" + S);
    expect(leaf(code, "generated quantities", 0, false)).toBe("keyword.other.block" + S);
    expect(leaf(code, "int")).toBe("storage.type" + S);
    expect(leaf(code, "<", 0, false)).toBe("punctuation.definition.constraint.begin" + S);
    expect(leaf(code, "lower")).toBe("variable.parameter.constraint" + S);
    expect(scopeOf(code, "1")).toBe("meta.constraint" + S + " constant.numeric" + S);
    expect(leaf(code, "upper")).toBe("variable.parameter.constraint" + S);
    expect(leaf(code, "multiplier")).toBe("variable.parameter.constraint" + S);
    expect(leaf(code, "N")).toBe("");
  });

  it("statements, functions, distributions", () => {
    const code =
      'real foo_lpdf(real y, vector t) { return normal_lpdf(y | t[1], t[2]); }\nmodel {\n  y ~ normal(mu, sigma) T[0, ];\n  target += 1;\n  for (n in 1:N) print("n = ", n);\n  z = ode_rk45(shm, y0, 0.0, ts)\';\n}\n';
    expect(leaf(code, "foo_lpdf")).toBe("entity.name.function.distribution" + S);
    expect(leaf(code, "return")).toBe("keyword.control" + S);
    expect(leaf(code, "|", 0, false)).toBe("keyword.operator.conditional" + S);
    expect(leaf(code, "~", 0, false)).toBe("keyword.operator.distribution" + S);
    expect(leaf(code, "normal")).toBe("entity.name.function" + S);
    expect(leaf(code, "T")).toBe("keyword.other.truncation" + S);
    expect(leaf(code, "target")).toBe("variable.language" + S);
    expect(leaf(code, "+=", 0, false)).toBe("keyword.operator.assignment.compound" + S);
    expect(leaf(code, "for")).toBe("keyword.control" + S);
    expect(leaf(code, "in")).toBe("keyword.control" + S);
    expect(leaf(code, "print")).toBe("keyword.other" + S);
    expect(leaf(code, "ode_rk45")).toBe("support.function.higher-order" + S);
    expect(leaf(code, "shm")).toBe("entity.name.function.argument" + S);
    expect(leaf(code, "'", 0, false)).toBe("keyword.operator.transpose" + S);
  });

  it("literals and comments", () => {
    const code =
      "#include lib/a.stan\n// line\n/* block */\n# old comment\nx = 1_000 + 2.5e-3 + 3i + .5;\nk = 7 %/% 2;\nz = a .* b;\n";
    expect(leaf(code, "#include", 0, false)).toBe("keyword.control.directive.include" + S);
    expect(leaf(code, "lib/a.stan", 0, false)).toBe("string.unquoted.include" + S);
    expect(leaf(code, " line", 0, false)).toBe("comment.line.double-slash" + S);
    expect(leaf(code, " block ", 0, false)).toBe("comment.block" + S);
    expect(leaf(code, " old comment", 0, false)).toBe("comment.line.number-sign" + S);
    expect(leaf(code, "1_000")).toBe("constant.numeric" + S);
    expect(leaf(code, "2.5e-3", 0, false)).toBe("constant.numeric" + S);
    expect(leaf("z = 3i;\n", "i", 0, false)).toBe("constant.numeric.imaginary" + S);
    expect(leaf(code, ".5", 1, false)).toBe("constant.numeric" + S);
    expect(leaf(code, "%/%", 0, false)).toBe("keyword.operator.arithmetic" + S);
    expect(leaf(code, ".*", 0, false)).toBe("keyword.operator.arithmetic" + S);
  });

  coversFixture("stan", "stan/model.stan");
});

linearTime("stan", {
  "a long expression": "a * normal_lpdf(y | mu, 2.5e3) + ",
  "nested constraints": "real<lower=min(",
  "unclosed strings": 'print("a ',
  "unclosed comments": "/* a ",
  lines: "  vector<lower=0>[N] x; // c\n",
});
