# protobuf

`src/languages/protobuf.ts`: prism-protobuf.js as Obsidian loads it. It extends clike (replacing
`class-name`, `keyword` and `function`) and inserts `map`, `builtin`, `positional-class-name` and
`annotation` before `operator`. No other component modifies it, and it has no hook. The effective
grammar (`scripts/dump-grammar.ts protobuf 3`) is prismjs 1.30.0's file. Prism knows it only as
`protobuf`.

## Reused from clike

`comment[0]`, `comment[1]`, `string[0]`, `boolean[0]`, `number[0]`, `operator[0]` and
`punctuation[0]` are clike's patterns (`extend` copies them), so `protobuf.ts` uses
`clikeMatchers` for them. clike's `class-name` (and its inside grammar) and `function` are
replaced, so nothing of them is reused. The two inside grammars (`map`'s and
`positional-class-name`'s) are protobuf's own; `map`'s `builtin` uses the same matcher as the
top-level `builtin` (the same regex object in Prism). No other file changed apart from
`registry.ts` (generated).

## Prism quirks reproduced

- `class-name[0]` has `\b` only before the keyword: `\s+` ends it, so `extends Foo {` and
  `messageFoo {` give nothing, and the name needs `\s*\{` after it (`message Foo` alone is no
  class name; `Foo` may then be a `positional-class-name` or nothing).
- `class-name[1]`: `(?:stream\s+)?` is tried first, then without it, so `returns (stream)` and
  `rpc A(stream )` give the class name `stream`, while `(stream Req x)` gives nothing. The `rpc`
  alternative failing at a start leaves `returns` at the same start. `\.?` takes a leading dot
  (`(.pkg.Req)` is one class name with its dot); `(a.)` and `(a.1)` give nothing.
- `keyword` alternatives are whole words (`\b` on both sides): `option` fails before `optional`.
  `(?!\s*=\s*\d)` drops a keyword assigned a number (`option = 1`, `stream =\n3` are no
  keywords), across any `\s` (U+2028 too). `rpc` is a keyword only before spaces and a word
  character.
- `function` (`\b[a-z_]\w*(?=\s*\()`, `i`) is protobuf's, not clike's: spaces may come before the
  `(`, and a word starting with a digit gives nothing (`1f(`).
- `map` folds case (`Map<…>`, `MAP<…>`; ASCII only, no `u`), and needs a field name and `=` or `;`
  after the `>`, across `\s+`.
- `positional-class-name` starts at a word start or at a `.` with no word character before it
  (`\B\.`): `.a.b x;` includes the dot, `a..b x;` gives `.b`. Only the longest dotted name can be
  followed by `\s+`, so giving back never helps.
- `annotation` is the name right after `[` (and spaces), before `\s*=`: `[(custom) = 1]` gives none.
- `builtin` comes after `function`, `keyword` and `map`, so `string(` is a function.

## Planted bugs

Each bug was planted alone in a copy of `protobuf.ts`, the suite (`test/parity/protobuf.test.ts`)
run, and the file restored from the copy (`cp`):

| Bug                                                                                 | Caught by                                                                                                                                        |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `class-name[1]`: no fallback without `stream` (backtracking: `returns (stream)`)    | `class-name[1]`, random tokens, real files                                                                                                       |
| `function`: the word right before `(` may continue before `from` (no `\b` check)    | `function[0]`                                                                                                                                    |
| `keyword`: `(?!\s*=\s*\d)` without the `\s*` after `=` (lookahead)                  | `keyword[0]`, random tokens, real files                                                                                                          |
| `map`: `map` case-sensitive (`i` flag folding)                                      | survived at first; caught by `map[0]` and random tokens after adding `Map<…> m = 1;`, `MAP<a,b> x;` pieces                                       |
| `map` / `positional-class-name`: `\s+` before the field name not required           | `map[0]`, random tokens (all three kinds)                                                                                                        |
| `positional-class-name`: a `.` after a word character accepted as `\B\.` (boundary) | `positional-class-name[0]`                                                                                                                       |
| `class-name[1]`: `stream\s+` accepted as `stream\s*` (review)                       | survived at first; caught by `class-name[1]` and random tokens after adding `returns (streamX)`, `rpc A(streamReq)`, `returns (stream.a)` pieces |
| `class-name[1]`: the leading `\.?` made `\.*` (review)                              | survived at first; caught by `class-name[1]` and random tokens after adding `returns (..a)`, `rpc A(..a.b)`, `(..x)` pieces                      |

An equivalent change (restarting after a failed dotted name at its first part instead of its
end) passes, as it should: every part of a dotted name ends where the name does.

## Growth

The growth search (`scripts/growth.ts protobuf`): 0 of 613 inputs grow faster than 8x (one run under load flagged `\//`, `://` and
`message Foo {`; probed at 4k to 256k characters they are linear). Probed by
hand at 4k / 16k / 64k characters (CPU ms, best of three; Prism at 4k and 16k only):

| Unit repeated | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------------- | ------------------- | -------------- |
| `a.`          | 4.5 / 2.8 / 12.8    | 9.1 / 133      |
| `a.a`         | 5.0 / 2.4 / 8.2     | 7.3 / 106      |
| `.a`          | 0.7 / 2.7 / 10.4    | 7.8 / 123      |
| `"/*"`        | 3.9 / 11.5 / 7.1    | 7.6 / 54       |
| `'/*'`        | 0.3 / 1.3 / 6.6     | 3.6 / 54       |
| `"//"\n`      | 2.1 / 3.9 / 12.0    | 3.8 / 24       |
| `'//'`        | 0.6 / 1.5 / 8.1     | 2.8 / 47       |
| `//"\n"`      | 0.8 / 2.8 / 12.3    | 1.7 / 22       |
| `"/*/"`       | 28 / 448 / 8514     | 26 / 368       |
| `*/*"`        | 15 / 274 / 4583     | 12 / 211       |
| `'/*/'`       | 25 / 468 / 8678     | 25 / 405       |
| `"//*/\n`     | 22 / 445 / 6037     | 17 / 361       |
| `"/*/'`       | 9.0 / 146 / 2561    | 10.1 / 185     |
| `'/*/"`       | 9.5 / 157 / 2550    | 8.7 / 132      |
| `'//*/"\n`    | 13.2 / 236 / 4574   | 25.5 / 240     |
| `"//*/'\n`    | 13.2 / 244 / 4217   | 11.5 / 197     |
| `*/*'`        | 15.5 / 237 / -      | 13.1 / 209     |

- A dotted name with no field after it (`a.a.a…`): Prism's `positional-class-name` retries the
  name from every part (quadratic). Ours skips to the end of the name after one failure (every
  part ends where the name does): linear. In `test/parity/protobuf.test.ts` (`growth`).
- Strings and chars swallowing comments, and comments holding quotes: clike's greedy patterns,
  linear here (clike's memoized and indexed scans). In `growth` too.
- `"/*/"`, `*/*"`, `'/*/'`, `"//*/\n`: Prism's own rematch cascades (clike's families, the same as
  Go's and clike's: a greedy match swallows a token that ends inside the next unit, the rematch
  finds a token reaching into the unit after, and so on). The engine replays Prism's algorithm, so
  these are quadratic in both, ours at 1.0x to 1.3x Prism's time. Recorded, with a test that the
  tokens are Prism's (no timing test).
- `"/*/'`, `'/*/"`, `'//*/"\n`, `"//*/'\n`, `*/*'`: the same families with the other quote (found
  in review; the review's timings, tokens equal to Prism's at 1 to 1000 repeats). Quadratic in
  both, never superlinear where Prism is linear; in the same cascade test.

Also probed, linear in both: `a `, `a.b c`, `map<a,`, `map<a,b>`, `rpc a(`, `returns (a.`,
`[ a `, `message a `, `f (`, `option =`, `stream `, `returns (stream `, and units with U+00A0 or
U+2028 in place of the space.

## Speed

`scripts/check-language.ts protobuf` (241 files, 2.3M characters):
`{"coldMs":{"ours":143.6,"prism":84.7},"warmMs":{"ours":89.8,"prism":59.5},"warmRatio":1.51}`.
Within 2x of Prism warm. Plain text of short words (`a a a …`, 16k characters: Prism 0.2 ms, ours
about 2.7 ms) is where V8's regex scanning is fastest against ours; it is linear.

## For a reviewer

- `keyword` slices each word that starts at a word start (up to 10 characters) to look it up in a
  set; a first-letter filter would save a little on plain text.
- No RosettaCode solutions exist for protobuf; the real code is 200 GitHub files, 34 local files
  (`/nix/store` protobuf includes, nanopb tests, gRPC/protobufjs copies) and Prism's fixtures.
