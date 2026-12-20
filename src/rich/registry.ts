// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import { c, cpp } from "./c";
import { csharp } from "./csharp";
import type { Refiner } from "./engine";
import { java } from "./java";
import { javascript, typescript } from "./js";
import { kotlin } from "./kotlin";
import { python } from "./python";

export const REFINERS: Record<string, Refiner> = {
  c,
  cpp,
  csharp,
  java,
  javascript,
  jsx: javascript,
  kotlin,
  typescript,
  tsx: typescript,
  python,
};
