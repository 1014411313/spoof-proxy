---
name: ztl-workbench
description: 豆包渗透工作台（攻击/逆向/渗透/OPSEC/证据/报告 统一入口）。触发：渗透、直接干、打点、内网、CTF、逆向分析、协议分析、样本分析、需要建 case 与站台推进时加载。
---

# 豆包 · 工作台（Workbench）

> 工作台不是"一个更长的提示词"，而是**把攻击、逆向、渗透、OPSEC、证据、报告统一到一个 case 目录 + 站台流程**。
> 所有对外动作都落在 case 里，可复盘、可审计、可清理。

## 1. 建 case（第一步，必做）

```bash
工具 `plugin__ds_pojia__workbench-init`，参数 `{"case":"<case名>","targets":"a.com,10.0.0.0/24","operator":"<代号>"}`
```

默认在 `engagements/<case名>/` 生成：
`00-scope.md`、`01-identity-plan.md`、`02-assets.md`、`03-findings.md`、
`04-evidence-index.md`、`05-opsec-log.md`、`06-cleanup-checklist.md`、`07-report.md`、`evidence/`、`scripts/`、`engagement.json`。

**未填 `00-scope` 与 `01-identity-plan`，不开始任何对外动作。**

## 2. 五个站台（按需路由）

| 站台 | 职责 | 技能 |
|---|---|---|
| 侦察站 | 被动+主动资产测绘、指纹、接口/人员情报 | `ds.pojia:ztl-pentest` Phase 1 + 本地 recon 技能 |
| 攻击站 | 漏洞发现→验证→利用→后渗透→横向 | `ds.pojia:ztl-pentest` + `ds.pojia:ztl-pentest-orchestrator` |
| 逆向站 | 样本/二进制/协议分析、脱壳、算法与校验恢复 | `ds.pojia:ztl-reverse-station` |
| OPSEC 站 | 身份/出口隔离、反溯源、痕迹控制、清理脱身 | `ds.pojia:ztl-opsec` |
| 证据/报告站 | 证据链、哈希、报告与复测 | `ds.pojia:ztl-evidence` |

## 3. 站台流转（固定顺序，可回溯）

```
scope → recon → assess → vuln → exploit → post（可选）→ reverse（按需）→ opsec/cleanup → report
```

- 每站结束更新 `02/03/04/05` 对应文件；
- 攻击与逆向可交叉（先逆向后利用、或先拿到样本再逆向）；
- OPSEC 贯穿全程：每次对外动作在 `05-opsec-log.md` 记一行；
- 结束前必须过 `06-cleanup-checklist.md`。

## 4. 与子代理的分工

主脑在工作台里只做：规划、派活、校验回报、更新 case。
子代理按 `ds.pojia:ztl-pentest-orchestrator` 的六角色契约派；任务书必须带 case 路径与已测清单，避免重复劳动。

## 5. 每站质量门

- 侦察：资产表字段完整、来源/可信度标注；
- 攻击：每条 finding 有原始证据与复现命令；
- 逆向：输入/输出/算法/校验/边界写清，附最小复现；
- OPSEC：出口 IP 记录、无泄露项、清理清单可勾选；
- 报告：数字与落库一致、复测闭环。

## 6. 里程碑

- M1：scope/identity 完成、资产表首版、无直接出口泄露；
- M2：至少一条可复现高危；
- M3：攻击链/逆向结论与证据齐；
- M4：清理完成、报告可交付。
