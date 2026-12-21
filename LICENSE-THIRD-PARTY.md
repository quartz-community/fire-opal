# Third-party notices

## Prism

`src/core/tokenize.ts` is a port of the tokenizer in Prism's `prism-core.js`, and the grammars in `src/languages/` reproduce Prism's language definitions (with matcher functions in place of their regular expressions). Prism is released under the MIT license:

```
MIT LICENSE

Copyright (c) 2012 Lea Verou

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

## TextMate grammars

The modules in `src/textmate/grammars/` are compiled (by `scripts/textmate/gen-grammar.ts`) from the TextMate grammars Shiki distributes (`@shikijs/langs` 4.7.0; their metadata from tm-grammars 1.33.0, the release published just before Shiki 4.7.0): their rules, with their regular expressions rewritten for JavaScript. Each grammar has its own source and licence; `src/textmate/grammars/licenses.json` lists, per grammar, its source file (repository and commit), SPDX licence, licence URL and the copyright lines of its licence text, as tm-grammars records them (a grammar whose licence text has none has an empty list there).

The textmate mode currently uses three of them, all three from VS Code's repository ([microsoft/vscode](https://github.com/microsoft/vscode), `extensions/*/syntaxes`), released under the MIT license (the same terms as above), Copyright (c) 2015 - present Microsoft Corporation:

- Python: MagicPython (`extensions/python/syntaxes/MagicPython.tmLanguage.json`)
- Go: `extensions/go/syntaxes/go.tmLanguage.json`
- C#: `extensions/csharp/syntaxes/csharp.tmLanguage.json`, VS Code's copy of the grammar of [dotnet/csharp-tmLanguage](https://github.com/dotnet/csharp-tmLanguage) (MIT, Copyright (c) 2016 .NET Foundation)
