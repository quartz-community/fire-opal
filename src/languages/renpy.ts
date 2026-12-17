// Ren'Py as Obsidian has it: prism-renpy.js (no other component changes it, nothing inside any
// token). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineStart, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[0-9a-fA-F]` (and `[\da-f]` with the i flag) */
function isHex(c: number): boolean {
  const l = lower(c);
  return isDigit(c) || (l >= 0x61 && l <= 0x66);
}

/**
 * `(^|[^\\])#.+` (not greedy, no m flag): a `#` at the text's start, or after a character other
 * than a backslash (a line break too), with at least one character before the line's end.
 */
const comment: Matcher = (text, from) => {
  // the match starts at the character before the `#` (or at 0, `^`): `from` or later
  for (
    let q = nextOccurrence(text, "#", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "#", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === 0x5c) continue;
    const end = nextLineEnd(text, q + 1);
    if (end === q + 1) continue;
    return { index: q, length: end - q };
  }
  return null;
};

/**
 * The body of a string after its opening quote `q` at `k`: `(?:\\.|(?!Q)[^\\])*Q`. The position
 * of the closing quote, or -1. A backslash takes the next character unless it ends a line (`.`);
 * any other character but the quote is part of the body, line breaks too. The loop can't give
 * back to a quote (it stops at the first one it reaches), so the first stop decides. Where a scan
 * ends doesn't depend on where it started: memoized per quote, in steps from backslash to
 * backslash.
 */
function bodyClose(text: string, k: number, q: number): number {
  const n = text.length;
  const quote = q === 0x22 ? '"' : "'";
  // from backslash to backslash: the body ends at the next quote before the next backslash
  return memoized(memo(text, q === 0x22 ? "renpy-dq" : "renpy-sq"), k, (i) => {
    const c = nextOccurrence(text, quote, i);
    const b = nextOccurrence(text, "\\", i);
    if (b < 0 || (c >= 0 && c < b)) return { done: c };
    if (b + 1 >= n || isLineTerminator(text.charCodeAt(b + 1))) return { done: -1 };
    return b + 2;
  });
}

/**
 * `("""|''')[\s\S]+?\1|("|')(?:\\.|(?!\2)[^\\])*\2` at the quote `p`: the end, or -1. A triple
 * quote needs at least one character before its close; without a close, the one-line
 * alternative takes over (`"""a` gives `""`).
 */
function quotedEnd(text: string, p: number): number {
  const q = text.charCodeAt(p);
  if (at(text, p + 1) === q && at(text, p + 2) === q) {
    const close = nextOccurrence(text, q === 0x22 ? '"""' : "'''", p + 4);
    if (close >= 0) return close + 3;
  }
  const close = bodyClose(text, p + 1, q);
  return close < 0 ? -1 : close + 1;
}

/**
 * `^#?(?:(?:[0-9a-fA-F]){3}|[0-9a-fA-F]{6})$` (m flag) at the line start `k`: the end, or -1.
 * Without its `#`, the hex digits would start at the `#`: so it is taken if there.
 */
function hexLineEnd(text: string, k: number): number {
  let j = k;
  if (at(text, j) === 0x23) j++;
  let e = j;
  while (e < text.length && e - j < 7 && isHex(text.charCodeAt(e))) e++;
  if (e - j !== 3 && e - j !== 6) return -1;
  return e === text.length || isLineTerminator(text.charCodeAt(e)) ? e : -1;
}

/**
 * The first line start at or after `k` where a hex colour line matches, or -1. Doesn't depend on
 * where the scan started: memoized.
 */
function nextHexLine(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "renpy-hex"), k, (i) => {
    if (i > n) return { done: -1 };
    if (isLineStart(text, i) && hexLineEnd(text, i) >= 0) return { done: i };
    const e = nextLineEnd(text, i);
    return e >= n ? { done: -1 } : e + 1;
  });
}

/**
 * The first line start in `[a, b)` where a hex colour line matches, or -1: the lines between one
 * search's start and the next quote, looked at directly (a few, in ordinary code), and after 64
 * of them by the memoized scan (a long text without quotes, searched again and again).
 */
function hexLineBetween(text: string, a: number, b: number): number {
  let i = a;
  for (let lines = 0; i < b; lines++) {
    if (lines === 64) {
      const h = nextHexLine(text, i);
      return h >= 0 && h < b ? h : -1;
    }
    if (isLineStart(text, i) && hexLineEnd(text, i) >= 0) return i;
    while (i < b && !isLineTerminator(text.charCodeAt(i))) i++;
    i++;
  }
  return -1;
}

/**
 * The string pattern (greedy, m flag): the leftmost of a quoted string and a hex colour line
 * (they can't start at the same position: a quote is neither `#` nor a hex digit). From quote
 * to quote, with the lines before each quote looked at first.
 */
const string: Matcher = (text, from) => {
  const n = text.length;
  let dq = -2;
  let sq = -2;
  for (let s = from; s <= n;) {
    if (dq < s && dq !== -1) dq = nextOccurrence(text, '"', s);
    if (sq < s && sq !== -1) sq = nextOccurrence(text, "'", s);
    const p = dq < 0 ? sq : sq < 0 ? dq : Math.min(dq, sq);
    const hex = hexLineBetween(text, s, p < 0 ? n : p);
    if (hex >= 0) return { index: hex, length: hexLineEnd(text, hex) - hex };
    if (p < 0) return null;
    const end = quotedEnd(text, p);
    if (end >= 0) return { index: p, length: end - p };
    s = p + 1;
  }
  return null;
};

/** `[a-z_]` with the i flag (ASCII only without `u`) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/**
 * `\b[a-z_]\w*(?=\()` (i flag): a whole word (it can only start at a word start, and `\w*` can't
 * give back to a `(`) right before a `(`, starting with a letter or `_`.
 */
const fn: Matcher = (text, from) => {
  for (let q = text.indexOf("(", from); q >= 0; q = text.indexOf("(", q + 1)) {
    let s = q;
    while (s > 0 && isWord(text.charCodeAt(s - 1))) s--;
    if (s === q || s < from || !isNameStart(text.charCodeAt(s))) continue;
    return { index: s, length: q - s };
  }
  return null;
};

const PROPERTIES = [
  "Update",
  "UpdateVersion",
  "action",
  "activate_sound",
  "adv_nvl_transition",
  "after_load_transition",
  "align",
  "alpha",
  "alt",
  "anchor",
  "antialias",
  "area",
  "auto",
  "background",
  "bar_invert",
  "bar_resizing",
  "bar_vertical",
  "black_color",
  "bold",
  "bottom_bar",
  "bottom_gutter",
  "bottom_margin",
  "bottom_padding",
  "box_reverse",
  "box_wrap",
  "can_update",
  "caret",
  "child",
  "color",
  "crop",
  "default_afm_enable",
  "default_afm_time",
  "default_fullscreen",
  "default_text_cps",
  "developer",
  "directory_name",
  "drag_handle",
  "drag_joined",
  "drag_name",
  "drag_raise",
  "draggable",
  "dragged",
  "drop_shadow",
  "drop_shadow_color",
  "droppable",
  "dropped",
  "easein",
  "easeout",
  "edgescroll",
  "end_game_transition",
  "end_splash_transition",
  "enter_replay_transition",
  "enter_sound",
  "enter_transition",
  "enter_yesno_transition",
  "executable_name",
  "exit_replay_transition",
  "exit_sound",
  "exit_transition",
  "exit_yesno_transition",
  "fadein",
  "fadeout",
  "first_indent",
  "first_spacing",
  "fit_first",
  "focus",
  "focus_mask",
  "font",
  "foreground",
  "game_main_transition",
  "get_installed_packages",
  "google_play_key",
  "google_play_salt",
  "ground",
  "has_music",
  "has_sound",
  "has_voice",
  "height",
  "help",
  "hinting",
  "hover",
  "hover_background",
  "hover_color",
  "hover_sound",
  "hovered",
  "hyperlink_functions",
  "idle",
  "idle_color",
  "image_style",
  "include_update",
  "insensitive",
  "insensitive_background",
  "insensitive_color",
  "inside",
  "intra_transition",
  "italic",
  "justify",
  "kerning",
  "keyboard_focus",
  "language",
  "layer_clipping",
  "layers",
  "layout",
  "left_bar",
  "left_gutter",
  "left_margin",
  "left_padding",
  "length",
  "line_leading",
  "line_overlap_split",
  "line_spacing",
  "linear",
  "main_game_transition",
  "main_menu_music",
  "maximum",
  "min_width",
  "minimum",
  "minwidth",
  "modal",
  "mouse",
  "mousewheel",
  "name",
  "narrator_menu",
  "newline_indent",
  "nvl_adv_transition",
  "offset",
  "order_reverse",
  "outlines",
  "overlay_functions",
  "pos",
  "position",
  "prefix",
  "radius",
  "range",
  "rest_indent",
  "right_bar",
  "right_gutter",
  "right_margin",
  "right_padding",
  "rotate",
  "rotate_pad",
  "ruby_style",
  "sample_sound",
  "save_directory",
  "say_attribute_transition",
  "screen_height",
  "screen_width",
  "scrollbars",
  "selected_hover",
  "selected_hover_color",
  "selected_idle",
  "selected_idle_color",
  "selected_insensitive",
  "show_side_image",
  "show_two_window",
  "side_spacing",
  "side_xpos",
  "side_ypos",
  "size",
  "size_group",
  "slow_cps",
  "slow_cps_multiplier",
  "spacing",
  "strikethrough",
  "subpixel",
  "text_align",
  "text_style",
  "text_xpos",
  "text_y_fudge",
  "text_ypos",
  "thumb",
  "thumb_offset",
  "thumb_shadow",
  "thumbnail_height",
  "thumbnail_width",
  "time",
  "top_bar",
  "top_gutter",
  "top_margin",
  "top_padding",
  "translations",
  "underline",
  "unscrollable",
  "update",
  "value",
  "version",
  "version_name",
  "version_tuple",
  "vertical",
  "width",
  "window_hide_transition",
  "window_icon",
  "window_left_padding",
  "window_show_transition",
  "window_title",
  "windows_icon",
  "xadjustment",
  "xalign",
  "xanchor",
  "xanchoraround",
  "xaround",
  "xcenter",
  "xfill",
  "xinitial",
  "xmargin",
  "xmaximum",
  "xminimum",
  "xoffset",
  "xofsset",
  "xpadding",
  "xpos",
  "xsize",
  "xzoom",
  "yadjustment",
  "yalign",
  "yanchor",
  "yanchoraround",
  "yaround",
  "ycenter",
  "yfill",
  "yinitial",
  "ymargin",
  "ymaximum",
  "yminimum",
  "yoffset",
  "ypadding",
  "ypos",
  "ysize",
  "ysizexysize",
  "yzoom",
  "zoom",
  "zorder",
];

const TAGS = [
  "bar",
  "block",
  "button",
  "buttoscreenn",
  "drag",
  "draggroup",
  "fixed",
  "frame",
  "grid",
  // `[hv]box`
  "hbox",
  "vbox",
  "hotbar",
  "hotspot",
  "image",
  "imagebutton",
  "imagemap",
  "input",
  "key",
  "label",
  "menu",
  "mm_menu_frame",
  "mousearea",
  "nvl",
  "parallel",
  "screen",
  "self",
  "side",
  "tag",
  "text",
  "textbutton",
  "timer",
  "vbar",
  "viewport",
  "window",
];

/** The tag words by first character, in the regex's order. */
const TAGS_BY_FIRST: Array<string[] | undefined> = [];
for (const w of TAGS) (TAGS_BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/**
 * `\b(?:bar|…|window)\b|\$`: the leftmost of a tag word and a `$` (a `$` is no word character,
 * so they never start at the same position, and a word ends at a `$`). The words are looked for
 * only before the next `$`: a text of `$` without tag words would otherwise be scanned to its
 * end for every `$`.
 */
const tag: Matcher = (text, from) => {
  const d = nextOccurrence(text, "$", from);
  const limit = d < 0 ? text.length : d;
  for (let i = from; i < limit; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const candidates = TAGS_BY_FIRST[c];
    if (candidates && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      for (const w of candidates) {
        if (text.startsWith(w, i) && isBoundary(text, i + w.length))
          return { index: i, length: w.length };
      }
    }
    while (i + 1 < limit && isWord(text.charCodeAt(i + 1))) i++;
  }
  return d < 0 ? null : { index: d, length: 1 };
};

const KEYWORDS = [
  "None",
  "add",
  "adjustment",
  "alignaround",
  "allow",
  "angle",
  "animation",
  "around",
  "as",
  "assert",
  "behind",
  "box_layout",
  "break",
  "build",
  "cache",
  "call",
  "center",
  "changed",
  "child_size",
  "choice",
  "circles",
  "class",
  "clear",
  "clicked",
  "clipping",
  "clockwise",
  "config",
  "contains",
  "continue",
  "corner1",
  "corner2",
  "counterclockwise",
  "def",
  "default",
  "define",
  "del",
  "delay",
  "disabled",
  "disabled_text",
  "dissolve",
  "elif",
  "else",
  "event",
  "except",
  "exclude",
  "exec",
  "expression",
  "fade",
  "finally",
  "for",
  "from",
  "function",
  "global",
  "gm_root",
  "has",
  "hide",
  "id",
  "if",
  "import",
  "in",
  "init",
  "is",
  "jump",
  "knot",
  "lambda",
  "left",
  "less_rounded",
  "mm_root",
  "movie",
  "music",
  "null",
  "on",
  "onlayer",
  "pass",
  "pause",
  "persistent",
  "play",
  "print",
  "python",
  "queue",
  "raise",
  "random",
  "renpy",
  "repeat",
  "return",
  "right",
  "rounded_window",
  "scene",
  "scope",
  "set",
  "show",
  "slow",
  "slow_abortable",
  "slow_done",
  "sound",
  "stop",
  "store",
  "style",
  "style_group",
  "substitute",
  "suffix",
  "theme",
  "transform",
  "transform_anchor",
  "transpose",
  "try",
  "ui",
  "unhovered",
  "updater",
  "use",
  "voice",
  "while",
  "widget",
  "widget_hover",
  "widget_selected",
  "widget_text",
  "yield",
];

/** `(?:e[+-]?\d+)?j?` (i flag) at `k`: the end. */
function exponentAndJ(text: string, k: number): number {
  if (lower(at(text, k)) === 0x65) {
    const sign = at(text, k + 1);
    let d = sign === 0x2b || sign === 0x2d ? k + 2 : k + 1;
    if (isDigit(at(text, d))) {
      while (isDigit(at(text, d))) d++;
      k = d;
    }
  }
  return lower(at(text, k)) === 0x6a ? k + 1 : k;
}

/**
 * `(?:\b(?:0[bo])?(?:(?:\d|0x[\da-f])[\da-f]*(?:\.\d*)?)|\B\.\d+)(?:e[+-]?\d+)?j?` (i flag).
 * Everything after the first digit is optional, so the first choices stand: `\d` is tried before
 * `0x[\da-f]` (which never gets a turn: `0x1f` is `0`), and `0[bo]` is given back only when no
 * digit follows it (`0b` is then `0` and the hex digit `b`).
 */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let k: number;
    if (isDigit(c)) {
      if (s > 0 && isWord(text.charCodeAt(s - 1))) continue;
      const base = lower(at(text, s + 1));
      k =
        c === 0x30 && (base === 0x62 || base === 0x6f) && isDigit(at(text, s + 2)) ? s + 3 : s + 1;
      while (k < text.length && isHex(text.charCodeAt(k))) k++;
      if (at(text, k) === 0x2e) for (k++; isDigit(at(text, k));) k++;
    } else if (c === 0x2e && isDigit(at(text, s + 1)) && !isWord(at(text, s - 1))) {
      for (k = s + 2; isDigit(at(text, k));) k++;
    } else continue;
    return { index: s, length: exponentAndJ(text, k) - s };
  }
  return null;
};

/** `[-+%=]=?|!=|\*\*?=?|\/\/?=?|<[<=>]?|>[=>]?|[&|^~]` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2d: // -
    case 0x2b: // +
    case 0x25: // %
    case 0x3d: // =
      return n === 0x3d ? 2 : 1;
    case 0x21: // !
      return n === 0x3d ? 2 : 0;
    case 0x2a: // *
    case 0x2f: {
      // / (and *): doubled, then `=`
      const k = n === c ? s + 2 : s + 1;
      return (at(text, k) === 0x3d ? k + 1 : k) - s;
    }
    case 0x3c: // <
      return n === 0x3c || n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x3e: // >
      return n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x26: // &
    case 0x7c: // |
    case 0x5e: // ^
    case 0x7e: // ~
      return 1;
    default:
      return 0;
  }
}

const OPERATOR_WORDS = ["and", "at", "not", "or", "with"];

/** The operators, then `\b(?:and|at|not|or|with)\b`, leftmost first. */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) {
      const length = operatorLength(text, s);
      if (length) return { index: s, length };
      continue;
    }
    // a word: only its start can be a boundary
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      for (const w of OPERATOR_WORDS) {
        if (text.startsWith(w, s) && isBoundary(text, s + w.length))
          return { index: s, length: w.length };
      }
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

export const renpy: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  function: { match: fn },
  property: { match: words(PROPERTIES) },
  tag: { match: tag },
  keyword: { match: words(KEYWORDS) },
  boolean: { match: words(["False", "false", "True", "true"]) },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[];(),.:") },
};

export const definition: LanguageDefinition = { prism: "renpy", grammar: renpy };
