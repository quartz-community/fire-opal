import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fsharp } from "../../src/languages/fsharp";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./fsharp-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "fsharp",
  grammar: fsharp,
  pieces: PIECES,
  files: corpus("fsharp"),
  cases: 10000,
});

// This machine has only two F# source files, but the .NET SDK's FSharp.Core.xml (the library's
// documentation) holds about a thousand F# examples (`<code lang="fsharp">`): real code, written
// by people, each compared as a block of its own. Skipped where no SDK is installed.
function sdkExamples(): string[] {
  const roots = ["/nix/store", "/usr/share/dotnet/sdk", "/usr/lib/dotnet/sdk"];
  for (const root of roots) {
    let entries: string[];
    try {
      entries = fs.readdirSync(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (root === "/nix/store" && !/dotnet-sdk-\d/.test(entry)) continue;
      const sdk =
        root === "/nix/store" ? path.join(root, entry, "share/dotnet/sdk") : path.join(root);
      let versions: string[];
      try {
        versions = fs.readdirSync(sdk);
      } catch {
        continue;
      }
      for (const v of versions) {
        const file = path.join(sdk, v, "FSharp/FSharp.Core.xml");
        if (!fs.existsSync(file)) continue;
        const xml = fs.readFileSync(file, "utf8");
        const out: string[] = [];
        for (const m of xml.matchAll(/<code lang="fsharp">([\s\S]*?)<\/code>/g))
          out.push(
            m[1]!
              .replace(/&lt;/g, "<")
              .replace(/&gt;/g, ">")
              .replace(/&quot;/g, '"')
              .replace(/&apos;/g, "'")
              .replace(/&amp;/g, "&"),
          );
        if (out.length) return out;
      }
    }
  }
  return [];
}

const examples = sdkExamples();

describe("fsharp: tokens are Obsidian's on FSharp.Core's documentation examples", () => {
  it.skipIf(!examples.length)(`${examples.length} examples, one by one and all together`, () => {
    for (const code of [...examples, examples.join("\n")]) {
      const r = compareLanguage(code, fsharp, "fsharp");
      if (!r.same) expect({ code, tokens: r.ours }).toEqual({ code, tokens: r.theirs });
    }
  });
});

describe("fsharp: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/fsharp.md, "Growth"): ours has to stay linear
  growth("fsharp", {
    "strings swallowing block comments": '"(*',
    "block comments swallowing strings": '(*"',
    "strings swallowing line comments": '"//',
    "strings with an escaped quote": '"\\',
    "unclosed annotations with a string and a line comment": '[<a"//',
    "strings and closed block comments": '"(*"*)',
    "verbatim strings and closed block comments": '@"(*"*)',
    "annotation openers and strings": '[<"',
    "annotation openers and block comments": "[<(*",
    "chars and annotation openers": "'[<",
    "annotations holding a line comment in a string": '[<"//">]',
    "verbatim strings swallowing line comments": '@"//',
  });
});

// Repeated mixes of greedy openers (doc comments, comments, annotations, chars, strings): where
// Prism's rematches cascade. The tokens must be Prism's.
const CASCADES = [
  "'\"",
  "\"'",
  '"(*',
  '(*"',
  '"//',
  '"\\',
  '[<a"//',
  '"(*"*)',
  '@"(*"*)',
  '[<"',
  '"[<',
  "'[<",
  '[<"//">]',
  '(* "*)"',
  '"""(*',
  '"""\'',
  '@"a""',
  '@"""',
  "'\\\"",
  '///"',
  '"///',
  "(*'*)'",
  "[<'\"",
  '"""//',
];

describe("fsharp: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 120]) {
        const r = compareLanguage(unit.repeat(n), fsharp, "fsharp");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
