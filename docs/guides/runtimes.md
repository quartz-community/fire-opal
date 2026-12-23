---
title: Runtimes
---

| Runtime  | Versions                                            | Checked by CI                   |
| -------- | --------------------------------------------------- | ------------------------------- |
| Node     | 22 and later                                        | the test suite on 22, 24 and 26 |
| Bun      | current                                             | a smoke test                    |
| Deno     | 2                                                   | a smoke test                    |
| Browsers | Chrome / Edge 90, Firefox 88, Safari 16.4 and later | a smoke test in Chrome          |

The smoke test (`npm run test:runtimes`, after `npm run build`) highlights samples in several
languages with every output and must give Node's output byte for byte on each runtime.

The engine needs regex lookbehind, Unicode property escapes, the `d` flag and `Object.hasOwn`;
nothing else is runtime-specific. There is no WebAssembly and no native code.

## Deno

```ts title="main.ts" test=deno
import { codeToHtml, loadLanguages } from "npm:fire-opal@2/core";
import githubDark from "npm:@shikijs/themes@4/github-dark";

await loadLanguages(["ts"]);
console.log(codeToHtml("let a = 1", { lang: "ts", theme: githubDark }));
```

`deno run main.ts` needs no permissions: the grammars are modules of the npm package, which Deno
imports from its cache.

## Bun

```ts title="main.ts" test=bun
import { codeToHtml, loadLanguages } from "fire-opal/core";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
console.log(codeToHtml("let a = 1", { lang: "ts", theme: githubDark }));
```

## Browsers

See [[consumers/browser|The browser]].
