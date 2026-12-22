// The rehype plugin: which blocks it highlights, the markup it writes (Shiki's), and its colours
// against Shiki's own (`codeToHast`, one and two themes, with and without a default colour).
import type { Element, ElementContent, Root } from "hast";
import { toHtml } from "hast-util-to-html";
import rehypeParse from "rehype-parse";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import rehypeFireOpal, {
  highlightWithTheme,
  isLoaded,
  loadLanguages,
  rehypeFireOpal as named,
  type RehypeFireOpalOptions,
  themedHast,
  Theme,
} from "../src/index";
import { loadTheme, shiki } from "../scripts/textmate/shiki";

/** A small theme, so that the expected markup can be written out. */
const LIGHT = {
  name: "tiny-light",
  colors: { "editor.foreground": "#000000", "editor.background": "#ffffff" },
  tokenColors: [
    { scope: "keyword, storage", settings: { foreground: "#0000ff" } },
    { scope: "comment", settings: { foreground: "#008000", fontStyle: "italic" } },
    { scope: "string", settings: { foreground: "#a31515" } },
  ],
};
const DARK = {
  name: "tiny-dark",
  colors: { "editor.foreground": "#dddddd", "editor.background": "#111111" },
  tokenColors: [
    { scope: "keyword, storage", settings: { foreground: "#569cd6", fontStyle: "bold" } },
    { scope: "comment", settings: { foreground: "#6a9955" } },
    { scope: "string", settings: { foreground: "#ce9178" } },
  ],
};

const pre = (className: string[] | undefined, text: string): Element => ({
  type: "element",
  tagName: "pre",
  properties: {},
  children: [
    {
      type: "element",
      tagName: "code",
      properties: className ? { className } : {},
      children: [{ type: "text", value: text }],
    },
  ],
});
const root = (...children: Element[]): Root => ({ type: "root", children });

async function run(tree: Root, options: RehypeFireOpalOptions): Promise<Root> {
  await rehypeFireOpal(options)(tree);
  return tree;
}

async function html(input: string, options: RehypeFireOpalOptions): Promise<string> {
  const file = await unified()
    .use(rehypeParse, { fragment: true })
    .use(rehypeFireOpal, options)
    .use(rehypeStringify)
    .process(input);
  return String(file);
}

describe("rehype plugin", () => {
  it("is the default export and a named one", () => {
    expect(named).toBe(rehypeFireOpal);
  });

  it("writes Shiki's markup: one theme", async () => {
    expect(
      await html('<pre><code class="language-js">// hi\nlet a = "x";\n</code></pre>', {
        theme: LIGHT,
      }),
    ).toBe(
      '<pre class="shiki tiny-light" style="background-color:#ffffff;color:#000000" tabindex="0"><code>' +
        '<span class="line"><span style="color:#008000;font-style:italic">// hi</span></span>\n' +
        '<span class="line"><span style="color:#0000ff">let</span> a <span style="color:#0000ff">=</span> <span style="color:#a31515">"x"</span>;</span>' +
        "</code></pre>",
    );
  });

  it("writes Shiki's markup: two themes, the others' colours and every theme's font styles as variables", async () => {
    const themes = { light: LIGHT, dark: DARK };
    expect(await html('<pre><code class="language-js">let a; // c</code></pre>', { themes })).toBe(
      '<pre class="shiki shiki-themes tiny-light tiny-dark" style="background-color:#ffffff;--shiki-dark-bg:#111111;color:#000000;--shiki-dark:#dddddd" tabindex="0"><code>' +
        '<span class="line"><span style="color:#0000ff;--shiki-light-font-weight:inherit;--shiki-dark:#569cd6;--shiki-dark-font-weight:bold">let</span> a; ' +
        '<span style="color:#008000;--shiki-light-font-style:italic;--shiki-dark:#6a9955;--shiki-dark-font-style:inherit">// c</span></span>' +
        "</code></pre>",
    );
    expect(
      await html('<pre><code class="language-js">let a</code></pre>', {
        themes,
        defaultColor: "dark",
        cssVariablePrefix: "--c-",
      }),
    ).toBe(
      '<pre class="shiki shiki-themes tiny-dark tiny-light" style="background-color:#111111;--c-light-bg:#ffffff;color:#dddddd;--c-light:#000000" tabindex="0"><code>' +
        '<span class="line"><span style="color:#569cd6;--c-dark-font-weight:bold;--c-light:#0000ff;--c-light-font-weight:inherit">let</span> a</span>' +
        "</code></pre>",
    );
    expect(
      await html('<pre><code class="language-js">let a</code></pre>', {
        themes,
        defaultColor: false,
      }),
    ).toBe(
      '<pre class="shiki shiki-themes tiny-light tiny-dark" style="--shiki-light:#000000;--shiki-dark:#dddddd;--shiki-light-bg:#ffffff;--shiki-dark-bg:#111111" tabindex="0"><code>' +
        '<span class="line"><span style="--shiki-light:#0000ff;--shiki-light-font-weight:inherit;--shiki-dark:#569cd6;--shiki-dark-font-weight:bold">let</span> a</span>' +
        "</code></pre>",
    );
  });

  it("gives a one-line block the spans themedHast gives", async () => {
    const code = "const f = (a: number): string => `${a}`; // done";
    const tree = await run(root(pre(["language-ts"], code)), { theme: LIGHT });
    const line = ((tree.children[0] as Element).children[0] as Element).children[0] as Element;
    await loadLanguages(["ts"]);
    const theme = new Theme(LIGHT);
    expect(line.children).toEqual(themedHast(highlightWithTheme(code, "ts", theme)!, theme));
  });

  it("loads the languages the tree uses", async () => {
    expect(isLoaded("elixir")).toBe(false);
    const out = toHtml(
      await run(root(pre(["language-elixir"], "defmodule A do end")), { theme: DARK }),
    );
    expect(isLoaded("elixir")).toBe(true);
    expect(out).toContain('<span style="color:#569cd6;font-weight:bold">defmodule</span>');
  });

  it("finds blocks anywhere, by language- or lang- class, any case, and keeps the class if asked", async () => {
    const tree = root({
      type: "element",
      tagName: "div",
      properties: {},
      children: [pre(["lang-PY"], "def f(): pass"), pre(["x", "language-js"], "let a")],
    });
    await run(tree, { theme: LIGHT, addLanguageClass: true });
    const out = toHtml(tree);
    expect(out).toContain(
      '<code class="language-py"><span class="line"><span style="color:#0000ff">def</span>',
    );
    expect(out).toContain(
      '<code class="language-js"><span class="line"><span style="color:#0000ff">let</span>',
    );
  });

  it("leaves a block in a language it doesn't know alone", async () => {
    const tree = root(pre(["language-dataview"], "TABLE file.name\n"), pre(["language-text"], "a"));
    const before = structuredClone(tree);
    expect(await run(tree, { theme: LIGHT, addLanguageClass: true })).toEqual(before);
  });

  it("leaves blocks without a language alone, unless defaultLanguage", async () => {
    const plain = root(pre(undefined, "let a"));
    const before = structuredClone(plain);
    expect(await run(plain, { theme: LIGHT })).toEqual(before);
    const out = toHtml(
      await run(root(pre(undefined, "let a")), { theme: LIGHT, defaultLanguage: "js" }),
    );
    expect(out).toContain('<span style="color:#0000ff">let</span>');
  });

  it("leaves <pre> that doesn't wrap exactly one <code> alone", async () => {
    const tree = root({
      type: "element",
      tagName: "pre",
      properties: {},
      children: [
        { type: "text", value: "x" },
        {
          type: "element",
          tagName: "code",
          properties: { className: ["language-js"] },
          children: [],
        },
      ],
    });
    const before = structuredClone(tree);
    expect(await run(tree, { theme: LIGHT })).toEqual(before);
  });

  it("keeps empty lines and the code's text", async () => {
    const code = "a = 1\n\n  b = '''x\ny'''\n";
    const tree = await run(root(pre(["language-python"], code)), { theme: DARK });
    const codeEl = (tree.children[0] as Element).children[0] as Element;
    const lines = codeEl.children.filter((c) => c.type === "element");
    expect(lines).toHaveLength(4);
    expect(text(codeEl.children)).toBe(code.slice(0, -1));
  });

  it("needs a theme", () => {
    expect(() => rehypeFireOpal({})).toThrow(/theme/);
    expect(() => rehypeFireOpal({ themes: { light: LIGHT }, defaultColor: "dim" })).toThrow(/dim/);
  });
});

const text = (nodes: readonly ElementContent[]): string =>
  nodes
    .map((n) => (n.type === "text" ? n.value : n.type === "element" ? text(n.children) : ""))
    .join("");

/** A style attribute as a map. */
const styleMap = (style: unknown): Map<string, string> =>
  new Map(
    String(style ?? "")
      .split(";")
      .filter(Boolean)
      .map((d) => {
        const i = d.indexOf(":");
        return [
          d.slice(0, i).trim(),
          d
            .slice(i + 1)
            .trim()
            .toLowerCase(),
        ] as [string, string];
      }),
  );
const norm = (c: string | undefined) =>
  c && c.length === 9 && c.endsWith("ff") ? c.slice(0, 7) : c;

/** Each non-space character's colour per key (`color`, `--shiki-dark`, …), inherited from the <pre>. */
function colours(tree: Element, keys: string[]): string[] {
  const pre = styleMap(tree.properties.style);
  const out: string[] = [];
  const walk = (nodes: readonly ElementContent[], inherited: Map<string, string>) => {
    for (const n of nodes) {
      if (n.type === "text") {
        for (const ch of n.value)
          if (!/\s/.test(ch)) out.push(keys.map((k) => norm(inherited.get(k))).join(" "));
      } else if (n.type === "element") {
        const own = styleMap(n.properties.style);
        walk(n.children, new Map([...inherited, ...own]));
      }
    }
  };
  walk(tree.children, pre);
  return out;
}

describe("colours against Shiki", () => {
  const code = [
    "// a comment",
    "import { x } from './y';",
    "export class A<T> extends B implements C {",
    "  #p = 0x1F; static s = `t${this.#p}`;",
    "  async *m(a: T, ...b: string[]): Promise<void> { await a?.b!.c(/re+g/giu); }",
    "}",
    'const o = { "k": [1, 2.5e3, null, true], f() { return typeof this; } };',
  ].join("\n");

  for (const [label, options, keys] of [
    ["one theme", { theme: "github-dark" }, ["color"]],
    [
      "two themes",
      { themes: { light: "github-light", dark: "github-dark" } },
      ["color", "--shiki-dark"],
    ],
    [
      "two themes, no default colour",
      { themes: { light: "one-light", dark: "dracula" }, defaultColor: false },
      ["--shiki-light", "--shiki-dark"],
    ],
  ] as const)
    it(`${label}: the colour of every character is Shiki's`, async () => {
      const names = "theme" in options ? [options.theme] : Object.values(options.themes);
      const hl = await shiki.createHighlighter({ themes: names, langs: ["typescript"] });
      const theirs = hl.codeToHast(code, { lang: "typescript", ...options, tokenizeTimeLimit: 0 })
        .children[0] as Element;
      const json = async (n: string) => loadTheme(n);
      const ours: RehypeFireOpalOptions =
        "theme" in options
          ? { theme: await json(options.theme) }
          : {
              themes: Object.fromEntries(
                await Promise.all(
                  Object.entries(options.themes).map(async ([k, n]) => [k, await json(n)]),
                ),
              ),
              ...("defaultColor" in options ? { defaultColor: options.defaultColor } : {}),
            };
      const tree = await run(root(pre(["language-ts"], code)), ours);
      expect(colours(tree.children[0] as Element, [...keys])).toEqual(colours(theirs, [...keys]));
      hl.dispose();
    });
});

describe("themes as Shiki normalises them", () => {
  const code = 'const o = { k: [1, "s"] }; // c\nfunction f(a) { return a?.b; }';
  const themes: Array<[string, () => any]> = [
    [
      "a dark theme without editor colours",
      () => ({
        name: "no-editor-dark",
        type: "dark",
        tokenColors: [{ scope: "keyword, storage", settings: { foreground: "#ff0000" } }],
      }),
    ],
    [
      "a theme without editor colours or type",
      () => ({
        name: "no-editor",
        tokenColors: [{ scope: "string", settings: { foreground: "#00ff00" } }],
      }),
    ],
    [
      "a light theme without editor colours, a global rule, a colour that isn't hex",
      () => ({
        name: "no-editor-light",
        type: "light",
        tokenColors: [
          { settings: { foreground: "#111111" } },
          { scope: "keyword, storage", settings: { foreground: "var(--k)" } },
          { scope: "string", settings: { foreground: "#xyz" } },
        ],
      }),
    ],
    ["Shiki's css-variables theme", () => shiki.createCssVariablesTheme()],
  ];
  for (const [label, make] of themes)
    it(`${label}: Shiki's editor colours and token colours`, async () => {
      const hl = await shiki.createHighlighter({ themes: [make()], langs: ["typescript"] });
      const name = make().name;
      const theirs = hl.codeToTokensBase(code, {
        lang: "typescript",
        theme: name,
        tokenizeTimeLimit: 0,
      });
      const want: string[] = [];
      for (const line of theirs)
        for (const t of line)
          for (const ch of t.content) if (!/\s/.test(ch)) want.push(norm(t.color?.toLowerCase())!);
      await loadLanguages(["typescript"]);
      const got: string[] = [];
      for (const t of highlightWithTheme(code, "typescript", make())!)
        for (const ch of t.content) if (!/\s/.test(ch)) got.push(t.color.toLowerCase());
      expect(got).toEqual(want);
      const theme = new Theme(make());
      const { fg, bg } = hl.getTheme(name);
      const replace = (c: string) => hl.getTheme(name).colorReplacements?.[c] ?? c;
      expect([theme.foreground, theme.background]).toEqual(
        [replace(fg), replace(bg)].map((c) => (c.startsWith("#") ? c.toLowerCase() : c)),
      );
      // and through the rehype plugin, every character's colour as in Shiki's codeToHast
      const hast = hl.codeToHast(code, { lang: "typescript", theme: name, tokenizeTimeLimit: 0 })
        .children[0] as Element;
      const tree = await run(root(pre(["language-ts"], code)), { theme: make() });
      expect(colours(tree.children[0] as Element, ["color"])).toEqual(colours(hast, ["color"]));
      hl.dispose();
    });
});

/** Each non-space character's style properties (inherited from the <pre>), sorted, lower case. */
function styles(tree: Element): string[] {
  const out: string[] = [];
  const walk = (nodes: readonly ElementContent[], inherited: Map<string, string>) => {
    for (const n of nodes) {
      if (n.type === "text") {
        const s = [...inherited]
          .map(([k, v]) => `${k}:${norm(v)}`)
          .sort()
          .join(";");
        for (const ch of n.value) if (!/\s/.test(ch)) out.push(s);
      } else if (n.type === "element") {
        const own = styleMap(n.properties.style);
        walk(n.children, new Map([...inherited, ...own]));
      }
    }
  };
  walk(tree.children, styleMap(tree.properties.style));
  return out;
}

describe("markup against Shiki's codeToHast", () => {
  const code = "// a comment\r\nclass A extends B { static x = `t${1}`; }\r\nconst o = /re/g;";
  const cases: Array<[string, Record<string, unknown>]> = [
    ["one theme", { theme: "dracula" }],
    ["two themes", { themes: { light: "github-light", dark: "dracula" } }],
    [
      "the dark theme as default",
      { themes: { light: "github-light", dark: "dracula" }, defaultColor: "dark" },
    ],
    ["no default colour", { themes: { light: "one-light", dark: "dracula" }, defaultColor: false }],
    [
      "light-dark()",
      { themes: { light: "github-light", dark: "dracula" }, defaultColor: "light-dark()" },
    ],
    [
      "light-dark() with one theme",
      { themes: { light: "one-light" }, defaultColor: "light-dark()" },
    ],
    ["a theme given as undefined", { themes: { light: "github-light", dark: undefined } }],
    ["three themes", { themes: { light: "one-light", dark: "dracula", dim: "nord" } }],
  ];
  for (const [label, options] of cases)
    it(`${label}: the <pre>'s style, the lines, every character's style`, async () => {
      const names = (
        "theme" in options ? [options.theme] : Object.values(options.themes as object)
      ).filter(Boolean) as string[];
      const hl = await shiki.createHighlighter({ themes: names, langs: ["typescript"] });
      const theirs = hl.codeToHast(code, { lang: "typescript", ...options, tokenizeTimeLimit: 0 })
        .children[0] as Element;
      const load = async (n: string | undefined) => (n ? loadTheme(n) : undefined);
      const ours: RehypeFireOpalOptions =
        "theme" in options
          ? { theme: await load(options.theme as string) }
          : {
              themes: Object.fromEntries(
                await Promise.all(
                  Object.entries(options.themes as object).map(async ([k, n]) => [
                    k,
                    await load(n),
                  ]),
                ),
              ),
              ...("defaultColor" in options
                ? { defaultColor: options.defaultColor as string | false }
                : {}),
            };
      const tree = (await run(root(pre(["language-ts"], code)), ours)).children[0] as Element;
      // (fire-opal writes `#rrggbbff` as `#rrggbb`)
      const preStyle = (e: Element) =>
        [...styleMap(e.properties.style)].map(([k, v]) => `${k}:${norm(v)}`).join(";");
      expect(preStyle(tree)).toBe(preStyle(theirs));
      expect(tree.properties.className).toEqual(String(theirs.properties.class).split(" "));
      const codeOf = (e: Element) => e.children[0] as Element;
      expect(text(codeOf(tree).children)).toBe(text(codeOf(theirs).children));
      expect(styles(tree)).toEqual(styles(theirs));
      hl.dispose();
    });

  it("a defaultColor that names no theme is an error, as in Shiki", () => {
    expect(() => rehypeFireOpal({ themes: { light: LIGHT }, defaultColor: "dim" })).toThrow(/dim/);
    expect(() =>
      rehypeFireOpal({ themes: { light: LIGHT, dim: DARK }, defaultColor: "light-dark()" }),
    ).toThrow(/light-dark/);
  });
});
