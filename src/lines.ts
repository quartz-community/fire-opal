// Code as Shiki's markup lays it out, before any markup: lines of pieces, each with its style
// attribute (undefined: the themes' foreground). The hast and HTML outputs write these.
import type { ThemeStyles } from "./style";
import { scopeTokenizerFor } from "./textmate/index";

/** A run of a line with one style attribute (undefined for text in every theme's foreground). */
export interface Piece {
  content: string;
  style: string | undefined;
}

/**
 * `code`'s lines (split at `\r?\n`, as Shiki's) as pieces, neighbours of the same style merged and
 * empty pieces left out. `language`: a loaded language's name, or undefined for plain text.
 */
export function styledLines(
  code: string,
  language: string | undefined,
  { themes, tokenStyle }: ThemeStyles,
): Piece[][] {
  // Shiki's lines end at `\r?\n`, and leave the `\r` out
  code = code.replace(/\r\n/g, "\n");
  if (language === undefined)
    return code.split("\n").map((content) => (content ? [{ content, style: undefined }] : []));
  const lines: Piece[][] = [[]];
  let line = lines[0]!;
  for (const tok of scopeTokenizerFor(language)!(code)) {
    const style = tokenStyle(themes.map((t) => t.resolve(tok.scopes)));
    const parts = tok.content.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) lines.push((line = []));
      const content = parts[i]!;
      if (!content) continue;
      const last = line[line.length - 1];
      if (last && last.style === style) last.content += content;
      else line.push({ content, style });
    }
  }
  return lines;
}
