// Dev-only: loads Shiki (and its TextMate theme matcher) from the dev-mode workspace's pnpm store,
// or from SHIKI_DIR. Never imported by src/.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

function findStore(): string {
  let dir = import.meta.dirname;
  for (let i = 0; i < 8; i++) {
    const store = path.join(dir, "node_modules/.pnpm");
    if (fs.existsSync(store) && fs.readdirSync(store).some((d) => d.startsWith("shiki@")))
      return store;
    dir = path.dirname(dir);
  }
  throw new Error("no Shiki: set SHIKI_DIR to a shiki package directory");
}

const store = process.env.SHIKI_DIR ? undefined : findStore();
const pick = (prefix: string, sub: string) => {
  const d = fs
    .readdirSync(store!)
    .filter((x) => x.startsWith(prefix))
    .sort()
    .pop()!;
  return path.join(store!, d, "node_modules", sub);
};
const shikiDir = process.env.SHIKI_DIR ?? pick("shiki@", "shiki");
const tmDir = store ? pick("@shikijs+vscode-textmate@", "@shikijs/vscode-textmate") : undefined;

export const shiki = await import(pathToFileURL(path.join(shikiDir, "dist/index.mjs")).href);
export const textmate = tmDir
  ? await import(pathToFileURL(path.join(tmDir, "dist/index.js")).href)
  : undefined;

export const THEMES = (
  process.env.THEMES ?? "github-dark,one-dark-pro,dracula,catppuccin-mocha,vitesse-dark,nord"
).split(",");

/** A theme's JSON, as Shiki normalizes it (its `settings` and `fg`/`bg`). */
export async function loadTheme(name: string): Promise<any> {
  const hl = await shiki.createHighlighter({ themes: [name], langs: [] });
  return hl.getTheme(name);
}
