# Android WebView viewport capture PoC

This is an isolated experiment under `src/capture-poc/`. It is not part of the plugin build and does not modify the existing `aicode-design-studio` preview protocol.

## Scope and limits

- Best-effort **current viewport only**, using the sandbox document's `innerWidth`/`innerHeight`. It is not a full-page screenshot, a browser-accurate screenshot, or support for arbitrary DOM.
- The child iframe clones its own DOM, inlines computed styles under a budget, serializes an SVG `foreignObject`, loads that SVG as a data image, and rasterizes it to PNG with Canvas. A 1×1 pixel feature probe must pass first; otherwise capture returns an error.
- Every successful result is marked `partial: true`. Missing/uncertain content is surfaced in `warnings`; in particular external images and CSS URL resources, webfonts, pseudo-elements, canvas/video/media, embedded documents, and shadow DOM. Closed shadow roots cannot be inspected. Animations and form controls are best-effort samples.
- CSS is not copied as a stylesheet or rerun through an alternate CSS engine: the child snapshots `getComputedStyle` values at capture time. Actual CSS property support, layout, font rendering, and SVG-image/`foreignObject` behavior depend on the installed Android System WebView. Pseudo-elements are omitted; dynamic states, media-query changes, scroll, and transitions are not guaranteed.
- There is no numeric Android System WebView minimum claimed: the repository does not pin or identify the WebView provider version. The actual installed Android System WebView must support SVG `foreignObject` when loaded as an image, Canvas 2D/`toBlob`, `TextEncoder`, and Web Crypto `getRandomValues`. A runtime probe gates the foreignObject path; the other required APIs fail closed. Android OS version alone does not identify the WebView implementation.
- No network requests are made by this PoC. It does not use a native bridge or read the parent DOM. It does not grant `allow-same-origin`.

## Protocol and manual parent integration

The separate message namespace is `aicode-design-capture-poc` (version 1). To try it in a real AiCode Android WebView page:

1. Keep the existing sandbox exactly `sandbox="allow-scripts"`. Do not add `allow-same-origin`.
2. In the **parent page**, import `createCaptureAgentSource` and `createCaptureController` from `src/capture-poc/index.mjs` (or bundle this isolated module with the surrounding page). Obtain the exact non-opaque `window.location.origin` of the page that directly owns the preview iframe. Do not pass `*` or `null`.
3. Before assigning the preview `srcdoc`, append an inline `<script>` containing `createCaptureAgentSource(window.location.origin)` to that `srcdoc`, e.g. immediately before `</body>`. Only do this for a preview document whose inline-script policy permits the existing injected preview bridge. Do not move the generated code into the parent page; it must execute inside the sandboxed preview document.
4. After setting the iframe `srcdoc`, create one controller for the direct iframe and call `await controller.request()`. Do not run a second request while it is busy. `dispose()` removes the message listener and rejects any pending request.
5. Inspect `partial` and every warning before using the returned `Uint8Array` PNG. The parent validates `event.source === frame.contentWindow`, opaque `event.origin === 'null'`, message allowlist/schema, matching request ID and nonce, PNG signature, IHDR, dimensions, and byte limits. Child replies to the exact parent origin. The parent uses `'*'` only as the required delivery target when sending a request to the exact opaque-origin iframe `contentWindow`; it still validates the response source and opaque origin.

Minimal parent-side shape after the module is bundled into the page that owns the iframe:

```js
const captureController = createCaptureController({ frame })
const agent = createCaptureAgentSource(window.location.origin)
const injection = `<script>${agent}</script>`
const instrument = html => {
  const at = html.toLowerCase().lastIndexOf('</body>')
  return at < 0 ? html + injection : html.slice(0, at) + injection + html.slice(at)
}
const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }))
frame.srcdoc = instrument(originalSrcdoc)
await loaded
const capture = await captureController.request()
if (capture.partial) console.warn(capture.warnings)
const png = capture.png
captureController.dispose()
```

This is an opt-in manual integration example, not wiring added to the plugin page.

The active preview is currently `sandbox="allow-scripts"` in `src/pages/studio.html`, uses `aicode-design-studio` v1, and the runtime emits a CSP with `img-src data:` and `connect-src 'none'` in `src/preview-runtime/index.mjs`. This PoC does not reuse those message types: the application must explicitly add this independent injection/request call path to opt in. Its CSP must allow inline script for the agent and `data:` images for the SVG rasterization path; if the actual Android WebView blocks the SVG image or foreignObject rendering, the probe fails closed.

## Budgets and failures

The implementation allows one pending capture per controller and one active rasterization per iframe; uses 12 s parent and 9 s child timeouts; caps viewport edge at 1600 px, pixels at 1,000,000, serialized SVG at 384 KiB, traversed nodes at 2,000, and PNG at 1 MiB. Capture errors are `capture:error` replies when the iframe can still post back, or parent-side timeout/validation errors otherwise. PNG `signature` and the initial `IHDR` width/height are checked on both sides; the check does not claim full PNG chunk/CRC integrity.

## Validation

From the repository root:

```sh
node --test src/capture-poc/index.test.mjs
```

The tests exercise protocol source/origin/nonce checks, the one-request rule, PNG signature/IHDR/pixel/byte gates, dimension mismatch, and timeout. They are host Node unit tests only, not a desktop-browser render test. No Android device or WebView package/version was available for this task; foreignObject appearance, plugin-host CSP interaction, frame scheduling, memory behavior, and device/ROM differences remain unverified.

## Platform references

- Android Developers, *Manage WebView objects*: the installed WebView package determines WebView features; Android version alone does not. `https://developer.android.com/develop/ui/views/layout/webapps/managing-webview`
- MDN, *`<foreignObject>`*: SVG element behavior and cross-browser availability (not an Android WebView guarantee). `https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Element/foreignObject`
- MDN, *SVG as an image*: image-context restrictions such as disabled JavaScript and unavailable external resources. `https://developer.mozilla.org/en-US/docs/Web/SVG/Guides/SVG_as_an_image`
- MDN, *`HTMLCanvasElement.toDataURL()`*: PNG output and in-memory string caveats. This PoC uses `toBlob()` instead and enforces an explicit byte cap. `https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toDataURL`
