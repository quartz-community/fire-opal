import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { tokenize } from "../src/core/tokenize";
import { lexJsStage1, lexTsStage1, tokenizeJs, tokenizeTs } from "../src/fast/javascript";
import { javascript } from "../src/languages/javascript";
import { typescript } from "../src/languages/typescript";
import { files as tsFiles, PIECES as TS_PIECES } from "./parity/typescript-pieces";
import { canonical, mutateSpaces, randomText, rng } from "./parity/fuzz";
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

/** TypeScript's hybrid agrees with the engine. */
function agreeTs(text: string): boolean {
  const lexed = lexTsStage1(text) !== null;
  const a = JSON.stringify(canonical(tokenizeTs(text)));
  const b = JSON.stringify(canonical(tokenize(text, typescript)));
  if (a !== b) expect({ text, tokens: a }).toEqual({ text, tokens: b });
  return lexed;
}

describe("single-pass TypeScript, stage 1", () => {
  it("agrees with the engine on random input", () => {
    const random = rng(13);
    const n = 20000;
    let lexed = 0;
    for (let k = 0; k < n; k++) if (agreeTs(randomText(random, TS_PIECES, 32))) lexed++;
    console.log(`TypeScript stage 1, random: lexed ${lexed} of ${n}`);
  });

  it("agrees with the engine on real files", () => {
    let lexed = 0;
    for (const f of tsFiles) if (agreeTs(fs.readFileSync(f, "utf8"))) lexed++;
    console.log(`TypeScript stage 1, files: lexed ${lexed} of ${tsFiles.length}`);
  });
});

/** Long texts (where earlier types' matches reach far) and other whitespace, against Prism. */
describe("single-pass stages on long input agree with Prism", () => {
  for (const [language, pieces, check] of [
    ["javascript", PIECES, agree],
    ["typescript", TS_PIECES, agreeTs],
  ] as const) {
    it(language, () => {
      const random = rng(17);
      let lexed = 0;
      const n = 600;
      for (let k = 0; k < n; k++) {
        let text = "";
        while (text.length < 200 + k * 3) text += randomText(random, pieces, 32);
        if (check(random() < 0.3 ? mutateSpaces(random, text) : text)) lexed++;
      }
      console.log(`${language} stage 1, long random: lexed ${lexed} of ${n}`);
    });
  }
});
