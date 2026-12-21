---
"@quartz-community/opal": minor
---

Rich tokens for Bash (and the commands of shell sessions) and PowerShell. Bash: commands Prism doesn't know where a command starts (`mytool`, `./configure`, in `$(…)`, backticks, `<(…)`, after `X=1`, a prompt's `$ `) are `function`, so are function definitions Prism misses (`f() ( … )`); options it misses (`--dry-run`, `-x;`) are `parameter`. Arguments, tests, arrays, `case` patterns and here-documents stay plain, as does the rest of a block after Prism loses track of its quotes. PowerShell: types (`[System.IO.File]`, `[List[string]]`, attributes, `class Foo : Bar`) are `class-name`, members (`$a.Length`, `[Math]::PI`) `property-access`, method calls, unknown commands and function and method definitions `function`, a command's `-Parameter` names `parameter` and hashtable keys `property`.
