import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { tokenize } from "../src/core/tokenize";
import { lexJsStage1, tokenizeJs } from "../src/fast/javascript";
import { javascript } from "../src/languages/javascript";
import { canonical, randomText, rng } from "./parity/fuzz";
import { files, PIECES } from "./parity/javascript-pieces";

/** The hybrid (single-pass stage 1, then the engine) agrees with the engine. */
function agree(text: string): boolean {
  const lexed = lexJsStage1(text) !== null;
  const a = JSON.stringify(canonical(tokenizeJs(text)));
  const b = JSON.stringify(canonical(tokenize(text, javascript)));
  if (a !== b) expect({ text, tokens: a }).toEqual({ text, tokens: b });
  return lexed;
}

describe("single-pass JavaScript, stage 1 (comments, strings, template strings)", () => {
  it("agrees with the engine on random input", () => {
    const random = rng(11);
    const n = 20000;
    let lexed = 0;
    for (let k = 0; k < n; k++) if (agree(randomText(random, PIECES, 32))) lexed++;
    console.log(`stage 1, random: lexed ${lexed} of ${n}`);
  });

  it("agrees with the engine on real files", () => {
    let lexed = 0;
    for (const f of files) if (agree(fs.readFileSync(f, "utf8"))) lexed++;
    console.log(`stage 1, files: lexed ${lexed} of ${files.length}`);
  });
});
