# 反调试识别与绕过

- 结论：先定位反调试手段（API/PEB/时序/异常/硬件断点），再决定绕过方式；不要在没定位前乱 patch。
- 关键步骤/参数：
  1. 静态：导入表找 IsDebuggerPresent/CheckRemoteDebuggerPresent/NtQueryInformationProcess；字符串/PEB 访问；
  2. 动态：x64dbg/gdb 断点命中异常；Frida hook 看调用；
  3. 常见：PEB.BeingDebugged、NtGlobalFlag、堆 Flags、`rdtsc` 时序差、TLS 回调、异常分发；
  4. 绕过：ScyllaHide/插件、patch 分支、hook 返回值、硬件断点检测反制。
- 适用版本/前提：任意样本/目标；有快照的回滚环境。
- 失效条件/坑：驱动级/内核回调检测；代码完整性校验；patch 后崩溃需回滚；别在生产环境做。
- 来源（URL + 日期）：x64dbg/ScyllaHide 官方文档（以本地日期标注）。
- 本地验证（命令 + 输出摘要）：自有 crackme 上复现检测与绕过，记录原字节/patch 字节。
- 关联技能：ztl-reverse-station / anti-debug-bypass
