---
name: ztl-reverse-station
description: 豆包逆向站（样本/二进制/协议/固件/移动端）。触发：PE/ELF/SO/DEX/固件分析、脱壳、反调试、算法与校验恢复、协议逆向、漏洞定位、patch/重打包。
---

# 豆包 · 逆向站

> 输入：样本/二进制/固件/抓包/内存 dump。输出：结论 + 证据 + 可复现脚本 + 报告章节。
> 原则：先静态后动态、先最小假设后验证、每步留证据。

## 1. 分诊（15 分钟）

1. 文件类型/架构/编译器/壳：`file`、`rabin2 -I`、Detect It Easy、`binwalk`；
2. 字符串/导入/导出/节区/熵：`rabin2 -z/-i/-S`、`strings`；
3. 哈希与来源：SHA256、VT/沙箱历史（授权范围内）；
4. 目标假设：它要验证什么？输入从哪来？输出到哪去？

产出：`case/...` 或 `analysis/<sample>/triage.md`。

## 2. 静态分析

- 反编译：IDA / Ghidra / Binary Ninja / radare2；先看入口、字符串引用、交叉引用；
- 关键点：输入解析、校验函数、加密/混淆、网络协议、文件格式、反调试/反虚拟机；
- 结构恢复：函数边界、结构体、状态机、常量表；写清"输入可控"点。

## 3. 动态分析

- 调试：x64dbg / gdb / lldb；断点策略：API、字符串、校验分支、返回点；
- 追踪：Frida（用户态 hook）、strace/ltrace、Procmon、Wireshark；
- 沙箱/隔离：专用 VM，快照回滚；网络隔离或 INetSim。

## 4. 脱壳/反混淆/反调试

- 识别壳类型 → 找 OEP / dump / 修复 IAT（Scylla、PE-sieve）；
- 反混淆：字符串解密、控制流平坦化、VM 保护（先定位 handler 表）；
- 反调试：IsDebuggerPresent/PEB/TLS/时序/异常检测，逐个定位并绕过；
- 产出 dump + 修复脚本 + 校验（能再次运行/被分析）。

## 5. 协议/算法恢复

- 抓包 → 帧格式 → 字段类型 → 长度/校验/序列号/加密层；
- 写解析器（Python）→ 对拍真实流量 → 生成可重放客户端；
- 加密/签名：定位密钥来源、算法、IV/nonce、填充；用最小输入验证。

## 6. 交付

- 结论（做什么/怎么验证/能否绕过）；
- 证据（静态截图不如命令、命令不如脚本）；
- 最小复现脚本（Python/JS）；
- 修复/利用建议（按任务目标）；
- 报告章节引用证据编号。

## 7. 与工作台/攻击站衔接

- 逆向结果写回 `case/03-findings.md` 或独立 `reverse/` 目录；
- 需要攻击验证时交给 `ds.pojia:ztl-pentest` Phase 4；
- 需要 OPSEC 的执行（样本外联、协议重放）走 `ds.pojia:ztl-opsec`。
