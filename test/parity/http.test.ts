import { describe } from "vitest";
import { http } from "../../src/languages/http";
import { growth } from "../growth-helper";
import { PIECES } from "./http-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "http", grammar: http, pieces: PIECES, files: corpus("http"), cases: 10000 });

describe("http: linear growth", () => {
  growth("http", {
    // each Content-Type header walks the header lines after it (to the end of the text, with no
    // body): quadratic in Prism, memoized here
    "content-type headers, no body": "content-type: text/css\n",
    "content-type and other headers": "Content-Type: application/json\nA-b: c\n",
    "content-type lines ending in \\r": "Content-Type: text/plain\r",
    "suffix types": "Content-Type: a/b+json\nContent-Type: text/css\n",
    // many colons, none after `content-type`
    colons: ":::",
    "headers with continuation lines": "a: b\n c",
    "request lines without a version": "GET /x\n",
    // from check-language's growth search (10x at 4k -> 16k on a loaded machine; linear at 16k
    // and more): a walk over header lines Prism repeats per Content-Type, one long CSP value,
    // plain headers
    "xml content types before a header line": "HTTP/1.1Content-Type: application/xml\n-",
    "one long csp value": "content-security-POLICY:\t'none'",
    "plain headers": "Host: example.com\n",
  });
});
