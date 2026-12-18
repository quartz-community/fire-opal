// A build plugin: in the bundle, each language module of src/languages/registry.ts is loaded on
// first use instead of at import. The registry's static imports become getters that `require`
// the module; esbuild resolves those at build time and wraps each module in a synchronous
// initializer, so neither its top-level code runs nor V8 compiles it until a fence needs the
// language (importing the package: ~150 -> ~90 ms). The sources keep the static imports (the test
// runner can't `require` TypeScript); test/bundle.test.ts checks the bundle against them.
import fs from "node:fs";

type Plugin = {
  name: string;
  setup(build: {
    onLoad(
      options: { filter: RegExp },
      callback: (args: { path: string }) => { contents: string; loader: "ts" },
    ): void;
  }): void;
};

const IMPORT = /^import \{ definition as (\w+) \} from "(\.\/[^"]+)";\n/gm;

/** The registry's source with every language module loaded on first use. */
export function lazyRegistry(source: string): string {
  const modules = new Map<string, string>();
  let rewritten = source.replace(IMPORT, (_, ident: string, file: string) => {
    modules.set(ident, file);
    return "";
  });
  if (!modules.size) throw new Error("lazy-registry: no language imports found in registry.ts");
  rewritten = rewritten.replace(
    /definition: (\w+)( |,|\n)/g,
    (match, ident: string, after: string) => {
      const file = modules.get(ident);
      if (!file) return match;
      return `get definition() { return require(${JSON.stringify(file)}).definition; }${after}`;
    },
  );
  const left = [...modules.keys()].filter((ident) => new RegExp(`\\b${ident}\\b`).test(rewritten));
  if (left.length) throw new Error(`lazy-registry: not rewritten: ${left.join(", ")}`);
  return `declare const require: (id: string) => { definition: LanguageDefinition };\n${rewritten}`;
}

export function lazyRegistryPlugin(): Plugin {
  return {
    name: "lazy-registry",
    setup(build) {
      build.onLoad({ filter: /[\\/]src[\\/]languages[\\/]registry\.ts$/ }, (args) => ({
        contents: lazyRegistry(fs.readFileSync(args.path, "utf8")),
        loader: "ts",
      }));
    },
  };
}
