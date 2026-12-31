# Lexical Table 依赖补丁

本工作区只对 `@lexical/table@0.54.0` 应用[表格补丁](./@lexical__table@0.54.0.patch)。[上游源码](https://github.com/facebook/lexical/tree/v0.54.0/packages/lexical-table)及补丁中包含的上游代码受 [MIT 许可](./lexical-MIT.txt)保护。修改同步覆盖源码、开发版和生产版。

- 关闭 DOM 编辑区时同步清理表格观察器，避免旧回调访问已卸载的元素。见[卸载回归测试](../packages/soeditor-table/src/tests/table-row-dom.test.ts)。
- 表格选区仍然存在时，内嵌输入框的复制、剪切和粘贴由输入框处理。见[剪贴板回归测试](../packages/soeditor-table/src/tests/table-paste.test.ts)。

在仓库根目录安装时，pnpm 会自动应用补丁。将打包产物移到其他工作区时，消费方须一并复制补丁和 MIT 许可，并在自己的 pnpm-workspace.yaml 中配置同一项 patchedDependencies。仅安装 tgz 不会自动修改上游依赖。升级 Lexical 时先在未打补丁的环境中验证以上场景，均通过后才能移除补丁。
