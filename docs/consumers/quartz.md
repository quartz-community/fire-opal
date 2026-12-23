---
title: Quartz
---

[Quartz](https://quartz.jzhao.xyz) highlights code with Fire Opal: its
[syntax-highlighting plugin](https://quartz.jzhao.xyz/plugins/SyntaxHighlighting) runs it, and is in
Quartz's default configuration. There is nothing to install.

The default themes are GitHub light and dark. To change them, set the plugin's `theme` option in
`quartz.config.yaml`, by the name of one of Shiki's themes or a theme's JSON:

```yaml title="quartz.config.yaml"
plugins:
  - source: "@quartz-community/syntax-highlighting"
    options:
      theme:
        light: catppuccin-latte
        dark: catppuccin-mocha
```

The plugin also loads the languages of the fences inside Markdown, MDX, MDC and AsciiDoc code
blocks, takes rehype-pretty-code's meta (`title="…"`, `{1-3}`, `showLineNumbers`) and, with an
Obsidian theme from Quartz Themes, colours code with the theme's code colours. See the plugin's
page for its options.

This site is a Quartz site: its code blocks, the [[languages/index|language samples]] included, are
highlighted by Fire Opal through that plugin.
