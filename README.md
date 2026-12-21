# fire-opal

Fire Opal is a syntax highlighter that runs TextMate grammars (VS Code's and Shiki's) in plain
JavaScript. Its **TextMate mode** (Shiki-compatible scopes and themes) gives code the scopes Shiki
gives it, character for character, and colours them with any VS Code / Shiki theme, without
Oniguruma or WebAssembly. Grammars load on demand, and a first highlight costs a fraction of
Shiki's. Its **Prism mode** gives Prism's tokens and class names instead, e.g. for Prism CSS themes
such as Obsidian's.

- **Shiki's scopes, exactly.** About 290 languages: Shiki's grammars, compiled to JavaScript
  regexes and run as vscode-textmate runs them. Each is checked against Shiki on real code and fuzz
  input (`scripts/textmate/check-grammars.ts`).
- **Loads what it uses.** `await loadLanguages([...])` imports a language's grammar (and the
  languages it embeds); highlighting is synchronous after that. Importing the package loads no
  grammar.
- **Fast when cold.** No WebAssembly to start, regexes compiled only where the code needs them:
  importing the package takes about 10 ms, and a first highlight a fraction of Shiki's
  (`scripts/textmate/cold.ts --main`).
- **Linear time.** Long lines are matched in windows, so no input makes highlighting quadratic.

Like obsidian and quartz, opal is silica: the one that shows its colours.

## Installation

```bash
npm install fire-opal
```

## Usage

```js
import { compileTheme, highlightWithTheme, loadLanguages, themedHast } from "fire-opal";
import githubDark from "@shikijs/themes/github-dark"; // any VS Code / Shiki theme's JSON

await loadLanguages(["ts", "python"]); // any of a language's names

const theme = compileTheme(githubDark);
const tokens = highlightWithTheme("const a: number = 1;", "ts", theme);
// [{ content: "const", color: "#f97583", fontStyle: 0 }, …]
const hast = themedHast(tokens, theme); // <span style="color:…"> per token, as hast
```

| Function                                | What it does                                                                                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `loadLanguages(names)`                  | Loads languages by any name (unknown names are skipped), with the languages they embed; resolves to their ids. Loading a language again costs nothing. |
| `hasScopes(name)` / `isLoaded(name)`    | Whether Fire Opal has the language / has loaded it.                                                                                                    |
| `scopeTokenizerFor(name)`               | `(code) => [{ content, scopes }]`, the TextMate scope stack of each piece. Undefined for an unknown language; throws for one not loaded yet.           |
| `compileTheme(theme)`                   | A theme (`{ settings / tokenColors, colors }`) compiled once (cached per object).                                                                      |
| `highlightWithTheme(code, name, theme)` | Tokens with their colour and font style (vscode-textmate's bits: 1 italic, 2 bold, 4 underline, 8 strikethrough), neighbours of the same style merged. |
| `themedHast(tokens, theme)`             | The tokens as hast spans (text in the theme's foreground colour stays plain).                                                                          |

A language embedded in another (a Markdown fence, `<script>` in HTML) is highlighted inside it once
it is loaded, as in a Shiki highlighter with those languages. Names are Shiki's ids and aliases, and
Prism's (`apacheconf`, `django`, `vbnet`, `arduino`, …) where there is a grammar for the language.
Java, Kotlin, JSON, CSS, YAML and Rust run hand-written scanners that give the grammar's scopes
several times faster; embedded in another language, they run their grammar.

## Prism mode

`fire-opal/prism` gives code Prism 1.30.0's tokens, token for token, for every Prism language
Obsidian has (291), with the hooks Obsidian's Prism runs: Obsidian themes' and other Prism CSS
themes' `.token` rules apply unchanged. Its grammars are hand-written matchers, without regular
expressions (no input sends a regex into exponential backtracking); it is synchronous and needs no
loading.

```js
import rehypePrism, { tokenizerFor, toHast } from "fire-opal/prism";
import "fire-opal/styles.css"; // Obsidian's .token colours (its --code-* variables)

unified().use(remarkParse).use(remarkRehype).use(rehypePrism).use(rehypeStringify);
const tokens = tokenizerFor("ts")("const a = 1;"); // Prism's token stream
const hast = toHast(tokens, "ts"); // the spans Prism writes
```

The rehype plugin highlights each `<pre><code class="language-…">` whose language Prism knows
(option `tokenTypes`, default `true`: a `data-token-type` per coloured token). Parity with Prism and
speed: [AGENTS.md](AGENTS.md), [docs/performance.md](docs/performance.md).

## License

MIT. The grammars keep their own licences, all permissive (MIT, Apache-2.0, BSD, ISC and TextMate
bundle grants; Shiki's GPL, MPL-2.0 and unlicensed grammars are replaced by Fire Opal's own or other
permissive ones), listed with
their sources and texts in [LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md). The Prism mode ports
Prism (MIT, Lea Verou).
