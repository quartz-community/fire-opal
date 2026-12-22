// Dev-only: loads Shiki (and its TextMate theme matcher). Never imported by src/.
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

// Shiki is a pinned devDependency (package.json); SHIKI_DIR points at another shiki package to
// compare against (e.g. a newer release before updating the pin).
const shikiDir = process.env.SHIKI_DIR ?? path.dirname(require.resolve("shiki/package.json"));
const tmEntry = createRequire(path.join(shikiDir, "package.json")).resolve(
  "@shikijs/vscode-textmate",
);

export const shiki = await import(pathToFileURL(path.join(shikiDir, "dist/index.mjs")).href);
export const textmate = await import(pathToFileURL(tmEntry).href);

export const THEMES = (
  process.env.THEMES ?? "github-dark,one-dark-pro,dracula,catppuccin-mocha,vitesse-dark,nord"
).split(",");

/** A theme's JSON, as Shiki normalizes it (its `settings` and `fg`/`bg`). */
export async function loadTheme(name: string): Promise<any> {
  const hl = await shiki.createHighlighter({ themes: [name], langs: [] });
  return hl.getTheme(name);
}
