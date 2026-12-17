import { describe } from "vitest";
import { aspnet } from "../../src/languages/aspnet";
import { growth } from "../growth-helper";
import { PIECES } from "./aspnet-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "aspnet",
  grammar: aspnet,
  pieces: PIECES,
  files: corpus("aspnet"),
  cases: 10000,
});

// inputs where Prism's regexes scan to the end (or the line's end) from each start
describe("aspnet: linear where Prism is quadratic", () => {
  growth("aspnet", {
    // a tag name can hold `<`: each `<` reads the run of names to its end (memoized)
    "tag names of angle brackets": "<<",
    // attributes without a `>`: each `<` reads them all
    "tags never closed": "<a ",
    "tags with values never closed": '<a b="c" ',
    // `<%.*%>` reads to the line's end from each `<%`, then back to its last `%>`
    "directives without a close": "<%",
    "page directives without a close": "<%@",
    "page directives with a name, without a close": "<%@ a",
    // a server comment's lazy body scans to the end from each `<%--`
    "server comments never closed": "<%--",
    "server comments and markup comments never closed": "<!--<%--",
    // `<script>` / `<style>` content without its end tag
    "scripts never closed": "<script>",
    "styles never closed": "<style>",
    "server scripts never closed": "<script runat=server>",
    "server script tags without a >": "<script runat=server",
  });
});
