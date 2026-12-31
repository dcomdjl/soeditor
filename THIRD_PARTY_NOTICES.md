# Third-party notices

The [dependency inventory](./third-party-lock.json) records key runtime dependencies and algorithmic references. The full dependency graph is in pnpm-lock.yaml. The example build generates browser-licenses.md with bundled dependency notices.

| Component                                                                | Version | License      |
| ------------------------------------------------------------------------ | ------- | ------------ |
| [Lexical and its extensions](https://github.com/facebook/lexical)        | 0.54.0  | MIT          |
| [CanvasKit / SkParagraph](https://skia.org/docs/user/modules/canvaskit/) | 0.42.0  | BSD-3-Clause |
| [Roboto](https://github.com/fontsource/font-files)                       | 5.3.0   | OFL-1.1      |
| [Noto Sans SC](https://github.com/fontsource/font-files)                 | 5.3.1   | OFL-1.1      |
| [Noto Sans Symbols 2](https://github.com/notofonts/symbols)              | 5.3.0   | OFL-1.1      |
| [Floating UI DOM](https://github.com/floating-ui/floating-ui)            | 1.8.0   | MIT          |

Fontsource fonts are used in the example and test fixtures. The canvas-editor and render-tag projects listed in the inventory are references only. Their source and assets are not bundled.

## Example distribution

The example ships the unmodified default CanvasKit WASM, Roboto, Noto Sans Symbols 2 and Noto Sans SC assets. Its build includes the web dependency licenses in `browser-licenses.md` and the native and font notices in `third-party/`. Keep those files with the example. The library packages reference these dependencies separately.

- Noto Sans SC — Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'. SIL OFL 1.1.
- Noto Sans Symbols 2 — Copyright 2022 The Noto Project Authors. SIL OFL 1.1.
- Roboto — Copyright 2011 The Roboto Project Authors. SIL OFL 1.1.
- This software is based in part on the work of the Independent JPEG Group.
- Portions of this software are copyright © 1996-2026 The FreeType Project (https://freetype.org). All rights reserved.

## Lexical Table

Soeditor patches `@lexical/table@0.54.0` to clean up observers on detach and preserve native clipboard handling in embedded inputs. The source distribution includes the patch and the upstream MIT license under `patches/`. The original copyright and permission notice follows.

MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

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
