import { createServer } from 'node:http'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { fileTreeError } from '../ui/file-tree-errors.mjs'

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.otf': 'font/otf', '.ttf': 'font/ttf',
}
const PAGE = 'pages/studio.html'
const LIMIT = 2 * 1024 * 1024
const POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src data: blob:; connect-src 'self'; frame-src 'self'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

function secret() {
  return randomBytes(32).toString('base64url')
}

function matches(actual, expected) {
  return !!expected && typeof actual === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(actual)
    && timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
}

function send(res, status, body, type = TYPES['.json']) {
  if (res.destroyed || res.writableEnded) return
  const payload = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': payload.length })
  res.end(payload)
}

async function readRequest(req) {
  let bytes = 0
  const parts = []
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > LIMIT) throw new Error('请求内容过大。')
    parts.push(chunk)
  }
  const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('请求无效。')
  return input
}

export async function startHttp({ pair, call, root = new URL('../', import.meta.url) }) {
  const files = new Set(JSON.parse(await readFile(new URL('browser/public.json', root), 'utf8')))
  if (!files.has(PAGE) || !files.has('ui/browser-bridge.js')) throw new Error('浏览器页面资源未就绪。')
  let origin, host, ticket, expires, token
  let revision = 0
  let closed = false
  let pending = 0
  const denied = res => send(res, 403, { ok: false, code: 'CONNECTION_EXPIRED', message: '连接无效或已过期，请从设计工作台重新打开。' })

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Content-Security-Policy', POLICY)
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()')
    if (closed || req.headers.host !== host || !req.url?.startsWith('/') || req.url.startsWith('//')) return denied(res)
    if (req.method === 'GET') {
      if (req.url === '/__aicode/theme.css') return send(res, 200, Buffer.alloc(0), TYPES['.css'])
      const requested = req.url.split('?', 1)[0].slice(1)
      const file = requested === '__aicode/aicode.js' ? 'ui/browser-bridge.js' : requested
      const type = TYPES[extname(file).toLowerCase()]
      if (!type || !files.has(file) || /[\\%:#]|(?:^|\/)\./.test(file) || file.startsWith('browser/')
          || file === 'main.js' || (file.endsWith('.html') && file !== PAGE)) return send(res, 404, { ok: false })
      return send(res, 200, await readFile(new URL(file, root)), type)
    }
    if (req.method !== 'POST' || req.headers.origin !== origin || !['/api/pair', '/api/call'].includes(req.url)
        || !/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type'] || '')
        || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) return denied(res)
    const pairing = req.url === '/api/pair'
    const credential = req.headers['x-studio-session']
    if (!pairing && !matches(credential, token)) return denied(res)
    if (Number(req.headers['content-length']) > (pairing ? 512 : LIMIT) || pending >= 24) {
      return send(res, 413, { ok: false, message: '请求过多或内容过大，请稍后重试。' })
    }
    pending++
    try {
      const input = await readRequest(req)
      if (closed) return denied(res)
      if (pairing) {
        if (Date.now() >= expires || !matches(input.pair, ticket)) return denied(res)
        ticket = undefined
        token = undefined
        const generation = ++revision
        const result = await pair(generation)
        if (closed || generation !== revision) return denied(res)
        token = secret()
        return send(res, 200, { ok: true, result: { ...result, token } })
      }
      if (!matches(credential, token)) return denied(res)
      const { method, args = {} } = input
      if (typeof method !== 'string' || method.length > 64 || !args || typeof args !== 'object' || Array.isArray(args)) {
        return send(res, 400, { ok: false, message: '工作台请求格式有误。' })
      }
      let result
      try {
        result = await call(method, args, revision)
      } catch (error) {
        if (!matches(credential, token)) return denied(res)
        if (method === 'design.save') {
          const { code, message } = fileTreeError(error?.code, '')
          if (code) return send(res, 400, { ok: false, code, message })
        }
        if (method !== 'fs.stat' && method !== 'fs.list') throw error
        const { code, message } = fileTreeError(error?.code, method === 'fs.stat' ? 'FS_STAT_FAILED' : 'FS_LIST_FAILED')
        return send(res, 400, { ok: false, code, message })
      }
      if (!matches(credential, token)) return denied(res)
      send(res, 200, { ok: true, result })
    } finally {
      pending--
    }
  }

  const server = createServer({ requestTimeout: 15_000, headersTimeout: 8_000, maxHeaderSize: 8192 }, (req, res) => {
    handle(req, res).catch(() => send(res, 400, {
      ok: false, message: '本机工作台无法完成请求，请检查当前项目、文件和授权。',
    }))
  })
  server.maxConnections = 40
  server.keepAliveTimeout = 5000
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  host = `127.0.0.1:${server.address().port}`
  origin = `http://${host}`
  server.unref()
  return {
    origin,
    issueLink() {
      if (closed) throw new Error('工作台已关闭。')
      ticket = secret()
      expires = Date.now() + 90_000
      return `${origin}/${PAGE}#pair=${ticket}`
    },
    close() {
      if (closed) return
      closed = true
      token = ticket = undefined
      server.close()
      server.closeAllConnections()
    },
  }
}
