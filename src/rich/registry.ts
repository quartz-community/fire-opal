// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import { bash, shellSession } from "./bash";
import { c, cpp } from "./c";
import { csharp } from "./csharp";
import { dart } from "./dart";
import type { Refiner } from "./engine";
import { fsharp } from "./fsharp";
import { go } from "./go";
import { hcl } from "./hcl";
import { java } from "./java";
import { javascript, typescript } from "./js";
import { julia } from "./julia";
import { kotlin } from "./kotlin";
import { lua } from "./lua";
import { nix } from "./nix";
import { ocaml } from "./ml";
import { php } from "./php";
import { powershell } from "./powershell";
import { python } from "./python";
import { r } from "./r";
import { ruby } from "./ruby";
import { rust } from "./rust";
import { scala } from "./scala";
import { sql } from "./sql";
import { swift } from "./swift";

export const REFINERS: Record<string, Refiner> = {
  bash,
  "shell-session": shellSession,
  c,
  cpp,
  csharp,
  dart,
  fsharp,
  go,
  hcl,
  java,
  javascript,
  jsx: javascript,
  kotlin,
  typescript,
  tsx: typescript,
  julia,
  lua,
  nix,
  ocaml,
  php,
  powershell,
  python,
  r,
  ruby,
  rust,
  scala,
  sql,
  swift,
};
