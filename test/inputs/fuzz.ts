// Seeded random inputs for the fuzz tests: a failing case can be reproduced from its seed.

/** A small seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A random string made of up to `max` pieces from `pieces`. */
export function randomText(random: () => number, pieces: readonly string[], max: number): string {
  const n = Math.floor(random() * (max + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += pieces[Math.floor(random() * pieces.length)];
  return s;
}
