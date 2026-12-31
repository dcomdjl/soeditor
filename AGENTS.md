# Soeditor 开发约定

- 默认中文沟通。修改前阅读相关包的 AGENTS.md、README 和测试。只改动当前任务需要的部分。
- Lexical 管理正文、逻辑选区、历史与命令。Core 只负责编辑器与 Surface 生命周期。
- 跨包只用公共入口。Render Kernel 不依赖 Lexical、DOM 或具体后端。Canvas 文字测量、命中、换行和字形绘制使用 SkParagraph。
- 修复缺陷时补充回归测试。运行受影响包的 typecheck、test 和 build。涉及交互时用真实浏览器验证。
- 完整验收使用 pnpm check。安装和测试见 [贡献指南](./CONTRIBUTING.md)。
- 未经明确授权不提交、不发布。不得在样例或日志中包含凭据或真实个人信息。
