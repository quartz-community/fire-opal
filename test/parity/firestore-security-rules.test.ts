import { describe } from "vitest";
import { firestoreSecurityRules } from "../../src/languages/firestore-security-rules";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./firestore-security-rules-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "firestore-security-rules",
  grammar: firestoreSecurityRules,
  pieces: PIECES,
  files: corpus("firestore-security-rules"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/firestore-security-rules.md, "Growth").
describe("Firestore security rules: tokenizing time grows linearly", () => {
  growth("firestore-security-rules", {
    // strings swallowing the line comment found before them (comment is first and not greedy)
    "strings holding a line comment": '"//"',
    "strings holding a line comment, then code": '"//"; ',
    "a path, then a string holding a line comment": '(/a"//"',
    "strings holding a comment and a path": '"a // /b" /c',
    // every quote escaped: each string start scans to the end of the line (memoized)
    "escaped quotes, never closed": '"\\',
  });
});
