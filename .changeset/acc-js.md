---
"@quartz-community/opal": minor
---

Rich tokens for JavaScript, TypeScript, JSX and TSX are more accurate (against the TypeScript compiler's classification, now also for JavaScript and JSX):

- No more wrong parameters: a call's first argument `x => …` made the call's other arguments parameters in JavaScript (`map(x => x * x, b)`: `b`), and `[Symbol.iterator]` in a class or interface was taken for an index signature. `catch (e)` is a variable, as its uses are.
- Parameters' uses in concise arrow bodies with conditionals (`(a, b) => a < b ? a : b`, also over several lines), in `function* (x)`, `function Date(x)`, computed-name methods and call and construct signatures; TSX's capitalised parameters and member names (`pageBody: Content`).
- New: shorthand properties (`{ a, b }`) get `property`, and a declared function's name used as a value (`xs.map(f)`, `export default f`) gets `function`.
