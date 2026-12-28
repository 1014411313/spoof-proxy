import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ExportError } from './index.mjs'
import { createHtmlDocument, createHtmlExport, createZipExport, HTML_EXPORT_LIMITS } from './html-document.mjs'

const decoder = new TextDecoder()
const python = String.raw`
import json
import sys
from html.parser import HTMLParser
from zipfile import ZipFile

class SnapshotParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.frames = []
        self.tags = []
        self.title = False
        self.in_title = False
        self.title_text = []

    def handle_starttag(self, tag, attrs):
        self.tags.append(tag)
        if tag == 'iframe':
            self.frames.append(dict(attrs))
        if tag == 'title':
            self.in_title = True

    def handle_endtag(self, tag):
        if tag == 'title':
            self.in_title = False

    def handle_data(self, data):
        if self.in_title:
            self.title_text.append(data)

if sys.argv[1] == 'html':
    parser = SnapshotParser()
    parser.feed(open(sys.argv[2], encoding='utf-8').read())
    parser.close()
    assert 'script' not in parser.tags
    assert len(parser.frames) == int(sys.argv[3])
    assert all(frame.get('sandbox') == '' and 'sandbox' in frame for frame in parser.frames)
    assert all(frame.get('tabindex') == '-1' and 'inert' in frame for frame in parser.frames)
    assert all('srcdoc' in frame and 'script-src \'none\'' in frame.get('csp', '') for frame in parser.frames)
    result = {'frames': parser.frames, 'title': ''.join(parser.title_text), 'tags': parser.tags}
    print(json.dumps(result, ensure_ascii=False))
else:
    with ZipFile(sys.argv[2]) as archive:
        assert archive.testzip() is None
        names = archive.namelist()
        expected = ['index.html'] + [f'screens/screen-{index:04}.html' for index in range(1, int(sys.argv[3]) + 1)]
        assert names == expected, names
        documents = {name: archive.read(name).decode('utf-8') for name in names}
        for name, document in documents.items():
            parser = SnapshotParser()
            parser.feed(document)
            parser.close()
            assert 'script' not in parser.tags
            assert parser.frames and all('sandbox' in frame and frame.get('sandbox') == '' for frame in parser.frames)
            assert 'Content-Security-Policy' in document
        assert all('安全快照：' in document for document in documents.values() if document != documents['index.html'])
        print(json.dumps({'names': names, 'documents': documents}, ensure_ascii=False))
`

function runPython(mode, path, screenCount) {
  return JSON.parse(execFileSync('python3', ['-c', python, mode, path, String(screenCount)], { encoding: 'utf8' }))
}

function expectCode(action, code, field) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof ExportError)
    assert.equal(error.code, code)
    if (field) assert.equal(error.details.field, field)
    return true
  })
}

test('生成真实 HTML，标题安全转义，srcdoc 属性往返正确且屏幕脚本保持隔离', () => {
  const title = '项目 <script>bad()</script> & "中文"'
  const screenTitle = '首页 </title> & "安全"'
  const authored = '<div title="quoted &amp; exact">引号 & 中文</div></iframe><script>globalThis.pwned=true</script><img src="https://invalid.example/pixel.png">'
  const result = createHtmlExport({ title, screens: [{ id: 'home', title: screenTitle, html: authored }] })
  assert.equal(result.mediaType, 'text/html; charset=utf-8')
  assert.equal(result.bytes, new TextEncoder().encode(result.content).byteLength)
  assert.ok(result.content.startsWith('<!doctype html>'))
  assert.match(result.content, /安全快照导出，不是原始运行程序/)
  assert.match(result.content, /<title>项目 &lt;script&gt;bad\(\)&lt;\/script&gt; &amp; &quot;中文&quot;<\/title>/)
  assert.ok(result.content.includes('&lt;/iframe&gt;&lt;script&gt;globalThis.pwned=true&lt;/script&gt;'))
  assert.ok(!result.content.includes('<script>globalThis.pwned=true</script>'))
  assert.match(result.content, /default-src &#39;none&#39;/)
  assert.match(result.content, /sandbox=""/)

  const directory = mkdtempSync(join(tmpdir(), 'html-document-test-'))
  try {
    const path = join(directory, 'snapshot.html')
    writeFileSync(path, result.content, 'utf8')
    const parsed = runPython('html', path, 1)
    assert.equal(parsed.title, title)
    assert.equal(parsed.frames[0].sandbox, '')
    assert.match(parsed.frames[0].srcdoc, /<script>globalThis\.pwned=true<\/script>/)
    assert.match(parsed.frames[0].srcdoc, /https:\/\/invalid\.example\/pixel\.png/)
    assert.match(parsed.frames[0].srcdoc, /script-src &#39;none&#39;/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('HTML 保留全部空白屏与中文标题，拒绝空屏数组和重复 ID', () => {
  const result = createHtmlExport({
    title: '你好，工作台',
    screens: [
      { id: 'empty', title: '空屏', html: '' },
      { id: 'second', title: '第二屏', html: '<p>状态正常</p>' },
    ],
  })
  assert.equal(result.content.match(/<section class="screen"/g)?.length, 2)
  assert.match(result.content, /<title>你好，工作台<\/title>/)
  assert.ok(result.content.includes('&lt;body&gt;&lt;/body&gt;'))
  expectCode(() => createHtmlDocument({ title: '无屏', screens: [] }), 'invalid-input', 'screens')
  expectCode(() => createHtmlDocument({ screens: [{ id: 'same', title: 'A', html: '' }, { id: 'same', title: 'B', html: '' }] }), 'duplicate-id', 'screens[1].id')
})

test('拒绝非法 ID、过大输入与最终产物超限，不截断内容', () => {
  expectCode(() => createHtmlDocument({ screens: [{ id: '../bad', html: '<p>x</p>' }] }), 'invalid-id', 'screens[0].id')
  expectCode(() => createHtmlDocument({ screens: [{ id: 'large', html: 'x'.repeat(HTML_EXPORT_LIMITS.maxScreenHtmlBytes + 1) }] }), 'too-large', 'screens[0].html')
  const almostLimit = 'x'.repeat(HTML_EXPORT_LIMITS.maxInputBytes - 10)
  expectCode(() => createHtmlExport({ screens: [{ id: 'large', html: almostLimit }] }), 'too-large', 'htmlOutputBytes')
  expectCode(() => createZipExport({ screens: [{ id: 'large', html: almostLimit }] }), 'too-large')
})

test('ZIP 是确定性真实归档，包含 index.html 与每屏隔离静态 HTML', () => {
  const input = {
    title: '离线中文快照',
    screens: [
      { id: 'home', title: '首页', html: '<main><h1>欢迎</h1></main>' },
      { id: 'settings', title: '设置', html: '<button>不可交互</button>' },
    ],
  }
  const first = createZipExport(input)
  const second = createZipExport({ title: input.title, screens: [...input.screens].reverse().reverse() })
  assert.ok(first.content instanceof Uint8Array)
  assert.equal(first.mediaType, 'application/zip')
  assert.equal(first.bytes, first.content.byteLength)
  assert.deepEqual(first.content, second.content)

  const directory = mkdtempSync(join(tmpdir(), 'html-zip-test-'))
  try {
    const path = join(directory, 'snapshot.zip')
    writeFileSync(path, first.content)
    const archive = runPython('zip', path, 2)
    assert.equal(archive.names.length, 3)
    assert.match(archive.documents['index.html'], /<h1>离线中文快照<\/h1>/)
    assert.match(archive.documents['screens/screen-0001.html'], /&lt;h1&gt;欢迎&lt;\/h1&gt;/)
    assert.match(archive.documents['screens/screen-0002.html'], /不可交互/)
    assert.match(archive.documents['index.html'], /href="screens\/screen-0001\.html"/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('文本编码 UTF-8 字节长度与无屏界面输出均有准确计量', () => {
  const result = createHtmlExport({ title: '空的设计', screens: [{ id: 'blank', title: '留白', html: '' }] })
  assert.equal(result.bytes, new TextEncoder().encode(result.content).length)
  assert.match(result.content, /共 1 屏/)
  assert.ok(decoder.decode(new TextEncoder().encode(result.content)).includes('留白'))
})
