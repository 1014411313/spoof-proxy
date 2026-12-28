import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { ExportError } from './index.mjs'
import { createPptxExport, PPTX_EXPORT_LIMITS, PPTX_MEDIA_TYPE } from './pptx.mjs'

const JPEG_LANDSCAPE = new Uint8Array(readFileSync(new URL('../../vendor/dsh-design-studio/assets/hero-sm.jpg', import.meta.url)))
const JPEG_PORTRAIT = new Uint8Array(readFileSync(new URL('../../vendor/dsh-design-studio/assets/showcase.jpg', import.meta.url)))
const JPEG_LANDSCAPE_LARGE = new Uint8Array(readFileSync(new URL('../../vendor/dsh-design-studio/assets/hero.jpg', import.meta.url)))
const XML_CHECK = String.raw`
import posixpath
import sys
import zipfile
import xml.etree.ElementTree as ET

archive = zipfile.ZipFile(sys.argv[1])
assert archive.testzip() is None
names = set(archive.namelist())
required = {
    '[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml',
    'ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/slideMaster1.xml',
    'ppt/slideMasters/_rels/slideMaster1.xml.rels', 'ppt/slideLayouts/slideLayout1.xml',
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels', 'ppt/theme/theme1.xml',
    'ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/slide3.xml',
    'ppt/media/image1.jpeg', 'ppt/media/image2.jpeg', 'ppt/media/image3.jpeg',
}
assert required <= names, sorted(required - names)

xml_parts = {name: ET.fromstring(archive.read(name)) for name in names if name.endswith(('.xml', '.rels'))}
content_types = xml_parts['[Content_Types].xml']
ct_ns = '{http://schemas.openxmlformats.org/package/2006/content-types}'
assert content_types.find(f'{ct_ns}Default[@Extension="jpeg"][@ContentType="image/jpeg"]') is not None
assert content_types.find(f'{ct_ns}Override[@PartName="/ppt/presentation.xml"]') is not None
assert len(content_types.findall(f'{ct_ns}Override[@ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"]')) == 3

pkg_rel_ns = '{http://schemas.openxmlformats.org/package/2006/relationships}'
rel_type_slide = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide'
rel_type_image = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
rel_ns = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
for rel_name, root in xml_parts.items():
    if not rel_name.endswith('.rels'):
        continue
    if rel_name == '_rels/.rels':
        source = ''
    else:
        parent = posixpath.dirname(rel_name)
        source_dir = posixpath.dirname(parent)
        source_name = posixpath.basename(rel_name)[:-5]
        source = posixpath.join(source_dir, source_name)
        assert source in names, source
    for relation in root.findall(f'{pkg_rel_ns}Relationship'):
        assert relation.get('TargetMode') != 'External'
        target = relation.get('Target')
        assert target and not target.lower().startswith(('http:', 'https:', '//'))
        resolved = posixpath.normpath(posixpath.join(posixpath.dirname(source), target))
        assert resolved in names, (rel_name, target, resolved)

presentation_ns = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
presentation = xml_parts['ppt/presentation.xml']
slide_ids = presentation.findall(f'.//{presentation_ns}sldId')
assert len(slide_ids) == 3
slide_size = presentation.find(f'{presentation_ns}sldSz')
assert slide_size is not None
assert int(slide_size.get('cx')) == 12192000

expected_targets = {'rId5': 'slide2.xml'}
for slide_index in range(1, 4):
    slide_path = f'ppt/slides/slide{slide_index}.xml'
    rel_path = f'ppt/slides/_rels/slide{slide_index}.xml.rels'
    slide_xml = xml_parts[slide_path]
    relations = {item.get('Id'): item for item in xml_parts[rel_path].findall(f'{pkg_rel_ns}Relationship')}
    pic = slide_xml.find('.//{http://schemas.openxmlformats.org/presentationml/2006/main}pic')
    assert pic is not None
    image_id = pic.find('.//{http://schemas.openxmlformats.org/drawingml/2006/main}blip').get(f'{rel_ns}embed')
    assert relations[image_id].get('Type') == rel_type_image
    assert posixpath.normpath(posixpath.join('ppt/slides', relations[image_id].get('Target'))) == f'ppt/media/image{slide_index}.jpeg'
    for hyperlink in slide_xml.findall('.//{http://schemas.openxmlformats.org/drawingml/2006/main}hlinkClick'):
        relation_id = hyperlink.get(f'{rel_ns}id')
        relation = relations[relation_id]
        assert relation.get('Type') == rel_type_slide
        assert hyperlink.get('action') == 'ppaction://hlinksldjump'
        assert posixpath.normpath(posixpath.join('ppt/slides', relation.get('Target'))) in names
        assert relation.get('Target') == expected_targets[relation_id]

slide1 = xml_parts['ppt/slides/slide1.xml']
hotspots = slide1.findall('.//{http://schemas.openxmlformats.org/presentationml/2006/main}sp')
assert len(hotspots) == 2
assert slide1.find('.//{http://schemas.openxmlformats.org/drawingml/2006/main}hlinkClick') is not None
slide_cx = 12192000
slide_cy = round(slide_cx * 501 / 540)
scale = min(slide_cx / 540, slide_cy / 501)
picture_width = round(540 * scale)
picture_height = round(501 * scale)
picture_x = round((slide_cx - picture_width) / 2)
picture_y = round((slide_cy - picture_height) / 2)
first_transform = hotspots[0].find('{http://schemas.openxmlformats.org/presentationml/2006/main}spPr/{http://schemas.openxmlformats.org/drawingml/2006/main}xfrm')
first_offset = first_transform.find('{http://schemas.openxmlformats.org/drawingml/2006/main}off')
first_extent = first_transform.find('{http://schemas.openxmlformats.org/drawingml/2006/main}ext')
assert abs(int(first_offset.get('x')) - (picture_x + round(40 * scale))) <= 1
assert abs(int(first_offset.get('y')) - (picture_y + round(50 * scale))) <= 1
assert abs(int(first_extent.get('cx')) - round(180 * scale)) <= 1
assert abs(int(first_extent.get('cy')) - round(90 * scale)) <= 1
second_transform = hotspots[1].find('{http://schemas.openxmlformats.org/presentationml/2006/main}spPr/{http://schemas.openxmlformats.org/drawingml/2006/main}xfrm')
second_offset = second_transform.find('{http://schemas.openxmlformats.org/drawingml/2006/main}off')
second_extent = second_transform.find('{http://schemas.openxmlformats.org/drawingml/2006/main}ext')
assert abs(int(second_offset.get('x')) - picture_x) <= 1
assert abs(int(second_offset.get('y')) - (picture_y + round(420 * scale))) <= 1
assert abs(int(second_extent.get('cx')) - round(80 * scale)) <= 1
assert abs(int(second_extent.get('cy')) - round(81 * scale)) <= 1
slide2 = xml_parts['ppt/slides/slide2.xml']
assert slide2.find('.//{http://schemas.openxmlformats.org/drawingml/2006/main}hlinkClick') is None
print('ok')
`

const STATIC_NAVIGATION_XML_CHECK = String.raw`
import posixpath
import sys
import zipfile
import xml.etree.ElementTree as ET

archive = zipfile.ZipFile(sys.argv[1])
assert archive.testzip() is None
names = set(archive.namelist())
count = int(sys.argv[2])
dimensions = [tuple(map(int, item.split('x'))) for item in sys.argv[3].split(',')]
assert len(dimensions) == count
slide_paths = [f'ppt/slides/slide{index}.xml' for index in range(1, count + 1)]
assert all(path in names for path in slide_paths)
xml_parts = {name: ET.fromstring(archive.read(name)) for name in names if name.endswith(('.xml', '.rels'))}

presentation_ns = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
drawing_ns = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
relationship_ns = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
package_rel_ns = '{http://schemas.openxmlformats.org/package/2006/relationships}'
slide_relationship_type = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide'
presentation = xml_parts['ppt/presentation.xml']
assert len(presentation.findall(f'.//{presentation_ns}sldId')) == count
slide_size = presentation.find(f'{presentation_ns}sldSz')
assert slide_size is not None
with_navigation = count > 1
navigation_height = round(12192000 * 0.06) if with_navigation else 0
first_width, first_height = dimensions[0]
scale = 12192000 / max(first_width, first_height)
slide_cx = round(first_width * scale)
slide_cy = round(first_height * scale)
content_height = slide_cy - navigation_height
assert int(slide_size.get('cx')) == slide_cx
assert int(slide_size.get('cy')) == slide_cy
assert abs(slide_cx / slide_cy - first_width / first_height) < 0.001

for index, (width, height) in enumerate(dimensions, start=1):
    slide_path = f'ppt/slides/slide{index}.xml'
    rel_path = f'ppt/slides/_rels/slide{index}.xml.rels'
    slide = xml_parts[slide_path]
    relations = {item.get('Id'): item for item in xml_parts[rel_path].findall(f'{package_rel_ns}Relationship')}
    picture = slide.find(f'.//{presentation_ns}pic')
    assert picture is not None
    picture_xfrm = picture.find(f'{presentation_ns}spPr/{drawing_ns}xfrm')
    picture_off = picture_xfrm.find(f'{drawing_ns}off')
    picture_ext = picture_xfrm.find(f'{drawing_ns}ext')
    picture_x = int(picture_off.get('x'))
    picture_y = int(picture_off.get('y'))
    picture_cx = int(picture_ext.get('cx'))
    picture_cy = int(picture_ext.get('cy'))
    assert abs(picture_cx / picture_cy - width / height) < 0.001
    assert picture_x >= 0 and picture_x + picture_cx <= int(slide_size.get('cx'))
    assert picture_y >= 0 and picture_y + picture_cy <= content_height
    image_id = picture.find(f'.//{drawing_ns}blip').get(f'{relationship_ns}embed')
    assert relations[image_id].get('Type') == 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'
    assert posixpath.normpath(posixpath.join('ppt/slides', relations[image_id].get('Target'))) == f'ppt/media/image{index}.jpeg'

    expected_targets = []
    if index > 1:
        expected_targets.append((index - 1, '上一页'))
    if index < count:
        expected_targets.append((index + 1, '下一页'))
    shapes = slide.findall(f'.//{presentation_ns}sp')
    linked_shapes = [shape for shape in shapes if shape.find(f'.//{drawing_ns}hlinkClick') is not None]
    assert len(linked_shapes) == len(expected_targets)
    actual_targets = []
    for shape in linked_shapes:
        hyperlink = shape.find(f'.//{drawing_ns}hlinkClick')
        assert hyperlink.get('action') == 'ppaction://hlinksldjump'
        relation = relations[hyperlink.get(f'{relationship_ns}id')]
        assert relation.get('Type') == slide_relationship_type
        assert relation.get('TargetMode') != 'External'
        target_path = posixpath.normpath(posixpath.join('ppt/slides', relation.get('Target')))
        assert target_path in names
        target_index = int(target_path.rsplit('slide', 1)[1].split('.')[0])
        name = shape.find(f'{presentation_ns}nvSpPr/{presentation_ns}cNvPr').get('name')
        label = name.removeprefix('Navigation ')
        assert label in ('上一页', '下一页')
        transform = shape.find(f'{presentation_ns}spPr/{drawing_ns}xfrm')
        offset = transform.find(f'{drawing_ns}off')
        extent = transform.find(f'{drawing_ns}ext')
        assert int(offset.get('y')) >= content_height
        assert int(offset.get('y')) + int(extent.get('cy')) <= int(slide_size.get('cy'))
        actual_targets.append((target_index, label))
    assert set(actual_targets) == set(expected_targets)

for rel_name, root in xml_parts.items():
    if not rel_name.endswith('.rels'):
        continue
    for relation in root.findall(f'{package_rel_ns}Relationship'):
        assert relation.get('TargetMode') != 'External'
        target = relation.get('Target')
        assert target and not target.lower().startswith(('http:', 'https:', '//'))

print('ok')
`

function expectCode(action, code, field) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof ExportError)
    assert.equal(error.code, code)
    if (field) assert.equal(error.details.field, field)
    return true
  })
}

function unpackAndValidate(content, expectedJpegs) {
  const directory = mkdtempSync(join(tmpdir(), 'pptx-test-'))
  try {
    const path = join(directory, 'export.pptx')
    writeFileSync(path, content)
    execFileSync('unzip', ['-tqq', path], { stdio: 'pipe' })
    assert.equal(execFileSync('python3', ['-c', XML_CHECK, path], { encoding: 'utf8' }).trim(), 'ok')
    expectedJpegs.forEach((jpeg, index) => {
      const extracted = execFileSync('unzip', ['-p', path, `ppt/media/image${index + 1}.jpeg`], { encoding: 'buffer' })
      assert.deepEqual(new Uint8Array(extracted), jpeg)
    })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

test('同步导出实际 JPEG 的静态 Open XML 幻灯片，校验 ZIP、XML 和内部关系', () => {
  const screens = [
    {
      id: 'cover',
      title: '首页 & <欢迎>',
      width: 540,
      height: 501,
      jpeg: JPEG_LANDSCAPE,
      links: [
        { targetId: 'details', x: 40, y: 50, width: 180, height: 90 },
        { targetId: 'details', x: -20, y: 420, width: 100, height: 100 },
        { targetId: 'cover', x: 10, y: 10, width: 80, height: 80 },
        { targetId: 'missing', x: 20, y: 20, width: 80, height: 80 },
        { targetId: 'https://remote.invalid', x: 20, y: 20, width: 80, height: 80 },
      ],
    },
    { id: 'details', title: '详情', width: 1600, height: 1740, jpeg: JPEG_PORTRAIT },
    { id: 'settings', title: '设置', width: 1080, height: 1002, jpeg: JPEG_LANDSCAPE_LARGE },
  ]
  const result = createPptxExport({ screens })
  assert.equal(result instanceof Promise, false)
  assert.ok(result.content instanceof Uint8Array)
  assert.equal(result.bytes, result.content.byteLength)
  assert.equal(result.mediaType, PPTX_MEDIA_TYPE)
  assert.ok(result.bytes <= PPTX_EXPORT_LIMITS.maxOutputBytes)
  assert.deepEqual(result.content, createPptxExport({ screens }).content)
  unpackAndValidate(result.content, [JPEG_LANDSCAPE, JPEG_PORTRAIT, JPEG_LANDSCAPE_LARGE])
})

test('静态多页稿通过图片外页脚添加上一页/下一页内部点击跳转', () => {
  const screens = [
    { id: 'cover', title: '封面', width: 540, height: 501, jpeg: JPEG_LANDSCAPE },
    { id: 'details', title: '详情', width: 1600, height: 1740, jpeg: JPEG_PORTRAIT },
    { id: 'settings', title: '设置', width: 1080, height: 1002, jpeg: JPEG_LANDSCAPE_LARGE },
  ]
  const result = createPptxExport({ screens })
  const directory = mkdtempSync(join(tmpdir(), 'pptx-static-nav-test-'))
  try {
    const path = join(directory, 'static-navigation.pptx')
    writeFileSync(path, result.content)
    execFileSync('unzip', ['-tqq', path], { stdio: 'pipe' })
    assert.equal(
      execFileSync('python3', ['-c', STATIC_NAVIGATION_XML_CHECK, path, String(screens.length), '540x501,1600x1740,1080x1002'], { encoding: 'utf8' }).trim(),
      'ok',
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('单页静态稿不添加导航且保持原始幻灯片比例', () => {
  const screens = [{ id: 'only', title: '单页', width: 540, height: 501, jpeg: JPEG_LANDSCAPE }]
  const result = createPptxExport({ screens })
  const directory = mkdtempSync(join(tmpdir(), 'pptx-single-page-test-'))
  try {
    const path = join(directory, 'single-page.pptx')
    writeFileSync(path, result.content)
    assert.equal(
      execFileSync('python3', ['-c', STATIC_NAVIGATION_XML_CHECK, path, '1', '540x501'], { encoding: 'utf8' }).trim(),
      'ok',
    )
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('拒绝空屏、非法 ID、超范围尺寸、非 JPEG 和图像尺寸不一致', () => {
  expectCode(() => createPptxExport({ screens: [] }), 'invalid-input', 'screens')
  expectCode(() => createPptxExport({ screens: [{ id: '../bad', width: 540, height: 501, jpeg: JPEG_LANDSCAPE }] }), 'invalid-id', 'screens[0].id')
  expectCode(() => createPptxExport({ screens: [{ id: 'bad-size', width: 63, height: 501, jpeg: JPEG_LANDSCAPE }] }), 'invalid-number', 'screens[0].width')
  expectCode(() => createPptxExport({ screens: [{ id: 'bad-image', width: 64, height: 64, jpeg: new Uint8Array([1, 2, 3, 4]) }] }), 'invalid-jpeg', 'screens[0].jpeg')
  expectCode(() => createPptxExport({ screens: [{ id: 'mismatch', width: 541, height: 501, jpeg: JPEG_LANDSCAPE }] }), 'dimension-mismatch', 'screens[0].jpeg')
})

test('拒绝大于 1 MiB 的输入图像总量且不产生截断文件', () => {
  expectCode(() => createPptxExport({
    screens: [{ id: 'too-large', width: 540, height: 501, jpeg: new Uint8Array(PPTX_EXPORT_LIMITS.maxOutputBytes + 1) }],
  }), 'too-large', 'jpegInputBytes')
})
