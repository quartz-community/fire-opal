// Every language's rich-token fixture: test/rich/fixtures/<language>.txt is code in a language
// with a refiner (named by its fence name), <language>.refined.txt every line of it that gets
// refinements, each followed by them (`text:type`). A change in what a refiner does shows here
// as a diff to review. `UPDATE_RICH_FIXTURES=1 npx vitest run test/rich/fixtures.test.ts` writes
// the .refined.txt files anew.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { refinements } from "./helpers";

const dir = path.join(import.meta.dirname, "fixtures");

/** The code's lines that get refinements, each followed by them. */
export function listing(language: string, code: string): string {
  const found = refinements(tokenizerFor(language, { tokens: "rich" })!(code));
  const out: string[] = [];
  let r = 0;
  let start = 0;
  for (const line of code.split("\n")) {
    const end = start + line.length;
    const here: string[] = [];
    while (r < found.length && found[r]!.at < end + 1) {
      here.push(`${found[r]!.text}:${found[r]!.type}`);
      r++;
    }
    if (here.length) out.push(line, `    ${here.join("  ")}`);
    start = end + 1;
  }
  return out.join("\n") + "\n";
}

describe("rich tokens: fixtures", () => {
  for (const file of fs.readdirSync(dir).sort()) {
    if (!file.endsWith(".txt") || file.endsWith(".refined.txt")) continue;
    const language = file.slice(0, -".txt".length);
    it(language, () => {
      const code = fs.readFileSync(path.join(dir, file), "utf8");
      const got = listing(language, code);
      const want = path.join(dir, `${language}.refined.txt`);
      if (process.env.UPDATE_RICH_FIXTURES) fs.writeFileSync(want, got);
      expect(got).toBe(fs.readFileSync(want, "utf8"));
    });
  }
});
