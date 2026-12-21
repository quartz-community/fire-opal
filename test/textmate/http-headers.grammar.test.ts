// Opal's own grammars for HTTP security header values (src/textmate/grammars-src/{csp,hsts,hpkp}
// .tmLanguage.json): scopes of representative policies, the test texts (fixtures/<id>/, written for
// Opal), linear time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

describe("csp grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("csp");
  const S = ".csp";
  it("directives and source expressions", () => {
    const code =
      "Content-Security-Policy: default-src 'self' https: *.example.com:443/js/; script-src 'nonce-abc' 'sha256-Ep+/=' 'unsafe-inline'; object-src 'none'; sandbox allow-scripts; x-fake a.b\n";
    expect(leaf(code, "Content-Security-Policy", 0, false)).toBe("keyword.other.header-name" + S);
    expect(leaf(code, "default-src", 0, false)).toBe("support.type.property-name.directive" + S);
    expect(leaf(code, "self")).toBe("constant.language.keyword" + S);
    expect(leaf(code, "https")).toBe("support.constant.scheme" + S);
    expect(leaf(code, "*", 0, false)).toBe("keyword.operator.wildcard" + S);
    expect(leaf(code, ".example.com:", 0, false)).toBe("string.unquoted.host" + S);
    expect(leaf(code, "443")).toBe("constant.numeric.port" + S);
    expect(leaf(code, ";", 0, false)).toBe("punctuation.terminator.directive" + S);
    expect(leaf(code, "nonce")).toBe("storage.type.hash-algorithm" + S);
    expect(leaf(code, "abc")).toBe("constant.other.base64" + S);
    expect(leaf(code, "unsafe-inline", 0, false)).toBe("keyword.other.unsafe" + S);
    expect(leaf(code, "none")).toBe("constant.language.none" + S);
    expect(leaf(code, "allow-scripts", 0, false)).toBe("support.constant.sandbox" + S);
    expect(scopeOf(code, "x-fake", 0, false)).toBe("meta.directive.unknown" + S);
  });
  coversFixture("csp", "csp/policies.txt");
});

describe("hsts grammar: scopes", () => {
  const { leaf } = grammarHelpers("hsts");
  const S = ".hsts";
  it("directives", () => {
    const code =
      'Strict-Transport-Security: max-age=31536000; includeSubDomains; preload\nmax-age="0"\n';
    expect(leaf(code, "Strict-Transport-Security", 0, false)).toBe("keyword.other.header-name" + S);
    expect(leaf(code, "max-age", 0, false)).toBe("support.type.property-name.directive" + S);
    expect(leaf(code, "=", 0, false)).toBe("keyword.operator.assignment" + S);
    expect(leaf(code, "31536000")).toBe("constant.numeric" + S);
    expect(leaf(code, "includeSubDomains")).toBe("support.type.property-name.directive" + S);
    expect(leaf(code, "preload")).toBe("support.type.property-name.directive" + S);
    expect(leaf(code, "0")).toBe("constant.numeric" + S);
  });
  coversFixture("hsts", "hsts/headers.txt");
});

describe("hpkp grammar: scopes", () => {
  const { leaf } = grammarHelpers("hpkp");
  const S = ".hpkp";
  it("directives", () => {
    const code =
      'Public-Key-Pins: pin-sha256="cUPcTAZWKaASuYWhhneDttWpY3oBAkE3h2+soZS7sWs="; max-age=5184000; report-uri="https://example.org/r"\n';
    expect(leaf(code, "Public-Key-Pins", 0, false)).toBe("keyword.other.header-name" + S);
    expect(leaf(code, "pin-sha256", 0, false)).toBe("support.type.property-name.directive" + S);
    expect(leaf(code, "cUPcTAZWKaASuYWhhneDttWpY3oBAkE3h2+soZS7sWs=", 0, false)).toBe(
      "constant.other.base64" + S,
    );
    expect(leaf(code, "5184000")).toBe("constant.numeric" + S);
    expect(leaf(code, "https://example.org/r", 0, false)).toBe("markup.underline.link" + S);
  });
  coversFixture("hpkp", "hpkp/headers.txt");
});

linearTime("csp", {
  "a long directive": "a.b ",
  "unclosed quotes": "'a ",
  "policies, lines": "script-src 'self' https://a.b:1/c; img-src *\n",
});
linearTime("hsts", { "a long value": "max-age=1; ", "unclosed quotes": 'a="b ' });
linearTime("hpkp", { "a long value": 'pin-sha256="abc="; ', "unclosed quotes": 'a="b ' });
