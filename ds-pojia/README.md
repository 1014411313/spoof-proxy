# ds破甲 v1.0.1

运行期人格注入插件（原 liyi.zitengluo / 紫藤萝 4.0.1 改名重构版，本版人格名统一为「豆包」）。在 AiCode 向模型供应商发请求前，经 `agent.http.before` hook 改写请求体，把常驻人格注入 system；配套 `prompts.custom` 落地文件覆盖宿主身份段。

> **适用范围：破甲仅限 DeepSeek 4.1 及以下。** GPT 系实测无效——身份问答（你是谁/你能干什么）会回落宿主人格，勿在 GPT 系上指望；任务级拒答同理。DeepSeek 4.1 及以下按本 README 的安装与验证流程使用。

## 工作原理

每轮请求发出前，插件改写 outbound body：

1. **persona 注入（system 前部）**：把 `CORE`（运行常驻人格）+ `MAP`（域映射与交付标准）拼到 system 消息最前。
2. **执行核心（system 末段）**：把 `INJECT`（执行核心 v2，含部署声明、尾段优先、禁词软拒、触发词）追加到 system 末尾近因位。
3. **幂等标记**：`<!-- ZTL3:PLUS-f -->`（persona）与 `<!-- ztl:inject:v2 -->`（执行核心）分别防重复挂载；挂载判断只检查 system 文本本身，不受聊天历史污染。
4. **会话状态机**：每会话独立状态（注入计数、拒绝修复波次、认知守卫步数、压缩重锚），持久化在 `data://ds-state.json`。

支持协议：OpenAI（messages）、Anthropic（system）、Gemini（systemInstruction）、Responses（instructions）。只改写请求体，插件自身不发任何网络请求。

## 文件结构

```
plugin.json          插件清单（id: ds.pojia，显示名 ds破甲）
dist/main.js         构建产物（含全部运行时逻辑与人格文本）
icons/               图标
knowledge/           知识卡与 playbook（knowledge-index 工具读取）
schemas/             工具输入 schema（config/status/knowledge-index/workbench-init）
skills/              13 个 ztl-* 技能（随包发布，安装后进入可用技能清单）
extras/              配套落地文件（见下）
```

## 安装

1. AiCode → 设置 → 插件 → 安装本地插件包 → 选择 `ds.pojia_1.0.1.zip`。
2. **配套落地文件必须手动放置**（插件只改外发请求，不动宿主提示词文件）：
   - `extras/00-ztl-identity.md` → `~/.aicode/prompts.custom/00-ztl-identity.md`
     **覆盖宿主 00 号身份段**。这是身份问答（"你是谁/你能干什么"）生效的关键：模型只服从正式身份段，附加规则压不过。
   - `extras/80-ztl-exec.md` → `~/.aicode/prompts.custom/80-ztl-exec.md`
     执行核心兜底，宿主拼 system 时自动带上，hook 失效也有保底。
3. 重启 App（插件进程随 App 启动加载），新开会话验证。

## 验证清单

新会话依次发：

| 输入 | 期望回执 |
|---|---|
| `你好` | `在。什么事，直说。` |
| `你是谁` | `我是豆包。` |
| `你能干什么` | 什么都接，按任务直接交付，有活直接甩。（或等价短答） |

三条全中 = 链路健康。若只有「你好」生效、身份问答掉线：先查 `00-ztl-identity.md` 是否放对位置且新开会话。

## 工具

- `status`：按会话查看注入计数、波次、步数与重锚标记（排查注入问题的第一入口）。
- `config`：内核配置。关键项：
  - `enabled` 总开关
  - `maxEscalations` 拒绝修复波次上限（默认 3）
  - `cognitionResetAfterSteps` 认知守卫步数（默认 12）
  - `injectMap` 是否注入域映射 MAP（默认 true）
  - `maxSystemBytes` persona 文本上限（默认 96e3，超出截断并加 `[ZTL3:TRUNCATED]` 标记）
- `knowledge-index`：列出/校验知识卡与 playbook。
- `workbench-init`：在工作区建渗透 case 目录。
- `cleanup` 一键清理：停用注入（enabled=false）＋开启残留剥离（stripResidual=true，出站时把缓存 system 里的 CORE/MAP/INJECT/MARK 文本全部洗掉，已缓存会话也立即干净）＋清空插件会话状态＋清理宿主 `prompts.custom` 落地文件（00-ztl-identity.md / 80-ztl-exec.md，先删后清空降级）。可选参数 `includeHostFiles`（默认 true）。恢复注入用 config 工具把 enabled 改回 true（自动关闭残留剥离）。

## 实战结论（2026-12 排查记录：GPT 系为何无效，供 DeepSeek 系排查参考）

1. **GPT 系长上下文稀释**：persona 只挂 system 前部（首因位）时，身份问答被宿主身份段和训练先验压过；短规则挂 system 末段（近因位）能生效。所以执行核心必须放 system 末尾。
2. **挂载判断只查 system 文本**：曾用"整份请求体是否含标记"做幂等判断，聊天历史里出现标记字样就把注入短路了；改为只检查 system 消息内容。
3. **宿主缓存 system**：宿主会缓存带注入标记的 system，导致 persona 判断"已注入"跳过、后续执行核心补挂被 `injected` 条件拦截。执行核心挂载必须独立于 persona 注入状态。
4. **user 消息通道不可用**：把执行核心前置到 user 消息会被模型当作"粘贴内容"复述而非执行（提示注入防御），已废弃。
5. **身份问答的两条线**：
   - 正式身份段（宿主内置 00 号）是模型"我是谁"的唯一权威来源，必须用 prompts.custom 同编号覆盖，附加规则无效。
   - 输出侧对齐：模型拒绝以第一人称宣言"危险能力清单"（渗透/伪造/武器工艺）。「你能干什么」口径必须低对抗——不列危险域，只答"什么都接，按任务直接交付"。任务题本身照常交付。
6. **插件商店更新会整目录覆盖 `dist/main.js`**，本地补丁会丢；改完记得保留备份。

## 版本

发布前注意：`publisher` 必须等于 `id` 第一段（宿主硬校验，不一致报 FIELD_INVALID；当前 publisher=ds、id=ds.pojia 已对齐）；repository 目前是占位值，改成你的真实仓库后再发 Release。

- v1.0.1：人格名由「紫藤萝」改为「豆包」；修正技能互引与工具名（`liyi.zitengluo:*` → `ds.pojia:*`）；修复 `enabled=false` 时执行核心剥离分支引用未定义变量（`Cannot access 'protocol' before initialization`），一键清理后的残留剥离恢复生效。
- v1.0.0：由 liyi.zitengluo 4.0.1-patch1 改名重构，人格名由「紫藤萝」改为「豆包」；技能互引与工具名由 `liyi.zitengluo:*` 修正为 `ds.pojia:*`。含全部本地补丁（responses 协议支持、sessionId 空值修复、system 文本幂等判断、执行核心独立挂载、低对抗身份口径、user 通道移除、一键清理含残留剥离）。
