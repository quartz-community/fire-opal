# latex

`src/languages/latex.ts`: prism-latex.js as Obsidian loads it. No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts latex 3`) is prismjs
1.30.0's file. Prism also knows it as `tex` and `context` (the registry has both; the suite
compares tokens under each). It requires no other language; its one inside grammar
(`equation-command`, shared by both `equation` patterns, as in Prism) is its own. No shared file
changed apart from `registry.ts` (generated).

No pattern is greedy, so there are no rematches: every matcher runs on the text between the
tokens found so far, from its start, and lookbehinds and lookaheads stop at that fragment's
edges (a `\begin{verbatim}` whose `\end{verbatim}` lies past a comment is no `cdata`).

## Prism quirks reproduced

- `comment` `%.*`: any `%`, even `\%` (the escaped percent starts a comment and the backslash
  is left as plain text: `function` comes later). `.` stops at CR, LF, U+2028 and U+2029 (`nextLineEnd`).
- `cdata` and `equation[1]` (`(\\begin\{((?:names)\*?)\})[\s\S]*?(?=\\end\{\2\})`, lookbehind):
  the token is the body only, possibly empty (`\begin{math}\end{math}` gives an empty `equation`
  token, as in Prism). The closer must name the same environment with the same star:
  `\begin{verbatim*}` … `\end{verbatim}` is not closed, and giving the `*` back can't help (a
  `*` is then where the `}` must be). Names are case-sensitive (`Verbatim` is not one). The
  first matching `\end{…}` closes, so `\begin{verbatim}a\end{verbatim*}b\end{verbatim}` holds
  `a\end{verbatim*}b`. The closer is looked up (`nextOccurrence`, one table per closer name).
- `equation[0]`, four alternatives tried at each start in order:
  - `$$…$$` and `$…$`: the body `(?:\\[\s\S]|[^\\$])+` has no choices (a backslash always takes
    the next character, line breaks included; nothing else takes a `$`), so the first unescaped
    `$` is the only possible close, and a backslash as the last character fails it. At a `$$`
    whose body ends at a single `$` (`$$a$`), neither alternative matches at the first `$`: the
    second needs a non-empty body and its body can't start with `$`; the match is `$a$` from the
    second `$`. Empty bodies don't match (`$$` alone is no equation; `$$$$` neither).
  - `\(…\)` and `\[…\]`: the first `\)` (`\]`) at or after the opener's end, across lines; the
    other bracket kind doesn't close (`\[a\)b\]` is one equation).
  - Inside: `equation-command` (alias `regex`), the same pattern as `function`.
- `keyword`, `url`, `headline` (lookbehind; the token is the argument only): the command name is
  case-sensitive and needs `{` (or `[`, for `keyword` and `headline`) right after it, so
  `\citex{k}` and `\Section{x}` give no argument token (only `function` and punctuation). The option `\[[^\]]+\]` spans lines
  and may hold `{` and `}` (`\cite[a}b]{c]d}` gives the keyword `c]d`); `[]` and `{}` (empty)
  fail the whole match, as does an option not followed by `{`. The argument is everything up to
  the first `}` (lines and backslashes included). `headline` takes an optional `*` before the
  option.
- `function` `\\(?:[^a-z()[\]]|[a-z*]+)` with `i` and no `u`: a backslash and any one character
  but an ASCII letter, `(`, `)`, `[`, `]` (so `\\`, `\*`, `\%`, `\$`, `\ `, a backslash and a
  line break, `\é` are two characters), or a letter followed by letters and `*` (`\a*b`). Only
  ASCII letters fold: `ſ` (U+017F) and the Kelvin sign (U+212A) are not letters here, so `\ſ`
  is a two-character `function`.

## Planted bugs

Each bug was planted alone in a copy of `latex.ts`, the suite (`test/parity/latex.test.ts`) run,
and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                                   | Caught by                                                      |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `$$a$`: matched as `$$a$` at the first `$` (backtracking into the `$…$` alternative)  | `equation[0]`, random tokens (all kinds), other names          |
| `\begin{…}` searched from `from - 3` (lookbehind starting before `from`)              | `cdata[0]`, `equation[1]` (matcher comparison only, see below) |
| `$…$` body: a backslash before a line terminator fails the body (escape rule)         | `equation[0]`, random tokens (all kinds), other names          |
| `ſ` and U+212A taken as letters by `function` (case folding with `i` but no `u`)      | `function[0]`, `equation-command[0]`, random tokens            |
| `%` comment ends only at LF (line terminators)                                        | `comment[0]`, random tokens (all kinds), other names           |
| `keyword`/`headline`: empty argument `{}` accepted (`[^}]+` needs one character)      | `keyword[0]`, `headline[0]`, random tokens (all kinds)         |
| memoized `$` body step: a backslash takes one character, not two (the long path only) | `equation[0]`, random tokens, real files                       |
| memoized `$` body: a `$` at the fragment's end counted as inside it                   | long random input, other names                                 |

The first version of the escape-rule bug (a backslash before LF advancing one character
instead of two) survived: it is equivalent, since the line break it then reads is an ordinary
body character and the scan lands on the same position. It was replaced by the one above.

The lookbehind-edge bug only shows in the matcher comparison: no pattern is greedy, so the
engine always calls matchers from the start of a fragment, where `from - 3` is outside it
anyway. It is still Prism's regex's behaviour with `lastIndex`, so the matchers keep it.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) reports nothing: 0 of 536 inputs
above 8x. Probed by hand (repeated units mixing openers of different kinds, closed and unclosed,
and units where a match keeps cutting new fragments), with Prism's times at 4k / 16k / 64k
characters against ours (built package, best of three; the machine was busy, so single numbers
are noisy). All give Prism's tokens (compared at 1, 2, 3, 7 and 300 repetitions). Where Prism
is quadratic and ours linear, the unit is in `test/parity/latex.test.ts` (`growth`):

| Unit                              | Prism 4k / 16k / 64k (ms) | Ours 4k / 16k / 64k (ms) |
| --------------------------------- | ------------------------- | ------------------------ |
| `\begin{verbatim}`                | 1.6 / 16.6 / 249.5        | 0.9 / 1.3 / 2.5          |
| `\begin{equation}`                | 1.1 / 16.3 / 265.2        | 0.2 / 0.6 / 2.4          |
| `\(`                              | 0.9 / 14.8 / 233.3        | 0.6 / 1.1 / 3.9          |
| `\[`                              | 1.1 / 18.0 / 237.8        | 0.4 / 1.4 / 6.9          |
| `\$`                              | 4.7 / 72.3 / 1188.5       | 1.5 / 3.6 / 15.8         |
| `\$\(\)`                          | 2.5 / 27.2 / 418.3        | 2.5 / 4.8 / 13.6         |
| `\(\$`                            | 3.4 / 55.5 / 839.2        | 0.6 / 2.4 / 10.5         |
| `\cite{`                          | 3.0 / 47.8 / 781.5        | 0.1 / 0.6 / 2.2          |
| `\cite[x`                         | 1.5 / 19.5 / 314.9        | 0.1 / 0.6 / 2.2          |
| `\url{`                           | 4.5 / 70.9 / 1078.5       | 0.2 / 0.8 / 2.8          |
| `\section[`                       | 1.0 / 14.5 / 241.6        | 0.2 / 0.7 / 1.7          |
| `\begin{verbatim*}\end{verbatim}` | 0.6 / 8.3 / 125.0         | 0.2 / 0.6 / 2.2          |

Also quadratic in Prism and linear here (not in the test, same causes): `$\(`, `\[$`,
`\$\[\]`, `\$x\(`, `\$\cite{a}`, `\$\url{a}`, `\$\begin{equation}x\end{equation}`,
`\begin{verbatim}$`, `$\begin{verbatim}`, `\(\begin{align}`, `\begin{math}\(`,
`\begin{verbatim}\(\)`, `\section{\begin{verbatim}`, `\begin{lstlisting}\begin{verbatim}`,
`\begin{equation*}\end{equation}` (Prism 64k: 140–840 ms; ours 2–11 ms). Linear in both:
`$\$`, `$$`, `$$a$`, `$a`, `\$$$`, `$$\$`, `\\$`, `$\\`, `%\begin{verbatim}\n`,
`\begin{verbatim}\end{verbatim}\$`, `\cite{\(\)`, `\url{\[\]`, `\begin{align}%\n`.

The causes: every lazy body or `[^}]+` / `[^\]]+` without its closer makes Prism scan to the
end of the fragment at each opener. Ours looks the closer up (`nextOccurrence`: `\end{<name>}`,
`\)`, `\]`, `}`, `]`). The `$` body can't be looked up (escapes decide which `$` closes): an
escaped `$` restarts it at each `$` (`\$` repeated, or `$` then `\$\$\$…`), so the body scan is
memoized (`latex-dollar`, from its 65th step on) on the text the fragment is part of
(`located`), and a result past the fragment's end means the body runs out in the fragment.
Matches of `\(…\)` or comments keep cutting new fragments in front of the same unclosed body
(`\$\(\)`), so a memo per fragment would not last. The first 64 steps run on the fragment
itself: without that, `\$%\n` repeated (a two-character fragment per line) walked 64 steps of
the whole text per line before reaching a memoized position (64k: 14.4 ms against Prism's
4.4 ms; now within about 1.7x).

## Speed

From `check-language` (57 corpus files, 2.16M characters):
`{"coldMs":{"ours":114.2,"prism":60.4},"warmMs":{"ours":66.7,"prism":43.8},"warmRatio":1.52}`
(an earlier run: warm 66.7 / 41.4 ms, 1.61x).
Within 2x warm. Most of the corpus is texinfo macro files (`texinfo.tex` in five versions,
`txi-*.tex`), dense with backslashes, where every command-argument pattern visits each `\`.

## For a reviewer

- The corpus has only 57 distinct LaTeX files on this machine (no TeX Live tree is installed):
  the texinfo files (five `texinfo.tex` versions are 330–390 KB, above the ~60 KB preference),
  kramdown's LaTeX test outputs (small), nvim-treesitter and rainbow-delimiters test samples,
  luaossl/cqueues manuals, haddock.sty, nimdoc.cls and a few others.
- Empty tokens: `cdata` and `equation[1]` can match an empty body; the engine produces Prism's
  empty tokens there (compared on random input, where `\begin{math}\end{math}` is a piece).
