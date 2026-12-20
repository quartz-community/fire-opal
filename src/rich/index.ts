// Rich tokens (`tokens: "rich"`): Obsidian's exact tokens, plus tokens for identifiers Prism
// leaves as plain text (types, property keys, parameters, property access, calls), in the
// languages that have a refiner (registry.ts). See README.md here for how to add one.
import type { Refiner } from "./engine";
import { REFINERS } from "./registry";

export { RefinedToken, type Refiner, type TokenStyle, withoutRefinements } from "./engine";

/** The rich mode's refiner for a language, by its Prism id, if it has one. */
export function refinerFor(prismId: string): Refiner | undefined {
  return Object.hasOwn(REFINERS, prismId) ? REFINERS[prismId] : undefined;
}
