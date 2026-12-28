# AiCode Runtime 基础层

`src/runtime/` 只封装 AiCode 插件进程侧宿主桥，不包含设计工作台业务和具体 handler 清单。SDK 依赖不存在时，`plugin-sdk.d.ts` 只提供编译期契约，不会替代宿主实现或改动项目依赖。

## 入口

```ts
import {
  createAiCodeHost,
  readWorkspaceContext,
  registerJsonRpcHandlers,
} from './runtime'

const context = readWorkspaceContext({
  designRoot: '/root/workspace/my-design',
})
const host = createAiCodeHost({ context })

await host.writeText('state/design.json', '{}')
const listing = await host.list('state')
const image = await host.readBinaryChunks('assets/screenshot.png')
await host.notify('设计工作台', '文件已保存')
await host.log('info', 'design state saved', 'design-studio')
```

`readWorkspaceContext` 默认读取 `AICODE_WORKSPACE`、`AICODE_DESIGN_ROOT`、`AICODE_WORKSPACE_NAME`、`AICODE_CONTEXT_KEY`、`HOME` 和 `AICODE_DATA_DIR`。`workspaceRoot` 必须为绝对路径，`designRoot` 可以是工作区内的绝对或相对路径；设计根越出工作区会立即抛出 `RuntimeError`。

## 宿主适配

`AiCodeHost` 通过 `@jieapi/plugin-sdk` 的 `hostCall` 调用：

- `stat`、`readText`、`list`、`readBinary` / `readBinaryChunks`
- `writeText` / `atomicWriteText`、`writeBinary` / `writeBinaryChunks`
- `notify`、`log`

`host.fs.write` 按 AiCode 宿主原子文本写接口提交；写入前会逐段确认父目录，不存在时调用 `host.fs.mkdir` 创建。`atomicWriteText` 是显式命名的同一操作。AiCode 当前公布的 `host.fs.readBinary` / `writeBinary` 仅支持单次请求（读取最多 512 KiB，写入最多 1 MiB），没有公布 offset/append 分块参数；因此本适配层不会臆造宿主协议。`readBinaryChunks` 和 `readBinaryChunkStream` 在单次读取上限内按指定 chunkSize 拆分；`writeBinaryChunks` / `writeBinaryChunkStream` 接受数组、同步或异步分块输入、校验聚合上限后通过宿主原子二进制写入提交。

## 路径安全

所有文件 API 只接受当前 `designRoot` 内的路径。路径检查：

- 拒绝 `..`、空路径、NUL、Windows 盘符绝对路径和越出设计根的绝对路径；
- 拒绝隐藏段与敏感段（包括 `.git`、`.aicode`、`.env*`、`.ssh`、密钥文件）；
- 对每一级已存在路径请求 `host.fs.stat`；默认要求宿主返回扩展字段 `isSymlink: false`，返回 `true` 或缺少确认都返回结构化 `SYMLINK_UNCONFIRMED`；
- 目录列表中的隐藏/敏感/符号链接条目会拒绝整次列表，避免把不可信目标交给调用方。

因此，运行时不会把未知路径状态当成「不存在」，也不会把宿主缺少符号链接元数据默认为安全。当前 AiCode 公开的 `host.fs.stat` / `host.fs.list` 文档只保证 `exists`、`isDir`、`size` 与目录项 `name` 等字段，没有保证 `isSymlink`；按默认安全策略，运行时会对相关文件操作返回 `SYMLINK_UNCONFIRMED`，直到宿主桥提供可核实的符号链接状态。这里没有使用真实 `realpath` 能力，也没有以路径归一化代替符号链接确认。

## 结构化错误

所有校验、宿主响应和宿主失败都转换为 `RuntimeError`：

```ts
try {
  await host.readText('../secret')
} catch (error) {
  if (error instanceof RuntimeError) {
    console.log(error.toJSON())
    // { code: 'INVALID_PATH', message: '路径不得包含 ..', details: ... }
  }
}
```

## JSON-RPC handler

业务模块自行提供 handler，不在 runtime 注册业务清单：

```ts
registerJsonRpcHandlers({
  'studio.health': async (_args, host) => {
    await host.log('info', 'health checked')
    return { ok: true }
  },
})
```

`registerJsonRpcHandlers` 把每个 handler 适配为 `definePlugin({ handlers })`，实现时使用 SDK `PluginHandler` 兼容的单参数签名；调用 handler 时第二个参数为 runtime Host。它只接受对象参数，并把同步异常、输入错误和 `RuntimeError` 保持为结构化错误。每个插件进程只应调用一次 `definePlugin`。
