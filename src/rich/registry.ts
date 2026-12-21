// The languages with rich tokens, by Prism id (`components.json`; a fence's aliases map to it):
// one line per language, its refiner in a module of its own (README.md here).
import { vala } from "./vala";
import { solidity } from "./solidity";
import { gradle, groovy } from "./groovy";
import { d } from "./d";
import { apex } from "./apex";
import { bash, shellSession } from "./bash";
import { arduino, c, cpp, glsl, hlsl, objectivec } from "./c";
import { csharp } from "./csharp";
import { dart } from "./dart";
import type { Refiner } from "./engine";
import { elixir } from "./elixir";
import { erlang } from "./erlang";
import { fortran } from "./fortran";
import { fsharp } from "./fsharp";
import { gdscript } from "./gdscript";
import { go } from "./go";
import { hcl } from "./hcl";
import { elm, haskell, purescript } from "./haskell";
import { java } from "./java";
import { javascript, typescript } from "./js";
import { julia } from "./julia";
import { kotlin } from "./kotlin";
import { lua } from "./lua";
import { clojure, lisp, racket, scheme } from "./lisp";
import { matlab } from "./matlab";
import { nim } from "./nim";
import { nix } from "./nix";
import { odin } from "./odin";
import { ocaml } from "./ml";
import { perl } from "./perl";
import { pascal } from "./pascal";
import { php } from "./php";
import { powershell } from "./powershell";
import { python } from "./python";
import { r } from "./r";
import { crystal, ruby } from "./ruby";
import { rust } from "./rust";
import { scala } from "./scala";
import { sql } from "./sql";
import { swift } from "./swift";
import { v } from "./v";
import { zig } from "./zig";
import { tcl } from "./tcl";

export const REFINERS: Record<string, Refiner> = {
  arduino,
  bash,
  "shell-session": shellSession,
  c,
  cpp,
  csharp,
  dart,
  fsharp,
  glsl,
  go,
  hcl,
  hlsl,
  java,
  javascript,
  jsx: javascript,
  kotlin,
  typescript,
  tsx: typescript,
  julia,
  lua,
  nix,
  objectivec,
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
  apex,
  crystal,
  d,
  gradle,
  groovy,
  solidity,
  vala,
  zig,
  odin,
  v,
  elm,
  haskell,
  purescript,
  lisp,
  clojure,
  scheme,
  racket,
  gdscript,
  perl,
  matlab,
  tcl,
  elixir,
  erlang,
  nim,
  pascal,
  fortran,
};
