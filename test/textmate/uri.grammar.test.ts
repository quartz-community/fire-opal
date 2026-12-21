// Opal's own URI grammar (src/textmate/grammars-src/uri.tmLanguage.json, RFC 3986): scopes of
// representative URIs, the test text (fixtures/uri/uris.txt, written for Opal), linear time.
import { describe, expect, it } from "vitest";
import { scopeTokenizerFor } from "../../src/textmate";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

const { leaf } = grammarHelpers("uri");
const S = ".uri";

describe("uri grammar: scopes", () => {
  it("is also url", () => {
    expect(scopeTokenizerFor("url")).toBeDefined();
  });

  it("scheme, authority, path, query, fragment", () => {
    const code = "https://jo:pw@www.example.com:8443/a/b%20c?tag=x&order=new;k#top\n";
    expect(leaf(code, "https")).toBe("keyword.other.scheme" + S);
    expect(leaf(code, "//", 0, false)).toBe("punctuation.definition.authority" + S);
    expect(leaf(code, "jo")).toBe("variable.other.user-info" + S);
    expect(leaf(code, "www.example.com", 0, false)).toBe("entity.name.host" + S);
    expect(leaf(code, "8443")).toBe("constant.numeric.port" + S);
    expect(leaf(code, "a")).toBe("string.unquoted.path" + S);
    expect(leaf(code, "20", 0, false)).toBe("constant.character.escape.percent-encoded" + S);
    expect(leaf(code, "?", 0, false)).toBe("punctuation.definition.query" + S);
    expect(leaf(code, "tag")).toBe("variable.parameter.key" + S);
    expect(leaf(code, "x")).toBe("string.unquoted.value" + S);
    expect(leaf(code, "&", 0, false)).toBe("punctuation.separator.pair" + S);
    expect(leaf(code, "k")).toBe("variable.parameter.key" + S);
    expect(leaf(code, "top")).toBe("entity.name.section.fragment" + S);
  });

  it("IP addresses, schemes without an authority, relative references", () => {
    const code = "http://[2001:db8::7]:80/\n//192.0.2.16/\nmailto:a@b.org\n../x.txt\n";
    expect(leaf(code, "2001:db8::7", 0, false)).toBe("constant.numeric.ip-address.ipv6" + S);
    expect(leaf(code, "192.0.2.16", 0, false)).toBe("constant.numeric.ip-address.ipv4" + S);
    expect(leaf(code, "mailto")).toBe("keyword.other.scheme" + S);
    expect(leaf(code, "a@b.org", 0, false)).toBe("string.unquoted.path" + S);
    expect(leaf(code, "x.txt", 0, false)).toBe("string.unquoted.path" + S);
  });

  coversFixture("uri", "uri/uris.txt");
});

linearTime("uri", {
  "a long path": "a/b%20c/",
  "a long query": "?a=b&c=d;",
  "user info without a host": "//a:b:c",
  "URIs, lines": "https://a.example:8080/p?q=1#f\n",
});
