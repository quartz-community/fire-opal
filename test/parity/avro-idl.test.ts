import { describe } from "vitest";
import { avroIdl } from "../../src/languages/avro-idl";
import { growth } from "../growth-helper";
import { PIECES } from "./avro-idl-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "avro-idl",
  grammar: avroIdl,
  pieces: PIECES,
  files: corpus("avro-idl"),
  cases: 10000,
});

describe("avro-idl: linear where Prism's rematches are quadratic", () => {
  growth("avro-idl", {
    // strings and backtick identifiers swallow the comments that start inside them, and the
    // comments are searched again after every match (one unclosed `/*`: only `//` is left)
    "strings opening a comment": '"/*',
    "comments opening a string": '/*"',
    "identifiers opening a comment": "`/*",
    "comments opening an identifier": "/*`",
    // a string per pair of quotes, each identifier between them unclosed at the next quote
    "strings and lone backticks": '"`',
    "backticks before strings": '`""',
  });
});
