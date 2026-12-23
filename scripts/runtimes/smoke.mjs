// The runtime smoke test's work, the same on every runtime (Node, Bun, Deno, a browser): load
// languages, highlight code that exercises the engine's regex features (Unicode property escapes,
// lookbehind, the `d` flag, surrogate pairs, case folding), every output, a highlighter, a
// Markdown fence. Plain JavaScript, no imports: the caller passes fire-opal/core's module.
// Its result is a string, compared byte for byte with Node's (scripts/runtimes/check.mjs).

/** Two small themes (no theme package: the browser bundle and Deno stay import-free). */
const dark = {
  name: "smoke-dark",
  type: "dark",
  settings: [
    { settings: { foreground: "#D4D4D4", background: "#1E1E1E" } },
    { scope: ["keyword", "storage"], settings: { foreground: "#569CD6", fontStyle: "bold" } },
    { scope: "string", settings: { foreground: "#CE9178" } },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "#6A9955", fontStyle: "italic" },
    },
    { scope: ["constant.numeric", "constant.language"], settings: { foreground: "#B5CEA8" } },
    { scope: ["entity.name.function", "support.function"], settings: { foreground: "#DCDCAA" } },
    {
      scope: ["entity.name.type", "entity.name.class", "support.type"],
      settings: { foreground: "#4EC9B0" },
    },
    { scope: ["variable", "meta.definition.variable"], settings: { foreground: "#9CDCFE" } },
    { scope: "entity.name.tag", settings: { foreground: "#569CD6", fontStyle: "underline" } },
    {
      scope: "markup.heading",
      settings: { foreground: "#569CD6", fontStyle: "bold strikethrough" },
    },
  ],
};
const light = {
  name: "smoke-light",
  type: "light",
  settings: [
    { settings: { foreground: "#000000", background: "#FFFFFF" } },
    { scope: ["keyword", "storage"], settings: { foreground: "#0000FF" } },
    { scope: "string", settings: { foreground: "#A31515" } },
    { scope: "comment", settings: { foreground: "#008000", fontStyle: "italic" } },
    { scope: "constant.numeric", settings: { foreground: "#098658" } },
    { scope: "entity.name.function", settings: { foreground: "#795E26" } },
  ],
};

const SAMPLES = [
  [
    "ts",
    "// ünïcödé 𝒳 🎉\nconst ÿ = `${a}𝒳` as const; class Ж<T> extends B { #p = 0x1F; }\nconst re = /(?<=a)b\\p{L}/gu;\n",
  ],
  [
    "python",
    'def 函数(a: int = 0) -> str:\n    """doc 🐍"""\n    return f"{a!r:>10}" if a else b\'\\x00\'  # c\n',
  ],
  [
    "rust",
    "fn main<'a>(x: &'a str) -> Option<u8> { let r#ident = 1_000u32; println!(\"{x:?} 🦀\"); None }\n",
  ],
  [
    "html",
    '<!doctype html>\n<p class="x" data-é=1>hi &amp; <b>bye</b></p>\n<script>let a = 1 < 2;</script>\n<style>p::before { content: "→" }</style>\n',
  ],
  ["php", '<?php\nfunction f(int $a): string { return "$a {$b->c}"; }\n?>\n<div><?= $x ?></div>\n'],
  ["SQL", "SELECT a, COUNT(*) FROM t WHERE b LIKE 'x%' GROUP BY a; -- c\n"],
  ["text", 'plain <text> & "quotes"\r\n\r\nend'],
];

const MARKDOWN = "# Title ~~old~~\n\n```py\nprint('a')\n```\n\n```ts\nlet x: number = 1\n```\n";

/** Runs the smoke test with fire-opal/core's module; resolves to its output. */
export async function smoke(core) {
  const out = [];
  await core.loadLanguages(["ts", "python", "rust", "html", "php", "sql", "markdown"]);
  const themes = { light, dark };
  for (const [lang, code] of SAMPLES) {
    out.push(core.codeToHtml(code, { lang, theme: dark }));
    out.push(core.codeToHtml(code, { lang, themes, defaultColor: "light-dark()" }));
    out.push(
      JSON.stringify(core.codeToTokens(code, { lang, themes, includeExplanation: "scopeName" })),
    );
    out.push(JSON.stringify(core.codeToHast(code, { lang, themes, defaultColor: false })));
  }
  // a highlighter of its own: the Markdown fence in Python (loaded there), TypeScript not
  const hl = await core.createHighlighter({ langs: ["markdown", "python"], themes: [dark, light] });
  out.push(
    hl.codeToHtml(MARKDOWN, { lang: "md", themes: { dark: "smoke-dark", light: "smoke-light" } }),
  );
  out.push(JSON.stringify(hl.getLoadedLanguages().sort()));
  // the module-level languages: TypeScript is loaded there
  out.push(core.codeToHtml(MARKDOWN, { lang: "md", theme: dark }));
  out.push(JSON.stringify(core.fenceLanguages("markdown", "py title=x")));
  hl.dispose();
  // a long line (matched in windows past 3,000 characters)
  out.push(
    core.codeToHtml("const s = [" + "1, 'a', ".repeat(800) + "];", { lang: "ts", theme: dark }),
  );
  return out.join("\n\u0000\n");
}
