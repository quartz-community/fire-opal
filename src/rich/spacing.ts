// Where the units of a stream are spaced: for refiners of languages whose words are made of
// whatever isn't a space (shells: `foo:bar`, `foo$x` are one word), which need to know whether
// a unit is glued to the one before it. An `OTHER` unit (a character) has no place of its own, so
// a cursor (an item of the stream and an offset in it) follows the units and finds it by skipping
// the spaces before it: each item and each space is passed once.
import { isSpace } from "../core/chars";
import type { TokenStream } from "../core/token";
import { ID, OTHER, type Unit } from "./engine";

/** `gaps[i]` is 1 where a space, a line break or a comment is before unit `i` (reused). */
let gaps = new Uint8Array(1024);

const isBlank = (c: number): boolean => c === 0x20 || c === 0x09 || c === 0x0a || isSpace(c);

/** Whether each unit has a space before it (`[i]` 1): valid until the next call. */
export function spacing(units: Unit[], host: TokenStream): Uint8Array {
  const n = units.length;
  if (gaps.length < n) gaps = new Uint8Array(Math.max(n, gaps.length * 2));
  let ca = 0;
  let co = 0;
  for (let i = 0; i < n; i++) {
    const u = units[i]!;
    let gap = false;
    if (u.kind === OTHER) {
      // the next character that isn't a space: this one
      for (;;) {
        const item = host[ca];
        if (item === undefined) break;
        if (typeof item !== "string") {
          // (a comment: every other token is a unit)
          gap = true;
          ca++;
          co = 0;
          continue;
        }
        while (co < item.length && isBlank(item.charCodeAt(co))) {
          co++;
          gap = true;
        }
        if (co < item.length) break;
        ca++;
        co = 0;
      }
      co++;
    } else {
      const ta = u.at;
      const to = u.kind === ID ? u.offset : 0;
      while (ca < ta) {
        const item = host[ca]!;
        if (typeof item !== "string" || co < item.length) gap = true;
        ca++;
        co = 0;
      }
      if (to > co) gap = true;
      if (u.kind === ID) co = u.end;
      else {
        ca = ta + 1;
        co = 0;
      }
    }
    gaps[i] = gap || u.nl ? 1 : 0;
  }
  return gaps;
}
