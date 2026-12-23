// Code as ANSI escape codes, for terminals: `@shikijs/cli`'s `codeToANSI`, synchronous. Each token
// is wrapped as that package wraps it (with `ansis`): its colour (the theme's foreground for plain
// text), alpha applied against black for a dark theme and white for another, then bold, italic,
// underline and strikethrough, each around the last. The colour conversions are `ansis`'s, so the
// output is the same bytes at every colour level.
import { type Context, defaultContext, tokenizerOf } from "./context";
import { checkOptions, themeStyles, type ThemeInput } from "./style";
import { tokensIn } from "./tokens";

/** `0` plain text, `1` 16 colours, `2` 256 colours, `3` truecolor (24-bit). */
export type ANSIColorLevel = 0 | 1 | 2 | 3;

export interface CodeToANSIOptions {
  /**
   * The colour level of the escape codes. Default `3` (truecolor): the output doesn't depend on
   * the terminal running the code, which may not be the one that shows it.
   */
  colorLevel?: ANSIColorLevel;
}

/**
 * `code` highlighted for a terminal, as `@shikijs/cli`'s `codeToANSI`: escape codes and the text,
 * each line ending in `\n`. Synchronous: the language must be loaded (`loadLanguages`), and the
 * theme is given as its JSON. Throws as `codeToTokensBase`.
 */
export function codeToANSI(
  code: string,
  lang: string,
  theme: ThemeInput,
  options: CodeToANSIOptions = {},
): string {
  return codeToANSIIn(defaultContext, code, lang, theme, options);
}

export function codeToANSIIn(
  ctx: Context,
  code: string,
  lang: string,
  theme: ThemeInput | string,
  options: CodeToANSIOptions = {},
): string {
  checkOptions(options, ["colorLevel"], "codeToANSI");
  const level = options.colorLevel ?? 3;
  if (level !== 0 && level !== 1 && level !== 2 && level !== 3)
    throw new Error(
      `fire-opal: codeToANSI's colorLevel is 0, 1, 2 or 3, not ${JSON.stringify(level)}`,
    );
  if (!theme) throw new Error("fire-opal: codeToANSI needs a theme");
  const t = themeStyles({ theme }, "codeToANSI", ctx.byName).themes[0]!;
  const lines = tokensIn(code, tokenizerOf(lang, ctx), t);
  if (level === 0) {
    let out = "";
    for (const line of lines) {
      for (const token of line) out += token.content;
      out += "\n";
    }
    return out;
  }
  const colors = new Map<string, string>();
  let out = "";
  for (const line of lines) {
    for (const token of line) {
      let text = token.content;
      if (text === "") continue;
      const color = token.color || t.foreground;
      if (color) {
        let open = colors.get(color);
        if (open === undefined) colors.set(color, (open = colorOpen(color, t.type, level)));
        text = wrap(text, open, "\x1b[39m");
      }
      const f = token.fontStyle;
      if (f) {
        if (f & 2) text = wrap(text, "\x1b[1m", "\x1b[22m");
        if (f & 1) text = wrap(text, "\x1b[3m", "\x1b[23m");
        if (f & 4) text = wrap(text, "\x1b[4m", "\x1b[24m");
        if (f & 8) text = wrap(text, "\x1b[9m", "\x1b[29m");
      }
      out += text;
    }
    out += "\n";
  }
  return out;
}

/**
 * `text` between `open` and `close`, as `ansis` wraps it: its own closing code inside the text
 * reopens it, and a line break inside closes it before and opens it after.
 */
function wrap(text: string, open: string, close: string): string {
  if (text.includes("\x1b")) text = text.split(close).join(open);
  if (text.includes("\n")) text = text.replace(/(\r?\n)/g, close + "$1" + open);
  return open + text + close;
}

// --- colours, as @shikijs/cli and ansis compute them ---

/** The escape code that starts `color` at `level` (1 to 3). */
function colorOpen(color: string, type: string, level: number): string {
  const [r, g, b] = hexToRgb(applyAlpha(color, type));
  if (level === 3) return `\x1b[38;2;${r};${g};${b}m`;
  const index = rgbTo256(r, g, b);
  return level === 2 ? `\x1b[38;5;${index}m` : `\x1b[${ansi256To16(index)}m`;
}

/** @shikijs/cli's `normalizeHex`: `rrggbbaa`, lower case, without `#`. */
function normalizeHex(hex: string): string {
  hex = hex.replace("#", "");
  if (hex.length === 3) hex = hex[0]! + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  if (hex.length === 4)
    hex = hex[0]! + hex[0] + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
  if (hex.length === 6) hex = `${hex}ff`;
  return hex.toLowerCase();
}

/**
 * @shikijs/cli's `hexApplyAlpha`: the colour over black (a dark theme) or white (any other type),
 * as `rrggbb` (a fractional channel is written as JavaScript writes it in base 16, as there).
 */
function applyAlpha(color: string, type: string): string {
  const hex = normalizeHex(color);
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  const a = Number.parseInt(hex.slice(6, 8), 16) / 255;
  const channels =
    type === "dark"
      ? [r * a, g * a, b * a]
      : [r * a + 255 * (1 - a), g * a + 255 * (1 - a), b * a + 255 * (1 - a)];
  return channels
    .map((x) => {
      const h = x.toString(16);
      return h.length === 1 ? `0${h}` : h;
    })
    .join("");
}

/** ansis' `hex`: the first run of 3 to 6 hex digits, as RGB (black unless it's 3 or 6 long). */
function hexToRgb(hex: string): [number, number, number] {
  const m = /([a-f\d]{3,6})/i.exec(hex)?.[0];
  const digits =
    m?.length === 6 ? m : m?.length === 3 ? m[0]! + m[0] + m[1] + m[1] + m[2] + m[2] : "0";
  const n = Number("0x" + digits) | 0;
  return [n >> 16, (n >> 8) & 255, n & 255];
}

/** ansis' RGB to the 256-colour palette: the 6×6×6 cube, or the grey ramp for a grey. */
function rgbTo256(r: number, g: number, b: number): number {
  if (r !== g || g !== b)
    return 16 + 36 * Math.round(r / 51) + 6 * Math.round(g / 51) + Math.round(b / 51);
  if (r < 8) return 16;
  if (r > 248) return 231;
  return Math.round((24 * (r - 8)) / 247) + 232;
}

/** ansis' 256-colour palette to the 16 colours' foreground codes (30 to 37, 90 to 97). */
function ansi256To16(code: number): number {
  if (code < 8) return 30 + code;
  if (code < 16) return 82 + code;
  if (code > 231) return code > 243 ? 37 : 30;
  code -= 16;
  const rem = code % 36;
  const r = (code / 36) | 0;
  const g = (rem / 6) | 0;
  const b = rem % 6;
  return (
    30 +
    (Number(r > 2) | (Number(g > 2) << 1) | (Number(b > 2) << 2)) +
    (Math.max(r, g, b) > 4 ? 60 : 0)
  );
}
