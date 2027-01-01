# 芈 · 聚流 · UniProxy

公益站专用插件，支持 100 轮上限自动续跑、Codex 和 Claude Code 等客户端配置。自动压缩成功后，聚流可在原会话继续，也可在宿主确认原主会话和可见子代理任务全部空闲后转到新会话。同时支持多服务商、多密钥、模型路由与本机用量统计。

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

设置 → 插件 → 右上角「+」→ 选择 `mi.spoof-proxy_{version}.zip`（版本号随发布更新，当前为 `mi.spoof-proxy_1.3.0.zip`）。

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
| Codex 版本 | 仅 `codex` / `custom` 档位生效。默认 `latest` 跟随插件最新版（当前 `0.180.0`），也可为单个供应商指定如 `0.177.4` |

> 服务商 API 密钥保存在插件私有目录 `data://`，卸载时自动清除，不进宿主备份。仅在连接编辑页明文显示；留空表示沿用已保存的值。

**上游代理支持：**

- HTTP 上游（`http://`）：直接把请求发给代理，请求行用绝对 URL
- HTTPS 上游（`https://`）：先向代理发 `CONNECT` 建隧道，再在隧道里发请求
- 代理鉴权：写在 URL 里即可，如 `http://user:pass@127.0.0.1:7890`，会转成 `Proxy-Authorization: Basic …`
- 从直连切到代理、或换代理地址，**无需重启**，下次请求即生效

### 伪装档位

| 档位 | 对应客户端 | 关键指纹 |
|---|---|---|
| `codex` | Codex CLI | `codex_cli_rs/0.180.0 (Mac OS 15.0.0; arm64) xterm-256color` + `originator` / `session-id` / `thread-id` / `x-client-request-id` / `x-codex-window-id` / `x-codex-turn-metadata` / `x-codex-exclude`，不再注入 `x-stainless-*` |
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
| 剔除 SDK 特征头 | 开 | 删掉客户端自带的 `x-stainless-*`；`codex` 档位同时剥离 `x-aicode-*` 等非 Codex 入站头 |
| 自动压缩 | 关 | 在连接详情开启。长任务在工具返回后提前提醒和交接，默认 90 条助手消息触发压缩。 |
| 改写请求体 | 关 | 按档位补 body 字段（见下表） |
| 随插件自启 | 开 | 插件加载后立即监听，并由 `app.started` hook 在宿主启动时拉起 |
| 监听端口 | 8788 | 被占用时自动顺延到空闲端口并回写配置；手动改端口会重启 |

### 会话历史与压缩（1.3.0）

会话压缩由 AiCode 完成。聚流保留宿主提交的历史消息、工具参数与结果。旧版折叠、截断和额外归档替换设置不再参与转发。归档连接只用于 AiCode 的压缩摘要请求（包含分块请求），不会影响普通聊天。

归档连接选为「自动」时，先实际尝试原连接的原模型。若摘要生成失败、结果为空、请求中断、模型不支持或服务不可用等，会先尝试同一连接的其他模型，再尝试其他兼容连接的模型；生成有效摘要后立即停止，全部失败才报错。若上游明确拒绝会话历史回退，保留原拒绝且不重试；普通参数错误也不触发切换。指定归档连接时只尝试该连接内的模型；设为空串则跟随会话模型，不回退。请求经 `/p/连接ID/v1` 显式指定连接时固定在该连接，不启用自动切换。

启用跨连接尝试时，摘要材料可能发送到其他已配置的服务商连接，且可能产生额外费用。普通满轮仍按下方自动压缩规则处理。若上游 HTTP 400 明确拒绝历史回退或滑窗改写，聚流保留原错误，停止该会话的自动压缩与续发，并提示使用新会话。已提交给宿主的消息无法撤回。手动压缩仍可使用，但不能保证上游接受压缩后的历史。

### Codex 适配与自动压缩

`codex` 档位按 `openai/codex` `rust-v0.180.0` 源码对齐（金标准见 `test/fixtures/codex-identity-0.180.0.json`）：

- **入站头白名单**：只保留 `accept`、`content-type`、`content-encoding`，其余 `x-aicode-*`、`x-session-id`、`session_id` 等客户端痕迹一律剥离；`x-stainless-*` 永不出站。供应商级开关 `codexIdentityStrip`（默认开）可关掉白名单剥离，但仍剥离 `x-stainless-*` 与鉴权头。
- **出站身份头**：`accept: text/event-stream`、`originator: codex_cli_rs`、`session-id` = `thread-id` = `x-client-request-id`（UUIDv7）、`x-codex-window-id: {threadId}:{window}`、`x-codex-turn-metadata`（JSON）、`x-codex-exclude: tools,usage.attribution`。会话键取入站 `x-aicode-session-id`，同一会话稳定复用，不同会话隔离；用户额外头不能覆盖身份头与 UA。
- **请求体**：`prompt_cache_key` 等于 session-id；`client_metadata` 与头里的 turn metadata 同源。

**悬浮窗跟随（1.2.94）**：点浮窗左上方会话名，查看当前工作区的主会话和子任务、助手条数与运行状态，选择后只切换浮窗，不跳转聊天页。列表最多读取 200 条，点「刷新」更新；未取得完整请求时显示「待统计」。也可以在会话长按菜单选择「在聚流中跟随」，或从该聊天顶栏打开「聚流设置」。主会话开始时自动更新。标题、统计和手动压缩目标一起切换。后台子任务开始执行不会抢走当前选择。浮窗的「最近返回模型」保留本次插件运行中最近从响应体或响应头读到的模型名，未取得时显示「暂无记录」。

**浮窗状态更新（1.2.105）**：同一会话的助手消息计数按本次插件运行中的状态快照顺序更新，迟到的旧快照不能覆盖新值。正常压缩后更新为较小计数或 0 仍可显示；尚未取得计数时显示「等待统计」。

**浮窗手动压缩（1.2.102）**：选择目标会话，点击「压缩当前会话」，在 3 秒内再次确认。聚流后台向选中的会话发送 `/compress`。显示「宿主已接收」只代表命令已入队，不代表压缩完成。手动压缩不自动发送「继续」。

**自动压缩（1.2.101）**：打开「连接 → 连接详情 → 高级连接设置 → 自动压缩」，在「设置 → 自动压缩」统一设置触发值 `nativeCompactInterval`。新配置默认 90 条，升级保留已存的触发值。每个连接的 `autoCompact` 独立生效；未设置时，仅旧后台开关未关闭，且旧原生压缩或轮数守卫至少一个开启的连接生效。关闭时保留手动压缩。

后台按会话统计最近一次完整请求中的助手回复。空文本、助手摘要和纯工具回复都计入；文字和同轮工具调用合计一条，并行调用多项工具也只计一条。用户消息和工具结果不单独计数。压缩确认后，浮窗会短暂显示「等待统计」，收到下一次完整请求后重新计数。历史摘要、用户问题或工具结果中提到压缩关键词，不会被当作新的压缩命令。只收到部分历史时无法准确计数。这个值不是任务数，也不是上游精确剩余额度。

长任务在当前会话有明确运行标识、历史完整且一组工具结果全部返回时，才在下一次模型请求中附加维护提示。交接提示不改写工具结果。默认 85 条预警，90 条请求模型停止新工具并交接未完事项。Responses 和 Chat Completions 带工具时请求 `tool_choice: none`，Messages 采用文字提醒。若本轮尚无交接记录且模型仍调用工具，95 条起仅在确认工具已结束、宿主仍运行同一任务时尝试一次安全停止兜底；停止被接受后，还须确认原 run 结束且会话空闲才发压缩。三个节点随触发值前后各 5 条调整，预警最低 1 条。没有安全边界时仍按普通任务结束后压缩或撞限恢复。模型可能忽略提醒，阈值无法保证不撞限。

1.2.103 起，本轮交接记录保存后即请求停止原任务；原任务未停则每 2 秒串行重试停止，总等待 30 秒。确认原 run 结束且会话空闲后，才发送一次 `/compress`。发现新任务即撤销本轮操作；超时提示失败，不抢先压缩。

**自动续接（1.2.105）**：由连接的「自动压缩」统一控制。聚流确认自动压缩成功后，按本次压缩后的实际消息决定在哪里继续，和触发压缩的条数是两回事。

- 仍保留超过 45 条助手消息，且本轮有唯一有效的交接（首行单独写「【聚流待续】」，后面有正文）：聚流先按宿主提供的父子关系，请求停止原主会话和所有可见的子代理任务。只有宿主确认全部空闲后，才创建新会话。发送前再次核实原主会话和子代理任务仍为空闲，并核对新旧会话的供应商和模型相同，才发送一次完整交接。已压缩的消息、上下文摘要、压缩标记、错误和工具结果不计入这 45 条。普通摘要不能代替交接。
  - 无法确认任务已停止，或宿主返回的会话列表达到 200 条上限、无法确认列表完整时，不创建新会话。创建后若任务状态有变或无法复核，则不发送交接。以上情况都不向原会话补发「继续」。
  - 聚流不能控制独立的终端后台进程。宿主确认会话空闲，不代表这些进程已停止或文件不再被写入。
- 保留不超过 45 条，或本轮没有有效交接：只在原会话发送一次「继续」。即使助手已完成任务或正在等待选择，也可能触发下一轮请求并产生额外费用。手动压缩不自动续接。
- 交接超过宿主的 32000 字符限制时不截断、不拆分、不创建新会话。新会话的供应商或模型由宿主决定，无法核实匹配、创建失败或发送未获确认时提示手动续接，不向原会话补发。若同一会话和连接已排队普通压缩又撞限，则复用本次压缩，不重复停止或发送 `/compress`。

若确认事件缺失或无法关联本次压缩，聚流在发出压缩命令 5 秒后开始检查原会话，之后每 15 秒复查，最多等待 10 分钟。只有本会话出现唯一的新上下文摘要且任务已空闲，才用它补确认。宿主的压缩标记不是用户指令，单个分块返回成功也不代表整次压缩完成。用户取消、已自行继续、出现新普通请求或无法核实状态时不补发。核对在本机进行，不将交接正文写入日志或压缩状态文件。悬浮窗关闭也可执行。

**轮数上限恢复与悬浮窗（1.2.90）**：上游明确报轮数上限时，不再要求本地已有 88 条助手消息。后台压缩关闭、已有任务或仍在冷却时，不主动停止会话。宿主明确未接收压缩或续接命令时，分别等待 2 秒、5 秒重试，最多重试两次；超时或接收结果不明不重复投递。悬浮球与展开面板同步显示恢复状态，失败时请求宿主通知并提供手动处理提示。面板轮数为本地统计，不等于上游剩余次数。

**清理连带入口（1.2.89）**：移除首页「聊天历史保护」概览卡（保护预算/历史折叠/工具输出截断两轨）与供应商详情「反代历史折叠」开关；轮数守卫摘要不再读取 `compactHandoff`。后端 `compactEnabled` 等字段保留（旧配置照常读取），100 轮守卫、原生压缩与撞上限兜底逻辑不变。

**精简设置页入口（1.2.88）**：设置页移除「历史折叠 · 减少转发的旧消息」与「工具输出与接续」两组入口及对应导航按钮；后端转发逻辑与配置字段保持不变（旧配置照常读取、保存）。

**首次使用引导与界面改版（1.2.87）**：运行页沿用默认连接卡指引添加和保存连接；连接编辑把兼容与聊天历史选项收纳到高级区，原值和默认值保持不变。模型检测、同步目录和在 AiCode 选择聊天模型是三个独立操作。设置区分转发历史折叠、AiCode 会话压缩和轮数上限保护；使用统计、请求记录、运行日志与悬浮面板统一状态说明。

**Codex 伪装补全（1.2.86）**：按 0.180.0 源码补齐条件头——`x-codex-exclude-stream-fields: delta.sequence_number,reasoning.added.encrypted_content`、`x-codex-beta-features: remote_compaction_v2`、`x-codex-installation-id`（与 `client_metadata` 同值）；压缩请求附 `x-openai-subagent: compact`；上游响应头 `x-codex-turn-state` 按会话记录并在同会话后续请求回报。新增供应商开关 `codexIdentityStrip`（默认开）。`tools` 做形状归一：chat 形 `{type:"function", function:{...}}` 扁平化为 Responses 形 `{type:"function", name, description, parameters, strict}`，复刻 0.180.0 工具结构。测试补模拟中转检测器（`test/codex-relay-detector.test.cjs`）。

**转发成功率恢复（1.2.85）**：`response.completed` 这类终态 SSE 事件带整段 output，常超过 64 KiB 的遥测事件上限，被整段丢弃后误判 `protocolComplete=false` → 正常回复全记成 incomplete，成功率显示 0。1.2.85 把单事件上限提到 2 MiB（仍能解析 usage）；再超限就只保留事件头判终态（`response.completed` / `message_stop` / `finish_reason` / `finishReason`）。同时加诊断：`/__spoof/health` 与 `ui.getState().stats` 增加 `incompleteReasons`（按原因计数）、`lastIncomplete`（最近一次未完成的原因、事件数、最后事件类型、超大事件数）、`compacted`；未完成原因分 `transport_incomplete`、`event_oversized`、`no_sse_events`、`missing_terminal_event`、`stream_error`，并限流写运行日志 `incomplete-outcome`。

**宿主压缩响应聚合为 JSON（1.2.84）**：宿主的上下文压缩调用不带 `stream` 字段，按普通 JSON 读响应。此前 codex 档位把 `stream` 补成 `true` 后，上游 SSE 直接透传给宿主，宿主把 `event: response.created` 当 JSON 解析失败（`malformed JSON`）并每 10 秒重试。1.2.84 起：这类压缩请求仍以流式发上游，代理把 SSE 聚合成 `response.completed` 的 JSON 响应（`application/json`）再回宿主。宿主手动 `/compress` 路径不派发 `agent.compaction` hook，代理在压缩响应成功后 3 秒自行确认（清待确认登记、写 `lastConfirmedAt`），后台压缩触发的会话会自动发送「继续」。

**子代理无会话头兜底（1.2.83）**：宿主子代理的模型请求不带 `x-aicode-session-id` 等会话头，代理在会话头缺失时回退读取请求体：`prompt_cache_key` 或 `client_metadata.session_id`（必须是 UUID 形态），用它作为会话标识做 100 轮守卫、计数与轮数上限兜底，同时作为 codex 身份的线程键（不再落到 anonymous）。

**上限恢复与归档**：自动压缩开启时，若 Codex 长任务在结束前收到明确的轮数上限错误，后台检查登记与冷却后尝试停止、压缩、确认，再发送一次「继续」。压缩请求本身不递归触发。压缩确认后有 10 分钟防重冷却。宿主压缩摘要请求可使用归档连接：`archiveProvider` 为 `auto` 时自动按原连接/模型、同连接其他模型、其他兼容连接的顺序尝试；指定连接时仅在该连接内尝试，空串跟随会话模型且不回退。经 `/p/连接ID/v1` 显式指定连接的请求固定使用该连接。跨连接可能发送摘要材料并产生额外费用。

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

- `codex` + `/v1/responses`：无条件归一为 Codex 请求形状——`stream:true`、`store:false`、`tool_choice:auto`、`parallel_tool_calls:true`、`include:["reasoning.encrypted_content"]`、默认 `reasoning:{effort:"medium",summary:"auto"}`、`prompt_cache_key` 与 `client_metadata`（session/thread/turn/window）、`input` 消息补 `type:"message"` 与 `input_text`/`output_text` 块、剥离白名单外字段（如 `max_output_tokens`），并保留 `instructions` 兼容字段
- `claude-code` + `/v1/messages`：`system` 字符串转成带 `cache_control: ephemeral` 的数组块，补 `stream:true`
- 其余档位：原样转发

### 额外请求头

JSON 对象，覆盖同名头，用于补齐网关额外要求的字段：

```json
{ "x-custom": "value", "x-request-id": "00000000-0000-0000-0000-000000000000" }
```

`codex` / `custom` 档位的 `user-agent` 由「Codex 版本」控制，额外请求头中的 `user-agent` 不再覆盖它。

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

- 默认收起为 48 dp 圆钮，点击展开 320 dp 宽的概览，高度随详情、模型名和状态提示调整。超过屏幕可用高度时可以滚动查看。标题栏可拖动，松手吸附左右边缘。
- 展开后可查看会话名、助手消息数、请求和返回模型、运行统计，也可手动压缩。近 60 分钟成功率每个有有效请求统计的分钟画一根柱，按时间紧排，空闲分钟不占位。请求明细在「运行 → 查看使用统计」中查看。
- 「设置 → 悬浮窗」里先开启「显示悬浮窗」。默认只在 AiCode 前台显示。打开「离开 AiCode 后仍显示」后，桌面和其他应用上方也能看到浮窗，展开会显示会话名。共享屏幕时请留意隐私。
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
│   ├── turn-guard.js            # 助手轮次统计、工具边界和交接提醒
│   ├── config-store.js          # data:// 私有目录配置读写封装
│   ├── models.js                # 模型目录（自动获取上游模型列表 + TTL 缓存）
│   ├── probe.js                 # 上游探测计划（连通性/流式/指纹等分项测试）
│   ├── providers.js             # 多供应商配置归一化、迁移与请求路由
│   ├── redact.js                # 日志与错误信息脱敏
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
- 原生压缩与统计状态 `data://runtime-compaction.json`：保存各会话轮数、压缩确认状态，以及按供应商 + `sessionId` + `scope/agentName` 分桶的 Codex turn、模型请求和工具调用计数；只保存计数、时间、run/request/call 去重标识，不保存消息正文。统计窗口会在确认压缩后清零，累计计数保留。
- 上述遥测与压缩状态只写在插件本地私有目录，不上传任何服务器；卸载插件即清除。
- 配置走 `data://`，卸载插件即清除。
- 平台范围：配置页为手机布局唯一布局（桌面布局已删除）；系统浮层仅支持 Android。
- 若网关在 TLS 指纹层做校验，HTTP 层的 UA / header 伪装无法绕过，需要 `curl_cffi` 一类的 TLS 指纹伪造（当前未实现）。
- 仅供个人调试使用，遵守上游服务条款。
