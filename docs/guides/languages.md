---
title: Language names and embedded languages
---

## Names

A language can be named by:

- its id, Shiki's (`typescript`, `python`, `cpp`);
- Shiki's aliases (`ts`, `py`, `c++`);
- Prism's and Obsidian's names where Fire Opal has a grammar for the language (`markup` for HTML,
  `apacheconf`, `django`, `vbnet`, `arduino`, …), so Obsidian vaults' fences work.

Names are case-insensitive. Each [[languages/index|language's page]] lists its names.
`text`, `plaintext`, `txt` and `plain` are plain text: never an error, nothing to load.

## Embedded languages

Many grammars embed others: a Markdown fence in Python, `<script>` and `<style>` in HTML, SQL in a
PHP string, the code in a Vue component. A language's embedded languages are highlighted inside
it once **they** are loaded, as in a Shiki highlighter with those languages.

`loadLanguages` loads what a grammar always needs (HTML's JavaScript and CSS, Vue's TypeScript, …).
Markdown is different: its fences can be in any language, so a fence is highlighted only in a
language that is loaded. To highlight the fences inside a block of Markdown, load the languages
they name. `fenceLanguages(host, info)` says which language Markdown's grammar uses for a fence's
info string, by Markdown's own rules (MDX, MDC and AsciiDoc too):

````js title="fences.mjs" test
import { codeToHtml, fenceLanguages, loadLanguages } from "fire-opal/core";
import githubDark from "@shikijs/themes/github-dark";

const doc = "# Notes\n\n```rpy\nprint('hi')\n```\n";
await loadLanguages(["markdown"]);

// the fences' info strings, then the languages Markdown's grammar takes them for
const infos = [...doc.matchAll(/^```(\S+)/gm)].map((m) => m[1]);
await loadLanguages(infos.flatMap((info) => fenceLanguages("markdown", info))); // ["python"]

const html = codeToHtml(doc, { lang: "markdown", theme: githubDark });
````

Quartz's syntax-highlighting plugin does this for every Markdown, MDX, MDC and AsciiDoc block,
three levels deep.

## Separate sets of languages

The module-level functions share one set: a language loaded anywhere is loaded for all of them.
A [[reference/highlighter|highlighter]] has its own, and a grammar's includes resolve against the
highlighter's languages only.

## A language Fire Opal doesn't have

`hasScopes(name)` says whether it does. The rehype plugin leaves such a block alone; the outputs
throw (`fire-opal: no language "x"`), so check first, or fall back to `"text"`. For a language of
your own, see [[guides/your-own-grammar|Your own grammar]]; to add one to Fire Opal,
[[guides/adding-a-grammar|Adding a grammar]].
