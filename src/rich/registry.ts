// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import { csharp } from "./csharp";
import type { Refiner } from "./engine";
import { go } from "./go";
import { java } from "./java";
import { javascript, typescript } from "./js";
import { kotlin } from "./kotlin";
import { lua } from "./lua";
import { php } from "./php";
import { python } from "./python";
import { ruby } from "./ruby";
import { rust } from "./rust";

export const REFINERS: Record<string, Refiner> = {
  csharp,
  go,
  java,
  javascript,
  jsx: javascript,
  kotlin,
  typescript,
  tsx: typescript,
  lua,
  php,
  python,
  ruby,
  rust,
};
