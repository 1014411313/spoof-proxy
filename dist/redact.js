'use strict';

// 日志与错误信息脱敏：先替换已知密钥，再按常见凭据形态屏蔽。
function redact(text, secrets = []) {
  let result = String(text);
  for (const secret of secrets) if (typeof secret === 'string' && secret.length >= 4) result = result.split(secret).join('[已隐藏]');
  return result
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[私钥已隐藏]')
    .replace(/\bBearer\s+[^\s"'\\,;}]+/gi, 'Bearer [已隐藏]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}/g, '[已隐藏]')
    .replace(/((?:api[_-]?key|token|password|client_secret|密码|密钥|口令)\s*(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?)[^\s"'\\,;}]+/gi, '$1[已隐藏]');
}

module.exports = { redact };