// Names in scope, for refiners that colour a parameter's uses (`js.ts`, `python.ts`): each visible
// name's innermost binding, and a trail of the bindings made, in order, which a scope's end unwinds
// to where it started. Each binding is made and undone once: linear.
import type { TokenStream } from "../core/token";
import type { Unit } from "./engine";

export interface Binding {
  /** A parameter (else a local that hides one). */
  param: boolean;
  /** The function (or body) it belongs to: an id the refiner gives. */
  owner: number;
  /** The binding of the same name it hides. */
  outer: Binding | undefined;
}

/** A name's key for `Scope.lookup`'s quick test: its length and first character, roughly. */
function key(length: number, first: number): number {
  return ((length & 15) << 6) | (first & 63);
}

export class Scope {
  private readonly names = new Map<string, Binding>();
  private readonly trail: string[] = [];
  /** How many bindings have each key (most identifiers have none: no slicing for them). */
  private readonly keys = new Int32Array(1024);

  /** How many names are visible. */
  get size(): number {
    return this.names.size;
  }

  /** Where the trail is now: a scope that starts here unwinds to it. */
  get mark(): number {
    return this.trail.length;
  }

  /** Undoes every binding (each name is on the trail). */
  clear(): void {
    this.unwind(0);
  }

  bind(name: string, param: boolean, owner: number): void {
    this.names.set(name, { param, owner, outer: this.names.get(name) });
    this.trail.push(name);
    const k = key(name.length, name.charCodeAt(0));
    this.keys[k] = this.keys[k]! + 1;
  }

  /** Undoes the bindings made since `mark`. */
  unwind(mark: number): void {
    const trail = this.trail;
    while (trail.length > mark) {
      const name = trail.pop()!;
      const k = key(name.length, name.charCodeAt(0));
      this.keys[k] = this.keys[k]! - 1;
      const outer = this.names.get(name)!.outer;
      if (outer === undefined) this.names.delete(name);
      else this.names.set(name, outer);
    }
  }

  get(name: string): Binding | undefined {
    return this.names.get(name);
  }

  /** An identifier unit's binding. */
  lookup(u: Unit, host: TokenStream): Binding | undefined {
    const s = host[u.at] as string;
    if (this.keys[key(u.end - u.offset, s.charCodeAt(u.offset))] === 0) return undefined;
    return this.names.get(s.slice(u.offset, u.end));
  }

  /**
   * The visible parameters' names (at most `max`; undefined if there are more names); with
   * `owners`, only those whose owner it accepts.
   */
  parameters(max: number, owners?: (owner: number) => boolean): string[] | undefined {
    if (this.names.size > max) return undefined;
    const out: string[] = [];
    for (const [name, b] of this.names)
      if (b.param && (owners === undefined || owners(b.owner))) out.push(name);
    return out;
  }
}
