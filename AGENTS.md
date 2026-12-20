# AGENTS.md

`@quartz-community/opal` (Opal) tokenizes code exactly as Obsidian does, without regular
expressions. Obsidian's reading view highlights with Prism 1.30.0 (its own `prism.min.js`, no
plugins); this package reproduces Prism's tokens, token for token, so Obsidian themes' `.token`
rules apply unchanged.

Speed against Prism is tracked over time with `npm run perf` / `npm run perf:compare`
(`docs/performance.md`): run both around any change to `src/core/` or a shared matcher.

## How it works

- `src/core/tokenize.ts` is Prism's tokenizer, step for step, with a **matcher function** in
  place of each regex. A matcher returns what its regex would with `lastIndex = from`: the
  leftmost match, the regex's own backtracking choices, the lookbehind group removed.
- A **grammar** lists token types in Prism's order (`src/languages/`), from Obsidian's effective
  grammar (after every component that changes it).
- **Single-pass first stage** (`src/fast/`, JavaScript): the tokens of the first token types
  (comments, strings, template strings) in one left-to-right pass; the engine continues from
  there (`tokenizeFrom`). Exported, but **not used by default** since 2026-12: with the index
  and memos the engine alone is faster (JavaScript 115 vs 131 ms, TypeScript 21 vs 44 ms on their
  corpora). A single pass only pays where its matchers are anchored (one position, one check)
  and the engine's are searches; measure against the engine alone before adding one.
- **Index** (`src/core/textindex.ts`): per-text tables (occurrences, line ends) and per-position
  memos for scans that would otherwise be repeated (Prism's rematches, a regex tried at each `/`).
  Keeps tokenizing linear where Prism is quadratic.

- **Stack depth.** A token's `inside` grammar is tokenized from a work list after the pattern
  pass (`finish` in `core/tokenize.ts`), not by recursion, so nesting costs no stack (a C macro's
  expression is C again: `#a ` repeated nests one level per `#`; Prism overflows at about 1,000
  to 1,300). Rematches still recurse, as in Prism, but a nested rematch only retries the patterns
  before the one that caused it, so the nesting is bounded by the grammar's greedy patterns (1 or
  2 levels on every known cascade, whatever its length): a cascade is a loop, not a recursion.
  The rehype plugin leaves a block whose tokens nest deeper than `MAX_DEPTH` (1,000) as text, as
  rendering it would recurse that deep (here and downstream).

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

## Adding a language (one module, no shared files)

Languages are added in parallel on their own branches, so a new language touches only its own
files:

| File                         | What                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/languages/<id>.ts`      | the grammar and `export const definition: LanguageDefinition = { prism: "<id>", grammar, hook? }` (`<id>` is Prism's id in `components.json`)                                                                                                                                                                                                                             |
| `test/parity/<id>-pieces.ts` | `export const PIECES` (fuzz pieces; `scripts/growth.ts` uses them too)                                                                                                                                                                                                                                                                                                    |
| `test/parity/<id>.test.ts`   | `paritySuite({ prism: "<id>", grammar, pieces: PIECES, files: corpus("<id>") })`, and `growth("<id>", { … })` from `test/growth-helper.ts` for every growth case found                                                                                                                                                                                                    |
| `test/corpus/<id>.txt`       | real files in the language, one path per line (local files such as `/nix/store/...` are fine: missing ones are skipped). On top come RosettaCode's solutions, files from GitHub repositories (`node scripts/find-github-corpus.mjs <id>` finds them) and Prism's own fixtures: see [docs/corpus.md](docs/corpus.md). `npx tsx scripts/fetch-corpus.ts <id>` fetches them. |
| `docs/languages/<id>.md`     | what is particular: Prism quirks reproduced, known superlinear inputs (with Prism's timings), speed against Prism                                                                                                                                                                                                                                                         |

Then `npx tsx scripts/gen-registry.ts` (writes `src/languages/registry.ts`: every Prism alias,
dependency order; never edit it by hand) and **`npx tsx scripts/check-language.ts <id>`**, which
runs every gate: files, registry, typecheck, format, parity, corpus, build, growth search, speed
against Prism (same process, alternating, so a busy machine affects both alike). A language is
done when nothing FAILs and every REVIEW is explained in `docs/languages/<id>.md`.

Lessons from the first languages:

- **Dump the effective grammar first** (`npx tsx scripts/dump-grammar.ts <id> 3`): components
  change each other (`modify` in components.json), and a language built on another reuses its
  grammar objects. Reuse our grammar objects where Prism's are the same (the suite checks it: see
  shared grammars below); build your own where Prism's copy differs.
- **Pieces must include unfinished constructs** (an unclosed comment, string, heredoc, block):
  each start then scans to the end of the text, which is where linear and quadratic part.
- **A matcher jumps to the character its match needs** (`indexOf` for a quote, `<`, `@`, a
  keyword's first letter) and checks its lookbehind backwards; the lookbehind has to start at
  `from` or later. Keep the leftmost order: if only spaces (or a name) lie between a lookbehind's
  start and the required character, those characters in order give the matches in order.
- **A scan whose result doesn't depend on where it started** (the body of a string, comment,
  template, heredoc) is memoized: `memoized(memo(text, "<name>"), start, step)`.
- **Backtracking decides**: read every regex for where a quantifier gives back (a greedy `\s*`
  before a class that takes U+00A0, `1.` backing off to `1`, a lazy loop stopping at the first
  lookahead that holds, `(?:…)?` tried before skipping), and for `i` without `u` (ASCII-only
  folding). `core/chars.ts` has JavaScript's `\w \d \s . \b`.
- **A greedy matcher finds characters by lookup** (`nextOccurrence`), not `indexOf`: it is
  searched again after every match, and a character that doesn't occur (no `"` in the text)
  makes every search scan to the end. Native `indexOf` hides this up to ~64k characters (Go's
  strings: 95 ms at 256k before, 38 ms after); the growth helper now measures at sizes where it
  shows. Computed needles (a heredoc's tag, `</${tag}>`) are fine too: a substring's positions
  are listed only once searches for it go backwards, so one searched for once costs a scan to
  its next occurrence. One that may not occur at all (a `\r` + tag in a `\n` text) scans to the end
  each time: stop at what Prism's lazy scan stops at instead (shell-session's `tagAfterLineBreak`).
- **Memoize on the whole text when fragments keep changing**: a memo on a fragment dies with it,
  and a pattern that isn't greedy leaves new fragments after every match, so a scan memoized per
  fragment can still run O(n) per fragment (Kotlin's strings after empty `""` matches, C's
  `__attribute__((…))` close). Memoize such scans on the text the fragment is part of
  (`located(text)` gives it and the fragment's offset) and map the result back: an end inside
  the fragment stands, an end past it is no match (see `inFragment` in kotlin.ts).
- **Plant bugs** (step 5 of the recipe): a coverage gap shows up as a planted bug that survives.
  Add pieces until each one is caught, or explain why it is equivalent.
- **Don't build an index without measuring it**: occurrence tables and word-start tables lost
  to plain scans for common short words. Speed: linear and within 2x of Prism (warm) is enough.
- **Hooks**: an after-tokenize hook that applies to the language (search the component's file
  for `hooks.add('after-tokenize'`) goes in `definition.hook`; port it to give Prism's tokens,
  rewriting quadratic splicing as one pass if the result is the same.

## Rich tokens (`tokens: "rich"`)

`src/rich/`: opt-in refiners, run after the exact tokens (`tokenizerFor(name, { tokens: "rich"
})`): a shared engine (`engine.ts`), one module per language family (`js.ts`: JavaScript,
TypeScript, JSX, TSX; `python.ts`) and a registry by Prism id (`registry.ts`). A refiner only
splits plain text into `RefinedToken`s (or wraps a token Obsidian leaves uncoloured), with classes
Obsidian already colours; it never changes an exact token, and `withoutRefinements` gives the
exact stream back (`test/rich/<language>.test.ts` checks it on fuzz pieces and the corpus;
`test/rich/fixtures/` holds a reviewed listing per language). One linear pass over the units
(tokens and the identifiers between them) with a bracket stack that knows what each bracket holds;
lookaheads are O(1) or bounded. How to add a language: `src/rich/README.md`. The parity suites run
the default (exact) mode and are unaffected. `npm run oracle:rich` scores the rich tokens per
language (`scripts/rich-oracle/<language>.ts`): TypeScript against the compiler's semantic
classification, Python against tree-sitter-python's syntax tree (a pinned release wasm), with
tree-sitter and nvim-treesitter's queries as a comparison column; it fails under each language's
thresholds. It needs the corpora (`npx tsx scripts/fetch-corpus.ts typescript tsx python`) and
downloads the wasm and queries into `.corpus/` once. It is not part of `npm test`.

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
- JavaScript and TypeScript `"//"; ` repeated (one line) is quadratic, as in Prism (each string
  swallows the line comment that starts inside it, and the swallowed comment's end stays a node
  boundary that later patterns see). The single-pass stage gives up on such texts (it can't
  reproduce those boundaries without replaying Prism's passes), so the engine does them.
- JSON `/*/*"a` repeated is quadratic (a rematch cascade in Prism's algorithm itself: 64k
  characters, Prism 9.5 s, ours 88 ms). Fixing it needs a single-pass JSON stage that reproduces
  the cascade's result.
- `src/fast/javascript.ts` (not used by default, see above) runs inside the same tokenize as the
  engine: the text index, and so every memoized scan, exists only inside one (outside,
  `memoized` scans in full).
- JavaScript's tagged templates are highlighted with their language by the js-templates hook
  (`src/languages/js-templates.ts`): CSS, HTML, SVG, GraphQL and SQL.
- Inner patterns (inside tokens) are compared with their own regexes too: the suite walks our
  grammar and Prism's side by side, and stops at another language (it has its own suite).
- A language built on another (JSX on markup and JavaScript, TSX on JSX and TypeScript) reuses
  that language's grammar objects where Prism's copy is the same. The suite tests a shared
  grammar in its owner's suite (the first registered language that has it: `languages` in
  `src/languages/index.ts` lists base languages first) and, in the other language, checks that
  Prism's grammar there is alike to the owner's (`inside, Prism has <owner>'s <path>`).
- A hook that takes a null alias (prism-jsx.js's `plain-text`) renders as no alias: the oracle
  serializes null like undefined.
