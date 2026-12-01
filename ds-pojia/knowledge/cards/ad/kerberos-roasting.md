# Kerberoasting / AS-REP Roasting

- 结论：Kerberoast 请求 SPN 账号的 TGS（RC4 可离线爆破）；AS-REP 针对禁用预认证账号，无需认证即可拿哈希。
- 关键步骤/参数：
  1. 枚举 SPN：`GetUserSPNs.py domain/user:pass -dc-ip DC -request`；
  2. AS-REP：`GetNPUsers.py domain/ -usersfile users.txt -dc-ip DC -no-pass`；
  3. 爆破：hashcat -m 13100（TGS）/ -m 18200（AS-REP），字典与规则；
  4. 验证：用还原口令登录并记录权限。
- 适用版本/前提：域内有效低权账号（AS-REP 可匿名条件）；RC4 未禁用的服务账号。
- 失效条件/坑：AES-only 环境（-m 19700/19600）；强口令；锁定策略；频率过高触发告警。
- 来源（URL + 日期）：Impacket / hashcat 官方文档（以本地日期标注）。
- 本地验证（命令 + 输出摘要）：自有测试域内复现，记录 hash 类型与爆破耗时。
- 关联技能：ztl-pentest / active-directory-kerberos-attacks
