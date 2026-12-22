// Fire Opal: TextMate grammars (Shiki's scopes, exactly) run in JavaScript, coloured by VS Code /
// Shiki themes; grammars load on demand (`loadLanguages`). The default export is the rehype plugin.
// Everything of fire-opal/core and fire-opal/rehype (the same modules: one set of loaded languages).
export * from "./core";
export { default, rehypeFireOpal, type RehypeFireOpalOptions } from "./rehype";
