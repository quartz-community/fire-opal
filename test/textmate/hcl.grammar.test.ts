// Opal's own HCL and Terraform grammars (src/textmate/grammars-src/{hcl,terraform}.tmLanguage.json,
// compiled by scripts/textmate/gen-local.ts) on the engine: the scopes of representative
// constructs, Terraform's additions on top of HCL, and linear time on long and unclosed input.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import hcl from "../../src/textmate/grammars/hcl";
import terraform from "../../src/textmate/grammars/terraform";
import { linear } from "./linear";

const reg = new Registry([hcl, terraform]);
const run = (code: string, root = "source.hcl") => {
  const out = new Emitter(root);
  tokenize(reg, root, code, out);
  return out.tokens;
};
/** The scopes (root left out) of the token at the start of the `nth` occurrence of `text`. */
function scopeOf(code: string, text: string, nth = 0, root = "source.hcl"): string {
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    at = code.indexOf(text, at + 1);
    if (at < 0) throw new Error(`no ${text}`);
  }
  let pos = 0;
  for (const t of run(code, root)) {
    if (pos <= at && at < pos + t.content.length) return t.scopes.split(" ").slice(1).join(" ");
    pos += t.content.length;
  }
  throw new Error("not covered");
}
const last = (code: string, text: string, nth = 0, root?: string) =>
  scopeOf(code, text, nth, root).split(" ").pop();
const tf = (code: string, text: string, nth = 0) => last(code, text, nth, "source.hcl.terraform");

describe("hcl grammar: scopes", () => {
  it("comments, attributes, literals", () => {
    const code =
      '# one\n// two\n/* three\n four */\na = 1\nb-c = 1.5e3\nd = true\ne = null\nf = "s" # end\n';
    expect(last(code, "# one")).toBe("punctuation.definition.comment.hcl");
    expect(scopeOf(code, "one")).toBe("comment.line.number-sign.hcl");
    expect(scopeOf(code, "two")).toBe("comment.line.double-slash.hcl");
    expect(scopeOf(code, "four")).toBe("comment.block.hcl");
    expect(last(code, "a =")).toBe("variable.other.declaration.hcl");
    expect(last(code, "=")).toBe("keyword.operator.assignment.hcl");
    expect(last(code, "1")).toBe("constant.numeric.integer.hcl");
    expect(last(code, "b-c")).toBe("variable.other.declaration.hcl");
    expect(last(code, "1.5e3")).toBe("constant.numeric.float.hcl");
    expect(last(code, "true")).toBe("constant.language.boolean.hcl");
    expect(last(code, "null")).toBe("constant.language.null.hcl");
    expect(last(code, "s")).toBe("string.quoted.double.hcl");
    expect(last(code, "# end")).toBe("punctuation.definition.comment.hcl");
  });

  it("blocks with labels, nested and on one line", () => {
    const code =
      'service "http" web_proxy {\n  listen = "x"\n  process "main" {\n    command = ["a"]\n  }\n  resources { cpu = 500 }\n}\n';
    expect(last(code, "service")).toBe("entity.name.type.hcl");
    expect(scopeOf(code, "http")).toBe("meta.block.hcl string.quoted.double.hcl");
    expect(last(code, "web_proxy")).toBe("entity.name.label.hcl");
    expect(last(code, "{")).toBe("punctuation.section.block.begin.hcl");
    expect(scopeOf(code, "listen")).toBe("meta.block.hcl variable.other.declaration.hcl");
    expect(scopeOf(code, "process")).toBe("meta.block.hcl meta.block.hcl entity.name.type.hcl");
    expect(scopeOf(code, "command")).toBe(
      "meta.block.hcl meta.block.hcl variable.other.declaration.hcl",
    );
    expect(last(code, "resources")).toBe("entity.name.type.hcl");
    expect(last(code, "cpu")).toBe("variable.other.declaration.hcl");
    expect(scopeOf(code, "}", 2)).toBe("meta.block.hcl punctuation.section.block.end.hcl");
  });

  it("expressions: calls, references, operators, collections", () => {
    const code =
      'x = upper(a.b[0].c, d...) + -1 >= 2 && !e ? f[*].id : g.*.h\no = {\n  k = 1\n  "q" = 2\n  m: 3\n}\n';
    expect(last(code, "upper")).toBe("support.function.hcl");
    expect(scopeOf(code, "(")).toBe("meta.function-call.hcl punctuation.section.parens.begin.hcl");
    expect(last(code, "a.")).toBe("variable.other.readwrite.hcl");
    expect(last(code, ".b")).toBe("punctuation.accessor.hcl");
    expect(last(code, "b[")).toBe("variable.other.member.hcl");
    expect(last(code, "...")).toBe("keyword.operator.expand.hcl");
    expect(last(code, "+")).toBe("keyword.operator.arithmetic.hcl");
    expect(last(code, ">=")).toBe("keyword.operator.comparison.hcl");
    expect(last(code, "&&")).toBe("keyword.operator.logical.hcl");
    expect(last(code, "?")).toBe("keyword.operator.conditional.hcl");
    expect(last(code, "*]")).toBe("keyword.operator.splat.hcl");
    expect(last(code, ".*")).toBe("punctuation.accessor.hcl");
    expect(last(code, "{")).toBe("punctuation.section.braces.begin.hcl");
    expect(scopeOf(code, "k =")).toBe("meta.braces.hcl variable.other.declaration.hcl");
    expect(scopeOf(code, "q")).toBe("meta.braces.hcl string.quoted.double.hcl");
    expect(last(code, "m:")).toBe("variable.other.declaration.hcl");
  });

  it("for expressions", () => {
    const code = 'a = [for s in xs : upper(s) if s != ""]\nb = {for k, v in m : k => v...}\n';
    expect(last(code, "for")).toBe("keyword.control.for.hcl");
    expect(last(code, "s in")).toBe("variable.other.readwrite.hcl");
    expect(last(code, "in")).toBe("keyword.control.in.hcl");
    expect(last(code, "if")).toBe("keyword.control.conditional.hcl");
    expect(last(code, "for", 1)).toBe("keyword.control.for.hcl");
    expect(last(code, "=>")).toBe("keyword.operator.arrow.hcl");
    expect(last(code, "...")).toBe("keyword.operator.grouping.hcl");
    // `if` and `for` are no keywords elsewhere: HCL has none
    expect(last("if = for\n", "for")).toBe("variable.other.readwrite.hcl");
  });

  it("templates: interpolations, directives, escapes", () => {
    const code =
      'a = "x ${name} %{ if ok ~}y%{ else }z%{ endif } $${lit} %%{lit} \\n \\u00e9 \\q"\n';
    expect(last(code, "${")).toBe("punctuation.section.embedded.begin.hcl");
    expect(scopeOf(code, "name")).toBe(
      "meta.string.hcl meta.interpolation.hcl variable.other.readwrite.hcl",
    );
    expect(last(code, "%{")).toBe("punctuation.section.embedded.begin.hcl");
    expect(last(code, "if")).toBe("keyword.control.conditional.hcl");
    expect(last(code, "~")).toBe("keyword.operator.template.strip.hcl");
    expect(last(code, "else")).toBe("keyword.control.conditional.hcl");
    expect(last(code, "endif")).toBe("keyword.control.conditional.hcl");
    expect(last(code, "$${")).toBe("constant.character.escape.hcl");
    expect(last(code, "%%{")).toBe("constant.character.escape.hcl");
    expect(last(code, "\\n")).toBe("constant.character.escape.hcl");
    expect(last(code, "\\u00e9")).toBe("constant.character.escape.hcl");
    expect(last(code, "\\q")).toBe("invalid.illegal.escape.hcl");
    const loop = 'a = "%{ for i, v in xs }${v}%{ endfor }"\n';
    expect(last(loop, "for")).toBe("keyword.control.for.hcl");
    expect(last(loop, "in")).toBe("keyword.control.in.hcl");
    expect(last(loop, "endfor")).toBe("keyword.control.conditional.hcl");
  });

  it("heredocs, plain and indented", () => {
    const code = "a = <<EOT\nhello ${x}\n  EOT not yet\nEOT\nb = <<-EOF\n    y\n    EOF\nc = 1\n";
    expect(last(code, "<<")).toBe("keyword.operator.heredoc.hcl");
    expect(last(code, "EOT")).toBe("keyword.control.heredoc.hcl");
    expect(scopeOf(code, "hello")).toBe("meta.heredoc.hcl string.unquoted.heredoc.hcl");
    expect(last(code, "x")).toBe("variable.other.readwrite.hcl");
    expect(last(code, "  EOT not")).toBe("string.unquoted.heredoc.hcl");
    expect(scopeOf(code, "EOT", 2)).toBe("meta.heredoc.hcl keyword.control.heredoc.hcl");
    expect(scopeOf(code, "EOF", 1)).toBe("meta.heredoc.hcl keyword.control.heredoc.hcl");
    expect(last(code, "c")).toBe("variable.other.declaration.hcl");
  });

  it("covers the fixture, every block closed at the end", () => {
    const file = path.join(import.meta.dirname, "fixtures/hcl/features.hcl");
    const code = fs.readFileSync(file, "utf8");
    const tokens = run(code);
    expect(tokens.map((t) => t.content).join("")).toBe(code);
    expect(tokens.at(-2)!.scopes).toBe(
      "source.hcl meta.block.hcl punctuation.section.block.end.hcl",
    );
  });
});

describe("terraform grammar: scopes", () => {
  it("HCL with Terraform's functions, named values and types", () => {
    const code =
      'resource "aws_instance" "web" {\n  count = length(var.ids)\n  ami   = data.aws_ami.x.id\n  name  = "${local.p}-${count.index}"\n  arn   = provider::aws::arn_parse(each.value)\n  t     = my_func(path.module)\n}\nvariable "v" {\n  type = map(object({ a = string, b = optional(number) }))\n}\n';
    const T = "source.hcl.terraform";
    expect(tf(code, "resource")).toBe("entity.name.type.hcl");
    expect(scopeOf(code, "aws_instance", 0, T)).toBe("meta.block.hcl string.quoted.double.hcl");
    expect(tf(code, "length")).toBe("support.function.builtin.terraform");
    expect(tf(code, "var")).toBe("variable.language.terraform");
    expect(tf(code, "ids")).toBe("variable.other.member.hcl");
    expect(tf(code, "data.")).toBe("variable.language.terraform");
    expect(tf(code, "local")).toBe("variable.language.terraform");
    expect(tf(code, "count.")).toBe("variable.language.terraform");
    // `count` as an attribute's name stays one
    expect(tf(code, "count =")).toBe("variable.other.declaration.hcl");
    expect(tf(code, "provider")).toBe("entity.name.namespace.hcl");
    expect(tf(code, "arn_parse")).toBe("support.function.hcl");
    expect(tf(code, "each")).toBe("variable.language.terraform");
    expect(tf(code, "my_func")).toBe("support.function.hcl");
    expect(tf(code, "path")).toBe("variable.language.terraform");
    expect(tf(code, "map")).toBe("support.type.terraform");
    expect(tf(code, "object")).toBe("support.type.terraform");
    expect(tf(code, "string")).toBe("support.type.primitive.terraform");
    expect(tf(code, "optional")).toBe("support.type.terraform");
    expect(tf(code, "number")).toBe("support.type.primitive.terraform");
  });

  it("not in strings' text or comments", () => {
    const code = '# var.x length(y)\na = "var.x length(y) string"\nb = <<EOT\nvar.x\nEOT\n';
    const T = "source.hcl.terraform";
    expect(scopeOf(code, "# var", 0, T)).toBe(
      "comment.line.number-sign.hcl punctuation.definition.comment.hcl",
    );
    expect(tf(code, "var.x length(y) string")).toBe("string.quoted.double.hcl");
    expect(tf(code, "var.x\n")).toBe("string.unquoted.heredoc.hcl");
  });

  it("covers the fixtures", () => {
    for (const f of ["main.tf", "vars.tfvars"]) {
      const code = fs.readFileSync(path.join(import.meta.dirname, "fixtures/terraform", f), "utf8");
      const tokens = run(code, "source.hcl.terraform");
      expect(tokens.map((t) => t.content).join("")).toBe(code);
      expect(tokens.at(-1)!.scopes).toBe("source.hcl.terraform");
    }
  });
});

describe("hcl grammar: linear time", () => {
  linear((code) => run(code), {
    "a long expression": 'a.b[0].c + f(x, "s ${y}") * 2 >= -1 && !z ? [1, 2] : {k = v} ',
    "unclosed brackets": "f([{(a, ",
    "unclosed strings and interpolations": '"a ${b + "c ${d ',
    "block headers without a brace": 'a "b" c "d" e ',
    "nested blocks, lines": 'a "b" {\n  c = [for x in y : x if x]\n',
    "heredocs, lines": "x = <<EOT\n${a}\n",
    "comments, lines": "# a = 1\n/* b */ c = 2 // d\n",
  });
});

describe("terraform grammar: linear time", () => {
  linear((code) => run(code, "source.hcl.terraform"), {
    "functions and references": "merge(var.a, local.b, lookup(each.value, count.index)) ",
    "resources, lines": 'resource "a" "b" {\n  c = data.d.e[*].f\n',
  });
});
