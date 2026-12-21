// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import { apex } from "./apex";
import { c, cpp } from "./c";
import { csharp } from "./csharp";
import { d } from "./d";
import { dart } from "./dart";
import type { Refiner } from "./engine";
import { go } from "./go";
import { gradle, groovy } from "./groovy";
import { java } from "./java";
import { javascript, typescript } from "./js";
import { kotlin } from "./kotlin";
import { lua } from "./lua";
import { php } from "./php";
import { python } from "./python";
import { crystal, ruby } from "./ruby";
import { rust } from "./rust";
import { scala } from "./scala";
import { solidity } from "./solidity";
import { swift } from "./swift";
import { vala } from "./vala";

export const REFINERS: Record<string, Refiner> = {
  apex,
  c,
  cpp,
  crystal,
  csharp,
  d,
  dart,
  go,
  gradle,
  groovy,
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
  scala,
  solidity,
  swift,
  vala,
};
