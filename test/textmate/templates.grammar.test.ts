// Opal's own template grammars over other languages (src/textmate/grammars-src/{aspnet,t4-vb,
// latte}.tmLanguage.json): ASP.NET Web Forms over HTML with C#, T4 with VB.NET, Latte over HTML.
// Scopes of representative templates, the test texts (fixtures/<id>/, written for Opal), linear
// time.
import { describe, expect, it } from "vitest";
import { coversFixture, grammarHelpers, linearTime } from "./own-grammar";

describe("aspnet grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("aspnet");
  const S = ".aspnet";
  it("directives, comments, code blocks", () => {
    const code =
      '<%@ Page Language="C#" %>\n<%-- note --%>\n<% if (n == 0) { %><p>none</p><% } %>\n<h1><%: Title %></h1>\n';
    expect(leaf(code, "Page")).toBe("keyword.other.directive" + S);
    expect(leaf(code, "Language")).toBe("entity.other.attribute-name" + S);
    expect(leaf(code, "C#", 0, false)).toBe("string.quoted.double" + S);
    expect(leaf(code, "note")).toBe("comment.block.aspnet");
    expect(leaf(code, "if")).toBe("keyword.control.flow.cs");
    expect(scopeOf(code, "n")).toContain("meta.embedded.block.cs");
    expect(leaf(code, "{", 0, false)).toBe("punctuation.curlybrace.open.cs");
    expect(leaf(code, "%>", 2, false)).toBe("punctuation.section.embedded.end" + S);
    expect(leaf(code, "p")).toBe("entity.name.tag.html");
    expect(leaf(code, "}", 0, false)).toBe("punctuation.curlybrace.close.cs");
    expect(leaf(code, ":", 0, false)).toBe("keyword.operator.output" + S);
    expect(scopeOf(code, "Title")).toContain("meta.embedded.line.cs");
  });

  it("code in attribute values, server controls, server scripts", () => {
    const code =
      '<a href="<%= Url("x") %>">a</a>\n<asp:Button ID="b" runat="server" />\n<script runat="server">\nvoid Go() { }\n</script>\n<script>let x = 1;</script>\n';
    expect(scopeOf(code, "Url")).toContain("string.quoted.double.html meta.embedded.line.cs");
    expect(leaf(code, "asp")).toBe("entity.name.tag.namespace" + S);
    expect(leaf(code, "Button")).toBe("entity.name.tag.server-control" + S);
    expect(leaf(code, "runat")).toBe("entity.other.attribute-name.runat" + S);
    expect(scopeOf(code, "Go")).toContain("meta.embedded.block.cs");
    expect(leaf(code, "Go")).toBe("entity.name.function.cs");
    expect(leaf(code, "let")).toMatch(/\.js$/);
  });
  coversFixture("aspnet", "aspnet/Orders.aspx");
});

describe("t4-vb grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("t4-vb");
  const S = ".t4";
  it("directives and blocks", () => {
    const code =
      '<#@ template language="VB" #>\nText <#= name #> here\n<#\n  For i As Integer = 0 To 9 \' loop #>\n<#+ Private Function F() As String\nEnd Function #>\n';
    expect(leaf(code, "<#@", 0, false)).toBe("punctuation.section.embedded.begin" + S);
    expect(leaf(code, "template")).toBe("keyword.other.directive" + S);
    expect(leaf(code, "language")).toBe("entity.other.attribute-name" + S);
    expect(leaf(code, "VB")).toBe("string.quoted.double" + S);
    expect(scopeOf(code, "Text")).toBe("");
    expect(scopeOf(code, "name")).toContain("meta.embedded.line.vb");
    expect(leaf(code, "For")).toBe("keyword.control.asp");
    expect(leaf(code, "loop")).toBe("comment.line.apostrophe.vb");
    expect(leaf(code, "#>", 2, false)).toBe("punctuation.section.embedded.end" + S);
    expect(scopeOf(code, "Private")).toContain("meta.block.class-feature" + S);
  });
  coversFixture("t4-vb", "t4-vb/Entities.tt");
});

describe("latte grammar: scopes", () => {
  const { leaf, scopeOf } = grammarHelpers("latte");
  const S = ".latte";
  it("tags, comments, expressions", () => {
    const code =
      "{* note *}\n{if $user->isLoggedIn()}\n<p>{$post->title|upper}</p>\n{/if}\n{include 'a.latte', limit: 5}\n{ not a tag }\n";
    expect(leaf(code, "note")).toBe("comment.block.latte");
    expect(leaf(code, "if")).toBe("keyword.control.tag" + S);
    expect(leaf(code, "user")).toBe("variable.other" + S);
    expect(leaf(code, "isLoggedIn")).toBe("entity.name.function.method" + S);
    expect(leaf(code, "title")).toBe("variable.other.property" + S);
    expect(leaf(code, "upper")).toBe("support.function.filter" + S);
    expect(leaf(code, "/", 1, false)).toBe("punctuation.definition.tag.end-tag" + S);
    expect(leaf(code, "a.latte", 0, false)).toBe("string.quoted.single" + S);
    expect(leaf(code, "limit")).toBe("variable.parameter.named" + S);
    expect(leaf(code, "5")).toBe("constant.numeric" + S);
    expect(scopeOf(code, "{ not a tag }", 0, false)).toBe("");
  });

  it("n:attributes, tags in attribute values and scripts", () => {
    const code =
      '<a n:href="Post:show $id" class="{$cls}" n:if="$ok">x</a>\n<script>var a = {$a}; var o = { b: 1 };</script>\n';
    expect(leaf(code, "n:href", 0, false)).toBe("entity.other.attribute-name.n-attribute" + S);
    expect(leaf(code, "Post:show", 0, false)).toBe("string.unquoted.link" + S);
    expect(leaf(code, "id")).toBe("variable.other" + S);
    expect(leaf(code, "cls")).toBe("variable.other" + S);
    expect(scopeOf(code, "cls")).toContain("string.quoted.double.html");
    expect(leaf(code, "ok")).toBe("variable.other" + S);
    expect(scopeOf(code, "a", 3)).toContain("source.js meta.var.expr.js meta.embedded.latte");
    expect(leaf(code, "b")).toMatch(/\.js$/);
  });
  coversFixture("latte", "latte/post.latte");
});

linearTime("aspnet", {
  "code blocks": '<% if (a) { %><p class="<%= b %>">c</p><% } %>\n',
  "unclosed code blocks": "<% a (",
  "unclosed comments": "<%-- a ",
  "server controls": '<asp:Label ID="a" runat="server" Text="<%$ R:b %>" />\n',
});
linearTime("t4-vb", {
  blocks: "<# Dim a = 1 #>text<#= a #>\n",
  "unclosed blocks": "<# a ' b ",
  directives: '<#@ import namespace="A.B" #>\n',
});
linearTime("latte", {
  tags: '{if $a->b(c)|d:e}<p n:if="$f">{$g}</p>{/if}\n',
  "unclosed tags": "{a $b (",
  "unclosed comments": "{* a ",
  "braces with spaces": "{ a } ",
});
