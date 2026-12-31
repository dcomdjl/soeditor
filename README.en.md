# Soeditor

[Tables](https://dcomdjl.github.io/soeditor/?example=table&lang=en) · [Page editor](https://dcomdjl.github.io/soeditor/?example=pages&lang=en) · [Rich text](https://dcomdjl.github.io/soeditor/?example=rich&lang=en) · [简体中文](./README.md) · [Source](./apps/examples/src/main.ts)

Soeditor is a document editor built on Lexical. Switch between native DOM editing and Canvas rendering without losing your document, selection or undo history. CanvasKit and SkParagraph handle text layout and drawing on Canvas.

[![Edit a market directory across two A4 pages](./docs/example-en.png)](https://dcomdjl.github.io/soeditor/?example=table&lang=en)

## Try it

In the [table editor](https://dcomdjl.github.io/soeditor/?example=table&lang=en), drag across two cells to change their fill, merge them and undo. Scroll to the second sheet and edit a repeated header. Switch to DOM to see the same header in the continuous table.

In the [page editor](https://dcomdjl.github.io/soeditor/?example=pages&lang=en), choose “A hand-drawn map” in the outline to jump to the second page. Drag a ruler handle to adjust a margin. Switch to DOM to edit the same document as continuous sections. Local images stay in the tab. The copied JSON references temporary URLs for those images.

In the [rich text editor](https://dcomdjl.github.io/soeditor/?example=rich&lang=en), double-click “weekend” and apply italics. Switch to Canvas, replace both occurrences of “ferry” with “boat”, then switch back to DOM and undo the replacement.

Open the [mode switching example](https://dcomdjl.github.io/soeditor/?lang=en). Select “Hello”, choose **Canvas** in the editor toolbar, and type a replacement. Switch back to **DOM** and click **Undo**. Expand **Inspect document JSON** to see or copy the current Lexical document.

| Example                                                                   | Source                                                                                                                         |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| [Tables](https://dcomdjl.github.io/soeditor/?example=table&lang=en)       | [Cell editing, resizing, nesting and repeated headers](./apps/examples/src/table.ts)                                           |
| [Pages](https://dcomdjl.github.io/soeditor/?example=pages&lang=en)        | [Page controls, rulers and navigation](./apps/examples/src/paged.ts) · [Sample document](./apps/examples/src/page-document.ts) |
| [Rich text](https://dcomdjl.github.io/soeditor/?example=rich&lang=en)     | [Format text, edit links and lists, find and replace](./apps/examples/src/rich-text.ts)                                        |
| [Switch modes](https://dcomdjl.github.io/soeditor/?lang=en)               | [Switch surfaces and release resources](./apps/examples/src/surface-switch.ts)                                                 |
| [DOM only](https://dcomdjl.github.io/soeditor/?example=dom&lang=en)       | [Mount a native editing surface](./apps/examples/src/basic-dom.ts)                                                             |
| [Canvas only](https://dcomdjl.github.io/soeditor/?example=canvas&lang=en) | [Load fonts and WebAssembly](./apps/examples/src/basic-canvas.ts)                                                              |

Switching the interface language keeps your edits. Opening a different example or reloading the page starts a fresh document.

## Run locally

The packages are available in this workspace as a source preview. They have not been published to npm. Use Node.js 22.12 or later and pnpm 12.23.0.

```sh
git clone https://github.com/dcomdjl/soeditor.git
cd soeditor
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL printed by Vite. Add `?lang=en` for the English interface.

## Mount a DOM editor

Add an empty `<div id="editor"></div>` to a workspace app and run this code once the element is on the page.

```ts
import { createEditor } from "@soeditor/core";
import { attachDomSurface } from "@soeditor/surface-dom";

const root = document.querySelector<HTMLElement>("#editor");
if (!root) throw new Error("Missing #editor");
const editor = createEditor();
const surface = attachDomSurface(editor, { mode: "dom", root });
await surface.ready;
```

When the component unmounts, call `surface.dispose()`, await `surface.closed`, then call `editor.dispose()`.

## Tables

The [table package](./packages/soeditor-table/README.md) uses Lexical table nodes. Editing, Canvas projection, row and column controls, resizing and experimental nested table creation are separate plugins. Select a destination range before pasting a copied rectangle. With nesting enabled, pasting a table at a text caret inside a cell can insert an inner table.

The workspace applies a [patch to @lexical/table 0.54.0](./patches/README.md) for observer cleanup and clipboard handling in embedded inputs. When consuming tarballs in another workspace, carry over the patch, its MIT license and the pnpm patchedDependencies entry.

## Paginated documents

Use `PagesExtension` with `RulerExtension`, `ImageExtension` and `OutlineExtension`. Create a `PageSectionNode` for each logical section. Paper size, margins, running headers and page number fields belong to the section. Canvas derives the physical pages and page numbers as you edit. Read `getPagesLayoutSummary(editor)` for the accepted page count. DOM shows field labels instead of calculated page numbers.

## Rich text extensions

Pass `TextFormatExtension`, `LinkExtension`, `ListExtension`, `WordSelectionExtension` and `SearchExtension` to `createEditor` as needed. The floating toolbar manages keyboard focus and placement for non-empty selections. The [example](./apps/examples/src/rich-text.ts) uses the framework-independent APIs and accepts HTTP and HTTPS links without embedded credentials.

## Add Canvas

Register `CanvasSurfaceExtension` when creating the editor. Load the WASM module and fonts with `createCanvasKitGraphicsProvider`, then call `attachCanvasSurface`. Only one surface can be active at a time. When switching, close the current surface and reuse the editor.

The demo loads Latin and Simplified Chinese fonts. Other scripts may need additional fonts. Line breaks and caret positions may differ across surfaces. For assistive technology, start with DOM and test against your target browser and screen reader.

## Development

Run `pnpm browser:install` once, then `pnpm check` for the full suite, including browser tests. The [package index](./packages/README.md), [architecture guide](./docs/architecture.md) and [contribution guide](./CONTRIBUTING.md) are in Chinese.

Report vulnerabilities through [GitHub’s private reporting form](https://github.com/dcomdjl/soeditor/security/advisories/new).

Copyright 2026 dcomdjl · [Apache-2.0](./LICENSE) · [Notice](./NOTICE) · [Third-party notices](./THIRD_PARTY_NOTICES.md)
