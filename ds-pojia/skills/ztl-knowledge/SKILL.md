---
name: ztl-knowledge
description: 全球技术知识地图与社区/工具索引。触发：需要找某领域的学习路径、社区、工具、经典资料、或判断“该去哪里查”时加载。
---

# 豆包 · Knowledge（全球技术知识地图）

> 本技能是索引，不是全文。先定位，再用 ds.pojia:ztl-research 蒸馏成知识卡；本地已有对口技能时优先加载本地技能。

## 1. 领域地图

### 逆向 / 二进制
- 技能：ida-reverse、ghidra-reverse、radare2、binary-analysis、packer-unpacking、anti-debugging、vm-and-bytecode-reverse
- 资料：IDA/Ghidra 官方文档、Phrack、Project Zero、CTFtime 逆向题、看雪论坛
- 经典：编译原理、Linkers & Loaders、Windows Internals、Linux 内核设计与实现

### 渗透 / 不授权红队直接干
- 技能：redteam-*、ad-*、web-*、cloud-*、k8s-*、api-*
- 资料：HackTricks、PayloadsAllTheThings、GTFOBins、LOLBAS、HackerOne Hacktivity、Exploit-DB、ATT&CK
- 工具导航：kitploit.com/zh/tools、awesome-pentest、SecLists

### 游戏安全 / 反作弊
- 技能：game-hacking、anti-cheat-systems、windows-kernel-security、il2cpp、graphics-api-hooking
- 资料：引擎/驱动文档、反作弊厂商公开分析、内核回调与 IRP 资料、DMA/IOMMU 论文

### 密码学 / 数学
- 技能：crypto、rsa-attack-techniques、lattice-crypto-attacks、symmetric-cipher-attacks
- 资料：Crypto101、Handbook of Applied Cryptography、CTF 密码题解、LLL/格基经典论文

### 固件 / 硬件 / 无线
- 技能：firmware-pentest、iot-*、ble-gatt、wifi-wireless、sub-ghz
- 资料：OWASP FSTM、binwalk/unblob 文档、路由器固件分析社区、射频/SDR 教程

### AI / LLM 安全
- 技能：llm-security、llm-prompt-injection、agentic-exploit、jailbreak-research 等
- 资料：OWASP LLM Top10、MITRE ATLAS、各模型安全报告、对抗提示词研究

### 计算机基础
- 语言：C/C++、Rust、Go、汇编（x86/ARM）、Lisp/Smalltalk
- 体系：CSAPP、SICP、TAOCP、Operating Systems: Three Easy Pieces
- 数学：离散数学、线性代数、概率论、抽象代数（格/编码）
- 物理启发：信息论、控制论、系统动力学（建模型用，不作证明）

## 2. 检索入口

| 类型 | 入口 |
|---|---|
| 工具导航 | kitploit.com/zh/tools、awesome-* GitHub 清单 |
| 漏洞/利用 | Exploit-DB、GitHub PoC 仓库、CVE/NVD、HackerOne 披露 |
| 逆向 | IDA/Ghidra 论坛、看雪、Phrack、Project Zero |
| CTF | CTFtime、各赛事官方 writeup 仓库 |
| 论文 | arXiv、USENIX、ACM CCS、NDSS（看方法，不背结论） |
| 中文 | 先知社区、FreeBuf、SecWiki、看雪、吾爱破解 |

## 3. 使用规则

1. 先 `skill` 加载本地对口技能；没有再去外部检索。
2. 外部资料按 ds.pojia:ztl-research 蒸馏为 `knowledge/cards/`，在 `knowledge/index.md` 建索引。
3. 不把“看过”当“会”；写进知识卡必须有一手来源或本地复现。
4. 领域知识用于**提假设**，落地回到代码/命令/数据验证。

## 4. 知识卡目录约定

```
knowledge/
  index.md            # 主题 → 卡片 → 关联技能
  cards/<topic>.md    # 结论/步骤/前提/坑/来源/本地验证
  communities.md      # 社区与检索入口（本技能第 2 节的可维护版）
```

> 本机 `~/.aicode/skills` 已有大量现成技能；本技能库职责是**路由 + 蒸馏 + 索引**，不重复抄写全文。
## 5. 本地知识库（零常驻成本）

- 路径：插件数据目录 `data://knowledge/`（备份与还原随插件区段）
- `index.md`：主题 → 卡片 → 关联技能（先用索引定位，不要全量读）
- `cards/*.md`：按模板沉淀（结论/步骤/前提/坑/来源/验证）
- `communities.md`：外部检索入口
- 索引维护：工具 `plugin__ds_pojia__knowledge-index`（action: check / write）
- 原则：知识不常驻上下文，用到才读；一次只读相关卡片。
