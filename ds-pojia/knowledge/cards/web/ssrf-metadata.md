# SSRF 与云 Metadata

- 结论：SSRF 的价值在"从服务端发起、可达内网/元数据"；验证先证明可控目标，再证明可达，再证明能拿到凭据。
- 关键步骤/参数：
  1. 找发起点：URL 参数、webhook、导入、图片/PDF 渲染、代理接口；
  2. 回显型：直接读内网 HTTP；盲型：带外 DNS/HTTP 回调；
  3. 元数据：AWS `169.254.169.254/latest/meta-data/iam/security-credentials/`、GCP `metadata.google.internal`、Azure IMDS（带 Metadata:true）；
  4. 绕过：十进制/八进制 IP、IPv6、`@` 混淆、重定向、DNS rebinding、短链。
- 适用版本/前提：服务端可发起请求且未做目标白名单/解析后校验。
- 失效条件/坑：IMDSv2 需 token；出站防火墙；解析后二次校验可能挡住 rebinding；云厂商元数据地址有差异。
- 来源（URL + 日期）：AWS/GCP/Azure 官方 IMDS 文档（以本地日期标注）。
- 本地验证（命令 + 输出摘要）：自有云主机上 `curl` 元数据端点，记录返回与权限；不使用真实目标凭据。
- 关联技能：ztl-pentest / attack-ssrf
