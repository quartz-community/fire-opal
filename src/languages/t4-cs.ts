// T4 text templates with C# as Obsidian has them: prism-t4-cs.js, `createT4('csharp')` from
// prism-t4-templating.js (see t4-templating.ts). Prism's `t4` is the same grammar (an alias).
import { csharp } from "./csharp";
import type { LanguageDefinition } from "./definition";
import { createT4 } from "./t4-templating";

export const t4Cs = createT4(csharp, "csharp");

export const definition: LanguageDefinition = { prism: "t4-cs", grammar: t4Cs };
