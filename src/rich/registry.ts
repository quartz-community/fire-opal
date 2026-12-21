// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import { arduino, c, cpp, glsl, hlsl, objectivec, opencl } from "./c";
import { csharp } from "./csharp";
import { dart } from "./dart";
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
import { scala } from "./scala";
import { swift } from "./swift";

export const REFINERS: Record<string, Refiner> = {
  arduino,
  c,
  cpp,
  csharp,
  dart,
  glsl,
  go,
  hlsl,
  java,
  javascript,
  jsx: javascript,
  kotlin,
  typescript,
  tsx: typescript,
  lua,
  objectivec,
  opencl,
  php,
  python,
  ruby,
  rust,
  scala,
  swift,
};
