import { describe, expect, it } from "vitest";
import type { Element, Root } from "hast";
import { toHtml } from "hast-util-to-html";
import rehypeParse from "rehype-parse";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { tokenize } from "../src/core/tokenize";
import { json } from "../src/languages/json";
import { toHast } from "../src/render";
import rehypeHighlight from "../src/rehype";
import { oracle } from "./parity/oracle";
import { randomText, rng } from "./parity/fuzz";
import { tokenizerFor } from "../src/languages";
import { hasToken } from "./parity/suite";
import { PIECES as CSS } from "./parity/css-pieces";
import { PIECES as MARKUP } from "./parity/markup-pieces";
import { PIECES as JS } from "./parity/javascript-pieces";

const parse = (html: string) => unified().use(rehypeParse, { fragment: true }).parse(html);

/** Prism's highlighted HTML for `code`, parsed and serialized again (the DOM Obsidian has). */
function prismHtml(code: string, language: string): string {
  const Prism = oracle();
  return toHtml(parse(Prism.highlight(code, Prism.languages[language]!, language)));
}

function ourHtml(code: string, language: string): string {
  const root: Root = {
    type: "root",
    children: toHast(tokenize(code, json), language, { tokenTypes: false }),
  };
  return toHtml(parse(toHtml(root)));
}

describe("rendering", () => {
  for (const [language, pieces] of [
    ["css", CSS],
    ["markup", MARKUP],
    ["javascript", JS],
  ] as const) {
    it(`writes the same HTML as Prism's highlight (${language})`, () => {
      const random = rng(5);
      const run = tokenizerFor(language)!;
      for (let n = 0; n < 2000; n++) {
        const code = randomText(random, pieces, 12);
        // tagged templates wait for the js-templates hook
        if (language === "javascript" && hasToken(run(code), "embedded-code")) continue;
        const ours = toHtml(
          parse(
            toHtml({ type: "root", children: toHast(run(code), language, { tokenTypes: false }) }),
          ),
        );
        expect({ code, html: ours }).toEqual({ code, html: prismHtml(code, language) });
      }
    });
  }

  it("writes the same HTML as Prism's highlight", () => {
    const random = rng(1);
    const pieces = ['{"a": 1}', "[true, null]", "&", "<", " ", "//x\n", '"s"', " ", "\n"];
    for (let n = 0; n < 2000; n++) {
      const code = randomText(random, pieces, 10);
      expect(ourHtml(code, "json")).toBe(prismHtml(code, "json"));
    }
  });

  it("gives each coloured token its --code-* colour", () => {
    const html = toHtml({
      type: "root",
      children: toHast(tokenize('{"a": [1, "x", null]}', json), "json"),
    });
    expect(html).toContain('<span class="token property" data-token-type="property">"a"</span>');
    expect(html).toContain('<span class="token number" data-token-type="value">1</span>');
    expect(html).toContain(
      '<span class="token null keyword" data-token-type="keyword">null</span>',
    );
    expect(html).toContain(
      '<span class="token punctuation" data-token-type="punctuation">{</span>',
    );
  });
});

describe("rehype plugin", () => {
  const run = (html: string) =>
    String(
      unified()
        .use(rehypeParse, { fragment: true })
        .use(rehypeHighlight)
        .use(rehypeStringify)
        .processSync(html),
    );

  it("highlights a known language, by its name in any case", () => {
    const out = run('<pre><code class="language-JSON">{"a": true}</code></pre>');
    expect(out).toContain('<pre class="language-json">');
    expect(out).toContain('<span class="token boolean" data-token-type="value">true</span>');
  });

  it("leaves other code alone", () => {
    for (const html of [
      '<pre><code class="language-nope">{"a": true}</code></pre>',
      "<pre><code>{}</code></pre>",
      '<p><code class="language-json">{}</code></p>',
    ]) {
      expect(run(html)).toBe(html);
    }
  });

  it("reads the code's text through any markup in it", () => {
    const tree = parse('<pre><code class="language-json"><b>[1]</b></code></pre>');
    rehypeHighlight()(tree);
    const code = (tree.children[0] as Element).children[0] as Element;
    expect(toHtml(code)).toBe(
      '<code class="language-json"><span class="token punctuation" data-token-type="punctuation">[</span><span class="token number" data-token-type="value">1</span><span class="token punctuation" data-token-type="punctuation">]</span></code>',
    );
  });
});

describe("deeply nested tokens", () => {
  // a C macro's expression is C again: `#a ` repeated nests one level per `#`. Obsidian's Prism
  // overflows its stack at about 1,000 to 1,300 levels; ours tokenizes any depth, and the plugin
  // leaves blocks nested deeper than MAX_DEPTH as text (rendering would recurse that deep)
  const run = (code: string) =>
    String(
      unified()
        .use(rehypeParse, { fragment: true })
        .use(rehypeHighlight)
        .use(rehypeStringify)
        .processSync(`<pre><code class="language-c">${code}</code></pre>`),
    );

  it("are highlighted up to the limit", () => {
    expect(run("#a ".repeat(100))).toContain('class="token macro');
  });

  it("are left as text beyond it, without throwing", () => {
    const html = run("#a ".repeat(5000));
    expect(html).not.toContain("token");
    expect(html).toContain("#a #a");
  });
});
