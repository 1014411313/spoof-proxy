import { DEFAULT_EXPORT_LIMITS, ExportError } from './index.mjs'
import { encodeZip } from './zip.mjs'

export const PPTX_EXPORT_LIMITS = Object.freeze({
  maxScreens: DEFAULT_EXPORT_LIMITS.maxScreens,
  maxIdLength: DEFAULT_EXPORT_LIMITS.maxIdLength,
  maxTitleLength: DEFAULT_EXPORT_LIMITS.maxTitleLength,
  maxOutputBytes: 1024 * 1024,
  maxLinksPerScreen: 50,
})

export const PPTX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const EMU_LONG_SIDE = 12192000
const NAVIGATION_HEIGHT = Math.round(EMU_LONG_SIDE * 0.06)
const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
  + '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'

function fail(code, message, details = {}) {
  throw new ExportError(code, message, details)
}

function tooLarge(field, actual, limit) {
  fail('too-large', `${field} 超出上限：${actual} > ${limit}`, { field, actual, limit })
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function ownValue(value, key, field) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (!descriptor) return undefined
  if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) fail('invalid-input', `${field} 不能是访问器`, { field })
  return descriptor.value
}

function readString(value, field, maxLength, optional = false) {
  if (optional && value === undefined) return ''
  if (typeof value !== 'string' || value.includes('\0')) fail('invalid-input', `${field} 必须是不含 NUL 的字符串`, { field })
  if (value.length > maxLength) tooLarge(field, value.length, maxLength)
  return value
}

function jpegDimensions(bytes, field) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) fail('invalid-jpeg', `${field} 不是 JPEG`, { field })
  let offset = 2
  while (offset + 3 < bytes.length) {
    if (bytes[offset] !== 0xff) fail('invalid-jpeg', `${field} 的 JPEG 标记无效`, { field })
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) break
    const marker = bytes[offset]
    offset += 1
    if (marker === 0xd9 || marker === 0xda) break
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
    if (offset + 1 >= bytes.length) break
    const length = (bytes[offset] << 8) | bytes[offset + 1]
    if (length < 2 || offset + length > bytes.length) fail('invalid-jpeg', `${field} 的 JPEG 段长度无效`, { field })
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (length < 8) fail('invalid-jpeg', `${field} 的 JPEG 帧头无效`, { field })
      return {
        height: (bytes[offset + 3] << 8) | bytes[offset + 4],
        width: (bytes[offset + 5] << 8) | bytes[offset + 6],
      }
    }
    offset += length
  }
  fail('invalid-jpeg', `${field} 缺少 JPEG 帧尺寸`, { field })
}

function normalizeLinks(value, screen, index, ids) {
  if (value === undefined) return []
  if (!Array.isArray(value)) fail('invalid-input', `screens[${index}].links 必须是数组`, { field: `screens[${index}].links` })
  const links = []
  const linkCount = Math.min(value.length, PPTX_EXPORT_LIMITS.maxLinksPerScreen)
  for (let linkIndex = 0; linkIndex < linkCount; linkIndex += 1) {
    const field = `screens[${index}].links[${linkIndex}]`
    const link = ownValue(value, String(linkIndex), field)
    if (!isPlainObject(link)) fail('invalid-input', `${field} 必须是普通对象`, { field })
    const targetId = ownValue(link, 'targetId', `${field}.targetId`)
    const targetIndex = typeof targetId === 'string' ? ids.get(targetId) : undefined
    if (targetIndex === undefined || targetIndex === index) continue
    const x = ownValue(link, 'x', `${field}.x`)
    const y = ownValue(link, 'y', `${field}.y`)
    const width = ownValue(link, 'width', `${field}.width`)
    const height = ownValue(link, 'height', `${field}.height`)
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) continue
    const right = x + width
    const bottom = y + height
    if (!Number.isFinite(right) || !Number.isFinite(bottom)) continue
    const left = Math.max(0, x)
    const top = Math.max(0, y)
    const clippedRight = Math.min(screen.width, right)
    const clippedBottom = Math.min(screen.height, bottom)
    if (clippedRight - left < 1 || clippedBottom - top < 1) continue
    links.push({
      targetIndex,
      x: left,
      y: top,
      width: clippedRight - left,
      height: clippedBottom - top,
    })
  }
  return links
}

function normalizeInput(input) {
  if (!isPlainObject(input)) fail('invalid-input', 'PPTX 导出参数必须是普通对象', { field: '$' })
  const screensValue = ownValue(input, 'screens', 'screens')
  if (!Array.isArray(screensValue) || screensValue.length === 0) fail('invalid-input', 'screens 必须是非空数组', { field: 'screens' })
  if (screensValue.length > PPTX_EXPORT_LIMITS.maxScreens) tooLarge('screens', screensValue.length, PPTX_EXPORT_LIMITS.maxScreens)
  const ids = new Map()
  const screens = []
  const linkInputs = []
  let jpegBytes = 0

  for (let index = 0; index < screensValue.length; index += 1) {
    const field = `screens[${index}]`
    const screen = ownValue(screensValue, String(index), field)
    if (!isPlainObject(screen)) fail('invalid-input', `${field} 必须是普通对象`, { field })
    const id = readString(ownValue(screen, 'id', `${field}.id`), `${field}.id`, PPTX_EXPORT_LIMITS.maxIdLength)
    if (!ID_RE.test(id)) fail('invalid-id', `${field}.id 必须是安全屏幕标识符`, { field: `${field}.id` })
    if (ids.has(id)) fail('duplicate-id', `屏幕 ID 重复：${id}`, { field: `${field}.id`, id })
    const title = readString(ownValue(screen, 'title', `${field}.title`), `${field}.title`, PPTX_EXPORT_LIMITS.maxTitleLength, true)
    const width = ownValue(screen, 'width', `${field}.width`)
    const height = ownValue(screen, 'height', `${field}.height`)
    if (!Number.isInteger(width) || width < 64 || width > 4096) fail('invalid-number', `${field}.width 必须是 64–4096 的整数`, { field: `${field}.width` })
    if (!Number.isInteger(height) || height < 64 || height > 4096) fail('invalid-number', `${field}.height 必须是 64–4096 的整数`, { field: `${field}.height` })
    const jpegInput = ownValue(screen, 'jpeg', `${field}.jpeg`)
    if (!(jpegInput instanceof Uint8Array)) fail('invalid-input', `${field}.jpeg 必须是 Uint8Array`, { field: `${field}.jpeg` })
    jpegBytes += jpegInput.byteLength
    if (jpegBytes > PPTX_EXPORT_LIMITS.maxOutputBytes) tooLarge('jpegInputBytes', jpegBytes, PPTX_EXPORT_LIMITS.maxOutputBytes)
    const jpeg = new Uint8Array(jpegInput)
    const dimensions = jpegDimensions(jpeg, `${field}.jpeg`)
    if (dimensions.width !== width || dimensions.height !== height) {
      fail('dimension-mismatch', `${field}.jpeg 的真实尺寸与 width/height 不一致`, {
        field: `${field}.jpeg`, actual: dimensions, expected: { width, height },
      })
    }
    ids.set(id, index)
    linkInputs.push(ownValue(screen, 'links', `${field}.links`))
    screens.push({ id, title: title || id, width, height, jpeg, links: [] })
  }

  for (let index = 0; index < screens.length; index += 1) {
    screens[index].links = normalizeLinks(linkInputs[index], screens[index], index, ids)
  }
  return screens
}

function xmlEscape(value) {
  let escaped = ''
  for (const character of value) {
    const code = character.codePointAt(0)
    if (!(code === 0x9 || code === 0xa || code === 0xd || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff))) continue
    if (character === '&') escaped += '&amp;'
    else if (character === '<') escaped += '&lt;'
    else if (character === '>') escaped += '&gt;'
    else if (character === '"') escaped += '&quot;'
    else escaped += character
  }
  return escaped
}

function relationships(items) {
  return XML + `<Relationships xmlns="${PACKAGE_REL}">`
    + items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join('')
    + '</Relationships>'
}

function slideSize(width, height, withNavigation = false) {
  const scale = EMU_LONG_SIDE / Math.max(width, height)
  const cx = Math.round(width * scale)
  const cy = Math.round(height * scale)
  const navigationHeight = withNavigation ? Math.min(NAVIGATION_HEIGHT, Math.max(1, Math.floor(cy * 0.2))) : 0
  return withNavigation
    ? { cx, cy, contentCy: cy - navigationHeight, navigationHeight }
    : { cx, cy }
}

function themeXml() {
  const colors = [
    ['dk1', '000000'], ['lt1', 'FFFFFF'], ['dk2', '1F2937'], ['lt2', 'F3F4F6'],
    ['accent1', '4D6BFE'], ['accent2', 'F59E0B'], ['accent3', '10B981'],
    ['accent4', 'EF4444'], ['accent5', '8B5CF6'], ['accent6', '06B6D4'],
    ['hlink', '4D6BFE'], ['folHlink', '8B5CF6'],
  ].map(([name, value]) => `<a:${name}><a:srgbClr val="${value}"/></a:${name}>`).join('')
  const schemeFill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  const line = (width) => `<a:ln w="${width}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>`
  const font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>'
  return XML + `<a:theme xmlns:a="${NS_A}" name="Design Studio"><a:themeElements>`
    + `<a:clrScheme name="Design Studio">${colors}</a:clrScheme>`
    + `<a:fontScheme name="Design Studio"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme>`
    + `<a:fmtScheme name="Design Studio"><a:fillStyleLst>${schemeFill.repeat(3)}</a:fillStyleLst>`
    + `<a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst>`
    + '<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>'
    + `<a:bgFillStyleLst>${schemeFill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme>`
    + '</a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>'
}

function makeSlide(screen, index, slide, screens, withNavigation) {
  const contentCy = slide.contentCy ?? slide.cy
  const scale = Math.min(slide.cx / screen.width, contentCy / screen.height)
  const pictureWidth = Math.round(screen.width * scale)
  const pictureHeight = Math.round(screen.height * scale)
  const pictureX = Math.round((slide.cx - pictureWidth) / 2)
  const pictureY = Math.round((contentCy - pictureHeight) / 2)
  const navigation = withNavigation
    ? [
      ...(index > 0 ? [{ targetIndex: index - 1, label: '上一页' }] : []),
      ...(index + 1 < screens.length ? [{ targetIndex: index + 1, label: '下一页' }] : []),
    ]
    : []
  const margin = Math.max(1, Math.round(slide.cx * 0.04))
  const buttonWidth = Math.max(1, Math.round((slide.cx - margin * 3) / 2))
  const buttonHeight = Math.max(1, Math.round((slide.navigationHeight ?? 0) * 0.6))
  const fontSize = Math.max(100, Math.min(1200, Math.floor(buttonHeight * 80 / 12700)))
  const navigationLinks = navigation.map((link) => ({
    ...link,
    x: link.label === '上一页' ? Math.min(margin, Math.max(0, slide.cx - buttonWidth)) : Math.max(0, slide.cx - margin - buttonWidth),
    y: contentCy + Math.round(((slide.navigationHeight ?? 0) - buttonHeight) / 2),
    width: buttonWidth,
    height: buttonHeight,
  }))
  const links = [
    ...screen.links.map((link) => ({
      ...link,
      x: pictureX + Math.round(link.x * scale),
      y: pictureY + Math.round(link.y * scale),
      width: Math.max(1, Math.round(link.width * scale)),
      height: Math.max(1, Math.round(link.height * scale)),
    })),
    ...navigationLinks,
  ]
  const usedTargets = []
  let hotShape = 0
  const hotShapes = links.map((link) => {
    let target = usedTargets.indexOf(link.targetIndex)
    if (target < 0) {
      usedTargets.push(link.targetIndex)
      target = usedTargets.length - 1
    }
    const relationshipId = `rId${screens.length + target + 2}`
    const id = screens.length + hotShape + 2
    hotShape += 1
    const label = link.label || ''
    const shapeName = label ? `Navigation ${label}` : `Link ${hotShape}`
    const shapeType = label ? 'roundRect' : 'rect'
    const shapeFill = label
      ? '<a:solidFill><a:srgbClr val="F1F5F9"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="94A3B8"/></a:solidFill></a:ln>'
      : '<a:noFill/><a:ln><a:noFill/></a:ln>'
    const textBody = label
      ? `<p:txBody><a:bodyPr wrap="none" anchor="ctr"><a:spAutoFit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="zh-CN" sz="${fontSize}" b="1"><a:solidFill><a:srgbClr val="334155"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Microsoft YaHei"/></a:rPr>`
        + `<a:t>${xmlEscape(label)}</a:t></a:r><a:endParaRPr lang="zh-CN" sz="${fontSize}"/></a:p></p:txBody>`
      : ''
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${shapeName}"><a:hlinkClick r:id="${relationshipId}" action="ppaction://hlinksldjump"/></p:cNvPr><p:cNvSpPr${label ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>`
      + `<p:spPr><a:xfrm><a:off x="${link.x}" y="${link.y}"/><a:ext cx="${link.width}" cy="${link.height}"/></a:xfrm>`
      + `<a:prstGeom prst="${shapeType}"><a:avLst/></a:prstGeom>${shapeFill}</p:spPr>${textBody}</p:sp>`
  }).join('')
  const slideTitle = xmlEscape(screen.title)
  const picture = `<p:pic><p:nvPicPr><p:cNvPr id="2" name="${slideTitle}" descr="${slideTitle}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`
    + `<p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`
    + `<p:spPr><a:xfrm><a:off x="${pictureX}" y="${pictureY}"/><a:ext cx="${pictureWidth}" cy="${pictureHeight}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
  const targets = usedTargets.map((target, targetIndex) => [
    `rId${screens.length + targetIndex + 2}`,
    `${REL}/slide`,
    `slide${target + 1}.xml`,
  ])
  const relations = [
    ['rId1', `${REL}/slideLayout`, '../slideLayouts/slideLayout1.xml'],
    ['rId2', `${REL}/image`, `../media/image${index + 1}.jpeg`],
    ...targets,
  ]
  return {
    xml: XML + `<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld name="${slideTitle}"><p:spTree>${EMPTY_TREE}${picture}${hotShapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`,
    relationships: relations,
  }
}

function packageEntries(screens) {
  const withNavigation = screens.length > 1 && screens.every((screen) => screen.links.length === 0)
  const size = slideSize(screens[0].width, screens[0].height, withNavigation)
  const entries = []
  const slideIds = screens.map((screen, index) => index + 1)
  const slides = screens.map((screen, index) => makeSlide(screen, index, size, screens, withNavigation))
  const contentTypes = XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Default Extension="jpeg" ContentType="image/jpeg"/>'
    + '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>'
    + '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>'
    + '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>'
    + '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>'
    + slideIds.map((id) => `<Override PartName="/ppt/slides/slide${id}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')
    + '</Types>'
  entries.push({ path: '[Content_Types].xml', data: contentTypes })
  entries.push({
    path: '_rels/.rels',
    data: relationships([['rId1', `${REL}/officeDocument`, 'ppt/presentation.xml']]),
  })
  entries.push({
    path: 'ppt/presentation.xml',
    data: XML + `<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>`
      + `<p:sldIdLst>${slideIds.map((id) => `<p:sldId id="${255 + id}" r:id="rId${id + 1}"/>`).join('')}</p:sldIdLst>`
      + `<p:sldSz cx="${size.cx}" cy="${size.cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  })
  entries.push({
    path: 'ppt/_rels/presentation.xml.rels',
    data: relationships([
      ['rId1', `${REL}/slideMaster`, 'slideMasters/slideMaster1.xml'],
      ...slideIds.map((id) => [`rId${id + 1}`, `${REL}/slide`, `slides/slide${id}.xml`]),
    ]),
  })
  entries.push({
    path: 'ppt/slideMasters/slideMaster1.xml',
    data: XML + `<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:cSld><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld>`
      + '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'
      + '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>',
  })
  entries.push({
    path: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    data: relationships([
      ['rId1', `${REL}/slideLayout`, '../slideLayouts/slideLayout1.xml'],
      ['rId2', `${REL}/theme`, '../theme/theme1.xml'],
    ]),
  })
  entries.push({
    path: 'ppt/slideLayouts/slideLayout1.xml',
    data: XML + `<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  })
  entries.push({
    path: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    data: relationships([['rId1', `${REL}/slideMaster`, '../slideMasters/slideMaster1.xml']]),
  })
  entries.push({ path: 'ppt/theme/theme1.xml', data: themeXml() })
  screens.forEach((screen, index) => {
    entries.push({ path: `ppt/media/image${index + 1}.jpeg`, data: screen.jpeg })
    entries.push({ path: `ppt/slides/slide${index + 1}.xml`, data: slides[index].xml })
    entries.push({
      path: `ppt/slides/_rels/slide${index + 1}.xml.rels`,
      data: relationships(slides[index].relationships),
    })
  })
  return entries
}

export function createPptxExport(input) {
  const screens = normalizeInput(input)
  const content = encodeZip(packageEntries(screens), {
    maxZipEntries: screens.length * 3 + 9,
    maxZipEntryBytes: PPTX_EXPORT_LIMITS.maxOutputBytes,
    maxZipTotalBytes: PPTX_EXPORT_LIMITS.maxOutputBytes,
    maxOutputBytes: PPTX_EXPORT_LIMITS.maxOutputBytes,
  })
  return { content, bytes: content.byteLength, mediaType: PPTX_MEDIA_TYPE }
}
