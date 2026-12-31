# 编辑器示例

[在线体验](https://dcomdjl.github.io/soeditor/) · [English demo](https://dcomdjl.github.io/soeditor/?lang=en)

在仓库根目录运行 `pnpm dev`。三个示例使用同一个 Vite 应用和公共工具栏。它们无需账号、后台服务或外部字体站点。

| 地址               | 从这里开始                                                                |
| ------------------ | ------------------------------------------------------------------------- |
| `/?example=dom`    | [创建编辑器与填入示例正文](./src/main.ts)，[挂载 DOM](./src/basic-dom.ts) |
| `/?example=canvas` | [注册中文字体与挂载 Canvas](./src/basic-canvas.ts)                        |
| `/`                | [保留编辑器并切换 Surface](./src/surface-switch.ts)                       |

在双模式示例内，通过右上角的按钮切换编辑方式。顶部导航加载新的文档。点击语言按钮会保留当前文档和历史，地址中的 `lang=en` 可用于分享英文界面。展开 JSON 可查看或复制当前 Lexical 文档内容。

公开仓库的 `main` 分支通过完整验收后，GitHub Actions 会将同一份 `apps/examples/dist` 产物部署至 GitHub Pages。拉取请求只执行检查。

在根目录运行 `pnpm build` 后，可通过 HTTP 服务预览 `apps/examples/dist`。构建目录包含项目许可证 `LICENSE` 和第三方声明 `THIRD_PARTY_NOTICES.md`。浏览器依赖的许可汇总在 `browser-licenses.md`。

分发示例时请保留完整构建目录，包括 `NOTICE`、`third-party-lock.json` 和 `third-party/`。该目录收录 [CanvasKit 原生组件许可](../../third-party/canvaskit.txt)、[Noto Sans SC 许可](../../third-party/noto-sans-sc-OFL.txt)和 [Roboto 许可](../../third-party/roboto-OFL.txt)。更新字体或 WASM 时核实来源、许可和文件摘要后再更新清单。
