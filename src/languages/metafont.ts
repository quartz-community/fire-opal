// METAFONT as Obsidian has it: prism-metafont.js (no other component changes it, no hook).
// Token types in Obsidian's order.
//
// Most operator, punctuation and constant patterns have the form `(^|[^S])core(?![S])` where the
// core consists of characters of S only: the token is then a whole run of S characters (it starts
// where the run starts, and the lookahead makes it end where the run ends), and it matches when
// that run is one of the core's alternatives.
import { isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `%.*` (greedy): the comment's `%` by lookup, its end at the next line terminator. */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "%", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/** `"[^\r\n"]*"` (greedy): a quote, the next quote, and no `\r` or `\n` between them. */
const string: Matcher = (text, from) => {
  let s = nextOccurrence(text, '"', from);
  while (s >= 0) {
    const q = nextOccurrence(text, '"', s + 1);
    if (q < 0) return null;
    const lf = nextOccurrence(text, "\n", s + 1);
    if (lf < 0 || lf > q) {
      const cr = nextOccurrence(text, "\r", s + 1);
      if (cr < 0 || cr > q) return { index: s, length: q + 1 - s };
    }
    // a line break before `q`: no string from `s`, and `q` is the next quote to try
    s = q;
  }
  return null;
};

/** The end of the `\d*` at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\d*\.?\d+`: digits, then a `.` only with a digit after it (`1.` backs off to `1`), or a `.`
 * followed by a digit.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isDigit(c)) {
      const e = digitsEnd(text, i + 1);
      const end =
        e + 1 < n && text.charCodeAt(e) === 0x2e && isDigit(text.charCodeAt(e + 1))
          ? digitsEnd(text, e + 2)
          : e;
      return { index: i, length: end - i };
    }
    if (c === 0x2e && i + 1 < n && isDigit(text.charCodeAt(i + 1))) {
      return { index: i, length: digitsEnd(text, i + 2) - i };
    }
  }
  return null;
};

/** A set of ASCII characters as a lookup. */
function charSet(chars: string): (c: number) => boolean {
  const table = new Uint8Array(128);
  for (const ch of chars) table[ch.charCodeAt(0)] = 1;
  return (c) => c < 128 && table[c] === 1;
}

/**
 * `(^|[^S])(?:a|b|…)(?![S])` where every alternative consists of characters in S: a maximal run
 * of S characters that is one of `cores`. The lookbehind character has to be at `from` or later
 * (or the run starts the text), so a run that starts at `from` (after the text's start) can't be
 * one.
 */
function run(chars: string, cores: readonly string[]): Matcher {
  const inSet = charSet(chars);
  const accepted = new Set(cores);
  let longest = 0;
  for (const c of cores) longest = Math.max(longest, c.length);
  return (text, from) => {
    const n = text.length;
    let i = from;
    if (from > 0) while (i < n && inSet(text.charCodeAt(i))) i++;
    for (; i < n; i++) {
      if (!inSet(text.charCodeAt(i))) continue;
      let e = i + 1;
      while (e < n && inSet(text.charCodeAt(e))) e++;
      if (e - i <= longest && accepted.has(text.slice(i, e))) return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

const VARIABLE_SIGNS = ["@#", "#@", "#", "@"];
const variableSign = charSet("@#&$");
const VARIABLE_WORDS = [
  "aspect_ratio",
  "currentpen",
  "currentpicture",
  "currenttransform",
  "d",
  "extra_beginchar",
  "extra_endchar",
  "extra_setup",
  "h",
  "localfont",
  "mag",
  "mode",
  "screen_cols",
  "screen_rows",
  "w",
  "whatever",
  "x",
  "y",
  "z",
];
const variableWords = new Map<number, string[]>();
for (const w of VARIABLE_WORDS) {
  const c = w.charCodeAt(0);
  const list = variableWords.get(c);
  if (list) list.push(w);
  else variableWords.set(c, [w]);
}

/** The end of the run of `@#&$` at `i`, if it is one of `@# #@ # @`; else -1. */
function signsEnd(text: string, i: number): number {
  let e = i;
  while (e < text.length && variableSign(text.charCodeAt(e))) e++;
  if (e === i || e - i > 2) return -1;
  return VARIABLE_SIGNS.includes(text.slice(i, e)) ? e : -1;
}

/**
 * `(^|[^@#&$])(?:@#|#@|#|@)(?![@#&$])|\b(?:aspect_ratio|…|z)\b`: at each start, the first
 * alternative (its sign after the start, or at the text's start) before a name at the start.
 */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    if (p === 0) {
      const e = signsEnd(text, 0);
      if (e >= 0) return { index: 0, length: e };
    }
    const c = text.charCodeAt(p);
    // a sign at `p` can't be the lookbehind character, nor start a name
    if (variableSign(c)) continue;
    const e = signsEnd(text, p + 1);
    if (e >= 0) return { index: p + 1, length: e - p - 1 };
    if (!isWord(c)) continue;
    const names = variableWords.get(c);
    if (names && isBoundary(text, p)) {
      for (const w of names) {
        if (text.startsWith(w, p) && isBoundary(text, p + w.length))
          return { index: p, length: w.length };
      }
    }
    // inside a word no position is a boundary, and only its last character can be followed by
    // a sign: on to that one
    let last = p;
    while (last + 1 < n && isWord(text.charCodeAt(last + 1))) last++;
    if (last > p) p = last - 1;
  }
  return null;
};

const MACROS = [
  "abs",
  "beginchar",
  "bot",
  "byte",
  "capsule_def",
  "ceiling",
  "change_width",
  "clear_pen_memory",
  "clearit",
  "clearpen",
  "clearxy",
  "counterclockwise",
  "cullit",
  "cutdraw",
  "cutoff",
  "decr",
  "define_blacker_pixels",
  "define_corrected_pixels",
  "define_good_x_pixels",
  "define_good_y_pixels",
  "define_horizontal_corrected_pixels",
  "define_pixels",
  "define_whole_blacker_pixels",
  "define_whole_pixels",
  "define_whole_vertical_blacker_pixels",
  "define_whole_vertical_pixels",
  "dir",
  "direction",
  "directionpoint",
  "div",
  "dotprod",
  "downto",
  "draw",
  "drawdot",
  "endchar",
  "erase",
  "fill",
  "filldraw",
  "fix_units",
  "flex",
  "font_coding_scheme",
  "font_extra_space",
  "font_identifier",
  "font_normal_shrink",
  "font_normal_space",
  "font_normal_stretch",
  "font_quad",
  "font_size",
  "font_slant",
  "font_x_height",
  "gfcorners",
  "gobble",
  "gobbled",
  // good\.(?:bot|lft|rt|top|x|y)
  ...["bot", "lft", "rt", "top", "x", "y"].map((s) => `good.${s}`),
  "grayfont",
  "hide",
  "hround",
  "imagerules",
  "incr",
  "interact",
  "interpath",
  "intersectionpoint",
  "inverse",
  "italcorr",
  "killtext",
  "labelfont",
  "labels",
  "lft",
  "loggingall",
  "lowres_fix",
  "makegrid",
  // makelabel(?:\.(?:bot|lft|rt|top)(?:\.nodot)?)?: the longest first, as the regex tries them
  ...["bot", "lft", "rt", "top"].flatMap((s) => [`makelabel.${s}.nodot`, `makelabel.${s}`]),
  "makelabel",
  "max",
  "min",
  "mod",
  "mode_def",
  "mode_setup",
  "nodisplays",
  "notransforms",
  "numtok",
  "openit",
  "penlabels",
  "penpos",
  "pickup",
  "proofoffset",
  "proofrule",
  "proofrulethickness",
  "range",
  "reflectedabout",
  "rotatedabout",
  "rotatedaround",
  "round",
  "rt",
  "savepen",
  "screenchars",
  "screenrule",
  "screenstrokes",
  "shipit",
  "showit",
  "slantfont",
  "softjoin",
  "solve",
  "stop",
  "superellipse",
  "tensepath",
  "thru",
  "titlefont",
  "top",
  "tracingall",
  "tracingnone",
  "undraw",
  "undrawdot",
  "unfill",
  "unfilldraw",
  "upto",
  "vround",
];

export const metafont: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  punctuation: [
    { match: oneOf(",;()") },
    { match: run("{}", ["{", "}"]) },
    { match: run("[", ["["]) },
    { match: run("]", ["]"]) },
  ],
  constant: [
    { match: run("!?", ["???"]) },
    { match: run("/*\\", ["\\", "\\\\"]) },
    {
      match: words([
        "_",
        "blankpicture",
        "bp",
        "cc",
        "cm",
        "dd",
        "ditto",
        "down",
        "eps",
        "epsilon",
        "fullcircle",
        "halfcircle",
        "identity",
        "in",
        "infinity",
        "left",
        "mm",
        "nullpen",
        "nullpicture",
        "origin",
        "pc",
        "penrazor",
        "penspeck",
        "pensquare",
        "penstroke",
        "proof",
        "pt",
        "quartercircle",
        "relax",
        "right",
        "smoke",
        "unitpixel",
        "unitsquare",
        "up",
      ]),
    },
  ],
  quantity: {
    match: words([
      "autorounding",
      "blacker",
      "boundarychar",
      "charcode",
      "chardp",
      "chardx",
      "chardy",
      "charext",
      "charht",
      "charic",
      "charwd",
      "currentwindow",
      "day",
      "designsize",
      "displaying",
      "fillin",
      "fontmaking",
      "granularity",
      "hppp",
      "join_radius",
      "month",
      "o_correction",
      "pausing",
      "pen_bot",
      "pen_lft",
      "pen_rt",
      "pen_top",
      "pixels_per_inch",
      "proofing",
      "showstopping",
      "smoothing",
      "time",
      "tolerance",
      "tracingcapsules",
      "tracingchoices",
      "tracingcommands",
      "tracingedges",
      "tracingequations",
      "tracingmacros",
      "tracingonline",
      "tracingoutput",
      "tracingpens",
      "tracingrestores",
      "tracingspecs",
      "tracingstats",
      "tracingtitles",
      "turningcheck",
      "vppp",
      "warningcheck",
      "xoffset",
      "year",
      "yoffset",
    ]),
    alias: "keyword",
  },
  command: {
    match: words([
      "addto",
      "batchmode",
      "charlist",
      "cull",
      "display",
      "errhelp",
      "errmessage",
      "errorstopmode",
      "everyjob",
      "extensible",
      "fontdimen",
      "headerbyte",
      "inner",
      "interim",
      "let",
      "ligtable",
      "message",
      "newinternal",
      "nonstopmode",
      "numspecial",
      "openwindow",
      "outer",
      "randomseed",
      "save",
      "scrollmode",
      "shipout",
      "show",
      "showdependencies",
      "showstats",
      "showtoken",
      "showvariable",
      "special",
    ]),
    alias: "builtin",
  },
  operator: [
    {
      match: run(">=<:|", [
        "<",
        "<=",
        "=",
        "=:",
        "|=:",
        "|=:>",
        "=:|>",
        "=:|",
        "|=:|",
        "|=:|>",
        "|=:|>>",
        ">",
        ">=",
        ":",
        ":=",
        "<>",
        "::",
        "||:",
      ]),
    },
    { match: run("+-", ["+", "++", "-", "--", "---", "+-+"]) },
    { match: run("/*\\", ["*", "**", "/"]) },
    { match: run(".", ["..", "..."]) },
    { match: run("@#&$", ["&"]) },
    { match: words(["and", "not", "or"]) },
  ],
  macro: { match: words(MACROS), alias: "function" },
  builtin: {
    match: words([
      "ASCII",
      "angle",
      "char",
      "cosd",
      "decimal",
      "directiontime",
      "floor",
      "hex",
      "intersectiontimes",
      "jobname",
      "known",
      "length",
      "makepath",
      "makepen",
      "mexp",
      "mlog",
      "normaldeviate",
      "oct",
      "odd",
      "pencircle",
      "penoffset",
      "point",
      "postcontrol",
      "precontrol",
      "reverse",
      "rotated",
      "sind",
      "sqrt",
      "str",
      "subpath",
      "substring",
      "totalweight",
      "turningnumber",
      "uniformdeviate",
      "unknown",
      "xpart",
      "xxpart",
      "xypart",
      "ypart",
      "yxpart",
      "yypart",
    ]),
  },
  keyword: {
    match: words([
      "also",
      "at",
      "atleast",
      "begingroup",
      "charexists",
      "contour",
      "controls",
      "curl",
      "cycle",
      "def",
      "delimiters",
      "doublepath",
      "dropping",
      "dump",
      "else",
      "elseif",
      "end",
      "enddef",
      "endfor",
      "endgroup",
      "endinput",
      "exitif",
      "exitunless",
      "expandafter",
      "fi",
      "for",
      "forever",
      "forsuffixes",
      "from",
      "if",
      "input",
      "inwindow",
      "keeping",
      "kern",
      "of",
      "primarydef",
      "quote",
      "readstring",
      "scaled",
      "scantokens",
      "secondarydef",
      "shifted",
      "skipto",
      "slanted",
      "step",
      "tension",
      "tertiarydef",
      "to",
      "transformed",
      "until",
      "vardef",
      "withpen",
      "withweight",
      "xscaled",
      "yscaled",
      "zscaled",
    ]),
  },
  type: {
    match: words([
      "boolean",
      "expr",
      "numeric",
      "pair",
      "path",
      "pen",
      "picture",
      "primary",
      "secondary",
      "string",
      "suffix",
      "tertiary",
      "text",
      "transform",
    ]),
    alias: "property",
  },
  variable: { match: variable },
};

export const definition: LanguageDefinition = { prism: "metafont", grammar: metafont };
