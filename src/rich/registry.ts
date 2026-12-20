// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import { csharp } from "./csharp";
import type { Refiner } from "./engine";
import { java } from "./java";
import { javascript, typescript } from "./js";
import { python } from "./python";

export const REFINERS: Record<string, Refiner> = {
  csharp,
  java,
  javascript,
  jsx: javascript,
  typescript,
  tsx: typescript,
  python,
};
