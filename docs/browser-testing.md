# 浏览器测试

安装工作区依赖后执行以下命令。默认运行 Playwright 管理的 Chromium，首次安装浏览器需要网络。

```sh
pnpm browser:install
pnpm test:browser
```

指定本地 Chromium 或 SoBrowser 时，将 `SOEDITOR_CHROMIUM_EXECUTABLE` 设为可执行文件绝对路径。显式指定的路径无效时测试会报错。

在 DOM 和跨模式测试中增加引擎可运行以下命令。示例应用的组合输入测试使用 Chromium DevTools 协议，仅在 Chromium 运行。

```sh
pnpm --filter @soeditor/examples exec playwright install firefox webkit
SOEDITOR_BROWSER_ENGINES=chromium,firefox,webkit pnpm test:browser
```

测试按操作系统选择方向键基线，部分场景只在对应平台执行。更改截图或光标基线前请先核实实际差异。自动化组合输入不能替代真实系统输入法验证。
