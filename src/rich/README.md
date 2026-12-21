# Rich tokens: writing a refiner

`tokens: "rich"` runs a language's **refiner** after Obsidian's exact tokens. A refiner only adds
tokens for names Prism leaves as plain text (types, parameters, properties, calls), in classes
Obsidian's stylesheet already colours. Languages without a refiner are unchanged in rich mode.

| File          | What                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine.ts`   | units, bracket pairs, writing refinements back, `withoutRefinements`, helpers                                                               |
| `registry.ts` | Prism id -> refiner, one line per language (a fence's aliases resolve to the Prism id)                                                      |
| `<family>.ts` | one refiner per language family: `js.ts` (JavaScript, TypeScript, JSX, TSX), `python.ts`, `go.ts`, `rust.ts`, `ruby.ts`, `php.ts`, `lua.ts` |
| `clike.ts`    | one classifier for C-like languages, set by a `CLike` dialect: `java.ts`, `csharp.ts`, `kotlin.ts`, `swift.ts`, `dart.ts`, `scala.ts`       |
| `c.ts`        | C and C++ (declarators, macros, templates: no `CLike` dialect), a `cpp` switch                                                              |
| `spacing.ts`  | which units are glued to the one before (`bash.ts`, `powershell.ts`: a shell's word is whatever isn't a space)                              |
| `scope.ts`    | names in scope, for parameters' uses (every refiner but PHP's: its variables are Prism tokens): bindings, a trail a scope's end unwinds     |
| `index.ts`    | the public API (`RefinedToken`, `withoutRefinements`, `refinerFor`)                                                                         |

More `CLike` dialects: `apex.ts`, `solidity.ts`, `groovy.ts` (Groovy, Gradle), `vala.ts`, `d.ts`;
`ruby.ts` refines Crystal too (its own lexicon, Ruby's classifier).
`haskell.ts` refines Haskell, Elm and PureScript (one classifier, a dialect each, that follows
their layout: blocks by column).

## Rules

1. **Gap-only.** Never change, split or remove an exact token. Give a class to an identifier in
   plain text (an `ID` unit), or wrap a token Obsidian leaves uncoloured (`uncoloured(token)`,
   e.g. TSX's `maybe-class-name`). Removing every `RefinedToken` must give the exact stream back.
2. **Existing classes only**, each with the colour `category()` gives it:
   `class-name` (types, base classes), `function` (calls, function names), `property-access`
   (`obj.attr` reads, the function colour as in Obsidian's JavaScript), `property` (keys,
   fields), `parameter` (parameters, keyword arguments). Pick what the JavaScript refiner does for
   the same thing, so a theme colours both languages alike.
3. **Linear time.** One pass over the units. Lookaheads are O(1) (the next unit, a bracket's
   partner) or bounded by a constant. No regular expressions, no rescans.
4. **Conservative.** Where a name's role is ambiguous (a dict colon or an annotation, a slice, a
   label), leave it plain. Leave strings, comments and string interpolations alone unless the
   grammar's interpolation is code of its own (`TokenKind.Code`).

## The engine

`refiner(lexicon, classify)` makes a refiner:

- `Lexicon`: `ascii` (`asciiIdentifiers("$")`: which ASCII characters start or continue an
  identifier; beyond ASCII every non-space from U+00A0 does), `hash` (`#name` is one name), and
  `tokens`: what a token type is to the units, for the types that aren't `TokenKind.Unit`
  (`{ comment: TokenKind.Space }`: `Space` for comments with line breaks, `LineSpace` for line
  comments, `Code` for interpolations refined as code of their own, `Holder` for tokens holding
  code tokens, `Skip` for their delimiters). Data, not code: the engine reads every language's
  lexicon the same way, and a function per language would make its call megamorphic in a build
  that refines several languages.
- `classify(units, partner, host)`: give units a class (`unit.cls = "parameter"`). A `Unit` is
  an `ID` (an identifier in a string of the stream: `at`, `offset`, `end`), a `TOKEN` (an exact
  token: `text`, `type`; `tokenOf(u, host)` is the token) or an `OTHER` character of plain text
  (`text`); `nl` is a line break before it. `partner[i]` is the index of the bracket that closes or opens unit `i`
  (`(`, `[`, `{` punctuation tokens; -1 otherwise and for unpaired ones). `unit.flag` is free for
  the refiner.
- Helpers: `isPunct(u, "(")`, `isText(u, ":")` (operator or punctuation), `isKeyword(u, "def")`,
  `isWord(u, host, "satisfies")`, `identifier(u, host)`, `glued(u, host)` (a piece of a name a
  grammar split: Prism's `\w` and `\b` are ASCII-only), `uncoloured(token)`, `isIdText(text)`, `nameAll(content, ascii, cls)` (every plain name in a
  token's content, e.g. Prism's `generics`: no units needed).

A parameter's uses (`parameter`, as its declaration) need scopes: a `Scope` (`scope.ts`) binds
each parameter where its function's code starts, and the declarations that can hide one (only
those: a name nothing visible has is never looked up), and each scope's end unwinds the trail to
where it started, so each binding is made and undone once. Where a scope's end is unsure, end a
parameter's scope early and a hiding declaration's late (`js.ts`: a concise arrow body ends at a
line break that may end its statement; a `for (const x …)` head's names last to the end of the
block around the loop; Go's `if x := …` names to the end of its `else`s; Rust's `if let` names
likewise): both leave a name plain rather than colour it wrongly. A language whose functions see
no names around them (Rust's `fn`) gives each binding its function as `owner` and takes only the
current one's; Go's `:=` reuses a name its own block has (`owner`: the block) and declares the
others. `Scope.lookup`
doesn't slice an identifier whose length and first character no binding has.

Where keywords end scopes (`ruby.ts`), each `end` closes the last construct that takes one, so
the refiner must know which do: a modifier (`x if y`) takes none, nor does a `while … do`'s `do`.

`clike.ts` does it once for its dialects (`parameterUses`, see its "Parameter uses"): a
function's parameters wait in the frame around their `(…)` for the body (the `{` after it, or an
expression body to the frame's `,`, `;`, end or the line that ends it), and switches add what a
language has: `classParameters` (C#'s primary constructors), `initializerParameters` (Kotlin's
class parameters, not in its functions: a binding's `owner` is the class), `implicitIt`,
`accessorValues` (Swift's `newValue`), `shortArguments` (`$0`), `expressionCases` (Kotlin's
`when` conditions), `caseGuards` (`where`, `when`, `if` after a case pattern),
`expressionPatterns` (Swift's `case n:`; with `let`, the pattern's names are bindings). A declaration it can't scope (a loop's or a pattern's variable outside a block)
makes the parameter plain for the rest of its scope (`binding.param = false`).

The usual shape (see `python.ts`): a stack of frames, one per open bracket, each knowing what it
holds (parameters, call arguments, a type, …); a frame is pushed at an opening bracket with
`close = partner[i]` and popped at the unit that closes it. Keep per-unit work small: the
refiner's budget is a fraction of the exact tokenizing. Code shared by several languages (`clike.ts`, `c.ts`, the
engine) sees every language's objects: give them one shape (`complete()` in `clike.ts`).

## Adding a language

Each language touches only its own files, plus one line in `registry.ts`:

1. `src/rich/<family>.ts`: `export const <name> = refiner(LEXICON, classify)`. Read the effective
   grammar first (`npx tsx scripts/dump-grammar.ts <id> 3`): only fill what it leaves plain.
2. `registry.ts`: `<prism id>: <name>,` (and its import). Aliases need nothing.
3. `test/rich/<id>.test.ts`: `supersetSuite(id, pieces, corpus(id))` (the parity fuzz pieces plus
   pieces for what the refiner looks at), cases for each refinement and for what it must leave
   alone (`refined(id, code)`), and `richGrowth(id, { … })` for nesting and unclosed brackets.
4. `test/rich/fixtures/<id>.txt`: representative code;
   `UPDATE_RICH_FIXTURES=1 npx vitest run test/rich/fixtures.test.ts` writes `<id>.refined.txt`
   (review it).
5. `scripts/rich-oracle/<id>.ts`: the oracle's labels from a tree-sitter grammar (a pinned
   release wasm, `releaseWasm`), rows for each kind and thresholds (`python.ts` is the model).
   `npm run oracle:rich -- --language <id>` (`--misses "<row>"` lists misses). Its "parameter
   use" row comes from `scripts/rich-oracle/scopes.ts`: one scope resolver, a table per language
   (`SCOPES` in its oracle: scopes, declarations, implicit parameters);
   `npx tsx scripts/rich-oracle-uses/check.ts go|ruby` checks it against Go's and Ruby's own
   resolution.
6. The README's rich-tokens section lists the language.

Measure: `npm run oracle:rich`, and the rich mode's cost over the exact tokens on a ~200 KB block
of each language: `npm run build && npx tsx scripts/rich-bench.ts` (`--languages`, `--base` to
compare with an earlier build). A change to the engine must leave every language's output as it
was: `RICH_HASH_DIR=<dir> npx vitest run test/rich -t "rich hash"` writes a hash of each
language's rich tokens (fuzz and corpus) to compare before and after.
