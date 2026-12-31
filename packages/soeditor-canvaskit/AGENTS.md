# `@soeditor/canvaskit` 开发规范

- 本包拥有 CanvasKit runtime、font registry、SkParagraph artifact 与 backend-native resource lifecycle。
- 不拥有文档、fragmentation、scene、selection 或产品语义。
- SkParagraph 仍是 Canvas 文字 shaping/wrap/hit/caret/selection geometry/glyph paint 的唯一权威。
