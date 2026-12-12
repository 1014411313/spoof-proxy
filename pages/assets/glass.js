(() => {
  'use strict';

  function boot() {
    const image = document.getElementById('glassBackground');
    const canvas = document.getElementById('glassCanvas');
    if (!image || !canvas) return;

    const MAX_RECTS = 16;
    const PIXEL_BUDGET = 1600000;
    const SLOW_PIXEL_BUDGET = 400000;
    const FRAME_DELAY = 32;
    const SLOW_FRAME_DELAY = 100;
    const permanent = [];
    const activeEvents = [];
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const reducedTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)');
    const slowUpdate = window.matchMedia('(update: slow)');
    let gl = null;
    let program = null;
    let buffer = null;
    let texture = null;
    let shaders = [];
    let uniforms = null;
    let observer = null;
    let resizeObserver = null;
    let observed = [];
    let active = false;
    let gone = false;
    let lost = false;
    let failed = false;
    let destroyed = false;
    let frame = 0;
    let timer = 0;
    let signature = '';
    let maxSize = 4096;

    document.body.style.isolation = 'isolate';
    for (const element of [image, canvas]) {
      Object.assign(element.style, {
        position: 'fixed', inset: '0', width: '100%', height: '100%',
        pointerEvents: 'none', margin: '0', padding: '0', border: '0',
        maxWidth: 'none', maxHeight: 'none'
      });
    }
    Object.assign(image.style, { zIndex: '-2', objectFit: 'cover', objectPosition: '50% 50%', display: 'block' });
    Object.assign(canvas.style, { zIndex: '-1', visibility: 'hidden', display: 'block' });

    const vertexSource = `
      attribute vec2 a_position;
      void main() { gl_Position = vec4(a_position, 0.0, 1.0); }
    `;
    const fragmentSource = `
      #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
      #else
      precision mediump float;
      #endif
      uniform sampler2D u_image;
      uniform vec2 u_view;
      uniform vec2 u_pixels;
      uniform vec2 u_cover;
      uniform int u_count;
      uniform vec4 u_rects[16];
      uniform vec4 u_radii[16];
      void main() {
        vec2 point = vec2(gl_FragCoord.x / u_pixels.x, 1.0 - gl_FragCoord.y / u_pixels.y) * u_view;
        vec2 offset = vec2(0.0);
        float mask = 0.0;
        float shine = 0.0;
        for (int i = 0; i < 16; i++) {
          if (i < u_count) {
            vec4 box = u_rects[i];
            vec2 p = point - box.xy;
            vec4 radii = u_radii[i];
            float radius = p.y < 0.0 ? (p.x < 0.0 ? radii.x : radii.y) : (p.x < 0.0 ? radii.w : radii.z);
            vec2 q = abs(p) - box.zw + radius;
            float distance = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
            float coverage = 1.0 - smoothstep(-1.0, 0.0, distance);
            if (coverage > 0.0) {
              vec2 corner = max(q, 0.0);
              vec2 normal = length(corner) > 0.001 ? normalize(corner) : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
              normal *= sign(p);
              float rim = exp(-max(-distance, 0.0) / 13.0);
              vec2 bend = p / max(box.zw, vec2(1.0)) * 1.4 + normal * rim * 9.0;
              offset = mix(offset, bend, coverage);
              shine = mix(shine, rim * max(dot(normal, normalize(vec2(-0.7, -1.0))), 0.0) * 0.025, coverage);
              mask = max(mask, coverage);
            }
          }
        }
        if (mask <= 0.0) discard;
        vec2 uv = ((point + offset) / u_view - 0.5) * u_cover + 0.5;
        vec3 color = texture2D(u_image, clamp(uv, 0.0, 1.0)).rgb + shine;
        gl_FragColor = vec4(color * mask, mask);
      }
    `;

    function listen(target, type, handler, options, collection = activeEvents) {
      target.addEventListener(type, handler, options);
      collection.push(() => target.removeEventListener(type, handler, options));
    }

    function cancel() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      timer = 0;
      frame = 0;
    }

    function listenMedia(query, handler) {
      if (query.addEventListener) listen(query, 'change', handler, false, permanent);
      else {
        query.addListener(handler);
        permanent.push(() => query.removeListener(handler));
      }
    }

    function release() {
      canvas.style.visibility = 'hidden';
      if (gl && !gl.isContextLost()) {
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.useProgram(null);
        if (texture) gl.deleteTexture(texture);
        if (buffer) gl.deleteBuffer(buffer);
        if (program) gl.deleteProgram(program);
        for (const shader of shaders) gl.deleteShader(shader);
      }
      texture = null;
      buffer = null;
      program = null;
      shaders = [];
      uniforms = null;
      signature = '';
    }

    function suspend() {
      active = false;
      cancel();
      if (observer) observer.disconnect();
      if (resizeObserver) resizeObserver.disconnect();
      observer = null;
      resizeObserver = null;
      observed = [];
      for (const remove of activeEvents.splice(0)) remove();
      release();
    }

    function fallback() {
      failed = true;
      suspend();
    }

    function compile(type, source) {
      const shader = gl.createShader(type);
      if (!shader) throw new Error('shader');
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('compile');
      return shader;
    }

    function initialize() {
      gl = canvas.getContext('webgl', {
        alpha: true, antialias: false, depth: false, stencil: false,
        premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'low-power'
      });
      if (!gl || gl.isContextLost()) throw new Error('context');
      if (gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) < MAX_RECTS * 2 + 8) throw new Error('uniforms');
      maxSize = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
      const vertex = compile(gl.VERTEX_SHADER, vertexSource);
      const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
      program = gl.createProgram();
      if (!program) throw new Error('program');
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('link');
      gl.useProgram(program);
      for (const shader of shaders) {
        gl.detachShader(program, shader);
        gl.deleteShader(shader);
      }
      shaders = [];
      buffer = gl.createBuffer();
      texture = gl.createTexture();
      if (!buffer || !texture) throw new Error('resources');
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, 'a_position');
      if (position < 0) throw new Error('attribute');
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      if (gl.getError() !== gl.NO_ERROR) throw new Error('texture');
      uniforms = {};
      for (const name of ['image', 'view', 'pixels', 'cover', 'count', 'rects', 'radii']) {
        uniforms[name] = gl.getUniformLocation(program, 'u_' + name + (['rects', 'radii'].includes(name) ? '[0]' : ''));
        if (uniforms[name] === null) throw new Error('uniform');
      }
      gl.uniform1i(uniforms.image, 0);
      gl.clearColor(0, 0, 0, 0);
    }

    function radius(value, width, height) {
      const parts = value.split(/\s+/);
      const dimension = (part, size) => part.endsWith('%') ? parseFloat(part) * size / 100 : parseFloat(part);
      return Math.max(0, Math.min(dimension(parts[0], width) || 0, dimension(parts[1] || parts[0], height) || 0, width / 2, height / 2));
    }

    function measure(view) {
      const nodes = Array.from(document.querySelectorAll('[data-glass]'));
      if (resizeObserver && (nodes.length !== observed.length || nodes.some((node, i) => node !== observed[i]))) {
        resizeObserver.disconnect();
        resizeObserver.observe(document.body);
        for (const node of nodes) resizeObserver.observe(node);
        observed = nodes;
      }
      const rects = new Float32Array(MAX_RECTS * 4);
      const radii = new Float32Array(MAX_RECTS * 4);
      let count = 0;
      for (const node of nodes) {
        if (count === MAX_RECTS) break;
        if (node === image || node === canvas || node.closest('[hidden], [inert]') || !node.getClientRects().length) continue;
        const box = node.getBoundingClientRect();
        if (!box.width || !box.height || box.right <= view.left || box.bottom <= view.top || box.left >= view.right || box.top >= view.bottom) continue;
        const style = getComputedStyle(node);
        if (style.visibility !== 'visible' || Number(style.opacity) === 0) continue;
        rects.set([box.left - view.left + box.width / 2, box.top - view.top + box.height / 2, box.width / 2, box.height / 2], count * 4);
        radii.set(['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'].map(key => radius(style[key], box.width, box.height)), count * 4);
        count++;
      }
      return { rects, radii, count };
    }

    function render() {
      frame = 0;
      if (!active || !image.complete || !image.naturalWidth) return;
      try {
        const view = image.getBoundingClientRect();
        if (view.width <= 0 || view.height <= 0) return;
        const layout = measure(view);
        if (!program) initialize();
        const pixelBudget = slowUpdate.matches ? SLOW_PIXEL_BUDGET : PIXEL_BUDGET;
        const ratio = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(pixelBudget / (view.width * view.height)), maxSize / view.width, maxSize / view.height);
        const width = Math.max(1, Math.floor(view.width * ratio));
        const height = Math.max(1, Math.floor(view.height * ratio));
        const next = [width, height, view.width, view.height, layout.count, ...layout.rects, ...layout.radii].map(value => Math.round(value * 100) / 100).join(',');
        if (next === signature) return;
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        gl.viewport(0, 0, width, height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        const cover = Math.max(view.width / image.naturalWidth, view.height / image.naturalHeight);
        gl.uniform2f(uniforms.view, view.width, view.height);
        gl.uniform2f(uniforms.pixels, width, height);
        gl.uniform2f(uniforms.cover, view.width / (image.naturalWidth * cover), view.height / (image.naturalHeight * cover));
        gl.uniform1i(uniforms.count, layout.count);
        gl.uniform4fv(uniforms.rects, layout.rects);
        gl.uniform4fv(uniforms.radii, layout.radii);
        if (layout.count) gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('render');
        signature = next;
        canvas.style.visibility = layout.count ? 'visible' : 'hidden';
      } catch (_) {
        fallback();
      }
    }

    function schedule() {
      if (!active || frame || timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        if (active) frame = requestAnimationFrame(render);
      }, slowUpdate.matches ? SLOW_FRAME_DELAY : FRAME_DELAY);
    }

    function start() {
      if (active || destroyed || gone || document.hidden || motion.matches || reducedTransparency.matches || lost || failed) return;
      active = true;
      try {
        observer = new MutationObserver(records => {
          if (records.some(record => record.target !== canvas && record.target !== image)) schedule();
        });
        observer.observe(document.body, {
          subtree: true, childList: true, characterData: true, attributes: true,
          attributeFilter: ['hidden', 'class', 'style', 'open', 'data-glass', 'inert']
        });
        if ('ResizeObserver' in window) resizeObserver = new ResizeObserver(schedule);
        listen(window, 'resize', schedule, { passive: true });
        listen(document, 'scroll', schedule, { passive: true, capture: true });
        listen(document, 'toggle', schedule, true);
        listen(document, 'transitionend', schedule, true);
        listen(document, 'animationend', schedule, true);
        listen(document, 'glass:refresh', schedule);
        if (window.visualViewport) {
          listen(window.visualViewport, 'resize', schedule, { passive: true });
          listen(window.visualViewport, 'scroll', schedule, { passive: true });
        }
        schedule();
      } catch (_) {
        fallback();
      }
    }

    listen(image, 'load', () => {
      suspend();
      start();
    }, false, permanent);
    listen(image, 'error', suspend, false, permanent);
    listen(canvas, 'webglcontextlost', event => {
      event.preventDefault();
      lost = true;
      suspend();
    }, false, permanent);
    listen(canvas, 'webglcontextrestored', () => {
      lost = false;
      failed = false;
      start();
    }, false, permanent);
    listen(document, 'visibilitychange', () => {
      if (document.hidden) suspend();
      else start();
    }, false, permanent);
    listen(window, 'pagehide', event => {
      gone = true;
      suspend();
      if (!event.persisted) {
        destroyed = true;
        for (const remove of permanent.splice(0)) remove();
      }
    }, false, permanent);
    listen(window, 'pageshow', () => {
      gone = false;
      start();
    }, false, permanent);
    function mediaChange() {
      if (motion.matches || reducedTransparency.matches) {
        suspend();
        return;
      }
      if (active) {
        cancel();
        schedule();
      } else start();
    }
    listenMedia(motion, mediaChange);
    listenMedia(reducedTransparency, mediaChange);
    listenMedia(slowUpdate, mediaChange);
    if (document.fonts) document.fonts.ready.then(schedule, () => {});
    start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
})();
