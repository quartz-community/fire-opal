# mongodb

`src/languages/mongodb.ts`: prism-mongodb.js as Obsidian loads it. It extends JavaScript
(`Prism.languages.extend("javascript", {})`) as JavaScript is when it loads: after js-extras,
jsdoc and js-templates have changed JavaScript, so doc comments, methods, imports, tagged template
strings, `known-class-name`, `spread`, … are all there (`scripts/dump-grammar.ts mongodb 3`). It
inserts `property` before `string`, replaces `string`'s inside with `url` and `entity` (an IPv4
address) and inserts `builtin` (aliased `keyword`) before `constant`. Prism knows it only as
`mongodb`.

No hook applies: js-templates' after-tokenize hook checks the fence's language name (javascript,
js, typescript, ts, jsx, tsx), so a tagged template (`` sql`…` ``, `` html`…` ``) keeps its
`embedded-code` token (aliased `sql`, `html`, …) with the code as plain text, as Obsidian shows it.

## Reused from JavaScript

Every JavaScript pattern is JavaScript's matcher. Prism's `extend` clones JavaScript, so its copies
of the patterns that refer to the language itself point to MongoDB: the doc comment's jsdoc
grammar (the `code` of `@example` and of `[a=1]` defaults), the template interpolation's `rest`,
the four `parameter` patterns, `imports` and `exports`. Those have grammar objects of MongoDB's
own here (`createJsdoc(mongodb, parts)`, as JavaScript builds its own). Every other pattern is
JavaScript's own pattern object; the suite checks that Prism's copies are alike ("inside, Prism has
javascript's …"). No shared file changed apart from `registry.ts` (generated).

MongoDB has no single-pass first stage (`src/fast/javascript.ts` is JavaScript's and
TypeScript's: its first six token types are fixed, and MongoDB puts `property` between
`string-property` and `string`): the engine runs every pattern.

## Prism quirks reproduced

- **`property`** (greedy, no lookbehind): `(?:(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1|(?!\s)[_$a-zA-Z\xA0-￿](?:(?!\s)[$\w\xA0-￿])*)(?=\s*:)`.
  - A name can start anywhere in a word: there is no `\b` or lookbehind, so a search from the
    middle of a word (`from` inside it) starts the name there. Every name start in a run of name
    characters has the same end, so a run that isn't followed by `\s*:` is skipped whole.
  - Names start with a letter, `_`, `$` or any character from U+00A0 that isn't whitespace
    (`1a:` gives `a`; `é:` is a property; U+00A0 isn't).
  - Quoted names are the JavaScript string (a backslash takes the next character, `\r\n` as one;
    an unescaped `\r` or `\n` ends it unclosed; U+2028 does not), then `\s*:` (any JavaScript
    whitespace, line breaks included: `a\n:` is a property).
  - Being greedy, it takes quoted names across tokens of earlier types (`"//": ` swallows the
    line comment that starts inside it) and across template strings (`` `a":` `` repeated: see
    Growth).
  - After `string-property` (also greedy): a quoted name at a line start or after `,` / `{` is
    `string-property` (aliased `property`), with no operator inside.
- **`keyword` inside `property`**: `^(['"])?(?:\$eq|…)\b(?:\1)?$` on the whole property. `^` and
  `$` have no `m` flag, so the property must be exactly an operator, bare or quoted with the same
  quote. The alternatives' order (`$gt` before `$gte`) doesn't matter. The list's duplicates
  (`$set`, `$sort`, `$last`, …) change nothing. Case-sensitive: `$Gt` is no keyword. The inner
  matcher also covers texts no property can be (`"$gt` without the closing quote matches, as
  `(?:\1)?` is optional).
- **`url`** (greedy, inside strings, flag `i` without `u`): the host takes up to 256 characters
  of `[-\w@:%.+~#=]` (dots included) and gives them back until a `.` follows. The top-level part
  takes up to 6 of `[a-z0-9()]` (ASCII letters of either case) and gives them back until `\b`
  holds. The path then can't fail. So `http://a.b.c_` backs off to the first dot (`c_` has no
  `\b` after `c`) and the path takes `.c_`. A host of 256 characters is cut there (the 257th can
  be the dot). `HTTPS://` matches, `ftp://` doesn't.
- **`entity`** (greedy, inside strings): an IPv4 address. Each octet is 1 or 2 digits, or 3 that
  start with 0 or 1, or 200 to 255. The octets before a `.` are whole digit runs, and the last
  one is a whole run followed by a non-word character. `\b` before it is the character before the
  digit in the whole string, even before `from` (`a1.2.3.4` and `_1.2.3.4` have none;
  `1.2.3.4.5` gives `1.2.3.4`, as `.` is no word character).
- **`builtin`**: `\b(?:ObjectId|Code|…|UUID)\b`, aliased `keyword`, after `known-class-name`
  (so `RegExp` stays a class name).

## Planted bugs

Each bug was planted alone in a copy of `mongodb.ts`, then the suite
(`test/parity/mongodb.test.ts`) was run and the file restored from the copy (`cp`):

| Bug                                                                                   | Caught by                                                            |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| backtracking: `url` tries only the host's last `.` (no backing off to an earlier one) | `string[0] > url[0]`, random tokens (all three), after adding pieces |
| lookbehind edge: `entity`'s leading `\b` taken as true at `from`                      | `string[0] > entity[0]`                                              |
| escape rule: a backslash in a quoted property takes only `\r` of `\r\n`               | `property[0]`, random tokens (all three)                             |
| case folding: the top-level part takes lower-case letters only (no `i`)               | `string[0] > url[0]`, random tokens (all three)                      |
| line terminators/whitespace: `(?=\s*:)` skips only space, tab, `\n`, `\r`             | `property[0]`, random tokens (all three)                             |
| host characters: `isHostChar` drops `~`                                               | `string[0] > url[0]`, random tokens (all three), after adding pieces |
| quantifier bound: the host takes up to 257 characters (`r - a <= 256`)                | `string[0] > url[0]`, random tokens (all three), after adding pieces |

The backtracking plant survived at first: no piece had a host whose last dot fails and an
earlier one works. `"http://a.b.c_"`, `"http://a.com.cdefghi/x"` and `'http://h.io.x_y'` were
added; it is caught with them, and the suite is green without the plant. The `entity` plant is
caught only by the matcher test: whole tokenizing never searches a string's inside from
anywhere but the string's start.

A reviewer's two plants survived at first too. No piece put `~` in a host (`"http://a~b.c"`: Prism
gives a url, the plant none), and the long hosts (255 and 256 `a`s, then `.b`) end the same with a
257-character host, as the path takes back what the host misses. `"http://a~b.c"`,
`'http://a+b~c%d#e=f@g-h.io'`, `"https://~1.2.3.4Z"` and hosts of 257 and 300 `a`s and of 256 `a`s
then `~` (a `.` only after the 256th character: no url in Prism) were added; both plants are
caught with them.

## Growth

`check-language`'s growth search flagged a dozen inputs at 8.2x to 12x with times of 12 to 17 ms
at 16k characters. Measured again at 16k, 64k and 256k characters (CPU time, best of three),
each grows about 4x to 7x per 4x (e.g. `"http://user:pw@host.io:8080/p"` 6.4, 12.4, 72.6 ms;
`@param a "$gtx":` 6.9, 17.6, 118.9 ms). That is noise from a busy machine. The final run
flagged 6 of 754 (`1a:` 14x, `a:` 10x at 34 to 37 ms; the others at 7 to 23 ms). Measured the
same way, they are linear too (`1a:` 38, 90, 363 ms; `a:` 13, 88, 351 ms; `"http://a.(b)x"[x=2]`
39, 29, 150 ms).

Linear here, quadratic in Prism (the `growth()` cases in `test/parity/mongodb.test.ts`; 4k and
16k characters, wall time, one process):

| Input                         | ours 4k / 16k | Prism 4k / 16k |
| ----------------------------- | ------------- | -------------- |
| `a` (one long name, no `:`)   | 1.7 / 7.3 ms  | 221 / 4,134 ms |
| `"//": ` (each swallows `//`) | 2.4 / 15 ms   | 50 / 474 ms    |
| `" /* ": `                    | 2.9 / 21 ms   | 14 / 366 ms    |
| `"/*:`                        | 4.6 / 9.8 ms  | 20 / 275 ms    |
| `"//:`                        | 5.5 / 7.6 ms  | 17 / 241 ms    |

For the long name, Prism's regex rescans the rest of the name from each start. Ours skips the
run once its end is known. The property search is memoized on the text, one entry per unit (a
quote, a run of name characters, another character), as rematches search again from many places.
On the inputs above it is linear without the memo too (measured), so the memo is a guard and
costs nothing on short texts.

Probed by hand (4k and 16k, against Prism): unclosed quotes of either kind before names and
colons, quoted names holding the other quote, comments in and around quoted names, `/` and `#!`
before them, escaped quotes, URLs and addresses in strings (`"http://a.b" `, unclosed long
hosts, `"1.1.1.1.1…`): all linear.

**Known quadratic, as in Prism (its rematch cascades):**

1. **Template strings and quotes** (JavaScript's cascade): each greedy string or quoted
   property swallows the template string after it, and each rematch re-pairs the backticks of the
   rest. Ours (the engine: MongoDB has no single-pass stage) is quadratic, as our JavaScript is.
   Prism is worse:

   | Input                 | ours 4k / 16k  | Prism 4k / 16k        |
   | --------------------- | -------------- | --------------------- |
   | `` `a": `` (property) | 228 / 3,178 ms | 1,337 / 63,037 ms     |
   | `` `a': ``            | 91 / 1,293 ms  | 843 / 26,880 ms       |
   | ``"a`:``              | 71 / 808 ms    | 584 / 25,171 ms       |
   | `` 'a` ``             | 79 / 2,134 ms  | 923 / 41,075 ms       |
   | `` `" ``              | 196 / 5,687 ms | 2,407 / 91,379 ms     |
   | JavaScript `` `" ``   | 303 / 9,274 ms | (CPU time, ours only) |

2. **A far greedy match during a rematch cascade.** In `x"/**/" ` repeated, each string swallows
   a block comment. Without anything after it, this is linear here (64k: 22 ms) and quadratic in
   Prism (64k: 2,649 ms). Put one greedy match of an earlier type at the very end (`a:` for
   `property`, `\n"a": ` for `string-property`, `` `a` `` for `template-string`), and every rematch
   searches up to it and walks the token list to it. That is Prism's algorithm, which the engine
   follows (a match past the rematch's reach is still taken there when it starts in plain text).
   Our JavaScript avoids it with its single-pass stage.

   | Input                        | ours 4k / 16k / 64k | Prism 4k / 16k / 64k |
   | ---------------------------- | ------------------- | -------------------- |
   | `x"/**/" ` …, then `a:`      | 8.8 / 26 / 185 ms   | 15 / 185 / 2,931 ms  |
   | `x"/**/" ` …, then `\n"a": ` | 14 / 112 / 1,348 ms | 31 / 271 / 3,961 ms  |
   | `x"/**/" ` …, then `` `a` `` | 2.3 / 25 / 338 ms   | 21 / 272 / 5,610 ms  |

3. **An unclosed interpolation** (`` `${ `` repeated, also `` `${": ``): JavaScript's
   `interpolationEnd` scans to the end from every `${`. It is superlinear in our JavaScript too
   (`` `${ `` 64k → 256k → 1M: 21, 156, 1,768 ms) and in Prism (`` `${": `` 4k / 16k: 5.2 / 53
   ms). It is JavaScript's matcher, so it is not fixed here.

4. **Quoted properties and strings, no template string** (MongoDB's own cascade): the greedy
   quoted `property` and the greedy `string` take turns. In `'a":` repeated, `property` takes
   `":'a"` (a quote, then `:`), the string `'a":'` that starts before it swallows it, and the
   rematch finds the next `property` one unit further on, to the end of the text. Prism is
   quadratic here and so are we: the time is in the engine's token-list walk (`matchGrammar`,
   Prism's algorithm), not in a matcher (in a profile of `'a":` at 16k no matcher comes near it).
   Our JavaScript is linear on the same inputs (it has no `property`), so a fix needs a
   single-pass stage for MongoDB, as in case 2. Tokens are Prism's (parity holds). Times from the
   review (wall clock, best of two):

   | Input     | ours 4k / 16k / 64k     | Prism 4k / 16k  |
   | --------- | ----------------------- | --------------- |
   | `'a":`    | 104 / 2,219 / 40,111 ms | 858 / 34,700 ms |
   | `"""':`   | 63 / 1,130 / 26,316 ms  | 498 / 26,640 ms |
   | `'''": `  | 55 / 900 / 19,282 ms    | 338 / 18,912 ms |
   | `"$gt': ` | 134 / 1,881 / 22,112 ms | 306 / 12,230 ms |

   Measured again here (wall clock, best of two, 4k / 16k): 100 / 1,476, 57 / 1,018, 40 / 695
   and 30 / 472 ms. The template-quote inputs ` ```' ` and ` ```" ` belong to case 1
   (here 125 / 2,865 and 128 / 2,651 ms; in the review 64k took 86 and 70 s, Prism at 16k 77
   and 50 s), growing like `` `" ``.

## Speed

From `check-language` (188 files, 1.27M characters; same process, alternating):
`{"coldMs":{"ours":842.3,"prism":397.1},"warmMs":{"ours":450.3,"prism":312.1},"warmRatio":1.44}`
(earlier runs: warm 552.5 / 388.1 ms, 1.42; 273.1 / 201.8 ms, 1.35).
The engine runs every pattern (no single-pass stage), so MongoDB is slower than our JavaScript on
the same files.

## For a reviewer

- Real MongoDB code is thin. There is none on RosettaCode, `test/corpus/github.json` lists none,
  and there are no mongo shell scripts on this machine (searched `/nix/store`, `/usr/share` and
  `~` for `db.getCollection(`, `db.<name>.find(`, `$match`, …). `test/corpus/mongodb.txt` lists
  real JavaScript (npm's sources and dependencies) and JSON (`package.json` files) instead. Mongo
  shell scripts are JavaScript, so these exercise every pattern, but they have few operators. With
  Prism's 6 fixtures that makes 188 files. GitHub code search for `db.getCollection(` would give
  real scripts.
- The quadratic cases above are Prism's own cascades. Cases 2 and 3 come from the engine and
  JavaScript's matchers, not from this module; case 4 from the engine's token-list walk on
  MongoDB's grammar (its matchers are linear there). Fixing case 2 or 4 needs a single-pass stage
  for MongoDB (or a JavaScript stage that knows `property`).
