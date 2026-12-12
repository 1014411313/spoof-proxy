# 芈 · 聚流 · UniProxy

多供应商、多密钥汇聚为一个本地端点，按模型路由，自动保护上下文，用量只留在本机。

聚流是本地聚合反代：把请求伪装成 Codex、Claude Code 等编程客户端后转发到中转站，绕开网关的「本站仅支持编程客户端使用」403 拦截。

适配 AiCode 插件系统（`pluginApi ^1.0.0`）。

---

## 工作原理

```
你的聊天客户端                 本地反代                    中转站
(base_url 指向反代)  ──请求──▶  :8788  ──改写头/body──▶  网关
                                  │  ① 换 User-Agent     放行 200
                                  │  ② 删 SDK 特征头
                                  │  ③ 补档位指纹头
                                  │  ④ 按 body 改写规则
                                  └────── ⑤ SSE 流式透传 ──────▶ 客户端
```

网关判定「是不是编程客户端」通常看这几个特征，反代逐一处理：

| 判定点 | 反代处理 |
|---|---|
| `User-Agent` | 替换为档位对应客户端的真实 UA |
| `x-stainless-*`（SDK 直连痕迹） | 删除，换成客户端自己的版本号 |
| 客户端专有头（如 `originator`） | 注入 |
| 鉴权头形态 | 按 `Bearer` / `x-api-key` / 两者注入服务端 Token |
| 请求体字段 | 按档位补 `instructions` / `store` / `system` 结构等 |
| SSE 流式 | 逐块透传，禁用缓冲 |
| 出网链路 | 可选走上游代理（HTTP 转发 / HTTPS CONNECT 隧道） |
| DNS 解析 | 域名解析结果缓存 10 分钟，直连用解析出的 IP + 原域名 SNI，避免每请求重复慢解析；并发请求共用同一次解析 |
| 连接复用 | 直连 HTTPS 启用 keep-alive 连接池（`maxSockets 128` / `maxFreeSockets 32` / `keepAliveMsecs 60s` / LIFO 调度），省去每请求的 TCP/TLS 握手；启动时预热 8 条连接 |
| 流式空闲超时 | SSE 流式请求的 idle timeout 放宽到 10 分钟（非流式 5 分钟），避免大模型长思考期间连接被误杀 |
| 配置健壮性 | 工具入口对布尔字段显式归一化，`"false"` 不会误判为真；schema 与 runtime 支持字段对齐 |
| 启动并发控制 | `proxy_start` 并发调用复用同一次启动，同进程只监听一个端口，避免 baseUrl 与 provider 声明不一致 |
| 上游地址兜底 | `upstream` 非空但 URL 非法时返回明确 502 并记录错误，不表现为无记录的 500 |

---

## 安装

设置 → 插件 → 右上角「+」→ 选择 `mi.spoof-proxy_{version}.zip`（版本号随发布更新，当前为 `mi.spoof-proxy_1.2.70.zip`）。

开发者模式下也可直接放开发目录 `~/.aicode/plugin-dev/spoof-proxy/`，改动文件自动热替换。

---

## 快速开始

1. 打开配置页：**设置 → AI 配置 → 芈 · 聚流**（或在插件详情页点「打开配置」）。配置页为手机布局唯一布局（桌面布局已删除）。
2. 填 **上游地址**（如 `https://gw.example.com`，不带 `/v1` 尾巴；带 `…/v1` 也能自动去重）。
3. 填 **Token**，选注入方式（一般选 `Bearer`）。
4. 需要走代理才能在容器内出网时，填 **上游代理**（如 `http://127.0.0.1:7890`）。
5. 选 **伪装档位**：
   - GPT / OpenAI 系网关 → `codex`
   - Claude 系网关 → `claude-code`
6. 点 **启动**。得到本地地址，默认 `http://127.0.0.1:8788/v1`；若该端口被占用会自动顺延到下一个空闲端口，并在输入框和提示里回填实际端口。
7. 聊天客户端的 base_url 改成上面这个地址，正常对话即可。也可在「设置 → AI 供应商」选带「插件」标签的 **聚流** 条目，API Key 填访问鉴权密钥（若启用）即可直接使用。

聚流以 OpenAI 兼容格式注册为静态供应商，宿主加载清单时读取一次地址（清单里写死 `http://127.0.0.1:8788/v1`）。若端口自动顺延到 8788 以外的端口，配置页会提示你把该供应商地址改成实际端口——宿主没有运行时改 baseUrl 的接口，这一步需手动同步。

验证连通性：配置页点 **测试上游**，会按当前配置（含代理）向 `/v1/chat/completions` 发一次真实请求并显示状态码与响应片段。放行显示 200，被拦显示 403 与上游文案。

---

## 配置项

### 上游

| 字段 | 说明 |
|---|---|
| 上游地址 | 中转站根地址。`/v1` 尾巴会被自动去重，避免拼成 `/v1/v1/…` |
| Token | 服务端密钥，注入方式可选 `Bearer` / `x-api-key` / 两者都发 |
| 上游代理 | 可选，如 `http://127.0.0.1:7890`。填了就走代理出站 |

> Token 只存插件私有目录 `data://`，卸载时自动清除，不进宿主备份。界面上始终脱敏显示，留空表示沿用已保存的值。

**上游代理支持：**

- HTTP 上游（`http://`）：直接把请求发给代理，请求行用绝对 URL
- HTTPS 上游（`https://`）：先向代理发 `CONNECT` 建隧道，再在隧道里发请求
- 代理鉴权：写在 URL 里即可，如 `http://user:pass@127.0.0.1:7890`，会转成 `Proxy-Authorization: Basic …`
- 从直连切到代理、或换代理地址，**无需重启**，下次请求即生效

### 伪装档位

| 档位 | 对应客户端 | 关键指纹 |
|---|---|---|
| `codex` | Codex CLI | `codex_cli_rs/x (Mac OS 15.0; arm64) terminal` + `originator: codex_cli_rs` |
| `claude-code` | Claude Code CLI | `claude-cli/x (external, cli)` + `anthropic-beta`、`x-app: cli` |
| `opencode` | OpenCode | `opencode/x (linux; x64)` |
| `cursor` | Cursor | `Cursor/x (darwin arm64)` |
| `cline` | Cline (VSCode) | `vscode/x Cline/x` |
| `roo` | Roo Code | `vscode/x Roo-Code/x` |
| `kilo` | Kilo Code | `vscode/x Kilo-Code/x` |
| `copilot` | GitHub Copilot | `GitHubCopilotChat/x` + `copilot-integration-id` |
| `grok-cli` | Grok CLI | `grok-cli/x` |
| `trae` | Trae | `Trae/x` |
| `qoder` | Qoder | `Qoder/x` |
| `custom` | 自定义 | 同 Codex UA，不注入档位头 |

选错档位一般不会更糟（上游只看 UA 是否在白名单），但贴近真实客户端成功率更高。

### 服务开关

| 开关 | 默认 | 说明 |
|---|---|---|
| 剔除 SDK 特征头 | 开 | 删掉客户端自带的 `x-stainless-*`，换档位版本号 |
| 改写请求体 | 关 | 按档位补 body 字段（见下表） |
| 随插件自启 | 开 | 插件加载后立即监听，并由 `app.started` hook 在宿主启动时拉起 |
| 监听端口 | 8788 | 被占用时自动顺延到空闲端口并回写配置；手动改端口会重启 |

### 历史压缩

发送前把超长对话折叠成摘录，用于应对上游「单次请求最多 N 条历史」的限制。只作用于 `/v1/chat/completions` 与 `/v1/responses`，伪装头与转发链路不变。

所有历史保护功能都受**全局总开关 `compactEnabled`（默认关）**门控：装完不打开总开关，历史折叠、工具输出截断、接续提示都不会生效。历史折叠另需对应供应商的 `proxyCompact` 开关（新供应商默认关）。

| 项 | 默认 | 说明 |
|---|---|---|
| 总开关（compactEnabled） | 关 | 全局门控；关闭时请求原样透传，截断与接续提示一并停用 |
| 触发条数 | 85 | 历史条数超过它才压缩，范围 11–99 |
| 保留最近条数 | 70 | 须小于触发条数；实际可用值还会扣除系统消息与摘录占位 |
| 重要事实 | 空 | 最多 8192 字符，附在摘录末尾 |

压缩时系统与开发者消息全部保留并置顶，工具调用与结果成组保留、不会被拆开。被丢弃的较早历史只留下首 8 条与末 28 条的截断摘录，属有损压缩。

总开关开启后，折叠请求时还会截断较早位置超过 6000 字符的工具结果与工具参数，保留开头 1500 字符和末尾 1000 字符并标记省略长度；最近 15 条输入项目不截断。用户消息、助手消息、系统指令和 reasoning 不截断。该处理只作用于本次上游请求，不改写 AiCode 原始会话。注意：工具输出截断（`toolOutputTrim`）与接续提示（`contextHint`）的字段默认值虽为开，但同样受全局 `compactEnabled`（默认关）门控，不打开总开关不会生效。接续提示生效时，在上游系统提示中提示模型每 10 轮左右或完成阶段任务后，将目标、决策、文件路径和待办写入回复正文；可关闭或调整建议间隔。
以下情况不压缩、直接透传：开关关闭、使用 `previous_response_id` / `conversation` 服务端续接、只发送 `item_reference`、最新工具调用组超出预算。

统计页的「压缩」计数表示已折叠的请求数。压缩只改变单次请求携带的历史条数；如果上游限制的是账户累计调用次数或计费额度，压缩无法解除。

### 本地遥测

配置页「本地遥测」面板按 7 / 15 / 30 天（UTC）统计请求数、成功率、Token 用量、延迟与协议分布，并列出最近 60 条请求详情。请求详情区分「请求模型」（客户端请求的模型）与「上游返回模型」（上游响应实际报告的模型）两个字段；上游未报告时显示未知，不猜测、不冒充。数据全部来自本地账本，不上传。

### 访问鉴权

本地反代默认无鉴权，任何能访问监听地址的请求都会被转发。启用后，客户端请求必须带对应凭证，否则返回 `401`。鉴权在伪装处理之前校验，状态页 `/__spoof`、`/__spoof/health` 与 `OPTIONS` 预检免检。

| 字段 | 说明 |
|---|---|
| 启用鉴权 | 开/关，默认关 |
| 校验方式 | `bearer`（`Authorization: Bearer <密钥>`）、`basic`（`Authorization: Basic base64(user:pass)`）、`header`（自定义头 `<头名称>: <密钥>`） |
| 密钥 | bearer / header 方式共用；留空表示沿用已保存值 |
| 用户名 / 密码 | basic 方式；密码留空表示沿用已保存值 |
| 头名称 | header 方式自定义，默认 `x-api-key` |

密钥比对使用恒定时间比较；密钥与密码只在 `data://` 保存，界面脱敏显示。启用 Bearer 时，聊天客户端的 API Key 填这里设的密钥即可，服务端 Token 仍由反代注入。

**供应商 API Key（自动获取）**：要在「设置 → AI 供应商 → 聚流」里填的 API Key 已内置在插件配置 `providerApiKey`。配置页顶部「运行状态」卡片会显示它并提供「复制 Key」一键复制——点复制后到供应商编辑页的 API Key 栏粘贴保存即可。

说明：宿主未开放“由插件直接写入系统供应商 API Key”的接口（provider 清单只接受 id/name/description/format/baseUrl，密钥存于宿主私有数据库且加密），因此这一步是「一键复制 + 粘贴」，而非完全静默写入。该 key 由配置页提供，改值只需在 `data://config.json` 里改 `providerApiKey`。

反代会剥离客户端发来的 `Authorization` / `x-api-key`，再用本页「上游 → Token」的值向网关鉴权——所以供应商 API Key 的实际内容不影响上游转发。

**改写请求体规则：**

- `codex` + `/v1/responses`：补 `instructions`（Codex 系统提示）、`store:false`、`stream:true`、`include`、`parallel_tool_calls`
- `claude-code` + `/v1/messages`：`system` 字符串转成带 `cache_control: ephemeral` 的数组块，补 `stream:true`
- 其余档位：原样转发

### 额外请求头

JSON 对象，覆盖同名头，用于补齐网关额外要求的字段：

```json
{ "x-custom": "value", "x-request-id": "00000000-0000-0000-0000-000000000000" }
```

---

## AI 工具

装好后 AI 可直接调用以下工具（`plugin__mi_spoof-proxy__<工具>`）：

| 工具 | 入参 | 说明 |
|---|---|---|
| `proxy_start` | `port`?、`profile`? | 启动反代，返回本地地址 |
| `proxy_stop` | — | 停止服务 |
| `proxy_status` | — | 状态、计数、最近 10 条请求、配置 |
| `proxy_config` | `upstream`?、`token`?、`tokenMode`?、`profile`?、`port`?、`stripStainless`?、`rewriteBody`?、`extraHeaders`?、`proxy`?、`autoStart`?、`authEnabled`?、`authMode`?、`authToken`?、`authUser`?、`authPass`?、`authHeader`? | 写配置；改端口会自动重启 |

---

## 系统浮层

系统浮层仅支持 Android。在插件详情开启「系统浮层」授权，并在 Android 系统设置允许「显示在其他应用上层」后，可在设置页开启悬浮面板：

- 默认收起为 48 dp 圆钮，点击展开 260×178 概览；标题栏可拖动，松手吸附左右边缘。
- 只显示运行状态、请求 / 转发 / 错误 / 压缩 / 截断计数，请求明细在配置页「分析」中查看。
- 可见性为 `foreground`，只在 AiCode 前台显示，回到桌面自动隐藏。
- 开关持久化在 `data://overlay.json`，App 重启时由 `app.started` 钩子自动重建。
- 未授权时浮层不显示，反代服务照常运行。

## 排查

| 现象 | 原因与处理 |
|---|---|
| 上游仍 403 | 换档位；配置页点「测试上游」看上游文案。若开了 WAF 查 TLS 指纹（JA3/JA4），HTTP 层伪装不够，需 TLS 层方案 |
| 连不上 8788 | 端口被占用会自动顺延，看配置页提示的实际端口；插件被回收 → 详情页确认运行状态 |
| 客户端报连接失败 | base_url 结尾少了 `/v1`；或反代未启动 |
| SSE 不流式 | 确认请求体里 `"stream": true`；反代已逐块透传并禁用 Nagle |
| 上游 502 | 上游地址不可达；或代理配置错误。填了代理但代理未运行也会 502 |
| 走代理后报证书错误 | 上游为自签证书会被拒绝（反代强制校验 TLS） |

---

## 目录结构

```
spoof-proxy/
├── plugin.json                  # 清单
├── dist/
│   ├── main.js                  # runtime：反代 + 伪装 + 配置持久化
│   ├── compact.js               # 历史条数折叠 + 工具输出截断
│   ├── config-store.js          # data:// 私有目录配置读写封装
│   ├── models.js                # 模型目录（自动获取上游模型列表 + TTL 缓存）
│   ├── probe.js                 # 上游探测计划（连通性/流式/指纹等分项测试）
│   ├── providers.js             # 多供应商配置归一化、迁移与请求路由
│   ├── redact.js                # 日志与错误信息脱敏
│   ├── site-accounts.js         # 上游站点账号与签到辅助（data://site-accounts.json）
│   └── telemetry.js             # 本地遥测账本（data://usage-ledger.json）
├── pages/
│   ├── config.html              # 配置页（手机布局唯一布局，跟随宿主主题）
│   ├── overlay.html             # 系统浮层页（仅 Android）
│   └── assets/                  # 页面静态资源
│       ├── ui.css               # 配置页样式
│       ├── glass.js             # 玻璃拟态交互脚本
│       └── background.svg       # 背景图
├── icons/                       # 插件图标与商店预览图
├── schemas/                     # 工具入参 JSON Schema
│   ├── empty.input.json
│   ├── proxy_config.input.json
│   └── proxy_start.input.json
└── data/                        # 运行时私有目录（配置 data://config.json），不打包
```

runtime 声明 `resident: true`，保证反代服务不被空闲回收。

---

## 说明与边界

- 请求只在本地容器内转发；最近请求只保留 30 条内存快照，运行日志最多保留 100 条并写入插件私有目录，卸载插件即清除。
- 本地遥测账本 `data://usage-ledger.json`：保留 30 个 UTC 日桶与 lifetime 累计聚合，文件上限 4 MiB（超限停写并标记账本错误）。落盘的只有聚合计数；最近 60 条请求样本仅驻内存，且只记录安全白名单字段（时间、供应商/模型、接口类别、状态、耗时、Token 用量、IP 等），不存请求/响应正文、headers、URL 查询参数或任何凭据。
- 原生压缩状态 `data://runtime-compaction.json`：仅保存各会话轮数与压缩确认状态（最近确认时间 / runId），供浮层判定阈值与防重复触发。
- 上述遥测与压缩状态只写在插件本地私有目录，不上传任何服务器；卸载插件即清除。
- 配置走 `data://`，卸载插件即清除。
- 平台范围：配置页为手机布局唯一布局（桌面布局已删除）；系统浮层仅支持 Android。
- 若网关在 TLS 指纹层做校验，HTTP 层的 UA / header 伪装无法绕过，需要 `curl_cffi` 一类的 TLS 指纹伪造（当前未实现）。
- 仅供个人调试使用，遵守上游服务条款。
