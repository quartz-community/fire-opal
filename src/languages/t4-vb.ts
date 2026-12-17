// T4 text templates (VB) as Obsidian has them: prism-t4-vb.js,
// `Prism.languages['t4-templating'].createT4('vbnet')`: `<#…#>` blocks whose code is VB.NET
// (Obsidian's `Prism.languages.vbnet`, with xml-doc's `doc-comment`: the same object as ours).
import type { Grammar } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { createT4 } from "./t4-templating";
import { vbnet } from "./vbnet";

export const t4vb: Grammar = createT4(vbnet, "vbnet");

export const definition: LanguageDefinition = { prism: "t4-vb", grammar: t4vb };
