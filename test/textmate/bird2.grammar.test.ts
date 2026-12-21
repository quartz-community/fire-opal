// Opal's own BIRD 2 configuration grammar (src/textmate/grammars-src/bird2.tmLanguage.json,
// compiled by scripts/textmate/gen-local.ts) on the engine: the scopes of representative
// constructs, and linear time on long and unclosed input.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Emitter } from "../../src/textmate/emit";
import { Registry, tokenize } from "../../src/textmate/engine";
import bird2 from "../../src/textmate/grammars/bird2";
import { linear } from "./linear";

const ROOT = "source.bird2";
const reg = new Registry([bird2]);
const run = (code: string) => {
  const out = new Emitter(ROOT);
  tokenize(reg, ROOT, code, out);
  return out.tokens;
};
/** The scopes (root left out) of the token at the start of the `nth` occurrence of `text`. */
function scopeOf(code: string, text: string, nth = 0): string {
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    at = code.indexOf(text, at + 1);
    if (at < 0) throw new Error(`no ${text}`);
  }
  let pos = 0;
  for (const t of run(code)) {
    if (pos <= at && at < pos + t.content.length) return t.scopes.split(" ").slice(1).join(" ");
    pos += t.content.length;
  }
  throw new Error("not covered");
}
const last = (code: string, text: string, nth = 0) => scopeOf(code, text, nth).split(" ").pop();

describe("bird2 grammar: scopes", () => {
  it("comments, strings, quoted names, options", () => {
    const code =
      "# c\n/* b\n */\nlog syslog all;\nrouter id 198.51.100.1;\ninclude \"/etc/x.conf\";\nprotocol bgp 'peer-2:x' from peers {\n  disabled;\n  bfd on;\n  hold time 90;\n  min rx interval 20 ms;\n}\n";
    expect(scopeOf(code, "# c")).toBe(
      "comment.line.number-sign.bird2 punctuation.definition.comment.bird2",
    );
    expect(scopeOf(code, " */")).toBe("comment.block.bird2");
    expect(last(code, "log")).toBe("keyword.other.bird2");
    expect(last(code, "syslog")).toBe("keyword.other.bird2");
    expect(last(code, "router")).toBe("keyword.other.bird2");
    expect(last(code, "198.51.100.1")).toBe("constant.numeric.ip.bird2");
    expect(last(code, ";")).toBe("punctuation.terminator.bird2");
    expect(last(code, "/etc")).toBe("string.quoted.double.bird2");
    expect(last(code, "protocol")).toBe("storage.type.protocol.bird2");
    expect(last(code, "bgp")).toBe("support.type.protocol.bird2");
    // a quoted name is a name
    expect(scopeOf(code, "'peer")).toBe("entity.name.type.protocol.bird2");
    expect(last(code, "from")).toBe("keyword.other.bird2");
    expect(last(code, "peers")).toBe("entity.name.type.template.bird2");
    expect(last(code, "disabled")).toBe("keyword.other.bird2");
    expect(last(code, "on;")).toBe("constant.language.boolean.bird2");
    expect(last(code, "90")).toBe("constant.numeric.integer.bird2");
    expect(last(code, "ms")).toBe("keyword.other.unit.bird2");
  });

  it("protocol and template headers", () => {
    const code =
      "protocol device {\n}\nprotocol ospf v2 ospf1 {\n}\ntemplate bgp peers {\n}\ntimeformat protocol iso long;\n";
    expect(last(code, "device")).toBe("support.type.protocol.bird2");
    expect(last(code, "ospf")).toBe("support.type.protocol.bird2");
    expect(last(code, "v2")).toBe("storage.modifier.version.bird2");
    expect(last(code, "ospf1")).toBe("entity.name.type.protocol.bird2");
    expect(last(code, "template")).toBe("storage.type.protocol.bird2");
    expect(last(code, "peers")).toBe("entity.name.type.protocol.bird2");
    // `protocol` as an option's word
    expect(last(code, "iso")).toBe("keyword.other.bird2");
  });

  it("addresses and prefixes", () => {
    const code =
      "define P = [ 192.0.2.0/24, 198.51.100.0/24{24,32}, 203.0.113.0/24+, 2001:db8::/32-, ::/0, fe80::1 ];\n";
    expect(last(code, "192.0.2.0")).toBe("constant.numeric.ip.bird2");
    expect(last(code, "/24")).toBe("punctuation.separator.prefix.bird2");
    expect(last(code, "{24")).toBe("punctuation.section.range.begin.bird2");
    expect(last(code, "+,")).toBe("keyword.operator.prefix-pattern.bird2");
    expect(last(code, "2001:db8::")).toBe("constant.numeric.ip.bird2");
    expect(last(code, "-,")).toBe("keyword.operator.prefix-pattern.bird2");
    expect(last(code, "::/0")).toBe("constant.numeric.ip.bird2");
    expect(last(code, "fe80::1")).toBe("constant.numeric.ip.bird2");
  });

  it("the filter language", () => {
    const code = [
      "define MY_AS = 65000;",
      "attribute int my_metric;",
      "function ok(prefix p; int n) -> bool",
      "int set s;",
      "{",
      "  if p.len > n then return false;",
      '  if net ~ [ 10.0.0.0/8+ ] && bgp_path ~ [= * 64512 * =] then reject "x";',
      "  bgp_community.add((MY_AS, 1));",
      "  if roa_check(r4, net, bgp_path.last) = ROA_INVALID || source != RTS_BGP then reject;",
      '  case bgp_origin { ORIGIN_IGP: print "i"; else: printn 1; }',
      "  for int i in [ 1..3 ] do unset(my_metric);",
      "  accept;",
      "}",
      "filter f { if defined(my_metric) then accept; reject; }",
    ].join("\n");
    expect(last(code, "define")).toBe("storage.type.define.bird2");
    expect(last(code, "MY_AS")).toBe("variable.other.constant.bird2");
    expect(last(code, "attribute")).toBe("storage.type.attribute.bird2");
    expect(last(code, "my_metric")).toBe("variable.other.declaration.bird2");
    expect(last(code, "function")).toBe("storage.type.function.bird2");
    expect(last(code, "ok")).toBe("entity.name.function.bird2");
    expect(last(code, "prefix")).toBe("storage.type.bird2");
    expect(last(code, "p;")).toBe("variable.other.declaration.bird2");
    expect(last(code, "->")).toBe("keyword.operator.arrow.bird2");
    expect(last(code, "bool")).toBe("storage.type.bird2");
    expect(last(code, "set")).toBe("storage.type.bird2");
    expect(last(code, "s;")).toBe("variable.other.declaration.bird2");
    expect(last(code, "if")).toBe("keyword.control.bird2");
    expect(last(code, ".len")).toBe("punctuation.accessor.bird2");
    expect(last(code, "len")).toBe("support.variable.property.bird2");
    expect(last(code, "then")).toBe("keyword.control.bird2");
    expect(last(code, "false")).toBe("constant.language.boolean.bird2");
    expect(last(code, "net")).toBe("variable.language.attribute.bird2");
    expect(last(code, "~")).toBe("keyword.operator.comparison.bird2");
    expect(last(code, "[=")).toBe("punctuation.section.bgpmask.begin.bird2");
    expect(last(code, "* 64512")).toBe("keyword.operator.wildcard.bird2");
    expect(last(code, "=]")).toBe("punctuation.section.bgpmask.end.bird2");
    expect(last(code, "reject")).toBe("keyword.control.bird2");
    expect(last(code, "bgp_community")).toBe("variable.language.attribute.bird2");
    expect(last(code, "add")).toBe("support.function.method.bird2");
    expect(last(code, "roa_check")).toBe("support.function.builtin.bird2");
    expect(last(code, "ROA_INVALID")).toBe("constant.language.bird2");
    expect(last(code, "RTS_BGP")).toBe("constant.language.bird2");
    expect(last(code, "case")).toBe("keyword.control.bird2");
    expect(last(code, ": print")).toBe("punctuation.separator.case.bird2");
    expect(last(code, "print")).toBe("keyword.other.statement.bird2");
    expect(last(code, "printn")).toBe("keyword.other.statement.bird2");
    expect(last(code, "i in")).toBe("variable.other.declaration.bird2");
    expect(last(code, "..")).toBe("keyword.operator.range.bird2");
    expect(last(code, "do")).toBe("keyword.control.bird2");
    expect(last(code, "unset")).toBe("keyword.other.statement.bird2");
    expect(last(code, "f {")).toBe("entity.name.function.bird2");
    expect(last(code, "defined")).toBe("support.function.builtin.bird2");
  });

  it("covers the fixture", () => {
    const code = fs.readFileSync(
      path.join(import.meta.dirname, "fixtures/bird2/bird.conf"),
      "utf8",
    );
    const tokens = run(code);
    expect(tokens.map((t) => t.content).join("")).toBe(code);
    expect(tokens.at(-1)!.scopes).toBe(ROOT);
  });
});

describe("bird2 grammar: linear time", () => {
  linear(run, {
    "a long filter line":
      "if net ~ [ 10.0.0.0/8+ ] && bgp_path.len > 3 then bgp_community.add((1, 2)); ",
    addresses: "2001:db8::1 192.0.2.1/24{24,32} fe80:: ",
    "colons and hex words": "dead:beef:cafe:a:b:c:d:e:f ",
    "unclosed strings and masks": '"a [= * ',
    "protocols, lines": "protocol bgp a from b {\n  neighbor 192.0.2.1 as 65000; # n\n",
  });
});
