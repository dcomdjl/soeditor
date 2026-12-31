# 参与开发

1. 使用根目录 [package.json](./package.json) 指定的 Node 和 pnpm，执行 `pnpm install --frozen-lockfile`。
2. 用 `pnpm dev` 运行六个[示例](./apps/examples/README.md)。改动渲染或输入行为时同时验证 DOM 与 Canvas。
3. 首次运行 `pnpm browser:install`，然后用 `pnpm check` 执行工作区、格式、类型、单测、构建、产物和[浏览器检查](./docs/browser-testing.md)。

修复缺陷时补充回归测试。改动公共接口时同步文档、运行时导出清单和消费方类型测试。请说明影响范围、复现方法和验证结果。样例使用虚构数据，安全问题通过[私有渠道](./SECURITY.md)报告。

[行为规范](./CODE_OF_CONDUCT.md) · [架构](./docs/architecture.md)

## 发布检查

`pnpm check` 会验证源码范围、依赖版本、构建资源、第三方声明和包内许可。在更新字体或 CanvasKit 时，按[示例说明](./apps/examples/README.md)复核原生组件和字体许可。CI 另用固定版本的 Gitleaks 扫描 Git 历史、工作区与构建目录，日志会遮蔽命中内容。

首次在 GitHub 公开仓库后，管理员应在仓库设置的安全功能中启用 **Private vulnerability reporting**，再从报告者视角确认 **Security → Advisories** 出现 **Report a vulnerability**。也可在已关联该仓库的本地目录中用 GitHub CLI 启用并核验。

```sh
gh api --method PUT 'repos/{owner}/{repo}/private-vulnerability-reporting'
gh api 'repos/{owner}/{repo}/private-vulnerability-reporting' --jq .enabled
```

第二条命令应返回 `true`。报告流程见 [SECURITY.md](./SECURITY.md)。
