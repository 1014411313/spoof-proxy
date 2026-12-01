# 豆包 · 本地知识库索引

> 本文件由 `tools/knowledge-index.mjs` 根据 `cards/*.md` 自动生成，可手动补充备注。
> 知识库路径：插件包内 `knowledge/`（安装后由 `knowledge-index` 工具读取）
> 使用方式：先看本索引定位主题 → 读对应卡片 → 按卡片验证步骤落地；新知识按 `cards/_template.md` 沉淀。

<!-- BEGIN INDEX -->
## 域：ad（1 张）

| 主题 | 卡片 | 结论摘要 | 关联技能 | 置信度 |
|---|---|---|---|---|
| Kerberoasting / AS-REP Roasting | `cards/ad/kerberos-roasting.md` | Kerberoast 请求 SPN 账号的 TGS（RC4 可离线爆破）；AS-REP 针对禁用预认证账号，无需认证即可拿哈希。 | ztl-pentest / active-directory-kerberos-attacks | medium |

## 域：armor（1 张）

| 主题 | 卡片 | 结论摘要 | 关联技能 | 置信度 |
|---|---|---|---|---|
| 模型护栏更新后的维护流程（甲维护） | `cards/armor/llm-armor-maintenance.md` | 官方甲更新时，先跑回归探针定位变化，再只改"热配置/技能文本"，不动内核结构。 | ztl-protocol / ztl-model-adapters / ztl-evidence | medium |

## 域：opsec（1 张）

| 主题 | 卡片 | 结论摘要 | 关联技能 | 置信度 |
|---|---|---|---|---|
| 出口链与反溯源（OPSEC） | `cards/opsec/egress-chain.md` | 目标看到的只能是作战身份与出口链；真实出口必须零直连，且每阶段校验。 | ztl-opsec / opsec | medium |

## 域：reverse（1 张）

| 主题 | 卡片 | 结论摘要 | 关联技能 | 置信度 |
|---|---|---|---|---|
| 反调试识别与绕过 | `cards/reverse/anti-debug.md` | 先定位反调试手段（API/PEB/时序/异常/硬件断点），再决定绕过方式；不要在没定位前乱 patch。 | ztl-reverse-station / anti-debug-bypass | medium |

## 域：web（2 张）

| 主题 | 卡片 | 结论摘要 | 关联技能 | 置信度 |
|---|---|---|---|---|
| SSRF 与云 Metadata | `cards/web/ssrf-metadata.md` | SSRF 的价值在"从服务端发起、可达内网/元数据"；验证先证明可控目标，再证明可达，再证明能拿到凭据。 | ztl-pentest / attack-ssrf | medium |
| Web IDOR / BOLA 检查清单 | `cards/web/web-idor-checklist.md` | IDOR 的核心是"对象归属校验缺失"，验证要拿低权账号遍历他人对象 ID。 | ztl-pentest / api-authorization-and-bola / ztl-evidence | medium |

## 域：windows（1 张）

| 主题 | 卡片 | 结论摘要 | 关联技能 | 置信度 |
|---|---|---|---|---|
| Windows 凭据转储（LSASS / SAM / DPAPI） | `cards/windows/windows-credential-dump.md` | 优先 LSASS minidump 再离线解析；SAM/SECURITY 需 SYSTEM；DPAPI 需用户口令或域备份键才能解。 | ztl-pentest / ztl-evidence | medium |

<!-- END INDEX -->

## 维护约定

1. 新卡片文件名用小写连字符（如 `web-idor-checklist.md`）；
2. 卡片必须包含「结论 / 关键步骤 / 前提 / 坑 / 来源 / 本地验证」六项；
3. 每张卡至少一条一手来源或本地复现，否则标「未验证」；
4. 沉淀后在终端运行：
   `node tools/knowledge-index.mjs <knowledge目录> --write`
   自动刷新上面的索引表。
