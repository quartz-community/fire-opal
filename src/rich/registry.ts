// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import type { Refiner } from "./engine";
import { go } from "./go";
import { javascript, typescript } from "./js";
import { python } from "./python";
import { rust } from "./rust";

export const REFINERS: Record<string, Refiner> = {
  go,
  javascript,
  jsx: javascript,
  typescript,
  tsx: typescript,
  python,
  rust,
};
