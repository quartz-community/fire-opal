// Themes as every output writes them: which themes, in which order, and the CSS of a token and of
// the `<pre>` (Shiki's `getTokenStyleObject`, `flatTokenVariants` and `mapThemeColors`). Strings
// only: the hast and HTML outputs build their markup around them.
import { compileTheme } from "./textmate/index";
import { Theme, type Style, type TextmateTheme } from "./textmate/theme";

/** A theme: a VS Code / Shiki theme's JSON, or a compiled `Theme`. */
export type ThemeInput = TextmateTheme | Theme;

/**
 * The theme options every output takes, as Shiki's. `T`: what a theme is given as; a highlighter's
 * functions take a loaded theme's name too.
 */
export interface ThemeOptions<T = ThemeInput> {
  /** One theme. */
  theme?: T;
  /**
   * Several themes by name (`{ light, dark, … }`): the default one's colours as `color`, the
   * others' as CSS variables (`--shiki-dark`, `--shiki-dark-bg`, …).
   */
  themes?: Record<string, T | undefined | null>;
  /**
   * With `themes`: the theme whose colours are written as `color` / `background-color`
   * (default `"light"` if there is one, else the first); `"light-dark()"`: CSS's `light-dark()` of
   * the `light` and `dark` themes; `false`: every theme as variables only.
   */
  defaultColor?: string | false;
  /** The prefix of the themes' CSS variables. Default `"--shiki-"`. */
  cssVariablePrefix?: string;
}

/** The keys of `ThemeOptions`. */
export const THEME_OPTIONS = ["theme", "themes", "defaultColor", "cssVariablePrefix"] as const;

interface Named {
  key: string;
  name: string | undefined;
  theme: Theme;
}

/** Themes resolved: the CSS every output writes. */
export interface ThemeStyles {
  /** In Shiki's order: the default theme first. */
  themes: readonly Theme[];
  /** The themes' keys in that order (`"default"` for `theme`). */
  keys: readonly string[];
  /** `themes` given (CSS variables), not `theme`. */
  multi: boolean;
  /**
   * A token's style object from its style in each theme: Shiki's `getTokenStyleObject` with one
   * theme, its `flatTokenVariants` (`htmlStyle`) with several.
   */
  htmlStyle(styles: readonly Style[]): Record<string, string>;
  /** A token's style attribute; undefined for text in every theme's foreground. */
  tokenStyle(styles: readonly Style[]): string | undefined;
  /** The foreground and background, as Shiki's `codeToTokens` gives them (`mapThemeColors`). */
  fg: string;
  bg: string;
  /** Shiki's `themeName`: the theme's name, or `shiki-themes <names>`. */
  themeName: string | undefined;
  /** With `defaultColor: false`: the `<pre>`'s style (Shiki's `rootStyle`). */
  rootStyle: string | undefined;
  /** The `<pre>`'s style attribute. */
  preStyle: string;
  /** The `<pre>`'s classes. */
  className: string[];
}

/** A theme by name (a highlighter's loaded themes); throws for one it doesn't have. */
export type ThemeByName = (name: string, who: string) => ThemeInput;

/** Theme names outside a highlighter: an error. */
export const noThemeNames: ThemeByName = (name, who) => {
  throw new Error(
    `fire-opal: ${who} takes a theme's JSON, not a name ("${name}"); ` +
      `a highlighter's functions take the names of its themes (createHighlighter({ themes }))`,
  );
};

/**
 * The themes of `options`, and their CSS. `who` names the caller in errors
 * (`"rehypeFireOpal"`, `"codeToHast"`); `byName` resolves themes given by name.
 */
export function themeStyles(
  options: ThemeOptions<ThemeInput | string>,
  who: string,
  byName: ThemeByName = noThemeNames,
): ThemeStyles {
  const { themes, multi, defaultColor } = themesOf(options, who, byName);
  const prefix = options.cssVariablePrefix ?? "--shiki-";
  const lightDark = multi && defaultColor === "light-dark()" && themes.length > 1;
  const light = themes.findIndex((t) => t.key === "light");
  const dark = themes.findIndex((t) => t.key === "dark");
  if (lightDark && (light === -1 || dark === -1))
    throw new Error('fire-opal: defaultColor "light-dark()" needs a `light` and a `dark` theme');
  const variable = (t: Named, key: string) =>
    prefix + t.key + (key === "color" ? "" : key === "background-color" ? "-bg" : "-" + key);

  function htmlStyle(styles: readonly Style[]): Record<string, string> {
    const objects = styles.map(styleObject);
    if (!multi) return Object.fromEntries(objects[0]!);
    const keys: string[] = [];
    for (const o of objects) for (const k of o.keys()) if (!keys.includes(k)) keys.push(k);
    const out: Record<string, string> = {};
    objects.forEach((o, idx) => {
      for (const key of keys) {
        const value = o.get(key) ?? "inherit";
        if (idx === 0 && defaultColor !== false && key === "color") {
          if (lightDark) {
            const l = objects[light]!.get(key) ?? "inherit";
            const d = objects[dark]!.get(key) ?? "inherit";
            out[key] = `light-dark(${l}, ${d})`;
            out[variable(themes[idx]!, key)] = value;
          } else out[key] = value;
        } else out[variable(themes[idx]!, key)] = value;
      }
    });
    return out;
  }

  function tokenStyle(styles: readonly Style[]): string | undefined {
    if (styles.every((s, i) => s.color === themes[i]!.theme.foreground && s.fontStyle <= 0))
      return undefined;
    return Object.entries(htmlStyle(styles))
      .map(([k, v]) => `${k}:${v}`)
      .join(";");
  }

  const colors = (prop: "foreground" | "background") => {
    if (!multi) return themes[0]!.theme[prop];
    return themes
      .map((t, idx) => {
        const value = t.theme[prop] || "inherit";
        const cssVar = `${prefix}${t.key}${prop === "background" ? "-bg" : ""}:${value}`;
        if (idx > 0 || defaultColor === false) return cssVar;
        if (!lightDark) return value;
        return `light-dark(${themes[light]!.theme[prop] || "inherit"}, ${themes[dark]!.theme[prop] || "inherit"});${cssVar}`;
      })
      .join(";");
  };
  const fg = colors("foreground");
  const bg = colors("background");
  const names = themes.flatMap((t) => (t.name ? [t.name] : []));
  const rootStyle = multi && defaultColor === false ? `${fg};${bg}` : undefined;

  return {
    themes: themes.map((t) => t.theme),
    keys: themes.map((t) => t.key),
    multi,
    htmlStyle,
    tokenStyle,
    fg,
    bg,
    themeName: multi ? ["shiki-themes", ...names].join(" ") : names[0],
    rootStyle,
    preStyle: rootStyle ?? `background-color:${bg};color:${fg}`,
    className: ["shiki", ...(multi ? ["shiki-themes"] : []), ...names],
  };
}

/** A style as Shiki's `getTokenStyleObject` writes it: CSS properties in its order. */
function styleObject(s: Style): Map<string, string> {
  const m = new Map<string, string>();
  if (s.color) m.set("color", s.color);
  const f = s.fontStyle;
  if (f > 0) {
    if (f & 1) m.set("font-style", "italic");
    if (f & 2) m.set("font-weight", "bold");
    const d = [f & 4 ? "underline" : "", f & 8 ? "line-through" : ""].filter(Boolean).join(" ");
    if (d) m.set("text-decoration", d);
  }
  return m;
}

function themesOf(
  options: ThemeOptions<ThemeInput | string>,
  who: string,
  byName: ThemeByName,
): { themes: Named[]; multi: boolean; defaultColor: string | false } {
  const named = (key: string, given: ThemeInput | string): Named => {
    const t = typeof given === "string" ? byName(given, who) : given;
    return { key, name: t instanceof Theme ? undefined : t.name, theme: compileTheme(t) };
  };
  // as Shiki: themes given as undefined (or null) are left out
  const entries = Object.entries(options.themes ?? {}).filter(([, t]) => t);
  if (entries.length) {
    let themes = entries.map(([k, t]) => named(k, t!));
    const wanted = options.defaultColor;
    let defaultColor: string | false;
    if (wanted === false) defaultColor = false;
    else if (wanted === "light-dark()") defaultColor = wanted;
    else if (wanted === undefined)
      // Shiki's default is `light` (an error without one); here the first theme then
      defaultColor = themes.some((t) => t.key === "light") ? "light" : themes[0]!.key;
    else if (themes.some((t) => t.key === wanted)) defaultColor = wanted;
    else throw new Error(`fire-opal: defaultColor "${wanted}" is not one of the themes`);
    // the default theme first: its colours are the plain ones
    if (defaultColor !== false && defaultColor !== "light-dark()") {
      const first = themes.find((t) => t.key === defaultColor)!;
      themes = [first, ...themes.filter((t) => t !== first)];
    }
    return { themes, multi: true, defaultColor };
  }
  if (options.theme)
    return { themes: [named("default", options.theme)], multi: false, defaultColor: "default" };
  throw new Error(`fire-opal: ${who} needs a \`theme\` or \`themes\``);
}

/**
 * Throws for an option `allowed` doesn't list (one given as undefined counts as not given): an
 * option of Shiki's that Fire Opal doesn't support would otherwise be ignored without a word.
 */
export function checkOptions(options: object, allowed: readonly string[], who: string): void {
  for (const [key, value] of Object.entries(options))
    if (value !== undefined && !allowed.includes(key))
      throw new Error(`fire-opal: ${who} doesn't support the option \`${key}\``);
}
