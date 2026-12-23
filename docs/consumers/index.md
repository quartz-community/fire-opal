---
title: Use it with…
---

Fire Opal has two plugins of its own, for rehype and markdown-it. Everything else needs no adapter:
load the languages, then `codeToHtml` (or `codeToHast`, or the token functions) is one call.

| Consumer                                | How                                                        |
| --------------------------------------- | ---------------------------------------------------------- |
| [[consumers/unified\|unified / rehype]] | `fire-opal/rehype`: the rehype plugin                      |
| [[consumers/markdown-it\|markdown-it]]  | `fire-opal/markdown-it`: @shikijs/markdown-it's plugin     |
| [[consumers/marked\|marked]]            | a `code` renderer calling `codeToHtml`                     |
| [[consumers/eleventy\|Eleventy]]        | the markdown-it plugin, in Eleventy's markdown-it          |
| [[consumers/astro\|Astro]]              | the rehype plugin for Markdown; `codeToHtml` in components |
| [[consumers/server\|A server]]          | a highlighter made at start-up; `codeToHtml` per request   |
| [[consumers/browser\|The browser]]      | any bundler; each grammar is a chunk of its own            |
| [[consumers/quartz\|Quartz]]            | Quartz's syntax-highlighting plugin runs Fire Opal         |
| [[consumers/renderers\|Your own]]       | tokens per line (Shiki's shapes), or hast                  |

Every snippet on these pages is run by Fire Opal's CI against the package, with the versions it
was written for (`scripts/docs/check-snippets.mjs`), so they work as written.
