// Comparing highlighted hast with Shiki's where it shows: the text, and each character's style
// (inherited from the <pre>), not the spans that carry it.
import type { Element, ElementContent } from "hast";

export const text = (nodes: readonly ElementContent[]): string =>
  nodes
    .map((n) => (n.type === "text" ? n.value : n.type === "element" ? text(n.children) : ""))
    .join("");

/** A style attribute as a map. */
export const styleMap = (style: unknown): Map<string, string> =>
  new Map(
    String(style ?? "")
      .split(";")
      .filter(Boolean)
      .map((d) => {
        const i = d.indexOf(":");
        return [
          d.slice(0, i).trim(),
          d
            .slice(i + 1)
            .trim()
            .toLowerCase(),
        ] as [string, string];
      }),
  );
export const norm = (c: string | undefined) =>
  c && c.length === 9 && c.endsWith("ff") ? c.slice(0, 7) : c;

/** Each non-space character's colour per key (`color`, `--shiki-dark`, …), inherited from the <pre>. */
export function colours(tree: Element, keys: string[]): string[] {
  const pre = styleMap(tree.properties.style);
  const out: string[] = [];
  const walk = (nodes: readonly ElementContent[], inherited: Map<string, string>) => {
    for (const n of nodes) {
      if (n.type === "text") {
        for (const ch of n.value)
          if (!/\s/.test(ch)) out.push(keys.map((k) => norm(inherited.get(k))).join(" "));
      } else if (n.type === "element") {
        const own = styleMap(n.properties.style);
        walk(n.children, new Map([...inherited, ...own]));
      }
    }
  };
  walk(tree.children, pre);
  return out;
}

/** Each non-space character's style properties (inherited from the <pre>), sorted, lower case. */
export function styles(tree: Element): string[] {
  const out: string[] = [];
  const walk = (nodes: readonly ElementContent[], inherited: Map<string, string>) => {
    for (const n of nodes) {
      if (n.type === "text") {
        const s = [...inherited]
          .map(([k, v]) => `${k}:${norm(v)}`)
          .sort()
          .join(";");
        for (const ch of n.value) if (!/\s/.test(ch)) out.push(s);
      } else if (n.type === "element") {
        const own = styleMap(n.properties.style);
        walk(n.children, new Map([...inherited, ...own]));
      }
    }
  };
  walk(tree.children, styleMap(tree.properties.style));
  return out;
}
