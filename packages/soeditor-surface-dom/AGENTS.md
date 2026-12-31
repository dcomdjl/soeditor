# `@soeditor/surface-dom` 开发规范

- 本包拥有 DOM root attach 和浏览器兼容 runtime；不拥有产品语义。
- Native/Lexical selection 仍是 DOM 正文 selection 真相；caret lease/indicator 只允许做可丢弃 presentation。
- DOM policy runtime 可以消费产品声明的通用 caret contract，但禁止按产品 node type 分支。
- inline owner access 必须区分 `inactive` 与 `active(content=editable|readonly|control)`；readonly 只约束 owner
  自身 source，owner-before/owner-after 属于 surrounding Lexical flow。
- 可选 `ownerSelection=whole` 由同一个 inline-caret runtime 执行 whole-owner Arrow 状态机；Atomic shell
  pointer 也可选择 owner。Source-backed owner 若同时声明 `pointerSelection=content-nearest`，pointer
  必须先进入 Render Kernel 根入口的共享 reducer并落真实 content edge，不得被 ownerSelection 抢占。
  selection materialization 必须委托 listener-free primitive，禁止建立第二个 owner-selection runtime。
- `nodeSelection=whole` 只声明显式对象选择的绘制及输入保护，不隐含 owner-first Arrow。
  `textInput=controlled` 让已提交的普通文本通过 Lexical controlled-insertion command，产品验证仍归
  标准 command handler；不得借此保存输入 draft、拦截并复制 preedit 或实现产品专属输入桥。
- `contentNavigation=text` 使用 native 真实几何处理正文物理 Arrow，与 Canvas 的同名合同一致；
  不用父 direction 或逻辑 offset 猜混合 bidi 的视觉相邻位置，产品逻辑 fallback 不能抢占已挂载 Surface。
- owner boundary 上的普通 beforeinput 只允许经 Lexical 标准 controlled-insertion command 转发；IME
  必须在 structural point 仍权威时前置派发 Lexical 自身 `COMPOSITION_START_COMMAND`，随后释放 lease，
  并以 event-identity guard 消费原生 listener 对同一事件的重复 command。禁止保存 preedit、复制
  composition start char 或建立第二 composition state。
- 只允许从 `@soeditor/render-kernel` 根入口消费 shared inline-caret policy 与 source-neutral atom resize primitive；禁止导入
  Kernel layout、fragmentation、composition、scene、paint 或 backend contract。
- 行内附加展示（`registerDomInlinePresentationSource` / `bindDomPresentationSlot`）只允许做可逆的 class、attribute、CSS 变量 style 叠加与 `setDOMUnmanaged` 装饰节点挂载；当节点已处于外层 inline-caret owner 内时不得嵌套绑定第二层 caret owner 边界。
