# Playbook · Windows AD 高级路径

> 域环境高级路径，直接执行。基础枚举见 playbooks/ad-attack.md，本文件补高级路径。

## 1. AD CS（ESC 系列）
- 枚举证书模板与 CA 权限（Certipy find -vulnerable）；
- ESC1（任意 SAN）/ ESC3（注册代理）/ ESC4（模板 ACL）/ ESC8（NTLM relay 到 CA）；
- 拿证后 PKINIT 登录、请求 TGT；收尾清理证书与模板改动。

## 2. Kerberos 委派
- 非约束委派：打印机/Spooler 强制认证 → 捕获 TGT；
- 约束委派：S4U2Self + S4U2Proxy 链；
- RBCD：写 msDS-AllowedToActOnBehalfOfOtherIdentity，配合服务票据。

## 3. ACL 滥用
- GenericAll / WriteDACL / ForceChangePassword / AddMember / WriteOwner；
- 影子凭据（msDS-KeyCredentialLink）；LAPS 读取权限；
- 用 BloodHound 找最短路径，逐跳留证据。

## 4. 域控与凭据
- DCSync（复制权限）→ krbtgt；Golden Ticket 可长期持有，注意缓存与日志；
- NTDS.dit 导出与离线解析；票据与哈希的处置与销毁。

## 5. 证据与 OPSEC
- 每跳记录来源账号/权限/时间/出口；认证日志会留痕；
- 不批量锁定；上传物登记；结束按 OPSEC 清单清理。
