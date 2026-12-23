// Code as tokens per line, in the shapes Shiki's `codeToTokensBase`, `codeToTokensWithThemes` and
// `codeToTokens` give them. Colours are Fire Opal's (lower case: Shiki's tokens spell the same
// colours in upper case), and a token covers a run of one style in every theme, where Shiki's can
// stop at a change of token type or language that doesn't show.
import {
  checkOptions,
  THEME_OPTIONS,
  type ThemeOptions,
  themeStyles,
  type ThemeStyles,
} from "./style";
import { type Context, defaultContext, type Tokenize, tokenizerOf } from "./context";
import type { Style, Theme } from "./textmate/theme";
import type { ThemeInput } from "./style";

/** A piece of a token and its TextMate scopes (Shiki's `includeExplanation: "scopeName"`). */
export interface TokenExplanation {
  content: string;
  /** Outermost (the grammar's root scope) first. */
  scopes: Array<{ scopeName: string }>;
}

/** What every token has. */
export interface TokenBase {
  content: string;
  /** Where the token starts in the code (0-based, in UTF-16 code units). */
  offset: number;
  /** With `includeExplanation: "scopeName"`. */
  explanation?: TokenExplanation[];
}

/** A token's style in one theme. Undefined for plain text, as in Shiki. */
export interface TokenStyles {
  /** As the theme writes it, lower case (`#rrggbbff` as `#rrggbb`). */
  color?: string;
  /** Bits: 1 italic, 2 bold, 4 underline, 8 strikethrough. */
  fontStyle?: number;
}

/** A token in one theme (`codeToTokensBase`, `codeToTokens` with `theme`). */
export interface LineToken extends TokenBase, TokenStyles {
  /** With `themes` (`codeToTokens`): the token's CSS, every theme but the default as variables. */
  htmlStyle?: Record<string, string>;
}

/** A token in several themes (`codeToTokensWithThemes`): its style in each, by theme key. */
export interface LineTokenWithVariants extends TokenBase {
  variants: Record<string, TokenStyles>;
}

/** `codeToTokens`' result: the tokens per line and the code's colours. */
export interface TokensResult {
  tokens: LineToken[][];
  /** The foreground: with `themes`, the default theme's and the others' as CSS variables. */
  fg: string;
  /** The background, as `fg`. */
  bg: string;
  /** The theme's name; with `themes`, `shiki-themes <names>`. */
  themeName: string | undefined;
  /** With `themes` and `defaultColor: false`: the `<pre>`'s style (`fg` and `bg`). */
  rootStyle?: string;
}

interface TokenOptions {
  /**
   * The code's language (any of its names). It must be loaded (`loadLanguages`). Default `"text"`:
   * plain text, as are `"plaintext"`, `"txt"` and `"plain"`.
   */
  lang?: string;
  /** `"scopeName"`: each token's TextMate scopes, as `explanation`. Default false. */
  includeExplanation?: false | "scopeName";
}

export interface CodeToTokensBaseOptions<T = ThemeInput> extends TokenOptions {
  theme: T;
}

export interface CodeToTokensWithThemesOptions<T = ThemeInput> extends TokenOptions {
  themes: Record<string, T | undefined | null>;
}

export interface CodeToTokensOptions<T = ThemeInput> extends TokenOptions, ThemeOptions<T> {}

const TOKEN_OPTIONS = ["lang", "includeExplanation"] as const;

function explainOf(options: TokenOptions, who: string): boolean {
  const e = options.includeExplanation;
  if (e === undefined || e === false) return false;
  if (e === "scopeName") return true;
  throw new Error(
    `fire-opal: ${who} supports \`includeExplanation: "scopeName"\` only, not ${JSON.stringify(e)}`,
  );
}

/** A run of the code with one style in every theme (null: plain text), within one line. */
interface Run {
  content: string;
  offset: number;
  styles: Style[] | null;
  explanation?: TokenExplanation[];
}

/** `code`'s lines (`\r?\n` ends a line and isn't in it, as in Shiki): their start and end. */
function lineRanges(code: string): Array<[number, number]> {
  const lines: Array<[number, number]> = [];
  for (let start = 0; ;) {
    const nl = code.indexOf("\n", start);
    if (nl < 0) {
      lines.push([start, code.length]);
      return lines;
    }
    lines.push([start, nl > start && code.charCodeAt(nl - 1) === 13 ? nl - 1 : nl]);
    start = nl + 1;
  }
}

/**
 * `code`'s runs per line, styled by `themes`. Plain text (`tokenize` undefined): one run per line,
 * empty lines too (as Shiki's plain text); else empty lines have none (as its tokenizer).
 */
function runs(
  code: string,
  tokenize: Tokenize | undefined,
  themes: readonly Theme[],
  explain: boolean,
): Run[][] {
  const lines = lineRanges(code);
  if (tokenize === undefined)
    return lines.map(([s, e]) => [{ content: code.slice(s, e), offset: s, styles: null }]);
  const out: Run[][] = lines.map(() => []);
  let li = 0;
  let pos = 0;
  for (const tok of tokenize(code)) {
    let a = pos;
    const b = (pos += tok.content.length);
    let styles: Style[] | undefined;
    while (a < b) {
      const [, end] = lines[li]!;
      const next = li + 1 < lines.length ? lines[li + 1]![0] : Infinity;
      const e = Math.min(b, end);
      if (e > a) {
        styles ??= themes.map((t) => t.resolve(tok.scopes));
        const content = code.slice(a, e);
        const line = out[li]!;
        const last = line[line.length - 1];
        const piece = explain
          ? { content, scopes: tok.scopes.split(" ").map((scopeName) => ({ scopeName })) }
          : undefined;
        if (last && sameStyles(last.styles!, styles)) {
          last.content += content;
          if (piece) last.explanation!.push(piece);
        } else
          line.push({ content, offset: a, styles, ...(piece ? { explanation: [piece] } : {}) });
        a = e;
      }
      if (a < b) {
        // past the line's end: skip its line break
        a = Math.min(b, next);
        if (a === next) li++;
      } else if (a === next) li++;
    }
  }
  return out;
}

function sameStyles(a: readonly Style[], b: readonly Style[]): boolean {
  for (let i = 0; i < a.length; i++)
    if (a[i]!.color !== b[i]!.color || fontStyleOf(a[i]!) !== fontStyleOf(b[i]!)) return false;
  return true;
}

const fontStyleOf = (s: Style) => (s.fontStyle > 0 ? s.fontStyle : 0);
const stylesOf = (s: Style): TokenStyles => ({ color: s.color, fontStyle: fontStyleOf(s) });

function base(run: Run): TokenBase {
  const t: TokenBase = { content: run.content, offset: run.offset };
  if (run.explanation) t.explanation = run.explanation;
  return t;
}

/**
 * `code`'s tokens per line in one theme, as Shiki's `codeToTokensBase`. Throws for a language
 * Fire Opal doesn't have or hasn't loaded, and for an option it doesn't support.
 */
export function codeToTokensBase(code: string, options: CodeToTokensBaseOptions): LineToken[][] {
  return codeToTokensBaseIn(defaultContext, code, options);
}

export function codeToTokensBaseIn(
  ctx: Context,
  code: string,
  options: CodeToTokensBaseOptions<ThemeInput | string>,
): LineToken[][] {
  checkOptions(options, [...TOKEN_OPTIONS, "theme"], "codeToTokensBase");
  const explain = explainOf(options, "codeToTokensBase");
  const { themes } = themeStyles({ theme: options.theme }, "codeToTokensBase", ctx.byName);
  return tokensIn(code, tokenizerOf(options.lang, ctx), themes[0]!, explain);
}

/** `code`'s tokens per line in `theme` (`codeToTokensBase`'s, also `codeToANSI`'s). */
export function tokensIn(
  code: string,
  tokenize: Tokenize | undefined,
  theme: Theme,
  explain = false,
): LineToken[][] {
  return runs(code, tokenize, [theme], explain).map((line) =>
    line.map((r) => (r.styles ? { ...base(r), ...stylesOf(r.styles[0]!) } : base(r))),
  );
}

/**
 * `code`'s tokens per line with their style in each theme (`variants`, by the themes' keys), as
 * Shiki's `codeToTokensWithThemes`. A token ends where any theme's style changes.
 */
export function codeToTokensWithThemes(
  code: string,
  options: CodeToTokensWithThemesOptions,
): LineTokenWithVariants[][] {
  return codeToTokensWithThemesIn(defaultContext, code, options);
}

export function codeToTokensWithThemesIn(
  ctx: Context,
  code: string,
  options: CodeToTokensWithThemesOptions<ThemeInput | string>,
): LineTokenWithVariants[][] {
  checkOptions(options, [...TOKEN_OPTIONS, "themes"], "codeToTokensWithThemes");
  const explain = explainOf(options, "codeToTokensWithThemes");
  // in the order given (Shiki's `codeToTokensWithThemes` doesn't put a default theme first)
  const entries = Object.entries(options.themes ?? {}).filter(([, t]) => t);
  if (!entries.length) throw new Error("fire-opal: codeToTokensWithThemes needs `themes`");
  const { themes, keys } = themeStyles(
    { themes: Object.fromEntries(entries), defaultColor: false },
    "codeToTokensWithThemes",
    ctx.byName,
  );
  return runs(code, tokenizerOf(options.lang, ctx), themes, explain).map((line) =>
    line.map((r) => ({
      ...base(r),
      variants: Object.fromEntries(keys.map((k, i) => [k, r.styles ? stylesOf(r.styles[i]!) : {}])),
    })),
  );
}

/**
 * `code`'s tokens per line and its colours, as Shiki's `codeToTokens`: with `theme`, each token's
 * `color` and `fontStyle`; with `themes`, its `htmlStyle` (the default theme's colour, the others'
 * as CSS variables). Throws as `codeToTokensBase`.
 */
export function codeToTokens(code: string, options: CodeToTokensOptions): TokensResult {
  return codeToTokensIn(defaultContext, code, options);
}

export function codeToTokensIn(
  ctx: Context,
  code: string,
  options: CodeToTokensOptions<ThemeInput | string>,
): TokensResult {
  checkOptions(options, [...TOKEN_OPTIONS, ...THEME_OPTIONS], "codeToTokens");
  const explain = explainOf(options, "codeToTokens");
  const styles: ThemeStyles = themeStyles(options, "codeToTokens", ctx.byName);
  const lines = runs(code, tokenizerOf(options.lang, ctx), styles.themes, explain);
  const tokens: LineToken[][] = lines.map((line) =>
    line.map((r) => {
      if (!styles.multi) return r.styles ? { ...base(r), ...stylesOf(r.styles[0]!) } : base(r);
      return { ...base(r), htmlStyle: r.styles ? styles.htmlStyle(r.styles) : {} };
    }),
  );
  const result: TokensResult = {
    tokens,
    fg: styles.fg,
    bg: styles.bg,
    themeName: styles.themeName,
  };
  if (styles.rootStyle !== undefined) result.rootStyle = styles.rootStyle;
  return result;
}
