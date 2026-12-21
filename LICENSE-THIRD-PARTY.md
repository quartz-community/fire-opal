# Third-party notices

## Prism

Some of Fire Opal's own grammars (`src/textmate/grammars-src/`) were written with reference to Prism's language definitions, as Opal's former Prism mode reproduced them (its `src/languages/`, since removed). Prism is released under the MIT license:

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

The TextMate mode's grammars (`src/textmate/grammars/`, in the package `dist/`) are compiled from TextMate grammars: their rules, with their regular expressions rewritten for JavaScript. Each keeps its own licence:

- 276 come from the grammars Shiki distributes (`@shikijs/langs` 4.7.0; their sources and licences as tm-grammars 1.33.0 records them, corrected where it found none: `scripts/textmate/licenses-checked.json`). Shiki's GPL grammars (Ada, gnuplot, nginx, Org, Racket, V, AutoHotkey v2) and those without a licence (DAX, GLSL, Tcl) are not shipped: Opal has its own or another grammar for each.
- 6 are third-party grammars under permissive licences (`src/textmate/grammars-vendor/`, pinned to a commit).
- 37 are Opal's own (`src/textmate/grammars-src/`), under Opal's MIT licence.

`src/textmate/grammars/licenses.json` in the repository has every grammar's record (source file at its commit, licence, copyright lines, evidence). The licences' texts follow the list.

- ABAP (`abap`): [pvl/abap.tmbundle](https://github.com/pvl/abap.tmbundle/blob/92e17e62a9449d2a6f87bfb30b4f920986c24018/Syntaxes/ABAP.tmLanguage), LicenseRef-TextMate-bundle-grant
- ABNF (`abnf`): [Alhadis/language-grammars](https://github.com/Alhadis/language-grammars/blob/73454f52293dabf35f0bdd707390155534a5124b/grammars/abnf.cson), ISC. Copyright (c) 2018-2022, John Gardner
- ActionScript (`actionscript-3`): [BowlerHatLLC/vscode-as3mxml](https://github.com/BowlerHatLLC/vscode-as3mxml/blob/11ccf88dc1ec08a55c262a96676d507b354f19b5/distribution/src/assembly/syntaxes/AS3.tmLanguage), Apache-2.0. Copyright (C) 2012 Calvin Wylie &lt;calvin.wylie@gmail.com>
- Ada (`ada`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Agda (`agda`): [fredrik-bakke/agda-syntax-vscode](https://github.com/fredrik-bakke/agda-syntax-vscode/blob/d1271f07e723a3c61405cca7cf7af82318e6f563/package.json), MIT. Copyright (c) 2024 Fredrik Bakke
- AutoHotkey (`ahk`): [mark-wiemer/ahkpp](https://github.com/mark-wiemer/ahkpp/blob/63c1fd4d675e9ea98f60083786afe94505bdd57b/language/ahk.tmLanguage.yaml), MIT. Copyright 2020-2026 [Mark Wiemer](https://markwiemer.com).
- AutoHotkey v2 (`ahk2`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- AL (`al`): [microsoft/AL](https://github.com/microsoft/AL/blob/9aec85d2c7cc27dd7623e2989bd75f76ac353b06/grammar/alsyntax.tmlanguage), MIT. Copyright (c) Microsoft
- `angular-expression`: [angular/vscode-ng-language-service](https://github.com/angular/vscode-ng-language-service/blob/39057fc2dbb37125778fb2c5c517c661f9399996/syntaxes/expression.json), MIT. Copyright (c) 2014-2016 Google, Inc. http://angular.io
- `angular-host-object-literal`: [angular/vscode-ng-language-service](https://github.com/angular/vscode-ng-language-service/blob/3986db58b6f7d7b96560ecf9e19e97e956968f00/syntaxes/host-object-literal.json), MIT. Copyright (c) 2014-2016 Google, Inc. http://angular.io
- Angular HTML (`angular-html`): [onivim/vscode-exthost](https://github.com/onivim/vscode-exthost/blob/cfc2a2212de9ea10943af58ebd1817a5ad196463/extensions/html/syntaxes/html-derivative.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- `angular-inline-style`: [angular/vscode-ng-language-service](https://github.com/angular/vscode-ng-language-service/blob/f0422f5f571f79a904510944452f06fb36beff22/syntaxes/inline-styles.json), MIT. Copyright (c) 2014-2016 Google, Inc. http://angular.io
- `angular-inline-template`: [angular/vscode-ng-language-service](https://github.com/angular/vscode-ng-language-service/blob/a18c61752e65ddcbeb31217f47f29fa38fe26c42/syntaxes/inline-template.json), MIT. Copyright (c) 2014-2016 Google, Inc. http://angular.io
- `angular-let-declaration`: [angular/vscode-ng-language-service](https://github.com/angular/vscode-ng-language-service/blob/0aa2aa572dedcad4c5fc3c6825227396f4e99f21/syntaxes/let-declaration.json), MIT. Copyright (c) 2014-2016 Google, Inc. http://angular.io
- `angular-template`: [angular/vscode-ng-language-service](https://github.com/angular/vscode-ng-language-service/blob/28739e438742bee69faceda5fd15445682451397/syntaxes/template.json), MIT. Copyright (c) 2014-2016 Google, Inc. http://angular.io
- `angular-template-blocks`: [angular/vscode-ng-language-service](https://github.com/angular/vscode-ng-language-service/blob/8c84410f61ed87e261a83458af10af18cbf669a9/syntaxes/template-blocks.json), MIT. Copyright (c) 2014-2016 Google, Inc. http://angular.io
- `angular-template-tag`: [angular/vscode-ng-language-service](https://github.com/angular/vscode-ng-language-service/blob/28739e438742bee69faceda5fd15445682451397/syntaxes/template-tag.json), MIT. Copyright (c) 2014-2016 Google, Inc. http://angular.io
- Angular TypeScript (`angular-ts`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/210541906e5a96ab39f9c753f921b1bd35f4138b/extensions/typescript-basics/syntaxes/TypeScript.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Apache Conf (`apache`): [colinta/ApacheConf.tmLanguage](https://github.com/colinta/ApacheConf.tmLanguage/blob/1fdb47b6fe2cea20cfedbc522bff3ff1ed656c07/ApacheConf.tmLanguage), BSD-2-Clause. Copyright (c) 2012, Colin T.A. Gray
- Apex (`apex`): [forcedotcom/apex-tmLanguage](https://github.com/forcedotcom/apex-tmLanguage/blob/611becc66c4553876ac6fd0287f57135581e2e59/grammars/apex.tmLanguage), BSD-3-Clause. Copyright (c) 2018, Salesforce.com, Inc.; Copyright (c) 2016 .NET Foundation (upstream dotnet/csharp-tmLanguage, MIT)
- APL (`apl`): [Alhadis/language-apl](https://github.com/Alhadis/language-apl/blob/92ccbfb4445be7165bf96642cfe50a835a85992c/grammars/apl.cson), ISC. Copyright (c) 2016-2026, John Gardner
- AppleScript (`applescript`): [textmate/applescript.tmbundle](https://github.com/textmate/applescript.tmbundle/blob/4947cad7494eba084c21cfe04689b4efce96700f/Syntaxes/AppleScript.tmLanguage), LicenseRef-TextMate-bundle-grant
- Ara (`ara`): [ara-lang/highlighting](https://github.com/ara-lang/highlighting/blob/ed1dbedcf03d0b67207e41fe2e11218cc925dc0d/syntaxes/ara.json), Apache-2.0
- ARFF (`arff`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- AsciiDoc (`asciidoc`): [asciidoctor/asciidoctor-vscode](https://github.com/asciidoctor/asciidoctor-vscode/blob/09c406fcd67a300cfc1f49267c70cc97db978986/syntaxes/asciidoc.tmLanguage.json), MIT. Copyright (c) 2016 - present, João Pinto and the Asciidoctor Project; Copyright (c) 2015 - present Microsoft Corporation
- Assembly (`asm`): [13xforever/x86_64-assembly-vscode](https://github.com/13xforever/x86_64-assembly-vscode/blob/86040b53aeefcbcfffec5ed7bfca279382605c4b/syntaxes/language-x86_64-assembly.tmLanguage), MIT. Copyright (c) 2012-2015 Ilya Veselov (13xforever)
- AVR Assembly (Atmel) (`asmatmel`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- ASP.NET (`aspnet`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Astro (`astro`): [withastro/astro](https://github.com/withastro/astro/blob/e8ac84d6e1b3462c211ffaa52423ee91c192f53f/packages/language-tools/vscode/syntaxes/astro.tmLanguage.src.yaml), MIT. Copyright (c) 2023 The Astro Technology Company
- AWK (`awk`): [luggage66/vscode-awk](https://github.com/luggage66/vscode-awk/blob/eff8c0f160ae16592c8d9963fd77046137fd2612/syntaxes/awk.tmLanguage), MIT. Copyright (c) 2012-2014 John Nilsson
- Ballerina (`ballerina`): [ballerina-platform/ballerina-grammar](https://github.com/ballerina-platform/ballerina-grammar/blob/4bf70d328ae9e5a93219e44c031ab3776c76727a/syntaxes/ballerina.tmLanguage), Apache-2.0
- BAML (`baml`): [BoundaryML/textMate-baml](https://github.com/BoundaryML/textMate-baml/blob/76b89e519a525be32e26a683af112f76358ea5c8/grammars/baml.tmLanguage.json), Apache-2.0
- Batch File (`bat`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/df15c8e832a341633acd2e9bb26e1b275d09cfe0/extensions/bat/syntaxes/batchfile.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Beancount (`beancount`): [Lencerf/vscode-beancount](https://github.com/Lencerf/vscode-beancount/blob/1d211aa432c7c2b965347b43a5013c680625d918/syntaxes/beancount.tmLanguage), MIT. Copyright (c) 2023 Lencerf
- Berry (`berry`): [berry-lang/berry](https://github.com/berry-lang/berry/blob/74611286b8d2d2c2ee16ea187029f2a9c4257f5f/tools/plugins/vscode/skiars.berry-1.2.0/syntaxes/berry.json), MIT. Copyright (c) 2018-2020 Guan Wenliang
- BibTeX (`bibtex`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/9a2c94d213696a4453b6d9988b003d98e7646e75/extensions/latex/syntaxes/Bibtex.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Bicep (`bicep`): [Azure/bicep](https://github.com/Azure/bicep/blob/6252abb94141fc6e774a53652404be30f1cb9000/src/textmate/bicep.tmlanguage), MIT. Copyright (c) Microsoft Corporation.
- Birb (`birb`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- BIRD2 Configuration (`bird2`): [bird-chinese-community/BIRD-tm-language-grammar](https://github.com/bird-chinese-community/BIRD-tm-language-grammar/blob/42fec06af41a569aa4c7d055ed9751603354b5e4/grammars/bird2.tmLanguage.json), MPL-2.0. (c) under Patent Claims infringed by Covered Software in the absence of
- Blade (`blade`): [laravel/vs-code-extension](https://github.com/laravel/vs-code-extension/blob/80726f64975dc935d6b925d8230cdc1ea075802a/syntaxes/blade.tmLanguage.json), MIT. Copyright (c) Taylor Otwell
- 1C (Enterprise) (`bsl`): [1c-syntax/vsc-language-1c-bsl](https://github.com/1c-syntax/vsc-language-1c-bsl/blob/c93f87c76d8a536a494039e9dc78a684b14b4e4c/syntaxes/1c.tmLanguage.json), MIT
- C (`c`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/bd1abe08c38bb5deccf65610f8f3c03d2338d20d/extensions/cpp/syntaxes/c.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- C3 (`c3`): [c3lang/vscode-c3](https://github.com/c3lang/vscode-c3/blob/c84656cb57c9caa36fa4d8d400cab18307d06088/syntaxes/c3.tmLanguage.json), MIT. Copyright (c) 2024 C3 Language
- Cadence (`cadence`): [onflow/vscode-cadence](https://github.com/onflow/vscode-cadence/blob/bc7e5d3bb613e01789584283d7911cfd6b616dc4/extension/language/syntaxes/cadence.tmGrammar.json), Apache-2.0
- Cairo (`cairo`): [starkware-libs/cairo-lang](https://github.com/starkware-libs/cairo-lang/blob/4ea4fe8e167845a3402ae2ea0a8b6004aad18dd5/src/starkware/cairo/lang/ide/vscode-cairo/syntaxes/cairo.tmLanguage.json), Apache-2.0. Copyright 2024 StarkWare Industries Ltd.
- ChaiScript (`chaiscript`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Chapel (`chapel`): [chapel-lang/chapel-vscode](https://github.com/chapel-lang/chapel-vscode/blob/c933a6c379df844d564644ee6c6df4e6055ceb33/syntaxes/chapel.tmLanguage.json), Apache-2.0
- Clarity (`clarity`): [hirosystems/clarity.tmbundle](https://github.com/hirosystems/clarity.tmbundle/blob/623ab02ac06f3fc27172503f64726bf0b107e5ee/Syntaxes/clarity.JSON-tmLanguage), MIT
- Clojure (`clojure`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/a1a4c0a63b1ad59e84f54b874744fe35dea9abe1/extensions/clojure/syntaxes/clojure.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- CMake (`cmake`): [twxs/vs.language.cmake](https://github.com/twxs/vs.language.cmake/blob/19b1b8fe2d68d72cf294d0c3c22f0a3fc54f8f6f/syntaxes/CMake.tmLanguage), MIT. Copyright (c) 2015 Nicolas MARTIN
- COBOL (`cobol`): [spgennard/vscode_cobol](https://github.com/spgennard/vscode_cobol/blob/7020540cc77e04fb2edc8503f906d51fa840bbe5/syntaxes/COBOL.tmLanguage.json), MIT. Copyright (c) 2015-2020 Stephen Gennard; Copyright (c) 2021-2025 Stephen Paul Gennard
- CODEOWNERS (`codeowners`): [jasonnutter/vscode-codeowners](https://github.com/jasonnutter/vscode-codeowners/blob/219dee0ab25c1bfad0b9de84180117e71221a653/syntaxes/codeowners.tmLanguage.json), MIT. Copyright (c) 2016 Jason Nutter
- CodeQL (`codeql`): [github/vscode-codeql](https://github.com/github/vscode-codeql/blob/a6266bbcc88702619ceb580253a65e8f83333c1b/syntaxes/ql.tmLanguage.json), MIT. Copyright (c) 2019 GitHub, Inc.
- CoffeeScript (`coffee`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/ff58f5083f57b50e6a100ab60454dfb72fe21e80/extensions/coffeescript/syntaxes/coffeescript.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Common Lisp (`common-lisp`): [qingpeng9802/vscode-common-lisp](https://github.com/qingpeng9802/vscode-common-lisp/blob/79d04dc9ca80d98e65c4f28b3d67a24a7829b18f/syntaxes/commonlisp.tmLanguage.json), MIT. Copyright (c) 2020 Qingpeng Li
- Concurnas (`concurnas`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Rocq (`coq`): [rocq-prover/vsrocq](https://github.com/rocq-prover/vsrocq/blob/ba5025861983936e41bce13bc74966ade0700799/client/syntax/rocq.tmLanguage.json), MIT. Copyright (c) INRIA and contributors
- C++ (`cpp`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/cpp/syntaxes/cpp.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- `cpp-macro`: [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/cpp/syntaxes/cpp.embedded.macro.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Crystal (`crystal`): [crystal-lang-tools/vscode-crystal-lang](https://github.com/crystal-lang-tools/vscode-crystal-lang/blob/c920b0931ec5f05b78447dbff31b172c64f1d734/syntaxes/crystal.json), MIT. Copyright (c) 2018 Faustino Aguilar
- C# (`csharp`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/csharp/syntaxes/csharp.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Content-Security-Policy (`csp`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- CSS (`css`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/af600487b1e94374d9f48f57cbf2cad24656b07f/extensions/css/syntaxes/css.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- CSV (`csv`): [mechatroner/vscode_rainbow_csv](https://github.com/mechatroner/vscode_rainbow_csv/blob/3bdafafa12940a75166089b64bdd80b1d3b071db/syntaxes/csv.tmLanguage.json), MIT. Copyright (c) 2017 Dmitry Ignatovich
- CUE (`cue`): [cue-lang/vscode-cue](https://github.com/cue-lang/vscode-cue/blob/63389986b37e0e16e1069a00dfa6da01ed9eccf5/extension/syntaxes/cue.tmLanguage.json), MIT. Original Work Copyright (c) 2019-2020 Andrew Hodges; Current Work and Modifications Copyright (c) 2020-present The CUE Authors
- Cypher (`cypher`): [adam-cowley/neo4j-vscode](https://github.com/adam-cowley/neo4j-vscode/blob/ad90d275ac76c740018e78f78722343f730270e0/cypher/cypher.tmLanguage), MIT. Copyright (c) 222 Adam Cowley
- D (`d`): [Pure-D/code-d](https://github.com/Pure-D/code-d/blob/71992a1a52a3025f3333e4025eee0f255a8cda03/syntaxes/d.json), MIT. Copyright (c) 2015 Jan Jurzitza
- D2 (`d2`): [d2lang/d2-vscode](https://github.com/d2lang/d2-vscode/blob/58897b746f06e5f10b8f74bca4f1dc5aaa5d12d7/syntaxes/d2.tmLanguage.json), BSD-3-Clause. Copyright 2022 Terrastruct, Inc.
- Dart (`dart`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/dart/syntaxes/dart.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- DAX (`dax`): [andrjohns/dax-grammar](https://github.com/andrjohns/dax-grammar/blob/3ff765295c346a983ec1f49212470e590854834d/syntaxes/dax.tmLanguage.json), MIT. Copyright (c) 2026 Andrew Johnson
- Desktop (`desktop`): [nico-castell/desktop-file-support](https://github.com/nico-castell/desktop-file-support/blob/63720f5f05313de22b68ecbd0ca3d3ed8ba57e7e/syntaxes/desktop.tmLanguage.json), MIT. Copyright (c) 2021 Nicolás Castellán
- Diff (`diff`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/adee2cd7662b957ffa2689084f5777fa1d664453/extensions/diff/syntaxes/diff.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Dockerfile (`docker`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/8270a86019db7551da42b71d15c6080a414d8c81/extensions/docker/syntaxes/docker.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- dotEnv (`dotenv`): [dotenv-org/dotenv-vscode](https://github.com/dotenv-org/dotenv-vscode/blob/3b4caf3398b3958b5fef8ef723c332eb1f30dfbb/syntaxes/dotenv.tmLanguage.json), MIT. Copyright (c) 2022 Scott Motte
- Dream Maker (`dream-maker`): [gbasood/vscode-atomic-dreams](https://github.com/gbasood/vscode-atomic-dreams/blob/22d2bf0325f65697ea542856280f66e9e098f4a2/syntaxes/dm.tmLanguage.json), MIT. Copyright (c) 2016 Pieter-Jan Briers, Kyle J. Kemp; upstream; port itself has no licence
- Edge (`edge`): [edge-js/edge-vscode](https://github.com/edge-js/edge-vscode/blob/04352c41981ca664598674556afa63bd393a10f3/syntaxes/edge.tmLanguage.json), MIT. Copyright 2022 Harminder Virk, contributors
- Elixir (`elixir`): [expert-lsp/vscode-expert](https://github.com/expert-lsp/vscode-expert/blob/fdf97f9ca21d4f7d7e7d06af9b1404b2919089c9/syntaxes/elixir.json), Apache-2.0
- `elixir-heex`: [phoenixframework/vscode-phoenix](https://github.com/phoenixframework/vscode-phoenix/blob/f95bb7647fa0946c5323eded92ba94692b7fddc1/syntaxes/elixir-heex.json), MIT. Copyright (c) 2021 Marlus Saraiva
- Elm (`elm`): [elm-tooling/elm-language-client-vscode](https://github.com/elm-tooling/elm-language-client-vscode/blob/c70351314682c2e0fae8a402ebb301da79821c37/syntaxes/elm-syntax.json), MIT. Copyright (c) 2019 Kolja Lampe
- Emacs Lisp (`emacs-lisp`): [Alhadis/language-emacs-lisp](https://github.com/Alhadis/language-emacs-lisp/blob/672b894da554dcddf5cec07360f72b2b5644ccdb/grammars/emacs-lisp.cson), ISC. Copyright (c) 2016-2026, John Gardner
- @env-spec (`env-spec`): [dmno-dev/varlock](https://github.com/dmno-dev/varlock/blob/d7e93f4b650f840cb762e76deda8049e87ef58fa/packages/vscode-plugin/syntaxes/env-spec.tmLanguage.json), MIT. Copyright (c) 2026 DMNO Inc.
- ERB (`erb`): [textmate/ruby.tmbundle](https://github.com/textmate/ruby.tmbundle/blob/ecf0f1df23984bcff9b51552e35d9696cb0d9539/Syntaxes/HTML%20(Ruby%20-%20ERB).tmLanguage), LicenseRef-TextMate-bundle-grant
- Erlang (`erlang`): [erlang-ls/grammar](https://github.com/erlang-ls/grammar/blob/8df6adfdd56a378615a5c15c44f8d574461486f4/Erlang.plist), Apache-2.0
- `es-tag-css`: [0x00000001A/es6-string-html](https://github.com/0x00000001A/es6-string-html/blob/b8f51210b53ce64e789949d4be33b7ecb42cf177/syntaxes/es6-inline-css.json), MIT. Copyright (c) 2018 Tobimori (Victor Novikov)
- `es-tag-glsl`: [0x00000001A/es6-string-html](https://github.com/0x00000001A/es6-string-html/blob/b8f51210b53ce64e789949d4be33b7ecb42cf177/syntaxes/es6-inline-glsl.json), MIT. Copyright (c) 2018 Tobimori (Victor Novikov)
- `es-tag-graphql`: [graphql/graphiql](https://github.com/graphql/graphiql/blob/eb899578a6b05858436305ad39292755ec66076c/packages/vscode-graphql-syntax/grammars/graphql.js.json), MIT. Copyright (c) GraphQL Contributors
- `es-tag-html`: [0x00000001A/es6-string-html](https://github.com/0x00000001A/es6-string-html/blob/b8f51210b53ce64e789949d4be33b7ecb42cf177/syntaxes/es6-inline-html.json), MIT. Copyright (c) 2018 Tobimori (Victor Novikov)
- `es-tag-sql`: [frigus02/vscode-sql-tagged-template-literals](https://github.com/frigus02/vscode-sql-tagged-template-literals/blob/80e8ddcb034a3bc66382789d2ca251d0266a9f56/extension-syntax-only/syntaxes/grammar.json), MIT. Copyright (c) 2019 Jan Kühle
- `es-tag-xml`: [0x00000001A/es6-string-html](https://github.com/0x00000001A/es6-string-html/blob/b8f51210b53ce64e789949d4be33b7ecb42cf177/syntaxes/es6-inline-xml.json), MIT. Copyright (c) 2018 Tobimori (Victor Novikov)
- FALSE (`false`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Fennel (`fennel`): [kongeor/vsc-fennel](https://github.com/kongeor/vsc-fennel/blob/664148923d7bd72531120d0cba712c6dba6f698d/syntaxes/fennel.tmLanguage.json), MIT. Copyright © 2021 Kostas Georgiadis and contributors
- Fish (`fish`): [bmalehorn/vscode-fish](https://github.com/bmalehorn/vscode-fish/blob/8288b88c46ebe1ef2876fd4275450fc80c5a176a/syntaxes/fish.tmLanguage.json), MIT. Copyright (c) 2019 Brian Malehorn; Copyright (c) 2018 Aaron Sky; Copyright (c) 2017 Sebastian Wiesner
- Fluent (`fluent`): [macabeus/vscode-fluent](https://github.com/macabeus/vscode-fluent/blob/8544ea296a7769a359f43ddff4dc4b6c61f5cf59/syntaxes/fluent.tmLanguage.json), MIT. Copyright (c) 2021 macabeus
- Fortran (Fixed Form) (`fortran-fixed-form`): [fortran-lang/vscode-fortran-support](https://github.com/fortran-lang/vscode-fortran-support/blob/002eaa90668fd7d63cd073e8ca21b1388357ed62/syntaxes/fortran_fixed-form.tmLanguage.json), MIT. Copyright (c) 2017-2022 The Fortran Programming Language
- Fortran (Free Form) (`fortran-free-form`): [fortran-lang/vscode-fortran-support](https://github.com/fortran-lang/vscode-fortran-support/blob/f5fbf935d709e165922b307885a6106e32624018/syntaxes/fortran_free-form.tmLanguage.json), MIT. Copyright (c) 2017-2022 The Fortran Programming Language
- F# (`fsharp`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/e6cffb21362b6d7addb977ff7db14f0681228780/extensions/fsharp/syntaxes/fsharp.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- GDResource (`gdresource`): [godotengine/godot-vscode-plugin](https://github.com/godotengine/godot-vscode-plugin/blob/e7e2d0439dea0fb3a568378554c81e0a17348a84/syntaxes/GDResource.tmLanguage.json), MIT. Copyright (c) 2016-2022 The Godot Engine community
- GDScript (`gdscript`): [godotengine/godot-vscode-plugin](https://github.com/godotengine/godot-vscode-plugin/blob/3f2860fd76c591a6010f0d35220490933e41d01d/syntaxes/GDScript.tmLanguage.json), MIT. Copyright (c) 2016-2022 The Godot Engine community
- GDShader (`gdshader`): [godotengine/godot-vscode-plugin](https://github.com/godotengine/godot-vscode-plugin/blob/e7e2d0439dea0fb3a568378554c81e0a17348a84/syntaxes/GDShader.tmLanguage.json), MIT. Copyright (c) 2016-2022 The Godot Engine community
- Genie (`genie`): [vala-lang/vala-vscode](https://github.com/vala-lang/vala-vscode/blob/8f825e95648326df2572d0522632251cdff4a43b/syntaxes/genie.YAML-tmLanguage), MIT. Copyright (c) 2019 Jeremy Philippe
- Gherkin (`gherkin`): [alexkrechik/VSCucumberAutoComplete](https://github.com/alexkrechik/VSCucumberAutoComplete/blob/ecd2b1243e1419c358420fc238e33f417a091a8b/syntaxes/feature.tmLanguage.json), MIT. Copyright (c) 2018 Alexander Krechik
- Git (`git`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Git Commit Message (`git-commit`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/f8c3f89468fea14103d8790d59ea8594d6e644eb/extensions/git-base/syntaxes/git-commit.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Git Rebase Message (`git-rebase`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/e95c74c4c7af876e79ec58df262464467c06df28/extensions/git-base/syntaxes/git-rebase.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Gleam (`gleam`): [gleam-lang/vscode-gleam](https://github.com/gleam-lang/vscode-gleam/blob/aa487ed82aeaec8dbac62e796689daf55abf1aa9/syntaxes/gleam.tmLanguage.json), Apache-2.0. Copyright 2016 - present Louis Pilfold
- Glimmer JS (`glimmer-js`): [lifeart/vsc-ember-syntax](https://github.com/lifeart/vsc-ember-syntax/blob/ccc64bca7e79a8c74e982de0da3c47bd1b01544b/syntaxes/source.gjs.json), MIT. Copyright (c) 2025 Alex Kanunnikov
- Glimmer TS (`glimmer-ts`): [lifeart/vsc-ember-syntax](https://github.com/lifeart/vsc-ember-syntax/blob/ccc64bca7e79a8c74e982de0da3c47bd1b01544b/syntaxes/source.gts.json), MIT. Copyright (c) 2025 Alex Kanunnikov
- GLSL (`glsl`): [GeForceLegend/vscode-glsl](https://github.com/GeForceLegend/vscode-glsl/blob/16e454760bc76cdc5858ee9083f17d9ed23c351e/syntaxes/glsl.tmLanguage.json), MIT. Copyright (c) 2021 GeForceLegend
- GN (`gn`): [google/gn-language-server](https://github.com/google/gn-language-server/blob/a77b96900dd5ad6395294e34c2c5833cc89d5af0/vscode-gn/syntaxes/gn.tmLanguage.json), Apache-2.0
- Gnuplot (`gnuplot`): [mattfoster/gnuplot-tmbundle](https://github.com/mattfoster/gnuplot-tmbundle/blob/1950830563977a831eb127e4f92307dbf43830cb/Syntaxes/gnuplot.tmLanguage), MIT. Copyright 2008 Matt Foster
- Go (`go`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/go/syntaxes/go.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- GraphQL (`graphql`): [prisma-labs/vscode-graphql](https://github.com/prisma-labs/vscode-graphql/blob/4569aef2364b42b6acd8188e4a6ca9b0ba3c6a1d/grammars/graphql.json), MIT. Copyright (c) 2018 Prisma Data Services &lt;support@prisma.io>
- Groovy (`groovy`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/8fdf170a0850c1cc027382f31650aaf300d3ae2a/extensions/groovy/syntaxes/groovy.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Hack (`hack`): [slackhq/vscode-hack](https://github.com/slackhq/vscode-hack/blob/f92d6a49ce03a4ed16d342e6bd9e8be65af0b623/syntaxes/hack.json), MIT. Copyright (c) 2016-present Pranay Agarwal; Copyright (c) 2016-present Slack Technologies, Inc.
- Ruby Haml (`haml`): [karuna/haml-vscode](https://github.com/karuna/haml-vscode/blob/aa45415aefd691af0a501ea4f98e434490623e0d/syntaxes/haml.json), MIT
- Handlebars (`handlebars`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/af600487b1e94374d9f48f57cbf2cad24656b07f/extensions/handlebars/syntaxes/Handlebars.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Haskell (`haskell`): [octref/language-haskell](https://github.com/octref/language-haskell/blob/ae87982aac2bf5cf6334c067e49c5ec8fc08b871/syntaxes/haskell.json), BSD-3-Clause. Copyright (c) 2017 Justus Adam
- Haxe (`haxe`): [vshaxe/haxe-TmLanguage](https://github.com/vshaxe/haxe-TmLanguage/blob/7f2e6feda8aa74ae5edebb04607f63f762bfc365/haxe.YAML-tmLanguage), MIT. Copyright (c) 2017 vshaxe contributors
- HashiCorp HCL (`hcl`): [hashicorp/syntax](https://github.com/hashicorp/syntax/blob/2ec7cd10c9d6134e836bf85eb0f5aa010512bff4/syntaxes/hcl.tmGrammar.json), MPL-2.0. Copyright IBM Corp. 2026
- HEEx (`heex`): [phoenixframework/vscode-phoenix](https://github.com/phoenixframework/vscode-phoenix/blob/0596ae61db425a2669259322d7966c9b2ed45772/syntaxes/heex.json), MIT. Copyright (c) 2021 Marlus Saraiva
- Hjson (`hjson`): [hjson/textmate-hjson](https://github.com/hjson/textmate-hjson/blob/196075169c9a9f9ab04c8e7423b67ea72c976237/Syntaxes/Hjson.tmLanguage), MIT. Copyright (c) 2014 Christian Zangl
- HLSL (`hlsl`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/efa12b2f49ec6ee84ed1e7bbd948808efec452f6/extensions/hlsl/syntaxes/hlsl.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- HTTP Public-Key-Pins (`hpkp`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- HTTP Strict-Transport-Security (`hsts`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- HTML (`html`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/45324363153075dab0482312ae24d8c068d81e4f/extensions/html/syntaxes/html.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- HTML (Derivative) (`html-derivative`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/4064f172528461afc6944383d07521f6a30da89c/extensions/html/syntaxes/html-derivative.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- HTTP (`http`): [Huachao/vscode-restclient](https://github.com/Huachao/vscode-restclient/blob/6649589e4d3f97d9c0d68a4f7ffe03fa2919c4df/syntaxes/http.tmLanguage.json), MIT. Copyright (c) 2016 - present Huachao Mao
- Hurl (`hurl`): [nikeee/language-hurl](https://github.com/nikeee/language-hurl/blob/dec5d90bea8a13d21fd8365d5a0d2d35453653c1/grammars/hurl.tmlanguage.json), MIT. package.json only; no copyright line; package.json author: Niklas Mollenhauer
- HXML (`hxml`): [vshaxe/haxe-TmLanguage](https://github.com/vshaxe/haxe-TmLanguage/blob/365040ca52f480c5a9d7bfe87aaaead06fc08fed/hxml.YAML-tmLanguage), MIT. Copyright (c) 2017 vshaxe contributors
- Hy (`hy`): [hylang/vscode-hy](https://github.com/hylang/vscode-hy/blob/8f99630793b7483cf4cac10a655da6fed08a4f9f/syntaxes/hy.tmLanguage.json), MIT. Copyright (c) 2022 Caleb Figgers
- IchigoJam BASIC (`ichigojam`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Imba (`imba`): [imba/imba](https://github.com/imba/imba/blob/183643518e567f0e125046b47b6d81f1aa7bdbb1/packages/vscode-imba/syntaxes/imba.tmLanguage.json), MIT. Copyright (c) 2015-present Sindre Aarsaether
- INI (`ini`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/8fdf170a0850c1cc027382f31650aaf300d3ae2a/extensions/ini/syntaxes/ini.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Janet (`janet`): [janet-lang/vscode-janet](https://github.com/janet-lang/vscode-janet/blob/6fb796cb21703b3aef315342945c476af20dc236/syntaxes/janet.tmLanguage), MIT. Copyright (c) 2020 Calvin Rose and contributors
- Java (`java`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/java/syntaxes/java.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- JavaDoc (`javadoc`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- JavaScript (`javascript`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/210541906e5a96ab39f9c753f921b1bd35f4138b/extensions/javascript/syntaxes/JavaScript.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Java stack trace (`javastacktrace`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Jexl (`jexl`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Jinja (`jinja`): [samuelcolvin/jinjahtml-vscode](https://github.com/samuelcolvin/jinjahtml-vscode/blob/84c3842533516c653129244d035ce566a1352a89/syntaxes/jinja.tmLanguage.json), MIT. Copyright (c) 2018 - 2022 Samuel Colvin and other Contributors
- `jinja-html`: [samuelcolvin/jinjahtml-vscode](https://github.com/samuelcolvin/jinjahtml-vscode/blob/84c3842533516c653129244d035ce566a1352a89/syntaxes/jinja-html.tmLanguage.json), MIT. Copyright (c) 2018 - 2022 Samuel Colvin and other Contributors
- Jison (`jison`): [cdibbs/language-jison](https://github.com/cdibbs/language-jison/blob/9d4cb4b044832320a51fabb6e533fc299425f552/grammars/jison.cson), MIT. Copyright © 2014–2017 Chris Dibbern
- jq (`jq`): [wader/vscode-jq](https://github.com/wader/vscode-jq/blob/467413cdb54dbbf89c1820fbcceb628b0a3f420a/syntaxes/jq.tmLanguage.json), MIT. Copyright (c) 2021 Mattias Wadman
- JSON (`json`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/d6af4893ed9a3545163a4cb748fa5548bd1e51a5/extensions/json/syntaxes/JSON.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- JSON5 (`json5`): [mrmlnc/vscode-json5](https://github.com/mrmlnc/vscode-json5/blob/e884b89929103ff009322c393080ff45a4544e88/syntaxes/json5.json), MIT. Copyright (c) Denis Malinochkin
- JSON with Comments (`jsonc`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/0adddd82816db666c52038e8277312dc55da2756/extensions/json/syntaxes/JSONC.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- JSON Lines (`jsonl`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/0adddd82816db666c52038e8277312dc55da2756/extensions/json/syntaxes/JSONL.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Jsonnet (`jsonnet`): [heptio/vscode-jsonnet](https://github.com/heptio/vscode-jsonnet/blob/39088f9cde9f483c8e0efeb67a3fd561cd873aad/syntaxes/jsonnet.tmLanguage.json), Apache-2.0
- JSSM (`jssm`): [StoneCypher/sublime-jssm](https://github.com/StoneCypher/sublime-jssm/blob/2be02a59d284229bbbfb3dc6c2bdcec9b2c263ef/jssm.tmLanguage), MIT. Copyright (c) 2017 John Haugeland
- JavaScript stack trace (`jsstacktrace`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- JSX (`jsx`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/210541906e5a96ab39f9c753f921b1bd35f4138b/extensions/javascript/syntaxes/JavaScriptReact.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Julia (`julia`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/af600487b1e94374d9f48f57cbf2cad24656b07f/extensions/julia/syntaxes/julia.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Just (`just`): [nefrob/vscode-just](https://github.com/nefrob/vscode-just/blob/2253973135a5cdc34e44df876fecd30aff605150/syntaxes/just.tmLanguage.json), MIT. Copyright (c) 2024 Robert Neff
- KDL (`kdl`): [kdl-org/vscode-kdl](https://github.com/kdl-org/vscode-kdl/blob/b986286d526d3dba7f5121956a52ce300c3418f0/syntaxes/kdl.tmLanguage.json), Apache-2.0
- Keepalived (`keepalived`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Keyman (`keyman`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Kotlin (`kotlin`): [fwcd/vscode-kotlin](https://github.com/fwcd/vscode-kotlin/blob/626e20d5c51a4379c4c0ee293aa89e58b5232aec/syntaxes/kotlin.tmLanguage.json), MIT. Copyright (c) 2016 George Fraser; Copyright (c) 2018 fwcd
- KuMir (`kumir`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Kusto (`kusto`): [rosshamish/kuskus](https://github.com/rosshamish/kuskus/blob/2a5d25aa9e1680b90e77b2477d710d11af8fcd88/kusto-syntax-highlighting/syntaxes/kusto.tmLanguage.json), Apache-2.0. no copyright line in LICENSE; README: forked from josin/kusto-syntax-highlighting, original author Josef Sin
- LaTeX (`latex`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/latex/syntaxes/LaTeX.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Latte (`latte`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Lean 4 (`lean`): [leanprover/vscode-lean4](https://github.com/leanprover/vscode-lean4/blob/2ca585c47d447682452bd72f528feffd03ef4971/vscode-lean4/syntaxes/lean4.json), Apache-2.0
- Less (`less`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/03dc55030b3b2b5c4779d4ac1e2e46cd1f5a6b7c/extensions/less/syntaxes/less.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Liquid (`liquid`): [Shopify/liquid-tm-grammar](https://github.com/Shopify/liquid-tm-grammar/blob/099adcf0d4beacd078a22432eaeab08d6f1e6da5/grammars/liquid.tmLanguage.json), MIT. Copyright 2022-present, Shopify Inc.
- LLVM IR (`llvm`): [llvm/llvm-project](https://github.com/llvm/llvm-project/blob/932a5ca59564c9e5fe15e21b13d25e67b1ababb6/llvm/utils/vscode/llvm/syntaxes/ll.tmLanguage.yaml), Apache-2.0 WITH LLVM-exception. no copyright line; LLVM Project
- Log file (`log`): [emilast/vscode-logfile-highlighter](https://github.com/emilast/vscode-logfile-highlighter/blob/d3de1dfef09b6a071d82a8c36c9fc24f9b08a5e0/syntaxes/log.tmLanguage), MIT. Copyright (c) 2015 emilast
- Logo (`logo`): [textmate/logo.tmbundle](https://github.com/textmate/logo.tmbundle/blob/3205e987ed2a2aa11accdd55a7d094832441f89c/Syntaxes/Logo.tmLanguage), LicenseRef-TextMate-bundle-grant
- Lua (`lua`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/c8fdd1650c06321d687ddfd1eff06aae4b616256/extensions/lua/syntaxes/lua.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Luau (`luau`): [JohnnyMorganz/Luau.tmLanguage](https://github.com/JohnnyMorganz/Luau.tmLanguage/blob/526755d5c55faf38b0ed35f4ab8eb4d0f750fb06/Luau.tmLanguage), MIT. Copyright (c) JohnnyMorganz; Copyright (c) Microsoft Corporation
- Macaulay2 (`macaulay2`): [Macaulay2/language-macaulay2](https://github.com/Macaulay2/language-macaulay2/blob/a8e2de9159e14994590d8149d3eff40b5dd01c4d/grammars/macaulay2.tmLanguage.json), MIT. Copyright (c) 2017 marks1024; Copyright (c) 2019 Corey Harris; Copyright (c) 2020 Mahrud Sayrafi; Copyright (c) 2025-2026 The Macaulay2 Authors
- `macaulay2-simpledoc`: [Macaulay2/language-macaulay2](https://github.com/Macaulay2/language-macaulay2/blob/a8e2de9159e14994590d8149d3eff40b5dd01c4d/grammars/simpledoc.tmLanguage.json), MIT. Copyright (c) 2017 marks1024; Copyright (c) 2019 Corey Harris; Copyright (c) 2020 Mahrud Sayrafi; Copyright (c) 2025-2026 The Macaulay2 Authors
- Makefile (`make`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/91db8ea85fee30ebb3c7a5e7939aa2a8d79811c5/extensions/make/syntaxes/make.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Markdown (`markdown`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/6d8ab9737d58fc5eaf07e2ae6553b38183a5de47/extensions/markdown-basics/syntaxes/markdown.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- `markdown-nix`: [nix-community/vscode-nix-ide](https://github.com/nix-community/vscode-nix-ide/blob/e2aff510787a01beb97c6227adbb96e38a60fac4/dist/injection.json), MIT. Copyright (c) 2020 noor
- `markdown-vue`: [vuejs/language-tools](https://github.com/vuejs/language-tools/blob/784dd56026e07f1dadb9ef2498418eccbb3dee29/extensions/vscode/syntaxes/markdown-vue.json), MIT. Copyright (c) 2021-present Johnson Chu
- Marko (`marko`): [marko-js/language-server](https://github.com/marko-js/language-server/blob/4f2c7a0becf07cabc8eb5353936a0df6a0ad8fcb/packages/vscode/syntaxes/marko.tmLanguage.json), MIT. Copyright 2022 eBay Inc.
- MATLAB (`matlab`): [mathworks/MATLAB-Language-grammar](https://github.com/mathworks/MATLAB-Language-grammar/blob/69dbf20c1eb19efd629c0438a2a493e60617e8de/Matlab.tmbundle/Syntaxes/MATLAB.tmLanguage), BSD-2-Clause. Copyright 2018 The MathWorks, Inc.
- MDC (`mdc`): [nuxt-content/vscode-mdc](https://github.com/nuxt-content/vscode-mdc/blob/97c4924c847eea22e50188a5127d893262a66019/syntaxes/mdc.standalone.tmLanguage.json), MIT. Copyright (c) 2016-2022 Comark team and contributors
- MDX (`mdx`): [wooorm/markdown-tm-language](https://github.com/wooorm/markdown-tm-language/blob/c78b1e5df644d24fa76716bbe26f4b48a6fc1610/source.mdx.tmLanguage), MIT. Copyright (c) Titus Wormer &lt;tituswormer@gmail.com>
- MEL (`mel`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Mermaid (`mermaid`): [bpruitt-goddard/vscode-mermaid-syntax-highlight](https://github.com/bpruitt-goddard/vscode-mermaid-syntax-highlight/blob/8b62f487cb7a89afcd152febfbf47f5d4787657f/syntaxes/mermaid.tmLanguage.yaml), MIT. Copyright (c) 2018 Brian Pruitt-Goddard
- MIPS Assembly (`mipsasm`): [textmate/mips.tmbundle](https://github.com/textmate/mips.tmbundle/blob/eb7601016a109bf912a48a1c21988f3c4a59fb3a/Syntaxes/MIPS.tmLanguage), LicenseRef-TextMate-bundle-grant
- Mojo (`mojo`): [modular/vscode-mojo](https://github.com/modular/vscode-mojo/blob/7661e4e6157718ab1ecc700441138738f4fcbc9b/syntaxes/mojo.syntax.json), Apache-2.0
- MoonBit (`moonbit`): [moonbitlang/moonbit-tmLanguage](https://github.com/moonbitlang/moonbit-tmLanguage/blob/a118f076e4bc624d4d914c431c78664e21fe0d2c/grammars/moonbit.tmLanguage.json), Apache-2.0
- Move (`move`): [damirka/move-syntax](https://github.com/damirka/move-syntax/blob/01aeb9284635195a4861cfa7d46759320bb6609c/syntaxes/move.tmLanguage.json), MIT. Copyright 2021 Damir Shamanaev
- Naninovel Script (`naniscript`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Narrat Language (`narrat`): [liana-p/narrat-syntax-highlighting-vscode](https://github.com/liana-p/narrat-syntax-highlighting-vscode/blob/00d4b410338fc50ca0ce77a1f7e873c1fb66d376/syntaxes/narrat.tmLanguage.yaml), MIT. Copyright (c) 2020 Liana Pigeot
- Nextflow (`nextflow`): [nextflow-io/vscode-language-nextflow](https://github.com/nextflow-io/vscode-language-nextflow/blob/928fc02dd8d082d489a5cec0c019268894719339/syntaxes/nextflow.tmLanguage.json), MIT. Copyright (c) 2018 Paolo Di Tommaso
- Nextflow Groovy (`nextflow-groovy`): [nextflow-io/vscode-language-nextflow](https://github.com/nextflow-io/vscode-language-nextflow/blob/928fc02dd8d082d489a5cec0c019268894719339/syntaxes/groovy.tmLanguage.json), MIT. Copyright (c) 2018 Paolo Di Tommaso
- Nginx (`nginx`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Nim (`nim`): [pragmagic/vscode-nim](https://github.com/pragmagic/vscode-nim/blob/0272a0544ddf147fde98f8a8f2b624b7dcb19eb3/syntaxes/nim.json), MIT. Copyright (c) Xored Software Inc.
- Nix (`nix`): [nix-community/vscode-nix-ide](https://github.com/nix-community/vscode-nix-ide/blob/effbf3494a43250a537834805b305793994b9ca8/dist/nix.tmLanguage.json), MIT. Copyright (c) 2020 noor
- NSIS (`nsis`): [idleberg/nsis-org](https://github.com/idleberg/nsis-org/blob/2213671bf9c8cb5466602a84e34cb69ceab5d460/packages/textmate/data/nsis.json), MIT
- nushell (`nushell`): [nushell/vscode-nushell-lang](https://github.com/nushell/vscode-nushell-lang/blob/48228f6470840cf205c2291bc6d97ada699d6fe5/syntaxes/nushell.tmLanguage.json), MIT. Copyright (c) 2019 - 2023 The Nushell Project Developers
- Objective-C (`objective-c`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/bd1abe08c38bb5deccf65610f8f3c03d2338d20d/extensions/objective-c/syntaxes/objective-c.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Objective-C++ (`objective-cpp`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/bd1abe08c38bb5deccf65610f8f3c03d2338d20d/extensions/objective-c/syntaxes/objective-c++.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- OCaml (`ocaml`): [reasonml-editor/vscode-reasonml](https://github.com/reasonml-editor/vscode-reasonml/blob/14af625ec50ed9968b957b4d6336c5338d81af45/syntaxes/ocaml.json), Apache-2.0
- Odin (`odin`): [DanielGavin/ols](https://github.com/DanielGavin/ols/blob/d26a19b38c581e28f67609cbb2d5ac933a9373d1/editors/vscode/syntaxes/odin.tmLanguage.json), MIT. Copyright (c) 2021 Daniel Gavin
- OpenSCAD (`openscad`): [tbuser/openscad.tmbundle](https://github.com/tbuser/openscad.tmbundle/blob/5962175ed355c2d58dc1991801c229809363e999/Syntaxes/OpenSCAD.tmLanguage), MIT. Copyright (c) 2017 Tony Buser
- Org Markup (`org`): [jkitchin/scimax_vscode](https://github.com/jkitchin/scimax_vscode/blob/01f1568103afc7b221b24ae0fca209d12e9fed04/syntaxes/org.tmLanguage.json), MIT. Copyright (c) 2024 John Kitchin
- PARI/GP (`parigp`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Parser3 (`parser`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Pascal (`pascal`): [alefragnani/vscode-language-pascal](https://github.com/alefragnani/vscode-language-pascal/blob/f2d6345bd9fe83932f4d04fcacf98ce7d74b8034/syntaxes/pascal.tmLanguage), MIT. Copyright (c) 2015 Alessandro Fragnani
- PC-Axis (`pcaxis`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Perl (`perl`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/e637ff1bf7f481134849625e982ec80df9b35bc8/extensions/perl/syntaxes/perl.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- PHP (`php`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/php/syntaxes/php.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- PHPDoc (`phpdoc`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Pkl (`pkl`): [apple/pkl.tmbundle](https://github.com/apple/pkl.tmbundle/blob/0336700287b5057b4f356fcd4d050d2cbf4d279a/Syntaxes/pkl.tmLanguage), Apache-2.0
- PL/SQL (`plsql`): [zabel-xyz/plsql-language](https://github.com/zabel-xyz/plsql-language/blob/256a6b8f04f2bdc5e60ce921646a5068957078d7/syntaxes/plsql.tmLanguage), MIT. Copyright (c) 2018 zabel-xyz
- Gettext PO (`po`): [textmate/gettext.tmbundle](https://github.com/textmate/gettext.tmbundle/blob/08bb69558d82ada8d4f36b8869f871ce69014749/Syntaxes/Gettext.tmLanguage), LicenseRef-TextMate-bundle-grant
- Polar (`polar`): [osohq/polar-grammar](https://github.com/osohq/polar-grammar/blob/1a87b3a7f2b47aea681a0f627b2297f77171d1c3/syntaxes/polar.tmLanguage.json), Apache-2.0
- PostCSS (`postcss`): [vuejs/vetur](https://github.com/vuejs/vetur/blob/8ccae3ba50b65837d4cd4acc71a3b84cd3bee27c/syntaxes/vue-postcss.json), MIT. Copyright (c) 2017 Pine Wu
- PowerQuery (`powerquery`): [microsoft/powerquery-language](https://github.com/microsoft/powerquery-language/blob/eed9810b5f78dfb63319bdbce80bca50419dfa50/PowerQuery.tmLanguage.json), MIT. Copyright (c) Microsoft Corporation. All rights reserved.
- PowerShell (`powershell`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/af600487b1e94374d9f48f57cbf2cad24656b07f/extensions/powershell/syntaxes/powershell.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Prisma (`prisma`): [prisma/language-tools](https://github.com/prisma/language-tools/blob/4de311a3031b83ad295402c7ae4a14995fac06ce/packages/vscode/syntaxes/prisma.tmLanguage.json), Apache-2.0
- Prolog (`prolog`): [arthwang/vsc-prolog](https://github.com/arthwang/vsc-prolog/blob/5e15f731d5ef8e0f3974589b84ddefe6a2bf78c7/syntaxes/prolog.swi.tmLanguage.json), MIT. Copyright (c) 2017 Arthur Wang
- Protocol Buffer 3 (`proto`): [zxh0/vscode-proto3](https://github.com/zxh0/vscode-proto3/blob/274be763ecae7055505354b44f4892a2669e1da8/syntaxes/proto3.tmLanguage.json), MIT. Copyright (c) 2016
- Pug (`pug`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/6ac83c7c7dda9f27ca1fe9d98675253e010b75d1/extensions/pug/syntaxes/pug.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Puppet (`puppet`): [octref/puppet-vscode](https://github.com/octref/puppet-vscode/blob/42e02ef6c02aefb0dcf03f8367fdc106d7213a6c/syntaxes/puppet.tmLanguage), Apache-2.0
- Pure (`pure`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- PureScript (`purescript`): [nwolverson/vscode-language-purescript](https://github.com/nwolverson/vscode-language-purescript/blob/b7641936190d6d8eb346660284dab3a5d1cc636f/syntaxes/purescript.json), MIT. Copyright (c) 2015 Nicholas Wolverson; Copyright (c) 2014 Darin Morrison; Copyright (c) 2015 Atom-Haskell
- Python (`python`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/cf4c9e469d521fa5f33353737e8157eb0789ad02/extensions/python/syntaxes/MagicPython.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- QML (`qml`): [seanwu1105/vscode-qt-for-python](https://github.com/seanwu1105/vscode-qt-for-python/blob/51408001e908800c00ce9f68f66e511545ea29fe/syntaxes/qml.tmLanguage.json), MIT. Copyright (c) 2022 Shuang Wu
- QML Directory (`qmldir`): [seanwu1105/vscode-qt-for-python](https://github.com/seanwu1105/vscode-qt-for-python/blob/b301e7b18493ba59c4f52e49c3f73b6cd23d4c4b/syntaxes/qmldir.tmLanguage.json), MIT. Copyright (c) 2022 Shuang Wu
- Qt Style Sheets (`qss`): [seanwu1105/vscode-qt-for-python](https://github.com/seanwu1105/vscode-qt-for-python/blob/f0a56a97d10f58ab7b4b6e2ab6ce34ca4c9d521d/syntaxes/qss.tmLanguage.json), MIT. Copyright (c) 2022 Shuang Wu
- R (`r`): [posit-dev/positron](https://github.com/posit-dev/positron/blob/c4d6bab60dd914427a2d47a4b64e75e025d94059/extensions/positron-r/syntaxes/r.tmGrammar.gen.json), MIT. Copyright (c) 2025 Posit Software, PBC
- Racket (`racket`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- Raku (`raku`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/8fdf170a0850c1cc027382f31650aaf300d3ae2a/extensions/perl/syntaxes/perl6.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- ASP.NET Razor (`razor`): [dotnet/razor](https://github.com/dotnet/razor/blob/743f32a68c61809b22fd84e8748c3686ef1bb8b8/src/Razor/src/Microsoft.VisualStudio.RazorExtension/EmbeddedGrammars/aspnetcorerazor.tmLanguage.json), MIT. Copyright (c) .NET Foundation and Contributors
- RBS (`rbs`): [soutaro/vscode-rbs-syntax](https://github.com/soutaro/vscode-rbs-syntax/blob/d945dc76ec7eee172c51eb8bea1f206aa2e52925/syntaxes/rbs.tmLanguage.json), MIT. Copyright (c) 2019 Seiei Miyagi and Soutaro Matsumoto
- Windows Registry Script (`reg`): [mihai-vlc/reg-vscode](https://github.com/mihai-vlc/reg-vscode/blob/896096fc6756329d82c71a913663a1c0ac678f74/syntaxes/reg.tmLanguage), MIT. Copyright (c) 2020 Mihai Ionut Vilcu
- RegExp (`regexp`): [MagicStack/MagicPython](https://github.com/MagicStack/MagicPython/blob/c9b3409deb69acec31bbf7913830e93a046b30cc/grammars/MagicRegExp.tmLanguage), MIT. Copyright (c) 2015-present MagicStack Inc.  http://magic.io
- Rel (`rel`): [relationalai-oss/rel_vscode](https://github.com/relationalai-oss/rel_vscode/blob/63dda4dee48c67b037357f47b562185484555ea9/syntaxes/rel.tmLanguage.json), MIT. README statement only; no copyright line; package.json author: Mohammad Dashti and Amy Tabor, support@relational.ai
- ReScript (`rescript`): [rescript-lang/rescript-vscode](https://github.com/rescript-lang/rescript-vscode/blob/1bf87b386e6331ca85459df3bc03b8e4c3fc50ab/grammars/rescript.tmLanguage.json), MIT
- Rhai (`rhai`): [rhaiscript/vscode-rhai](https://github.com/rhaiscript/vscode-rhai/blob/8dc915b5a098a042736e8e75ba2e9977d0a8018c/syntax/rhai.tmLanguage.json), MPL-2.0
- Rip (`rip`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- RISC-V (`riscv`): [zhuanhao-wu/vscode-riscv-support](https://github.com/zhuanhao-wu/vscode-riscv-support/blob/2736b60e45ff2ef738d784055e136cf38d6290cd/syntaxes/riscv.tmLanguage), MIT. Copyright (c) 2021 Zhuanhao Wu; Copyright (c) 2020 Darkhan Kubigenov
- Roboconf (`roboconf`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- RON (`ron`): [a5huynh/vscode-ron](https://github.com/a5huynh/vscode-ron/blob/5bd1140cb36212b610e17364dcaed4620764859f/syntaxes/ron.tmGrammar.json), MIT. Copyright 2019 Andrew Huynh
- ROS Interface (`rosmsg`): [jtbandes/ros-tmlanguage](https://github.com/jtbandes/ros-tmlanguage/blob/d8ae27bc0d04498c01cb8dc77bfe2884474d9aba/ROS%20Interface.tmLanguage.yaml), MIT. Copyright © Jacob Bandes-Storch
- RouterOS Script (`routeros`): [cperezabo/vscode-language-routeros](https://github.com/cperezabo/vscode-language-routeros/blob/a04cc709c1bdb212bd72354a89a31204c439d18f/syntaxes/routeros.tmLanguage.json), MIT. Copyright (c) 2017-2026 Cristián Pérez
- reStructuredText (`rst`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/48e93f756b764991ede33ad09781a863aca6907a/extensions/restructuredtext/syntaxes/rst.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Ruby (`ruby`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/af600487b1e94374d9f48f57cbf2cad24656b07f/extensions/ruby/syntaxes/ruby.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Rust (`rust`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/rust/syntaxes/rust.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- SAS (`sas`): [rpardee/sas](https://github.com/rpardee/sas/blob/49f6e733c6c0b918a2a825ca2f63dba704f3e8c0/syntaxes/sas.tmLanguage), MIT. Copyright (c) 2014 Roy Pardee
- Sass (`sass`): [TheRealSyler/vscode-sass-indented](https://github.com/TheRealSyler/vscode-sass-indented/blob/f0e50cfaca4b64a1d49f8d938f188d6fd0bcfb6f/syntaxes/sass.tmLanguage.json), MIT. Copyright (c) 2016-2019 Robin Bentley, 2019-present Leonard Grosoli; Copyright (c) 2011-2019 GitHub Inc. (atom/language-sass, 'Sass grammar definitions (Sass.json only)')
- Scala (`scala`): [scala/vscode-scala-syntax](https://github.com/scala/vscode-scala-syntax/blob/672fa16c64e12b2cc8b98da011411463968de727/syntaxes/Scala.tmLanguage.json), MIT. Copyright (c) 2018 Nicolas Stucki
- Scheme (`scheme`): [sjhuangx/vscode-scheme](https://github.com/sjhuangx/vscode-scheme/blob/4e21683666e1e2edfa21d040ecd427f628e7b5ff/syntaxes/scheme.tmLanguage), MIT. Copyright (c) 2016 Allen Huang
- SCSS (`scss`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/cf8d61ebd2f022f4ce8280171f0360d1fe0a206d/extensions/scss/syntaxes/scss.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- 1C (Query) (`sdbl`): [1c-syntax/vsc-language-1c-bsl](https://github.com/1c-syntax/vsc-language-1c-bsl/blob/c60d42089e5139942ff5b1db3a0a3ca8dd094ce6/syntaxes/1c-query.tmLanguage.json), MIT
- ShaderLab (`shaderlab`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/8fdf170a0850c1cc027382f31650aaf300d3ae2a/extensions/shaderlab/syntaxes/shaderlab.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Shell (`shellscript`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/9473445f7d3dcb5c579f42ece8b6c18c43c63ed3/extensions/shellscript/syntaxes/shell-unix-bash.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Shell Session (`shellsession`): [hronro/sublime-linguist-syntax](https://github.com/hronro/sublime-linguist-syntax/blob/9c84f1d69dbe89bc23292f129cf2d408a9c7afe1/syntaxes/ShellSession.tmLanguage), MIT. Copyright (c) 2022 Fengying Zhao(hronro)
- Slim (`slim`): [borama/vscode-ruby-slim](https://github.com/borama/vscode-ruby-slim/blob/20f7db574cb613a4bedee81ebf1194a9d311932a/syntaxes/slim.tmLanguage.json), MIT. Copyright (c) 2023 Matouš Borák
- `slim-interpolated-ruby`: [borama/vscode-ruby-slim](https://github.com/borama/vscode-ruby-slim/blob/d50472c4b73d953074b9f74bb27e48d0e99947a2/syntaxes/interpolated-ruby.json), MIT. Copyright (c) 2023 Matouš Borák
- GNU Smalltalk (`smalltalk`): [leocamello/vscode-smalltalk](https://github.com/leocamello/vscode-smalltalk/blob/241ae15a15643a7728ddf6c5c1771e340e731041/syntaxes/gnu-smalltalk.YAML-tmLanguage), MIT. Copyright (c) 2019 Leonardo Nascimento
- Smithy (`smithy`): [smithy-lang/smithy-vscode](https://github.com/smithy-lang/smithy-vscode/blob/8519847dab09ae702f7e019376cbe53e74a05cab/syntaxes/smithy.tmLanguage.json), Apache-2.0
- Solidity (`solidity`): [juanfranblanco/vscode-solidity](https://github.com/juanfranblanco/vscode-solidity/blob/54ae302551a095e3f34371bb15f654f574e10fac/syntaxes/solidity.json), MIT. Copyright (c) 2015-2025 Juan Blanco
- Closure Templates (`soy`): [mthadley/language-closure-templates](https://github.com/mthadley/language-closure-templates/blob/7caf3a1fad0245c4196d3766ba0f481762fbc92e/grammars/closure-templates.json), MIT. Copyright (c) 2017 Michael T. Hadley
- SPARQL (`sparql`): [stardog-union/stardog-vsc](https://github.com/stardog-union/stardog-vsc/blob/a1963c610cde0eab23c44fc01ab36652565524de/stardog-rdf-grammars/syntaxes/sparql.tmLanguage.json), Apache-2.0. no copyright line; Stardog Union
- Splunk Query Language (`splunk`): [arcsector/vscode-splunk-search-syntax](https://github.com/arcsector/vscode-splunk-search-syntax/blob/b1f68ff035950e6a98e0db4af1a338cb1c3c1858/syntaxes/splunk_search.tmLanguage), MIT. Copyright (c) [year] [fullname]
- SQL (`sql`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/af600487b1e94374d9f48f57cbf2cad24656b07f/extensions/sql/syntaxes/sql.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- SSH Config (`ssh-config`): [Alhadis/language-etc](https://github.com/Alhadis/language-etc/blob/9671ebe6e45b9fd95dbe8469b1892dc0aebc8fa6/grammars/ssh-config.cson), ISC. Copyright (c) 2018-2026, John Gardner
- Stata (`stata`): [kylebarron/language-stata](https://github.com/kylebarron/language-stata/blob/dd98de502bc1bf2a205f3f023afb98c7aa5b42ee/grammars/stata.json), MIT. Copyright (c) 2017 Kyle Barron
- Stylus (`stylus`): [d4rkr00t/language-stylus](https://github.com/d4rkr00t/language-stylus/blob/198a851f385aee857332f3ce5dd981ff67720ead/syntaxes/stylus.json), MIT. Copyright (c) 2016-present Stanislav Sysoev and Lei Chen
- SurrealQL (`surrealql`): [surrealdb/surrealql-grammar](https://github.com/surrealdb/surrealql-grammar/blob/6b4a5e9ecff4de90026e50e5e7950cc9c60402a2/syntaxes/surrealql.tmLanguage.json), Apache-2.0. Copyright © 2023 SurrealDB Ltd.
- Svelte (`svelte`): [sveltejs/language-tools](https://github.com/sveltejs/language-tools/blob/679d401cea29996264f7a5d4af3f8418a09f6a02/packages/svelte-vscode/syntaxes/svelte.tmLanguage.src.yaml), MIT. Copyright (c) 2020-Present [these people](https://github.com/sveltejs/language-tools/graphs/contributors)
- Swift (`swift`): [jtbandes/swift-tmlanguage](https://github.com/jtbandes/swift-tmlanguage/blob/2be007b6bc88e54a0edfd3c313ff31276edc923d/Swift.tmLanguage.yaml), MIT. Copyright 2023 Jacob Bandes-Storch
- SystemVerilog (`system-verilog`): [mshr-h/vscode-verilog-hdl-support](https://github.com/mshr-h/vscode-verilog-hdl-support/blob/e6a5a2b76055dd7acbdc7420060e0314cb86e8dd/syntaxes/systemverilog.tmLanguage.json), MIT. Copyright (c) 2016-2022 Masahiro H
- Systemd Units (`systemd`): [hangxingliu/vscode-systemd](https://github.com/hangxingliu/vscode-systemd/blob/62ace1156b5afa0ec9932e3a55cfc00c0123c457/src/syntax/systemd.tmLanguage), MIT. Copyright (c) 2021 Liu Yue
- T4 (VB) (`t4-vb`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- TalonScript (`talonscript`): [mrob95/vscode-TalonScript](https://github.com/mrob95/vscode-TalonScript/blob/91f3a6faaf926c02582f36ee155f2c4a02b9cc48/syntaxes/talon.tmLanguage.json), MIT. Copyright © 2020 Mike Roberts
- Tasl (`tasl`): [underlay/vscode-tasl](https://github.com/underlay/vscode-tasl/blob/dde4b7c0b762c2e667584095362dd49ebfacece7/syntaxes/tasl.tmLanguage.json), MIT. Copyright (c) 2021 underlay
- Tcl (`tcl`): [textmate/tcl.tmbundle](https://github.com/textmate/tcl.tmbundle/blob/f06f80144c01ff1e3836cef21cbac62f8e1c5df6/Syntaxes/Tcl.plist), LicenseRef-TextMate-bundle-grant
- Templ (`templ`): [templ-go/templ-vscode](https://github.com/templ-go/templ-vscode/blob/d0af70c97ed384e93892c46b93d622ffaba5d93c/syntaxes/templ.tmLanguage.json), MIT. Copyright (c) 2023 Adrian Hesketh
- Terraform (`terraform`): [hashicorp/syntax](https://github.com/hashicorp/syntax/blob/cc2b4d4fe389f14b8a13937f4e0d7b2811b57588/syntaxes/terraform.tmGrammar.json), MPL-2.0. Copyright IBM Corp. 2026
- TeX (`tex`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/7d8f6e4cf1742ed5c7353c4b86cbd17af4917436/extensions/latex/syntaxes/TeX.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- TOML (`toml`): [textmate/toml.tmbundle](https://github.com/textmate/toml.tmbundle/blob/e82b64c1e86396220786846201e9aa3f0a2d9ca2/Syntaxes/TOML.tmLanguage), LicenseRef-TextMate-bundle-grant
- TypeScript with Tags (`ts-tags`): , MIT. Copyright (c) 2021 Pine Wu; Copyright (c) 2023 Anthony Fu &lt;https://github.com/antfu>; tm-grammars' own
- TSRX (`tsrx`): [tsrx-org/tsrx](https://github.com/tsrx-org/tsrx/blob/d43aac0e58a555426606c3f7caff38f94b3ed9f8/grammars/textmate/tsrx.tmLanguage.json), MIT. Copyright (c) 2025 Dominic Gannaway
- TSV (`tsv`): [mechatroner/vscode_rainbow_csv](https://github.com/mechatroner/vscode_rainbow_csv/blob/00d4c947f1bbe6a4a73599bd97fb31bdfbe262f3/syntaxes/tsv.tmLanguage.json), MIT. Copyright (c) 2017 Dmitry Ignatovich
- TSX (`tsx`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/210541906e5a96ab39f9c753f921b1bd35f4138b/extensions/typescript-basics/syntaxes/TypeScriptReact.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Turtle (`turtle`): [stardog-union/stardog-vsc](https://github.com/stardog-union/stardog-vsc/blob/3f1364b08bdbf4b4d77f123682db7d2b708b2f6e/stardog-rdf-grammars/syntaxes/turtle.tmLanguage.json), Apache-2.0. no copyright line; Stardog Union
- Twig (`twig`): [mblode/vscode-twig-language-2](https://github.com/mblode/vscode-twig-language-2/blob/4bf96bc7aa6e5eefb6681384b090002b892d330e/src/syntaxes/twig.tmLanguage), MIT. Copyright (c) 2019 mblode
- TypeScript (`typescript`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/210541906e5a96ab39f9c753f921b1bd35f4138b/extensions/typescript-basics/syntaxes/TypeScript.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- TypeSpec (`typespec`): [microsoft/typespec](https://github.com/microsoft/typespec/blob/8e16f8cfffd431f2a04647f8f98bbc98e8f6fcd0/grammars/typespec.json), MIT. Copyright (c) Microsoft Corporation. All rights reserved.
- Typst (`typst`): [Myriad-Dreamin/tinymist](https://github.com/Myriad-Dreamin/tinymist/blob/6675f020fad3fd9405a172041dbc7b03ee7797e2/editors/vscode/package.json), Apache-2.0. Copyright 2023-2025 Myriad Dreamin, Nathan Varner
- UO Razor Script (`uorazor`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- URI (`uri`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- V (`v`): [vlang/vscode-vlang](https://github.com/vlang/vscode-vlang/blob/cd91c608ea6852ec2f258a3552d27d65f665f470/syntaxes/v.tmLanguage.json), MIT. Copyright (c) 2019 0x9ef
- Vala (`vala`): [vala-lang/vala-vscode](https://github.com/vala-lang/vala-vscode/blob/8f825e95648326df2572d0522632251cdff4a43b/syntaxes/vala.YAML-tmLanguage), MIT. Copyright (c) 2019 Jeremy Philippe
- Visual Basic (`vb`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/35d97bc7e439fce0f50f42074041ab2d8571b20a/extensions/vb/syntaxes/asp-vb-net.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- Verilog (`verilog`): [mshr-h/vscode-verilog-hdl-support](https://github.com/mshr-h/vscode-verilog-hdl-support/blob/67065883604b1b68a97ca33db22b1eb0c05553de/syntaxes/verilog.tmLanguage.json), MIT. Copyright (c) 2016-2022 Masahiro H
- Verse (`verse`): [simnJS/verse-grammar](https://github.com/simnJS/verse-grammar/blob/3abf18ec6e8d9fcbbb15be8183cb5b2cb6a621b8/grammars/verse.tmLanguage.json), MIT. Copyright (c) 2025 GAY Simon
- Veryl (`veryl`): [veryl-lang/veryl](https://github.com/veryl-lang/veryl/blob/46323d1a6e241b00e030f858fb9537db113baca4/support/vscode/syntaxes/veryl.tmLanguage.json), MIT. Copyright (c) 2022 Naoya Hatta &lt;dalance@gmail.com>
- VHDL (`vhdl`): [jonasjj/awesome-vhdl](https://github.com/jonasjj/awesome-vhdl/blob/b787559a47d64c7baf2a9ac0f4cac8e2e721cddc/syntaxes/vhdl.tmLanguage), MIT. Copyright (c) 2016
- Vim Script (`viml`): [dunstontc/viml](https://github.com/dunstontc/viml/blob/8762570fc7d6f1009a3c93efd2a337330d88b88e/syntaxes/viml.tmLanguage.json), MIT. Copyright (c) 2018 Clay Dunston &lt;dunstontc@gmail.com>
- Vue (`vue`): [vuejs/language-tools](https://github.com/vuejs/language-tools/blob/f01ca3d5dad2e0fa69a0179f0d55774fcb7cc4ac/extensions/vscode/syntaxes/vue.tmLanguage.json), MIT. Copyright (c) 2021-present Johnson Chu
- `vue-directives`: [vuejs/language-tools](https://github.com/vuejs/language-tools/blob/537381dbb704061de828e2f824974c36a9b14c08/extensions/vscode/syntaxes/vue.directives.tmLanguage.json), MIT. Copyright (c) 2021-present Johnson Chu
- Vue HTML (`vue-html`): [vuejs/vetur](https://github.com/vuejs/vetur/blob/53ee52746b1f26f44391c3764bc7bd06d4ddaa46/syntaxes/vue-html.tmLanguage.json), MIT. Copyright (c) 2017 Pine Wu
- `vue-interpolations`: [vuejs/language-tools](https://github.com/vuejs/language-tools/blob/537381dbb704061de828e2f824974c36a9b14c08/extensions/vscode/syntaxes/vue.interpolations.tmLanguage.json), MIT. Copyright (c) 2021-present Johnson Chu
- `vue-pug-raw-text`: [vuejs/language-tools](https://github.com/vuejs/language-tools/blob/edbec721958300568263b87f8a19def21937c4e9/extensions/vscode/syntaxes/vue-pug-raw-text.json), MIT. Copyright (c) 2021-present Johnson Chu
- `vue-sfc-style-variable-injection`: [vuejs/language-tools](https://github.com/vuejs/language-tools/blob/e85556a2e4bf0d6c981bdbd95c8a0b1e85e7ae8a/extensions/vscode/syntaxes/vue-sfc-style-variable-injection.json), MIT. Copyright (c) 2021-present Johnson Chu
- `vue-v-pre-html`: [vuejs/language-tools](https://github.com/vuejs/language-tools/blob/537381dbb704061de828e2f824974c36a9b14c08/extensions/vscode/syntaxes/vue.v-pre.html.tmLanguage.json), MIT. Copyright (c) 2021-present Johnson Chu
- `vue-v-pre-pug`: [vuejs/language-tools](https://github.com/vuejs/language-tools/blob/537381dbb704061de828e2f824974c36a9b14c08/extensions/vscode/syntaxes/vue.v-pre.pug.tmLanguage.json), MIT. Copyright (c) 2021-present Johnson Chu
- Vue Vine (`vue-vine`): [vue-vine/assets](https://github.com/vue-vine/assets/blob/2921493f703bfcf64aed5644f275e7e65f2e0a48/grammars/vue-vine.tmLanguage.json), MIT. Copyright (c) 2020-PRESENT ShenQingchuan
- Vyper (`vyper`): [tintinweb/vscode-vyper](https://github.com/tintinweb/vscode-vyper/blob/3df08ea46fc7df1a5e7f35365e615624849d1c1b/syntaxes/vyper.tmLanguage.json), MIT. Copyright (c) 2022 tintinweb
- WebAssembly (`wasm`): [wasmerio/vscode-wasm](https://github.com/wasmerio/vscode-wasm/blob/9d0ace1ff113f4a3e95797675039cd94ec257078/syntaxes/wat.json), MIT. Copyright (c) 2017-2019 (c) Dmitriy Tsvettsikh; Copyright (c) 2019-Present WebAssembly Foundation
- Wenyan (`wenyan`): [wenyan-lang/highlight](https://github.com/wenyan-lang/highlight/blob/5100e8a803978b4f5b009adac035d1f27f591760/wenyan.tmLanguage.json), MIT. Copyright (c) 2020 Anthony Fu
- WGSL (`wgsl`): [PolyMeilex/vscode-wgsl](https://github.com/PolyMeilex/vscode-wgsl/blob/04222c48533ca541d6dc97043ea096471517e079/syntaxes/wgsl.tmLanguage.json), MIT. Copyright (c) 2021 Bartłomiej Maryńczak
- Wikitext (`wikitext`): [Frederisk/Wikitext-VSCode-Extension](https://github.com/Frederisk/Wikitext-VSCode-Extension/blob/115eea5e7ce9e849555bf9534c5abeff7122bd80/syntaxes/wikitext.tmLanguage.yaml), MIT. Copyright (c) 2020-2022 Rowe Wilson Frederisk Holme
- WebAssembly Interface Types (`wit`): [wasmerio/vscode-wasm](https://github.com/wasmerio/vscode-wasm/blob/5a67ac3f5ade246b44308768b034204612f3a0c9/syntaxes/wit.json), MIT. Copyright (c) 2017-2019 (c) Dmitriy Tsvettsikh; Copyright (c) 2019-Present WebAssembly Foundation
- Wolfram (`wolfram`): [WolframResearch/vscode-wolfram](https://github.com/WolframResearch/vscode-wolfram/blob/8b55fb1724d971a303120b3f5b981d654c308c59/syntaxes/wolfram.tmLanguage.json), MIT. Copyright 2021 Wolfram Research Inc.
- Xeora (`xeora`): Opal, MIT. Copyright (c) 2026 Quartz Community (Opal contributors)
- XML (`xml`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/10a1d2a50a2882f5ae85bdb51eb04d3064fb9de9/extensions/xml/syntaxes/xml.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- XSL (`xsl`): [microsoft/vscode](https://github.com/microsoft/vscode/blob/8fdf170a0850c1cc027382f31650aaf300d3ae2a/extensions/xml/syntaxes/xsl.tmLanguage.json), MIT. Copyright (c) 2015 - present Microsoft Corporation
- YAML (`yaml`): [textmate/yaml.tmbundle](https://github.com/textmate/yaml.tmbundle/blob/e54ceae3b719506dba7e481a77cea4a8b576ae46/Syntaxes/YAML.tmLanguage), MIT. Copyright (c) 2015 FichteFoll &lt;fichtefoll2@googlemail.com>
- ZenScript (`zenscript`): [CraftTweaker/ZenScript-tmLanguage](https://github.com/CraftTweaker/ZenScript-tmLanguage/blob/5a7bcb775a6fb37470e56f904e70d8b8b9e6b047/zenscript.tmLanguage.json), MIT. Copyright (c) 2019 CraftTweaker
- Zig (`zig`): [ziglang/vscode-zig](https://github.com/ziglang/vscode-zig/blob/9c7bb7631f3af99331475b633aaf5b70345c6713/syntaxes/zig.tmLanguage.json), MIT. Copyright (c) 2017 Marc Tiehuis

### Licence texts

Each grammar's copyright lines are in the list above; the texts are the licences' own.

#### Apache License 2.0 (Apache-2.0)

Grammars: `actionscript-3`, `ara`, `ballerina`, `baml`, `cadence`, `cairo`, `chapel`, `elixir`, `erlang`, `gleam`, `gn`, `jsonnet`, `kdl`, `kusto`, `lean`, `mojo`, `moonbit`, `ocaml`, `pkl`, `polar`, `prisma`, `puppet`, `smithy`, `sparql`, `surrealql`, `turtle`, `typst`.

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

#### Apache License 2.0 with LLVM Exceptions (Apache-2.0 WITH LLVM-exception)

Grammars: `llvm`.

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

```
---- LLVM Exceptions to the Apache 2.0 License ----

As an exception, if, as a result of your compiling your source code, portions
of this Software are embedded into an Object form of such source code, you
may redistribute such embedded portions in such Object form without complying
with the conditions of Sections 4(a), 4(b) and 4(d) of the License.

In addition, if you combine or link compiled forms of this Software with
software that is licensed under the GPLv2 ("Combined Software") and if a
court of competent jurisdiction determines that the patent provision (Section
3), the indemnity provision (Section 9) or other Section of the License
conflicts with the conditions of the GPLv2, you may retroactively and
prospectively choose to deem waived or otherwise exclude such Section(s) of
the License, but only in their entirety and only with respect to the Combined
Software.
```

#### BSD 2-Clause "Simplified" License (BSD-2-Clause)

Grammars: `apache`, `matlab`.

```
Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

#### BSD 3-Clause "New" or "Revised" License (BSD-3-Clause)

Grammars: `apex`, `d2`, `haskell`.

```
Redistribution and use in source and binary forms, with or without modification, are
permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of
   conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of
   conditions and the following disclaimer in the documentation and/or other materials
   provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used
   to endorse or promote products derived from this software without specific prior written
   permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY
EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE
COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION)
HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR
TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

#### ISC License (ISC)

Grammars: `abnf`, `apl`, `emacs-lisp`, `ssh-config`.

```
Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

#### The TextMate bundles' licence (LicenseRef-TextMate-bundle-grant)

Grammars: `abap`, `applescript`, `erb`, `logo`, `mipsasm`, `po`, `tcl`, `toml`.

```
Permission to copy, use, modify, sell and distribute this
software is granted. This software is provided "as is" without
express or implied warranty, and with no claim as to its
suitability for any purpose.
```

#### MIT License (MIT)

Grammars: `ada`, `agda`, `ahk`, `ahk2`, `al`, `angular-expression`, `angular-host-object-literal`, `angular-html`, `angular-inline-style`, `angular-inline-template`, `angular-let-declaration`, `angular-template`, `angular-template-blocks`, `angular-template-tag`, `angular-ts`, `arff`, `asciidoc`, `asm`, `asmatmel`, `aspnet`, `astro`, `awk`, `bat`, `beancount`, `berry`, `bibtex`, `bicep`, `birb`, `blade`, `bsl`, `c`, `c3`, `chaiscript`, `clarity`, `clojure`, `cmake`, `cobol`, `codeowners`, `codeql`, `coffee`, `common-lisp`, `concurnas`, `coq`, `cpp`, `cpp-macro`, `crystal`, `csharp`, `csp`, `css`, `csv`, `cue`, `cypher`, `d`, `dart`, `dax`, `desktop`, `diff`, `docker`, `dotenv`, `dream-maker`, `edge`, `elixir-heex`, `elm`, `env-spec`, `es-tag-css`, `es-tag-glsl`, `es-tag-graphql`, `es-tag-html`, `es-tag-sql`, `es-tag-xml`, `false`, `fennel`, `fish`, `fluent`, `fortran-fixed-form`, `fortran-free-form`, `fsharp`, `gdresource`, `gdscript`, `gdshader`, `genie`, `gherkin`, `git`, `git-commit`, `git-rebase`, `glimmer-js`, `glimmer-ts`, `glsl`, `gnuplot`, `go`, `graphql`, `groovy`, `hack`, `haml`, `handlebars`, `haxe`, `heex`, `hjson`, `hlsl`, `hpkp`, `hsts`, `html`, `html-derivative`, `http`, `hurl`, `hxml`, `hy`, `ichigojam`, `imba`, `ini`, `janet`, `java`, `javadoc`, `javascript`, `javastacktrace`, `jexl`, `jinja`, `jinja-html`, `jison`, `jq`, `json`, `json5`, `jsonc`, `jsonl`, `jssm`, `jsstacktrace`, `jsx`, `julia`, `just`, `keepalived`, `keyman`, `kotlin`, `kumir`, `latex`, `latte`, `less`, `liquid`, `log`, `lua`, `luau`, `macaulay2`, `macaulay2-simpledoc`, `make`, `markdown`, `markdown-nix`, `markdown-vue`, `marko`, `mdc`, `mdx`, `mel`, `mermaid`, `move`, `naniscript`, `narrat`, `nextflow`, `nextflow-groovy`, `nginx`, `nim`, `nix`, `nsis`, `nushell`, `objective-c`, `objective-cpp`, `odin`, `openscad`, `org`, `parigp`, `parser`, `pascal`, `pcaxis`, `perl`, `php`, `phpdoc`, `plsql`, `postcss`, `powerquery`, `powershell`, `prolog`, `proto`, `pug`, `pure`, `purescript`, `python`, `qml`, `qmldir`, `qss`, `r`, `racket`, `raku`, `razor`, `rbs`, `reg`, `regexp`, `rel`, `rescript`, `rip`, `riscv`, `roboconf`, `ron`, `rosmsg`, `routeros`, `rst`, `ruby`, `rust`, `sas`, `sass`, `scala`, `scheme`, `scss`, `sdbl`, `shaderlab`, `shellscript`, `shellsession`, `slim`, `slim-interpolated-ruby`, `smalltalk`, `solidity`, `soy`, `splunk`, `sql`, `stata`, `stylus`, `svelte`, `swift`, `system-verilog`, `systemd`, `t4-vb`, `talonscript`, `tasl`, `templ`, `tex`, `ts-tags`, `tsrx`, `tsv`, `tsx`, `twig`, `typescript`, `typespec`, `uorazor`, `uri`, `v`, `vala`, `vb`, `verilog`, `verse`, `veryl`, `vhdl`, `viml`, `vue`, `vue-directives`, `vue-html`, `vue-interpolations`, `vue-pug-raw-text`, `vue-sfc-style-variable-injection`, `vue-v-pre-html`, `vue-v-pre-pug`, `vue-vine`, `vyper`, `wasm`, `wenyan`, `wgsl`, `wikitext`, `wit`, `wolfram`, `xeora`, `xml`, `xsl`, `yaml`, `zenscript`, `zig`.

```
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

#### Mozilla Public License 2.0 (MPL-2.0)

Grammars: `bird2`, `hcl`, `rhai`, `terraform`.

The Source Code Form of these grammars is available at their source repositories (linked above), at the commits given.

```
# Mozilla Public License Version 2.0

1. Definitions


1.1. "Contributor"
means each individual or legal entity that creates, contributes to
the creation of, or owns Covered Software.

1.2. "Contributor Version"
means the combination of the Contributions of others (if any) used
by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
means Covered Software of a particular Contributor.

1.4. "Covered Software"
means Source Code Form to which the initial Contributor has attached
the notice in Exhibit A, the Executable Form of such Source Code
Form, and Modifications of such Source Code Form, in each case
including portions thereof.

1.5. "Incompatible With Secondary Licenses"
means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
means any form of the work other than Source Code Form.

1.7. "Larger Work"
means a work that combines Covered Software with other material, in
a separate file or files, that is not Covered Software.

1.8. "License"
means this document.

1.9. "Licensable"
means having the right to grant, to the maximum extent possible,
whether at the time of the initial grant or subsequently, any and
all of the rights conveyed by this License.

1.10. "Modifications"
means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
means any patent claim(s), including without limitation, method,
process, and apparatus claims, in any patent Licensable by such
Contributor that would be infringed, but for the grant of the
License, by the making, using, selling, offering for sale, having
made, import, or transfer of either its Contributions or its
Contributor Version.

1.12. "Secondary License"
means either the GNU General Public License, Version 2.0, the GNU
Lesser General Public License, Version 2.1, the GNU Affero General
Public License, Version 3.0, or any later versions of those
licenses.

1.13. "Source Code Form"
means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
means an individual or a legal entity exercising rights under this
License. For legal entities, "You" includes any entity that
controls, is controlled by, or is under common control with You. For
purposes of this definition, "control" means (a) the power, direct
or indirect, to cause the direction or management of such entity,
whether by contract or otherwise, or (b) ownership of more than
fifty percent (50%) of the outstanding shares or beneficial
ownership of such entity.

2. License Grants and Conditions


2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
Licensable by such Contributor to use, reproduce, make available,
modify, display, perform, distribute, and otherwise exploit its
Contributions, either on an unmodified basis, with Modifications, or
as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
for sale, have made, import, and otherwise transfer either its
Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
or

(b) for infringements caused by: (i) Your and any other third party's
modifications of Covered Software, or (ii) the combination of its
Contributions with other software (except as part of its Contributor
Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities


3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
Form, as described in Section 3.1, and You must inform recipients of
the Executable Form how they can obtain a copy of such Source Code
Form by reasonable means in a timely manner, at a charge no more
than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
License, or sublicense it under different terms, provided that the
license for the Executable Form does not attempt to limit or alter
the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation


If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination


5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.


-                                                                      *
- 6.  Disclaimer of Warranty \*
- ------------------------- \*
-                                                                      *
- Covered Software is provided under this License on an "as is" \*
- basis, without warranty of any kind, either expressed, implied, or \*
- statutory, including, without limitation, warranties that the \*
- Covered Software is free of defects, merchantable, fit for a \*
- particular purpose or non-infringing. The entire risk as to the \*
- quality and performance of the Covered Software is with You. \*
- Should any Covered Software prove defective in any respect, You \*
- (not any Contributor) assume the cost of any necessary servicing, \*
- repair, or correction. This disclaimer of warranty constitutes an \*
- essential part of this License. No use of any Covered Software is \*
- authorized under this License except under this disclaimer. \*
-                                                                      *



-                                                                      *
- 7.  Limitation of Liability \*
- -------------------------- \*
-                                                                      *
- Under no circumstances and under no legal theory, whether tort \*
- (including negligence), contract, or otherwise, shall any \*
- Contributor, or anyone who distributes Covered Software as \*
- permitted above, be liable to You for any direct, indirect, \*
- special, incidental, or consequential damages of any character \*
- including, without limitation, damages for lost profits, loss of \*
- goodwill, work stoppage, computer failure or malfunction, or any \*
- and all other commercial damages or losses, even if such party \*
- shall have been informed of the possibility of such damages. This \*
- limitation of liability shall not apply to liability for death or \*
- personal injury resulting from such party's negligence to the \*
- extent applicable law prohibits such limitation. Some \*
- jurisdictions do not allow the exclusion or limitation of \*
- incidental or consequential damages, so this exclusion and \*
- limitation may not apply to You. \*
-                                                                      *


8. Litigation


Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous


This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License


10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

## Exhibit A - Source Code Form License Notice

This Source Code Form is subject to the terms of the Mozilla Public
License, v. 2.0. If a copy of the MPL was not distributed with this
file, You can obtain one at https://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

## Exhibit B - "Incompatible With Secondary Licenses" Notice

This Source Code Form is "Incompatible With Secondary Licenses", as
defined by the Mozilla Public License, v. 2.0.
```

### NOTICE files

The NOTICE files of Apache-2.0 grammars' repositories, at the grammars' commits.

#### `actionscript-3`

```
ActionScript & MXML extension for Visual Studio Code
Copyright 2016-2026 Bowler Hat LLC
```

#### `kdl`

```
vscode-kdl
Copyright 2020 Kat Marchán
```

#### `smithy`

```
Smithy for VS Code
Copyright 2019 Amazon.com, Inc. or its affiliates. All Rights Reserved.
```

### Vendored grammars' licence files

As their repositories have them, at the grammars' commits.

#### `dax` (https://github.com/andrjohns/dax-grammar)

```
MIT License

Copyright (c) 2026 Andrew Johnson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

#### `glsl` (https://github.com/GeForceLegend/vscode-glsl)

```
MIT License

Copyright (c) 2021 GeForceLegend

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

#### `gnuplot` (https://github.com/mattfoster/gnuplot-tmbundle)

```
Copyright 2008 Matt Foster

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

#### `org` (https://github.com/jkitchin/scimax_vscode)

```
MIT License

Copyright (c) 2024 John Kitchin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

#### `tcl` (https://github.com/textmate/tcl.tmbundle)

```
# License

If not otherwise specified (see below), files in this repository fall under the following license:

	Permission to copy, use, modify, sell and distribute this
	software is granted. This software is provided "as is" without
	express or implied warranty, and with no claim as to its
	suitability for any purpose.

An exception is made for files in readable text which contain their own license information, or files where an accompanying file exists (in the same directory) with a “-license” suffix added to the base-name name of the original file, and an extension of txt, html, or similar. For example “tidy” is accompanied by “tidy-license.txt”.
```

#### `v` (https://github.com/vlang/vscode-vlang)

```
MIT License

Copyright (c) 2019 0x9ef

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
