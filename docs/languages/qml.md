# QML

`src/languages/qml.ts`, from prism-qml.js (Obsidian's effective grammar is the file's own: no
other component changes it, no hook). Token types in Prism's order: `comment` (greedy),
`javascript-function` (greedy, alias `language-javascript`, JavaScript inside), `class-name`,
`property` (two patterns; the second, a `property <type> <name>` declaration, has its own inside:
`keyword` `^property` and `property` `\w+(?:\.\w+)*`), `javascript-expression` (greedy, alias
`language-javascript`, JavaScript inside), `string` (greedy), `keyword` (`as`, `import`, `on`),
`punctuation`. The inside of both JavaScript tokens is our `javascript` grammar object (Prism's is
`Prism.languages.javascript` itself).

## Prism quirks reproduced

- **`jsExpr`**: both JavaScript patterns are built from one "item": a character other than
  `\ ( ) [ ] { } " ' /`, a `"`/`'` string, a `/` not followed by `*` or `/`, a `//` comment (to
  the line end), a `/* */` comment, a `(…)`, `[…]` or `{…}` group of items, or `\` and any
  character. prism-qml.js substitutes the item into itself twice (doubling), then replaces the
  holes with `[^\s\S]`: groups nest **four deep** in an item, the innermost one empty.
  `a: ((((x))))` has no expression (its first item fails, so there is no match at that `:`);
  `a: (((())))` is one. A function's parameter list and body are a group around items, so
  they nest five deep (`function f(((((()))))) {}` is not a function).
- Items are exclusive (at most one alternative applies at a position) and a loop of items can
  only stop before a character no item starts with (`)`, `]`, `}`, an unclosed string or
  comment, a `\` at the end), so giving back never helps: a group's end is a function of where its
  body starts. The scans are memoized on the text, one memo per nesting level
  (`qml-items-1`…`qml-items-4`), one for the expression loop (`qml-expression`), one per quote
  kind (`qml-string-dq`, `qml-string-sq`).
- **Strings** (in items and the `string` token): `\` escapes anything but a line terminator
  (`\\.`), the body stops at `\r` and `\n` but takes U+2028/U+2029; `\` before U+2028 is no escape,
  so the string fails there.
- **`javascript-expression`**: `(:[ \t]*)(?![\s;}[])(?:(?!$|[;}])<item>)+` with the `m` flag:
  after any `:` and blanks, the first character can't be whitespace, `;`, `}` or `[` (but `{` is
  fine and later items may be `[…]`); items stop before a line terminator (any of the four), `;`
  or `}`, but a group or block comment carries the expression across lines. Line comments inside
  end at the line end. It is greedy, so `x: a /* c */ b` swallows the comment token and Prism
  rematches.
- **`javascript-function`**: `((?:^|;)[ \t]*)function\s+name\s*(…)\s*{…}`: only at a line start
  or after `;` (the `;` start comes first when both are possible); `\s` (U+00A0, line breaks)
  between the parts, `[ \t]` only before `function`. The name is `(?!\s)[_$a-zA-Z\xA0-￿]…`,
  so `function f()` fails at the name but `function é()` is fine.
- **`class-name`** after `^`, `:` or `;` and blanks: a whole word not starting with a digit,
  followed by `[ \t]*{` or `[ \t]+on\b` (`Foo onx` is none, `Foo on` is one).
- **`property`** after `^`, `;` or `{` and blanks: a dotted name (`(?!\d)` on the first part only)
  before `[ \t]*:`; a trailing `.` stops the name and fails it (`a.:`).
- **Lookbehinds** (`^`, `;`, `:`, `{` before blanks) must start at `from` or later: for greedy
  patterns `^` is a real line start of the text, for the others a fragment's start counts as one.

## Planted bugs

Each was planted alone and caught (restored from a copy afterwards):

| Bug                                                      | Caught by                                                |
| -------------------------------------------------------- | -------------------------------------------------------- |
| expression items nested five deep instead of four        | `javascript-expression[0]` matcher, tokens, real files   |
| function body nested three deep instead of four          | `javascript-function[0]` matcher, tokens, real files     |
| lookbehind start allowed before `from`                   | `javascript-function`, `class-name`, `property` matchers |
| string: `\` before U+2028 taken as an escape             | `string[0]`, `javascript-expression[0]` matchers, tokens |
| expression stops only at `\n` (not `\r`, U+2028, U+2029) | `javascript-expression[0]` matcher, tokens               |
| `class-name`: `on` without its `\b`                      | `class-name[0]` matcher, tokens, real files              |
| `[ \t]` taking `\v` too                                  | every lookbehind matcher, tokens with other whitespace   |
| one memo shared by all nesting levels                    | tokens (random, other whitespace, real files)            |

No pieces had to be added for these; long pieces (bodies over 64 steps) were added so the long
random inputs exercise the memoized scans.

## Growth

`scripts/growth.ts qml` (through check-language) flagged a dozen inputs at 8-14x, all at 2-12 ms
for 16k characters; measured again at 16k → 1M they are linear (e.g. `v: (a` 4.7 → 12.0 → 52.7 →
243 ms; `Item {}` 1.3 → 5.7 → 36 → 148 ms). On some of them ours is 2-4x slower than Prism in
absolute time (`anchors.fill: parent` repeated is a single 1M-character JavaScript expression:
Prism 193 ms, ours 718 ms): the time is the JavaScript grammar inside, not QML's matchers.

A second run flagged a different dozen (the 16k times are 2-12 ms, where noise decides the
ratio): `property :`, `: `, `x:\n`, `x:;`, `"s": (`, `{v: ]é`, `y: { } on ` and others; at 16k →
64k → 256k → 1M every one is linear (`: ` 8.2 → 41 → 174 → 865 ms; `x:;` 4.7 → 22 → 109 →
461 ms; `property :` 37 → 85 → 542 → 1283 ms). The REVIEW in check-language is these.

Probed by hand (mixing openers: unclosed comments, strings, groups after `:`): Prism is quadratic
or worse on these, ours is linear; they are `growth()` cases in `test/parity/qml.test.ts`.

| Unit (repeated)                         | Prism 4k | Prism 16k | Prism 64k | ours 16k | ours 64k | ours 1M |
| --------------------------------------- | -------- | --------- | --------- | -------- | -------- | ------- |
| `x: /*`                                 | 7.3 ms   | 128 ms    |           | 4.3 ms   | 17 ms    |         |
| `x: (/*`                                | 7.2 ms   | 118 ms    |           | 4.0 ms   | 14 ms    |         |
| `x: 1/*"`                               | 53 ms    | 2,513 ms  | (minutes) | 14 ms    | 50 ms    | 775 ms  |
| `x: "/*"`                               | 23 ms    | 328 ms    |           | 23 ms    | 66 ms    | 1053 ms |
| `x: "//`                                | 4.8 ms   | 51 ms     | 788 ms    | 8.2 ms   | 66 ms    | 955 ms  |
| `x: (//`                                | 4.9 ms   | 78 ms     | 1,273 ms  | 0.9 ms   | 7.8 ms   | 66 ms   |
| `:{/*`                                  | 32 ms    | 271 ms    |           | 4.1 ms   | 13 ms    | 328 ms  |
| `"x: /*`                                | 3.7 ms   | 62 ms     | 1,021 ms  | 3.3 ms   | 14 ms    | 255 ms  |
| `/*"*/:`                                | 6.9 ms   | 113 ms    |           | 18 ms    | 109 ms   |         |
| `/*import 'foo.js' as Foo\nwidth: 100;` | 5.9 ms\* | 41 ms\*   | 378 ms\*  | 6.5 ms\* | 34 ms\*  | 360 ms  |

(\* at 16k, 64k, 256k; Prism 4.8 s at 1M. Best of three, one process, this machine under load
from other jobs.)

Also linear in both: unclosed groups after `:` (`v: (`, `: (((((`, `:(((((x\n`), unclosed
functions (`function f(`, `function f() {`, `function f(){/*`), strings with every later quote
escaped (`x: "\\`), `"/*`, `/*"`, `x: '/*`.

## Speed

check-language (319 files, 1.93M characters): warm ours 531 ms, Prism 474 ms (ratio 1.12); cold
ours 1410 ms, Prism 731 ms.

## For a reviewer

- No RosettaCode task has QML. The corpus is 148 GitHub files, Prism's 7 fixtures and 164 local
  files (Qt Declarative, Qt Quick Controls, Qt Quick 3D, Kirigami, qqc2-desktop-style,
  Qt5Compat, Quickshell, Dragon, Hyprland and personal Quickshell configs from /nix/store).
- The four-level nesting limit is easy to get wrong by one; `function f((((())))) {}` and
  `v: ((((a))))` pieces pin both sides of it.
