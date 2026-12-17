import { describe } from "vitest";
import { dnsZoneFile } from "../../src/languages/dns-zone-file";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./dns-zone-file-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "dns-zone-file",
  grammar: dnsZoneFile,
  pieces: PIECES,
  files: corpus("dns-zone-file"),
  cases: 10000,
});

// Prism's rematch cascades (quadratic there, linear here): the comment runs to the end of the
// line, each greedy string swallows the comment that starts inside it, and the comment is matched
// again on the rest of the line; escaped quotes make every quote open a string that scans on.
describe("dns-zone-file growth", () => {
  growth("dns-zone-file", {
    "strings holding a ;": '";"',
    "strings holding a space and a ;": '" ;"',
    "strings with an escaped quote and a ;": '"a\\"; ',
    "strings of an escaped quote then a ;": '"\\";',
    "escaped quotes": '\\"',
    "a quote, an escaped quote, a backslash": '"\\"\\',
  });
});
