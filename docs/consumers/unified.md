---
title: unified / rehype
---

`fire-opal/rehype` is a rehype plugin. It writes the markup `@shikijs/rehype` writes, so CSS written
for Shiki applies.

```js title="unified.mjs" test
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import rehypeStringify from "rehype-stringify";
import rehypeFireOpal from "fire-opal/rehype";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

const processor = unified()
  .use(remarkParse)
  .use(remarkRehype)
  .use(rehypeFireOpal, { themes: { light: githubLight, dark: githubDark } })
  .use(rehypeStringify);

const html = String(await processor.process(source));
```

It highlights each `<pre><code class="language-…">` (or `lang-…`), after loading the languages the
tree uses (the plugin is async), and writes:

- `<pre class="shiki …" style="…" tabindex="0">`;
- a `<span class="line">` per line;
- a styled `<span>` per token.

A block in a language Fire Opal doesn't know (`text`, `dataview`) is left alone, as is a block
without a language class (unless `defaultLanguage` is set).

## Options

| Option              | Default                       | What it does                                                                                                                                                                                                                                                          |
| ------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme`             |                               | One theme (a theme's JSON or a `Theme`).                                                                                                                                                                                                                              |
| `themes`            |                               | Several, by name (`{ light, dark, … }`): the default one's colours as `color`, the others' as CSS variables (`--shiki-dark`, `--shiki-dark-bg`, …); every theme's font styles as variables (`--shiki-light-font-style`, …). A theme given as `undefined` is left out. |
| `defaultColor`      | `"light"`, or the first theme | The theme written as plain `color` / `background-color`; `"light-dark()"`: CSS's `light-dark()` of the `light` and `dark` themes; `false`: every theme as variables only.                                                                                             |
| `cssVariablePrefix` | `"--shiki-"`                  | The variables' prefix.                                                                                                                                                                                                                                                |
| `addLanguageClass`  | `false`                       | Keep `class="language-…"` on `<code>`.                                                                                                                                                                                                                                |
| `defaultLanguage`   |                               | The language of blocks without a language class.                                                                                                                                                                                                                      |

An option the plugin doesn't support (Shiki's `transformers`, …) is an error naming it.

## Code blocks in other languages

Fences inside Markdown, `<script>` in HTML and the like are highlighted in their own language when
it is loaded. The plugin loads the languages a tree's blocks name; for the languages a block
_embeds_, see [[guides/languages|Language names and embedded languages]].

## Differences from @shikijs/rehype

The markup differs only where it doesn't show:

- text in the theme's default colour, without a font style, is plain text rather than a `<span>`;
- spaces stay in the token they follow (Shiki moves them to the next one);
- token colours are lower case, and `#rrggbbff` is written `#rrggbb`.

Shiki's transformers, `parseMetaString` and line highlighting aren't supported.
