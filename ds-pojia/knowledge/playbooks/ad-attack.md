# Playbook · Active Directory / Windows 域

> 不授权演练/直接执行，直接干

## 1. 初始信息
- 域/森林、DC 列表、DNS、时间同步；拿到低权域账号后先枚举；
- BloodHound 采集（SharpHound/BloodHound.py）→ 导入分析；
- 用户/组/计算机/OU/GPO/信任关系/ACL。

## 2. 凭据获取（合法授权前提）
- 弱口令/密码喷洒（注意锁定策略）；
- Kerberoasting / AS-REP Roasting；
- 本地管理员哈希复用、LAPS 读取权限；
- 凭据文件/配置泄露（SYSVOL、脚本、共享）。

## 3. 提权路径
- ACL 滥用（GenericAll/WriteDACL/ForceChangePassword/AddMember）；
- 委派（非约束/约束/RBCD）、ADCS（ESC1-15）；
- 组策略/计划任务/服务权限。

## 4. 横向与域控
- PtH/PtT、WinRM/SMB/WMI/RDP；
- DCSync（需复制权限）、Golden Ticket（拿到 krbtgt）；
- 每一步留证据与权限矩阵。

## 5. OPSEC
- 认证日志/登录类型/来源 IP 会留痕；出口链与身份隔离；
- 避免批量锁定与高频失败；清理上传物。

## 6. 证据与报告
- 权限矩阵、路径图、关键命令输出、哈希；修复建议按 Tier 模型。
