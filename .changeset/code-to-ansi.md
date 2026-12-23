---
"fire-opal": minor
---

`codeToANSI(code, lang, theme, { colorLevel })`, also a highlighter's (the theme by name): code highlighted for a terminal, as @shikijs/cli's `codeToANSI` but synchronous and with the theme as JSON. Its escape codes are byte for byte @shikijs/cli's for the same tokens, at every colour level (`3` truecolor by default, `2` 256 colours, `1` 16 colours, `0` plain text). New types: `CodeToANSIOptions`, `ANSIColorLevel`. No new dependency.
