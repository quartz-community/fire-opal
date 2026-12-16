# AGENTS.md

`@quartz-community/highlighter` tokenizes code exactly as Obsidian does, without regular
expressions. Obsidian's reading view highlights with Prism 1.30.0 (its own `prism.min.js`, no
plugins); this package reproduces Prism's tokens, token for token, so Obsidian themes' `.token`
rules apply unchanged.

## How it works

- `src/core/tokenize.ts` is Prism's tokenizer, step for step, with a **matcher function** in
  place of each regex. A matcher returns what its regex would with `lastIndex = from`: the
  leftmost match, the regex's own backtracking choices, the lookbehind group removed.
- A **grammar** lists token types in Prism's order (`src/languages/`), from Obsidian's effective
  grammar (after every component that changes it).
- **Single-pass first stage** (`src/fast/`, JavaScript): the tokens of the first token types
  (comments, strings, template strings) in one left-to-right pass; the engine continues from
  there (`tokenizeFrom`). It gives up (the engine does all of it) where Prism's pattern order can
  decide differently. `tokenizerFor(language)` picks it; output is identical either way.
- **Index** (`src/core/textindex.ts`): per-text tables (occurrences, line ends) and per-position
  memos for scans that would otherwise be repeated (Prism's rematches, a regex tried at each `/`).
  Keeps tokenizing linear where Prism is quadratic.

## Recipe for a language

Each step has a gate. A language is done when all of them pass.

1. **Effective grammar**: `npx tsx scripts/dump-grammar.ts <language> 3`. Grammars in Obsidian
   differ from prismjs' files: components change each other (js-extras, jsdoc, js-templates
   change JavaScript), and load order matters (Obsidian loads `regex` after `javascript`, so
   JavaScript's regex literals have no inner tokens).
2. **Matchers**, one per pattern, in the grammar's order. Re-read each regex for where
   backtracking changes the result (a greedy `\s*` giving back a U+00A0 that a later class
   accepts, `1.` backing off to `1`, a lazy loop stopping at the first lookahead that holds).
   Use the character classes in `core/chars.ts` (they match JavaScript's `\w \d \s . \b`).
3. **Fuzz pieces** in `test/parity/<language>-pieces.ts`: every construct and the characters at
   its edges. Gate: every matcher's regex matches at least 1,000 times in its fuzz inputs
   (`MIN_HITS` in `test/parity/suite.ts`; the test fails otherwise).
4. **Parity** (`paritySuite`): each matcher against its Prism regex, tokens against Obsidian's
   on random input and real files. Gate: no difference.
5. **Planted bugs**: break three or four subtle things (a backtracking case, a lookahead, an
   escape rule) one at a time. Gate: each is caught. Restore from git.
6. **Speed**: `npm run build`, then `npx tsx scripts/bench.ts prism|dist|engine <language>
<files…>`. Benchmark the built package (tsx's keepNames wrapper distorts timings of closures).
   Profile with `node --cpu-prof`. First-character filters, `indexOf` jumps and skipping a
   whole name after a failed start are the usual fixes.
7. **Growth**: `npx tsx scripts/growth.ts <language>` repeats pieces and pairs/triples of
   pieces at ~4k and ~16k characters. Gate: no input grows faster than 8x (linear ~4x,
   quadratic ~16x), or it is understood and recorded. Fix with `textindex.ts` (occurrences,
   line ends, `memoized` scans); add the input to `test/growth.test.ts`.

## The oracle

`test/parity/oracle.ts`: prismjs 1.30.0 with the 297 components Obsidian 1.15.1 bundles, loaded
in the bundle's own order (`obsidian-languages.json` → `loadOrder`, recovered by locating each
component's `.min.js` in Obsidian's `prism.min.js`), running Prism's before/after-tokenize hooks
(`oracleTokens`) or `Prism.highlight` (`oracleHtml`). `scripts/check-oracle.ts <prism.min.js>`
compares it with Obsidian's bundle (identical for all 400 language names).

## Prism's behaviour worth knowing

- A pattern that isn't greedy runs on the text between tokens: `^`, lookbehinds and lookaheads
  stop at that fragment's edges (`function f(a = "x")` has no `parameter` token: the string
  token cuts the parentheses).
- A greedy pattern searches from the fragment's start in the whole text: a lookbehind character
  must be inside the fragment (`/* a *///b` has no line comment).
- A greedy match swallows tokens it overlaps, after which the earlier types are tried again on
  what changed (rematch). Cascades of these are where Prism gets quadratic.
- An empty text tokenizes as `[""]`.

## Known cases

- SQL `` `a``b`>=''' `` repeated is quadratic too (64k characters: Prism 1.4 s, ours 0.25 s): the
  same kind of rematch cascade.
- JSON `/*/*"a` repeated is quadratic (a rematch cascade in Prism's algorithm itself: 64k
  characters, Prism 9.5 s, ours 88 ms). Fixing it needs a single-pass JSON stage that reproduces
  the cascade's result.
- JavaScript's tagged templates are highlighted with their language by the js-templates hook
  (`src/languages/js-templates.ts`): CSS, HTML, SVG, GraphQL and SQL.
- TypeScript ``\`_`` repeated is quadratic, as in Prism (a template-string rematch cascade;
  16k characters: Prism 81 ms, ours 75 ms). JavaScript avoids it with its single-pass first
  stage, and TypeScript's first six token types are JavaScript's: the stage could run for it too.
- Inner patterns (inside tokens) are compared with their own regexes too: the suite walks our
  grammar and Prism's side by side, and stops at another language (it has its own suite).
- A language built on another (JSX on markup and JavaScript, TSX on JSX and TypeScript) reuses
  that language's grammar objects where Prism's copy is the same. The suite tests a shared
  grammar in its owner's suite (the first registered language that has it: `languages` in
  `src/languages/index.ts` lists base languages first) and, in the other language, checks that
  Prism's grammar there is alike to the owner's (`inside, Prism has <owner>'s <path>`).
- A hook that takes a null alias (prism-jsx.js's `plain-text`) renders as no alias: the oracle
  serializes null like undefined.
