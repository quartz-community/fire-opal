# keepalived configuration (keepalived)

`src/languages/keepalived.ts`, from `prism-keepalived.js` (no other component changes it, no
hook; the dumped effective grammar is the file's). Token types in Obsidian's order: `comment`
(greedy), `string` (greedy, lookbehind), `ip` (alias `number`, `i`), `path` (alias `string`,
lookbehind), `variable`, `email` (alias `string`), `conditional-configuration` (alias
`variable`), `operator`, `property`, `constant`, `number` (lookbehind), `boolean`,
`punctuation`. No inside grammars.

## Word lists

`property` (308 words once its groups and classes are written out) and `constant` (30) are in
the module. Every word ends at `\b`, and no word is a prefix of another one that ends where a
`\b` holds, so the regex matches at a word start exactly when the whole run of `\w` there is one
of them: the matcher looks the run up in a set. Eight words have a character that isn't `\w`:
`flag-[123]`, `mh-fallback`, `mh-port`, `sh-fallback`, `sh-port` (their runs `flag`, `mh`, `sh`
aren't properties) and `keepalived.conf`, checked by hand. A test runs every word (as written,
in upper and lower case, one character short, with `x`, `_`, `1` or `-` added, after a word
character or `-`, inside a line) against Prism's regex.

## Prism quirks reproduced

- **`keepalived.conf`'s `.` is any character but a line terminator**: `keepalived_conf`,
  `keepalived conf` and `keepalived\tconf` are properties; `keepalived\nconf` (or `\r`,
  U+2028, U+2029) isn't.
- **`property` and `constant` are case-sensitive** (no `i` flag): `TCP` is a constant, `Tcp`
  isn't; `NAME` and `name` are both properties because both are listed.
- **`ip`**: `\b(?:IPv6 forms(?:\/\d{1,3})?|IPv4(?:\/\d{1,2})?)\b` with the `i` flag. Every piece
  but the quantifiers' counts has one way to match: `[\da-f]{1,4}` is always followed (`:`, `/`,
  `\b`) by something a hex digit fails, so it takes the whole run of hex digits or nothing (a run
  of five fails); an octet takes the whole run of digits and fails unless that run is an octet
  (`256`, `01`, `1234` fail). So the matcher tries each alternative's counts from the most down,
  in the regex's order, with the suffix and `\b` after each. Consequences reproduced:
  `1:2:3:4:5::6:7` is one address (the `g{5}:g{0,1}h` form) although `g{1,7}:` would match
  `1:2:3:4:5::` (later alternative); `fe80::` followed by a space is no match at `fe80` (the
  `\b` after `::` needs a word character) but `fe80::1` is; `x::1` matches `::1` from the colon
  (the `\b` before `:` holds after `x`, and `x` is no hex digit); `/1234` and `/12x` aren't taken as prefix lengths (the
  address ends before the `/`); `256.1.1.1` is no address, `1.2.3.4/33` is (`/\d{1,2}`), and
  `1.2.3.4/123` is `1.2.3.4` only.
- **`path`'s first alternative has the lookbehind group, the second doesn't**: after whitespace,
  `/…` loses the whitespace (`(\s)` removed); `C:\…` needs `\b` before the drive letter and keeps
  everything. `[^\/\s]+\/` needs a character between slashes: `//x` ends the path at the first
  `/`.
- **`string`**: `^` without `m` is the text's start only; a quote after a backslash starts no
  string (the lookbehind), but the quote after that one may. A backslash escapes any character
  (`\r\n` as one); an unescaped `\r` or `\n` ends the string unclosed, U+2028 and U+2029 don't.
- **`variable`**: `${` without a word character after it is no variable (`\{?` gives the `{`
  back); `$a}` takes the `}`.
- **`email`**: the domain's last parts are `(?:\.[\w-]{2,3}){1,2}`: a first part of four or more
  characters is cut at three and nothing follows it (`a@b.abcd.ef` is `a@b.abc`); `a@b.co.uk` is
  whole.
- **`conditional-configuration`**: `@^` without `[\w-]` after it is no match.
- **`number`**: `(^|[^\w.-])`: no number after a word character, `.` or `-` (`x-1`, `1.2.3`'s
  later parts), `-1` after a space; `1.` is `1`.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                                   | Caught by                                                                 |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `number` takes `1.` (`(?:\.\d+)?` not giving the `.` back)                            | `number[0]`, random input (all three kinds), real files                   |
| `string` lets its lookbehind character be before `from`                               | `string[0]`, random input (all three kinds), real files                   |
| `string` escape: `\` + `\r\n` read as `\` + `\r` (escape rule)                        | `string[0]`, random input (all three kinds)                               |
| `keepalived.conf`'s `.` refuses only `\n` (line-terminator rule)                      | `property[0]`, word-list test, random input with other whitespace         |
| `ip` hex digits without `A-F` (case folding)                                          | `ip[0]`, random input, real files, random addresses                       |
| `ip` `g{0,m}` tried with the most groups only (no backtracking to fewer)              | `ip[0]`, random input, random addresses                                   |
| `ip` octet accepts a leading zero (`01`)                                              | `ip[0]`, random input, random addresses                                   |
| `number`'s `-` lookbehind checked from `from` instead of `from + 1` (lookbehind edge) | `number[0]`                                                               |
| (first version) `ip`'s trailing-colon form tried first (alternative order)            | `ip[0]`, random input, real files                                         |
| (first version) `email` second part takes its whole run                               | `email[0]`, random input                                                  |
| (first version) `ip`'s `/\d{1,3}` possessive                                          | not caught: equivalent (a shorter run is followed by a digit, `\b` fails) |

Planted by the review, all caught (comment `.*` stopping only at `\n`, an unescaped `\r` not
ending a string, `path`'s `\s` narrowed to a space, `email`'s second part needing three
characters, `variable` not taking `}`, `@^`'s `^` not skipped, IPv4 `/\d{1,3}`, `h::g{0,6}h`,
`number` after `.`, `constant` lookup cut at five characters, a leading `:` without `\b`, the
`g{6}ipv4` alternative removed, the drive letter's `\b` removed, octet `2[0-4]\d` accepting
`25x`, `keepalived.conf`'s `.` needing exactly `\w{10}`), except one equivalent:
`stringEnd` returning `i + 1` instead of `done: -1` for a backslash that is the text's last
character. The next step starts at `i + 1 >= text.length` and returns `done: -1`, so the
string fails either way.

## Growth

`check-language`'s growth search (596 inputs) reports a few inputs just over 8x at its small
sizes (5 to 10 ms), and different ones on each run: `@1` and `"a\nb"` on a quiet machine;
`249.250.199.9@`, `$IF = eth0\n`, `lblcr1.2.3`, `\r\n10.0.0.254/24abcd:`,
`1::2:3:4:5:6ainterface`, `@flag-4NAT` and others with a load average of 30 to 40 (other
sessions' jobs). Measured larger (built package, best of five, 16k → 64k → 256k characters) each
is linear, with the same steps as Prism's:

| Repeated unit            | Ours               | Prism             |
| ------------------------ | ------------------ | ----------------- |
| `@1`                     | 1.8 → 7.6 → 49 ms  | 1.6 → 5.8 → 47 ms |
| `"a\nb"`                 | 2.1 → 9.8 → 46 ms  | 1.1 → 4.3 → 29 ms |
| `249.250.199.9@`         | 2.3 → 4.8 → 26 ms  | 0.8 → 3.0 → 16 ms |
| `$IF = eth0\n`           | 2.0 → 7.8 → 40 ms  | 1.5 → 6.3 → 30 ms |
| `lblcr1.2.3`             | 2.8 → 6.5 → 26 ms  | 1.0 → 3.8 → 15 ms |
| `\r\n10.0.0.254/24abcd:` | 3.1 → 8.2 → 43 ms  | 1.1 → 4.9 → 22 ms |
| `1::2:3:4:5:6ainterface` | 2.1 → 11.8 → 42 ms | 1.3 → 5.2 → 23 ms |

Hand probes of rematch cascades (units mixing both quotes, `#`, `!`, backslashes, line breaks,
paths, addresses; 24 units at 16k, 64k, 256k characters): ours linear on all. Prism is quadratic
on these, all in `keepalived.test.ts` ("tokenizing time grows linearly"):

| Repeated unit | Prism                                  | Ours                                 |
| ------------- | -------------------------------------- | ------------------------------------ |
| `"'#'"`       | 11 → 160 → 2,246 ms (16k → 64k → 256k) | 4.1 → 10.7 → 59 ms                   |
| `"!"'`        | 14 → 205 → 3,561 ms (16k → 64k → 256k) | 2.7 → 16 → 78 ms                     |
| `'"#"'`       | 11.8 → 175 ms (4k → 16k, review)       | linear, as `"'#'"`                   |
| `'!'"`        | 14.7 → 219 ms (4k → 16k, review)       | linear, as `"!"'`                    |
| `a`           | 27 → 387 ms (4k → 16k)                 | 0.7 → 2.2 → 17 ms (16k → 64k → 256k) |
| `a-`          | 26 → 455 ms (4k → 16k)                 | 2.3 → 10 → 36 ms (16k → 64k → 256k)  |

The last two are any long run of `[\w-]` without an `@` (also `x_`, `1-`, `-1-`): Prism's
`email` regex `[\w-]+@…`, at every start in the run, takes the rest of the run and gives it back
one character at a time looking for an `@` (that regex alone takes 664 ms on `"a-"` × 8,000 and
8.8 s on × 32,000). Ours looks for the `@` first and walks back over the run before it, so text without an `@` is
one `indexOf`; the tokens are identical. The mirrored cascades (`'"#"'`, `'!'"`) have the same cause as the first
two.

The string scan is memoized per quote kind (`keepalived-dq`, `keepalived-sq`), so a cascade's
rematches don't rescan string bodies.

The first version of `ip` was a backtracking matcher in continuation-passing style (closures per
step): exact, but 3-5x slower than Prism's regex on address-heavy input (`1:` repeated: 43 ms
against 12 ms at 256k). The deterministic version above is on par (15 ms against 13 ms).

## Speed

`check-language` (140 files), on a quiet machine:
`{"files":140,"chars":187687,"coldMs":{"ours":48.4,"prism":31.9},"warmMs":{"ours":8.5,"prism":6.6},"warmRatio":1.28}`;
with a load average of 40: `"warmMs":{"ours":25.3,"prism":14.1},"warmRatio":1.8`.

Still slower than Prism (linear, 2-4x) on some pathological inputs: a backslash before every
quote (`"\\` repeated: ours 7.8 ms, Prism 2.9 ms at 256k), `@` repeated (11 vs 4 ms), a drive
path before every quote (` C:\a"`: 63 vs 20 ms). Each is a long fragment where our per-character
loops (number, property, constant) run where Prism's regexes scan natively.

## For a reviewer

- The corpus is thin in real keepalived configuration: no RosettaCode, 51 files from GitHub (via
  `test/corpus/github.json`), Prism's fixtures, and no keepalived file on this machine. The 80
  local paths in `test/corpus/keepalived.txt` are other configuration files (NixOS `/etc`
  `.conf` files, PAM, CUPS, avahi, sensors, …, and the NixOS keepalived module and test, whose
  Nix strings hold keepalived configuration): parity holds for any input, but they test the
  keepalived-specific patterns less.
- `ip` is the delicate part; besides the suite, a test compares it with Prism's regex on 60,000
  random address-like texts (hex runs, digits, `:`, `::`, `.`, `/n`).
