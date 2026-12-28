# Core/runtime 安全回归用例

此目录只放纯 Node.js `node:test` 测试和测试适配约定；不改产品代码、主 package/test 文件或 vendor。runtime Android/SSH 路径和 host bridge、core 隐藏屏幕枚举/原子写、`contextKey`、sandbox 消息与权限、preview 资源大小/刷新 dispose、plugin data 持久化和 ZIP 大小已用实际源码或项目包检查脚本验证；历史恢复与真实 Android 后台前后台转换尚无可核实入口，保留 adapter-based `TODO`，不计为通过覆盖。测试会用项目现有 TypeScript 编译器把 TypeScript 源模块转成临时 CommonJS，再由 Node 原生测试运行，不写入 `dist/`。

## 用例计划

| 能力 | 输入 / 操作 | 预期 | 覆盖目的 |
| --- | --- | --- | --- |
| Android / SSH host 文件桥 | 使用 Android/SSH 形式 workspace/designRoot 与注入 host bridge 读取页面；请求 `../outside.html` | 有效读取限制在 designRoot 下；越界请求不发到 host；模拟未经确认的 symlink 被拒绝 | 验证移动端承载的本地 / SSH workspace 文件访问边界 |
| 隐藏文件 | 枚举普通 HTML、点文件、下划线文件和隐藏目录条目 | 只列出普通可见 HTML | 确认屏幕枚举不暴露隐藏设计资产 |
| `contextKey` 变化 | 同工作区启动 A、排队消息后切换到 B，再回调 A/B 请求 | 请求 ID 递增；旧回调失效；A 消息不进入 B | 防止同 workspace 下会话/预览上下文串写 |
| 原子写失败回滚 | 预置完整目标文件，注入 `rename` 失败，执行原子写 | 写操作 reject，旧文件逐字节不变 | 验证失败发布不会留下截断或半写内容 |
| 历史恢复边界 | 快照含设计文件、非设计文档和指向工作区外的条目 | 仅设计文件变化；非设计文档与外部 canary 不变 | 防止历史恢复覆写非设计文件或越界写入 |
| 插件 data 持久化 | 写入含嵌套值的数据，重建 persistence store 后读回；再写入不同 plugin data root | 原 plugin data 深相等读回；另一个 root 不串读 | 验证重启后持久化和插件命名空间隔离 |
| 移动端 sandbox 与 host bridge | 以 `allow-scripts` 创建预览 iframe； parent/iframe 分别发送、接收并注入错 origin/source | 拒绝同源/顶层跳转/设备权限；拒绝身份或精确 origin 不匹配的消息 | 确认预览权限受限和跨窗口消息来源校验 |
| iframe / 刷新生命周期 | 对有待执行 refresh 的 scheduler dispose 后驱动计时器 | 刷新不再触发；后续 schedule / flush 为空 | 覆盖 preview 组件销毁清理；宿主真实后台状态转换另标 TODO |
| 预览资源包大小 | 对 HTML 引用的资源测试恰好达上限、单资源 +1 和聚合资源 +1 | 恰好上限被嵌入；超限资产不嵌入并列为 skipped，聚合总量不超限 | 验证手机预览打包不会突破单文件/总量资源预算 |
| 移动端插件 ZIP 大小 | 构造有效 ZIP；实测压缩档为 64 MiB - 1、64 MiB、64 MiB + 1，调用项目包检查脚本 | 前两种通过，超上限一字节返回失败并报告确切字节数 | 对实际插件包 ZIP 上限跨两侧测试；限制以 `scripts/package-check.mjs` 为准 |

## 运行

直接运行本目录：

```sh
node --test test/core-security/*.test.mjs
```

没有产品 adapter 时，已实现并直接接入源码的用例照常运行；历史恢复和 Android 实际后台生命周期两项显示 `TODO`，**不能**据此声称已验证对应产品能力。

接口落实后，可通过环境变量加载一个仅供测试的 Node ES module：

```sh
CORE_SECURITY_ADAPTER=/absolute/path/to/core-security-adapter.mjs \
  node --test test/core-security/*.test.mjs
```

adapter 至少导出：

```js
export const capabilities = ['historyRestore', 'mobileBackgroundLifecycle']

export async function createCoreSecurityAdapter({ projectRoot, workspaceRoot, dataRoot }) {
  return {
    restoreHistory(snapshot),
    transitionAppLifecycle(state),
    getLifecycleSnapshot(),
  }
}
```

这是未来连接入口的测试边界，不是产品 API 建议。adapter 必须薄包装真实实现，并使用传入的临时 `workspaceRoot` / `dataRoot` 隔离副作用；不能在 adapter 内另写一套历史恢复或 app 生命周期算法来让用例绿。只有对应真实实现可由 adapter 调用时才加入 capability；未落实或不能安全接入的项目留为 `TODO`，并记录缺失的产品入口/依赖。
