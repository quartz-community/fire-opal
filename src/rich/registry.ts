// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import type { Refiner } from "./engine";
import { javascript, typescript } from "./js";
import { lua } from "./lua";
import { php } from "./php";
import { python } from "./python";
import { ruby } from "./ruby";

export const REFINERS: Record<string, Refiner> = {
  javascript,
  jsx: javascript,
  typescript,
  tsx: typescript,
  lua,
  php,
  python,
  ruby,
};
