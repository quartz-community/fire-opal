import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { handlebars, handlebarsTags } from "../../src/languages/handlebars";
import { buildPlaceholders, markupTemplating } from "../../src/languages/markup-templating";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { PIECES } from "./markup-templating-pieces";
import { oracle } from "./oracle";

// the language itself: an empty grammar, so its tokens are the text (paritySuite has no matchers
// to compare here, and a describe without tests fails)
describe("markup-templating: tokens are Obsidian's", () => {
  const same = (text: string) => {
    const r = compareLanguage(text, markupTemplating, "markup-templating");
    if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
  };
  it("on random input (other whitespace too)", () => {
    const random = rng(0x6d);
    for (let n = 0; n < 2000; n++) {
      const raw = randomText(random, PIECES, 32);
      same(random() < 0.3 ? mutateSpaces(random, raw) : raw);
    }
    same("");
  });
  const files = corpus("markup-templating");
  it(`on ${files.length} real files`, () => {
    for (const f of files) same(fs.readFileSync(f, "utf8"));
  });
});

/** Prism's buildPlaceholders for Handlebars: the code and Object.entries of the sparse stack. */
function prismPlaceholders(code: string) {
  const Prism = oracle();
  const env = { code, language: "handlebars" } as { code: string; tokenStack?: string[] };
  (
    Prism.languages["markup-templating"] as unknown as {
      buildPlaceholders: (env: object, language: string, pattern: RegExp) => void;
    }
  ).buildPlaceholders(env, "handlebars", /\{\{\{[\s\S]+?\}\}\}|\{\{[\s\S]+?\}\}/g);
  return {
    code: env.code,
    stack: Object.entries(env.tokenStack!).map(([k, v]) => [Number(k), v]),
  };
}

describe("markup-templating: buildPlaceholders is Prism's (Handlebars' tags)", () => {
  it("on random input", () => {
    const random = rng(0x7e);
    for (let n = 0; n < 20000; n++) {
      const raw = randomText(random, PIECES, 24);
      const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
      const ours = buildPlaceholders(text, "handlebars", handlebarsTags());
      expect({ text, ...ours }).toEqual({ text, ...prismPlaceholders(text) });
    }
  });

  it("with placeholders in the code (indices skipped, sparse stack)", () => {
    for (const text of [
      "___HANDLEBARS0___{{a}}",
      "{{a}}___HANDLEBARS1___{{b}}___HANDLEBARS2___{{c}}",
      "___HANDLEBARS1___{{a}}{{b}}",
      "____HANDLEBARS0____{{a}}",
      "___HANDLEBARS00___{{a}}",
      "___HANDLEBARS0{{x}}___",
      "{{___HANDLEBARS0___}}{{b}}",
      "___handlebars0___{{a}}",
    ]) {
      expect(buildPlaceholders(text, "handlebars", handlebarsTags())).toEqual(
        prismPlaceholders(text),
      );
    }
  });
});

describe("markup-templating: tokenizePlaceholders gives Obsidian's tokens (Handlebars)", () => {
  for (const text of [
    // the placeholder found in a string, in a token's string content, in nested tokens
    "a {{b}} c",
    "<!-- {{a}} -->",
    '<a href="{{url}}">{{text}}</a>',
    "<{{tag}}>",
    "<x:{{a}}>",
    "<script>var a = {{{json}}};</script>",
    "<style>a { color: {{c}} }</style>",
    "<![CDATA[{{a}}]]>",
    // a placeholder already in the code: the next index, and a placeholder found too early
    "___HANDLEBARS0___ {{a}}",
    "___HANDLEBARS0{{x}}___",
    "___HANDLEBARS0{{x}}______HANDLEBARS1{{y}}___",
    "{{a}}{{b}}{{c}}",
    // no tags: markup alone
    "<p>text</p>",
    "",
  ]) {
    it(JSON.stringify(text), () => {
      const r = compareLanguage(text, handlebars, "handlebars");
      expect(r.ours).toBe(r.theirs);
    });
  }
});
