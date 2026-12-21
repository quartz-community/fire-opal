// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import { bash, shellSession } from "./bash";
import { c, cpp } from "./c";
import { csharp } from "./csharp";
import { dart } from "./dart";
import type { Refiner } from "./engine";
import { go } from "./go";
import { java } from "./java";
import { javascript, typescript } from "./js";
import { kotlin } from "./kotlin";
import { lua } from "./lua";
import { php } from "./php";
import { powershell } from "./powershell";
import { python } from "./python";
import { ruby } from "./ruby";
import { rust } from "./rust";
import { scala } from "./scala";
import { swift } from "./swift";

export const REFINERS: Record<string, Refiner> = {
  bash,
  "shell-session": shellSession,
  c,
  cpp,
  csharp,
  dart,
  go,
  java,
  javascript,
  jsx: javascript,
  kotlin,
  typescript,
  tsx: typescript,
  lua,
  php,
  powershell,
  python,
  ruby,
  rust,
  scala,
  swift,
};
