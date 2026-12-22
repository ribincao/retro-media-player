// WebGL2 visualization engine: HDR scenes, cross-dissolves, bloom, tone mapping,
// and a render scale that adapts to the GPU. Falls back to 2D bars without WebGL2.
(() => {
  "use strict";
  const RMP = window.RMP, S = RMP.shaders;

  const NAMES = ["Reverie : Green Hill", "Ambience : Lightning", "Alchemy : Ink", "Plenoptic : Ferrofluid",
    "Battery : Kaleidosphere", "Cover : Stardust", "Bars and Waves : Bars", "Bars and Waves : Scope"];

  function classic2d(canvas) {
    const ctx = canvas.getContext("2d");
    return {
      names: ["Bars and Waves : Bars"], preset: 0, scale: 1, setPreset() {}, setCover() {}, pointer() {},
      resize(w, h, dpr) { canvas.width = w * dpr; canvas.height = h * dpr; },
      frame(now, a) {
        const W = canvas.width, H = canvas.height, n = 40, w = W * .88 / n;
        ctx.fillStyle = "#000805"; ctx.fillRect(0, 0, W, H);
        for (let i = 0; i < n; i++) {
          const k = Math.floor(i / n * 120) * 2, h = a.spec[k] * H * .75, x = W * .06 + i * w;
          ctx.fillStyle = `hsl(${130 - a.spec[k] * 120} 85% 48%)`; ctx.fillRect(x, H * .88 - h, w * .8, h);
          ctx.fillStyle = "#daffb6"; ctx.fillRect(x, H * .87 - a.spec[k + 1] * H * .75, w * .8, 2);
        }
      }
    };
  }

  RMP.createViz = canvas => {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl || !gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) {
      // A canvas that already gave out a WebGL context can't give a 2D one.
      if (gl) { const c = canvas.cloneNode(); canvas.replaceWith(c); canvas = c; }
      return classic2d(canvas);
    }
    let lost = false;
    canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); lost = true; });
    canvas.addEventListener("webglcontextrestored", () => location.reload());
    gl.bindVertexArray(gl.createVertexArray());

    // ── GL helpers ──
    // Compiling is split in two: begin() hands the source to the driver, which can
    // work in the background, and program() waits for the result on first use.
    gl.getExtension("KHR_parallel_shader_compile");
    const programs = new Map();
    function begin(fs, vs = S.QUAD) {
      const key = vs + fs; if (programs.has(key)) return programs.get(key);
      const p = gl.createProgram(), shaders = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); return s;
      });
      gl.linkProgram(p); const out = { p, shaders, u: null }; programs.set(key, out); return out;
    }
    function program(fs, vs) {
      const out = begin(fs, vs), p = out.p; if (out.u) return out;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost())
        throw new Error("Shader failed: " + out.shaders.map(s => gl.getShaderInfoLog(s)).join("\n") + gl.getProgramInfoLog(p));
      out.u = {};
      for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
        const info = gl.getActiveUniform(p, i);
        out.u[info.name.replace("[0]", "")] = { loc: gl.getUniformLocation(p, info.name), type: info.type };
      }
      return out;
    }
    const SET = { [gl.FLOAT]: "1f", [gl.FLOAT_VEC2]: "2fv", [gl.FLOAT_VEC3]: "3fv", [gl.FLOAT_VEC4]: "4fv", [gl.INT]: "1i" };
    let common = {}, target = { w: 1, h: 1 };
    function use(prog, values) {
      gl.useProgram(prog.p); let unit = 0;
      for (const [name, { loc, type }] of Object.entries(prog.u)) {
        const v = name === "R" ? [target.w, target.h] : values && name in values ? values[name] : common[name];
        if (v === undefined) continue;
        if (type === gl.SAMPLER_2D) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, v.tex || v); gl.uniform1i(loc, unit++); }
        else gl["uniform" + SET[type]](loc, v);
      }
    }
    function into(t) { target = t; gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo || null); gl.viewport(0, 0, t.w, t.h); }
    function pass(fs, to, values) { into(to); use(program(fs), values); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    function texture(w, h, internal, format, type, data = null, wrapT = gl.CLAMP_TO_EDGE) {
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
      for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
      return tex;
    }
    function buffer(w, h, depth = false) {
      w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
      const tex = texture(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT), fbo = gl.createFramebuffer(); let rb = null;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (depth) {
        rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      }
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      return { tex, fbo, w, h, rb };
    }
    const free = b => { if (b) { gl.deleteTexture(b.tex); gl.deleteFramebuffer(b.fbo); if (b.rb) gl.deleteRenderbuffer(b.rb); } };
    // A pair of buffers that swaps on every write. Resizing keeps the old picture.
    function pingpong() {
      let a, b;
      return {
        size(w, h) {
          w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
          if (a && a.w === w && a.h === h) return;
          const na = buffer(w, h), nb = buffer(w, h);
          if (a) pass(S.fade, na, { prev: a, keep: [1, 1, 1] });
          free(a); free(b); a = na; b = nb;
        },
        get now() { return a; }, get next() { return b; }, swap() { [a, b] = [b, a]; },
        drop() { free(a); free(b); a = b = null; }
      };
    }

    // ── Music textures ──
    const specTex = texture(128, 1, gl.RG16F, gl.RG, gl.FLOAT), waveTex = texture(1024, 1, gl.RG16F, gl.RG, gl.FLOAT);
    const histTex = texture(128, 256, gl.R16F, gl.RED, gl.FLOAT, new Float32Array(128 * 256), gl.REPEAT);
    let coverTex = null, coverAt = -9;

    // ── Scenes ──
    const flash = pingpong(), field = pingpong(), glass = pingpong(), vel = pingpong(), prs = pingpong(), dye = pingpong(), scratch = pingpong();
    let mouse = { x: .5, y: .5, dx: 0, dy: 0, moved: 0 };
    const scenes = [
      { bloom: .55, expo: 1, lens: .004, cost: 1.15, draw: (to, a) => pass(S.hill, to, { calm: a.live }) },
      { bloom: .62, expo: .92, lens: .02, draw(to) {
        flash.size(to.w, to.h); pass(S.lightning, flash.next, { prev: flash.now }); flash.swap();
        pass(S.fade, to, { prev: flash.now, keep: [1, 1, 1] });
      }, drop: () => flash.drop() },
      { bloom: .55, expo: 1.05, lens: .02, draw: drawInk, drop: () => [vel, prs, dye, scratch].forEach(p => p.drop()) },
      { bloom: .7, expo: 1.1, lens: .03, cost: 1.5, draw: to => pass(S.ferro, to) },
      { bloom: .6, expo: .92, lens: .05, draw(to) {
        field.size(to.w, to.h); pass(S.warp, field.next, { prev: field.now }); field.swap(); pass(S.mirror, to, { field: field.now });
      }, drop: () => field.drop() },
      { bloom: .5, expo: 1.1, lens: .02, draw: drawDust },
      { bloom: .75, expo: 1.05, lens: 0, draw: to => pass(S.bars, to) },
      { bloom: 1.0, expo: 1.1, lens: .015, draw: drawScope, drop: () => glass.drop() }
    ];

    function drawScope(to, a) {
      glass.size(to.w, to.h);
      const k = Math.exp(-DT * 24), pr = Math.max(1, to.h / 620);
      pass(S.fade, glass.next, { prev: glass.now, keep: [k * .8, k, k * .93] }); glass.swap(); into(glass.now);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      const beam = program(S.beamFS, S.beamVS), mono = a.width < .02;
      const line = (chan, off, amp, ink) => { use(beam, { chan, off, amp, ink, pr }); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 511); };
      if (mono) line(0, 0, .85, [.35, 1.9, .75]);
      else { line(0, .42, .5, [.35, 1.9, .75]); line(1, -.42, .5, [.30, 1.25, 1.75]); }
      gl.disable(gl.BLEND); pass(S.tube, to, { field: glass.now });
    }

    function drawDust(to) {
      if (!coverTex) return pass(S.fade, to, { prev: to === mixA ? mixB : mixA, keep: [0, 0, 0] });
      pass(S.dustBG, to, { cover: coverTex });
      gl.enable(gl.DEPTH_TEST); gl.clear(gl.DEPTH_BUFFER_BIT);
      const side = to.h > 700 ? 420 : 300, gather = Math.min(1, (common.T - coverAt) / 2.6), dust = program(S.dustFS, S.dustVS);
      for (const flip of [1, 0]) { use(dust, { cover: coverTex, gather, flip, side, pr: 1 }); gl.drawArrays(gl.POINTS, 0, side * side); }
      gl.disable(gl.DEPTH_TEST);
    }

    let lastBurst = 0;
    function drawInk(to, a) {
      const asp = to.w / to.h, gh = 216, gw = Math.round(gh * asp), dh = Math.min(to.h, 900), grid = [gw, gh];
      vel.size(gw, gh); prs.size(gw, gh); scratch.size(gw, gh); dye.size(dh * asp, dh);
      const at = [], push = [], ink = [], t = common.drive;
      const add = (x, y, size, burst, dx, dy, c) => { at.push(x, y, size, burst); push.push(dx, dy, 0, 0); ink.push(...c, 0); };
      const hue = h => [0, .34, .67].map(p => .02 + Math.pow(.5 + .5 * Math.cos(6.283 * (h + p)), 2.4));
      for (let i = 0; i < 5; i++) {
        const e = a.spec[2 * Math.round(4 + i * 24)], ang = t * (.33 + i * .05) * (i % 2 ? -1 : 1) + i * 1.257, r = .20 + .13 * Math.sin(t * .27 + i * 2);
        const x = .5 + Math.cos(ang) * r, y = .5 + Math.sin(ang * 1.3) * r * 1.15, dir = ang + (i % 2 ? -1.4 : 1.4), f = e * e * 60 * DT * .13, c = hue(common.T * .018 + (i % 3) * .11);
        add(x, y, .0009 + e * .0016, 0, Math.cos(dir) * f, Math.sin(dir) * f, c.map(v => v * e * e * DT * 7.5));
      }
      if (a.beat > .92 && common.T - lastBurst > .2) {
        lastBurst = common.T; const n = Math.random() * 6.28, c = hue(common.T * .018 + .5);
        add(.5 + Math.cos(n) * .16, .5 + Math.sin(n) * .16, .004, .55, 0, 0, c.map(v => v * .45));
      }
      if (mouse.moved > 0) { mouse.moved--; const c = hue(common.T * .05); add(mouse.x, mouse.y, .0016, 0, mouse.dx * 22, mouse.dy * 22, c.map(v => v * .22)); mouse.dx *= .5; mouse.dy *= .5; }
      const count = at.length / 4, fill = arr => { const f = new Float32Array(40); f.set(arr.slice(0, 40)); return f; };
      const step = (fs, buf, values) => { pass(fs, buf.next, values); buf.swap(); };
      step(S.inkSplat, vel, { src: vel.now, count, dye: 0, at: fill(at), push: fill(push) });
      pass(S.inkCurl, scratch.now, { vel: vel.now });
      step(S.inkSwirl, vel, { vel: vel.now, curl: scratch.now, amount: 3.2 });
      pass(S.inkDiv, scratch.next, { vel: vel.now });
      step(S.fade, prs, { prev: prs.now, keep: [.8, .8, .8] });
      for (let i = 0; i < 22; i++) step(S.inkPress, prs, { prs: prs.now, div: scratch.next });
      step(S.inkProject, vel, { vel: vel.now, prs: prs.now });
      step(S.inkAdvect, vel, { vel: vel.now, src: vel.now, keep: Math.exp(-DT * .35), grid });
      step(S.inkSplat, dye, { src: dye.now, count, dye: 1, at: fill(at), push: fill(ink) });
      step(S.inkAdvect, dye, { vel: vel.now, src: dye.now, keep: Math.exp(-DT * .62), grid });
      pass(S.inkShow, to, { dye: dye.now });
    }

    // ── Frame ──
    let mixA, mixB, mixOut, mips = [], cssW = 1, cssH = 1, dpr = 1, scale = .85, ceiling = 1, slow = 0, quick = 0;
    let preset = 0, from = -1, k = 1, DT = 1 / 60, histRow = 0, histClock = 0, seenRows = 0;
    function allocate() {
      const d = Math.min(dpr, 2) * scale / Math.sqrt(scenes[preset].cost || 1), w = Math.max(2, Math.round(cssW * d)), h = Math.max(2, Math.round(cssH * d));
      const cw = Math.max(1, Math.round(cssW * dpr)), ch = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
      if (mixA && mixA.w === w && mixA.h === h) return;
      [mixA, mixB, mixOut, ...mips].forEach(free);
      mixA = buffer(w, h, true); mixB = buffer(w, h, true); mixOut = buffer(w, h); mips = [];
      for (let i = 1, mw = w / 2, mh = h / 2; i <= 6 && Math.min(mw, mh) > 4; i++, mw /= 2, mh /= 2) mips.push(buffer(mw, mh));
    }
    // Frame pacing: drop resolution when the GPU can't keep up, creep back when it can.
    function pace(ms) {
      if (ms > 200) return;
      slow = ms > 21 ? slow + 1 : Math.max(0, slow - .5); quick = ms < 18 ? quick + 1 : 0;
      if (slow > 14 && scale > .35) { ceiling = scale * .97; scale = Math.max(.35, scale * .84); slow = quick = 0; }
      else if (quick > 240 && scale < ceiling) { scale = Math.min(ceiling, scale * 1.1); quick = 0; }
    }
    const api = {
      names: NAMES, gpu: true,
      get preset() { return preset; }, get scale() { return mixA ? mixA.w / canvas.width : scale; }, get size() { return mixA ? [mixA.w, mixA.h] : [0, 0]; },
      setPreset(i, instant = false) {
        if (i === preset) return;
        if (from >= 0 && from !== i) scenes[from].drop?.();
        from = instant ? -1 : preset; if (instant) scenes[preset].drop?.();
        k = instant ? 1 : 0; preset = i; slow = quick = 0;
        if (i === 5) coverAt = common.T || 0;
      },
      setCover(source) {
        if (coverTex) gl.deleteTexture(coverTex);
        coverTex = texture(1, 1, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source); gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); coverAt = common.T || 0;
      },
      pointer(x, y, dx, dy) { mouse = { x, y, dx: mouse.dx + dx, dy: mouse.dy + dy, moved: 3 }; },
      resize(w, h, ratio) { cssW = w; cssH = h; dpr = ratio; },
      warm() { // get every scene ready early, so switching never stutters
        if (lost) return;
        for (const [name, src] of Object.entries(S)) if (!/^(QUAD|dustVS|dustFS|beamVS|beamFS)$/.test(name)) begin(src);
        begin(S.dustFS, S.dustVS); begin(S.beamFS, S.beamVS);
      },
      frame(ms, a, measure = true) {
        if (lost) return;
        if (measure) pace(ms);
        DT = Math.min(ms / 1000, 1 / 24); allocate();
        gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, specTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 1, gl.RG, gl.FLOAT, a.spec);
        gl.bindTexture(gl.TEXTURE_2D, waveTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 1, gl.RG, gl.FLOAT, a.wave);
        histClock += DT * 30; gl.bindTexture(gl.TEXTURE_2D, histTex);
        while (histClock >= 1) { histClock--; histRow = (histRow + 1) % 256; gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, histRow, 128, 1, gl.RED, gl.FLOAT, a.levels); seenRows++; }
        common = { T: a.time, DT, P: a.progress, bass: a.bass, mid: a.mid, treb: a.treb, vol: a.vol, beat: a.beat, drive: a.drive,
          head: (histRow - 1 + histClock + .5) / 256, spec: specTex, hist: histTex, wave: waveTex };
        const now = scenes[preset]; let scene = mixA, bloom = now.bloom, expo = now.expo, lens = now.lens;
        now.draw(mixA, a);
        if (from >= 0) {
          k += DT / 1.4; const old = scenes[from]; old.draw(mixB, a);
          const m = Math.min(1, k), l = (x, y) => x + (y - x) * m; bloom = l(old.bloom, bloom); expo = l(old.expo, expo); lens = l(old.lens, lens);
          pass(S.blend, mixOut, { a: mixB, b: mixA, k: m }); scene = mixOut;
          if (k >= 1) { old.drop?.(); from = -1; }
        }
        let src = scene;
        mips.forEach((m, i) => { pass(S.down, m, { src, first: i ? 0 : 1 }); src = m; });
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
        for (let i = mips.length - 1; i > 0; i--) pass(S.up, mips[i - 1], { src: mips[i] });
        gl.disable(gl.BLEND);
        pass(S.final, { w: canvas.width, h: canvas.height }, { scene, glow: mips[0], bloom: bloom / 3.2, expo, lens });
      }
    };
    return api;
  };
})();
