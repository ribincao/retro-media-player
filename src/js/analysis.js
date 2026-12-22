// Audio graph (equalizer, bass, width) and the live music analysis that drives
// the visualizations: log-spaced levels, peaks, beats and tempo.
(() => {
  "use strict";
  const RMP = window.RMP = window.RMP || {};
  const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const N = 128, LOW = 38, HIGH = 15000;

  RMP.createAudio = element => {
    let ctx, nodes, freqDb, left, right;
    let eq = Array(10).fill(0), bassBoost = 0, width = 1, level = .8;
    const a = { // everything the visualizations read
      time: 0, progress: 0, drive: 0, live: 0, bass: 0, mid: 0, treb: 0, vol: 0, beat: 0, bpm: 0, width: 0,
      levels: new Float32Array(N), spec: new Float32Array(N * 2), wave: new Float32Array(2048)
    };
    const raw = new Float32Array(N), before = new Float32Array(N), flux = new Float32Array(512);
    let gainMax = .6, fluxAt = 0, fluxClock = 0, fluxHold = 0, sinceBeat = 9, bpmClock = 0, guess = 0;

    function start() {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        ctx = new AC();
        const source = ctx.createMediaElementSource(element), pre = ctx.createGain(), split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
        pre.channelCount = 2; pre.channelCountMode = "explicit"; // mono files fill both sides
        const bands = EQ_BANDS.map((f, i) => { const b = ctx.createBiquadFilter(); b.type = "peaking"; b.frequency.value = f; b.Q.value = i % 9 ? 1.1 : .8; return b; });
        const boost = ctx.createBiquadFilter(); boost.type = "lowshelf"; boost.frequency.value = 95;
        source.connect(pre); let tail = pre; [...bands, boost].forEach(b => { tail.connect(b); tail = b; }); tail.connect(split);
        // Mid/side width as a 2x2 matrix.
        const m = [0, 1, 2, 3].map(() => ctx.createGain());
        split.connect(m[0], 0); split.connect(m[1], 0); split.connect(m[2], 1); split.connect(m[3], 1);
        m[0].connect(merge, 0, 0); m[1].connect(merge, 0, 1); m[2].connect(merge, 0, 0); m[3].connect(merge, 0, 1);
        const mono = ctx.createAnalyser(); mono.fftSize = 4096; mono.smoothingTimeConstant = 0; mono.minDecibels = -100;
        const L = ctx.createAnalyser(), Ra = ctx.createAnalyser(); L.fftSize = Ra.fftSize = 4096;
        const s2 = ctx.createChannelSplitter(2); merge.connect(mono); merge.connect(s2); s2.connect(L, 0); s2.connect(Ra, 1);
        // WebKit ignores the element's volume once it feeds Web Audio, so this gain
        // does the work. It sits after the analysers: quiet listening, lively visuals.
        const out = ctx.createGain(); out.gain.value = level; merge.connect(out); out.connect(ctx.destination);
        element.volume = 1; element.muted = false;
        nodes = { pre, bands, boost, m, mono, L, R: Ra, out };
        freqDb = new Float32Array(mono.frequencyBinCount); left = new Float32Array(4096); right = new Float32Array(4096);
        apply();
      }
      if (ctx.state !== "running") ctx.resume().catch(() => {});
    }
    function apply() {
      if (!nodes) return; const t = ctx.currentTime, set = (p, v) => p.setTargetAtTime(v, t, .02);
      nodes.bands.forEach((b, i) => set(b.gain, eq[i])); set(nodes.boost.gain, bassBoost);
      const near = (1 + width) / 2, far = (1 - width) / 2; nodes.m.forEach((g, i) => set(g.gain, i === 0 || i === 3 ? near : far));
      // Make headroom for the loudest boost, so turning things up never clips.
      set(nodes.pre.gain, Math.pow(10, -Math.max(0, ...eq, bassBoost + Math.max(0, eq[0], eq[1])) / 20) / Math.max(1, .5 + width / 2));
    }
    // Combined response of the equalizer, in dB, for drawing its curve.
    function response(freqs) {
      const sum = new Float32Array(freqs.length); if (!nodes) return null;
      const mag = new Float32Array(freqs.length), ph = new Float32Array(freqs.length);
      [...nodes.bands, nodes.boost].forEach(b => { b.getFrequencyResponse(freqs, mag, ph); mag.forEach((v, i) => sum[i] += 20 * Math.log10(v)); });
      return sum;
    }

    function listen() {
      const { mono, L, R } = nodes; mono.getFloatFrequencyData(freqDb); L.getFloatTimeDomainData(left); R.getFloatTimeDomainData(right);
      const hz = ctx.sampleRate / 4096; let top = 0;
      for (let i = 0; i < N; i++) {
        const f0 = LOW * Math.pow(HIGH / LOW, i / N) / hz, f1 = LOW * Math.pow(HIGH / LOW, (i + 1) / N) / hz; let db;
        if (f1 - f0 < 1.5) { const j = Math.floor(f0), m = f0 - j; db = freqDb[j] * (1 - m) + freqDb[j + 1] * m; }
        else { db = -200; for (let j = Math.floor(f0); j < f1; j++) db = Math.max(db, freqDb[j]); }
        // Music falls about 4 dB per octave; tilt it level so highs show up too.
        raw[i] = Math.max(0, Math.min(1.2, ((Number.isFinite(db) ? db : -200) + 82 + i / N * 24) / 74)); top = Math.max(top, raw[i]);
      }
      gainMax = Math.max(.32, top, gainMax * .9985);
      for (let i = 0; i < N; i++) raw[i] = Math.pow(raw[i] / gainMax, 2.5);
      // Lock the scope to a rising zero crossing so the trace stands still.
      let s = 0; for (let i = 1; i < 2000; i++) if (left[i - 1] < 0 && left[i] >= 0 && left[i + 24] > .01) { s = i; break; }
      let diff = 0; for (let i = 0; i < 1024; i++) { const j = s + i + 1, l = (left[j - 1] + left[j] * 2 + left[j + 1]) / 4, r = (right[j - 1] + right[j] * 2 + right[j + 1]) / 4; a.wave[i * 2] = l; a.wave[i * 2 + 1] = r; diff = Math.max(diff, Math.abs(l - r)); }
      a.width += (diff - a.width) * .05;
    }
    function idle(t) {
      for (let i = 0; i < N; i++) raw[i] = .20 + .12 * Math.sin(t * .9 + i * .11) + .08 * Math.sin(t * 1.7 - i * .23);
      for (let i = 0; i < 1024; i++) { const w = Math.sin(i / 1023 * Math.PI); a.wave[i * 2] = a.wave[i * 2 + 1] = Math.sin(i * .034 + t * 2.2) * Math.sin(i * .005 + t * .4) * .3 * w; }
      a.width *= .95;
    }
    function tempo() { // autocorrelate the last 8.5 s of onsets
      let best = 0, bpm = 0, mean = flux.reduce((x, y) => x + y) / 512;
      for (let lag = 20; lag <= 60; lag += .25) {
        let c = 0; for (const mul of [1, 2, 4]) { const l = lag * mul, j = Math.floor(l), f = l - j;
          let part = 0; for (let i = 0; i < 511 - j - 1; i++) { const x = flux[(fluxAt + i) & 511] - mean, y0 = flux[(fluxAt + i + j) & 511], y1 = flux[(fluxAt + i + j + 1) & 511]; part += x * (y0 + (y1 - y0) * f - mean); }
          c += part / (511 - j); }
        c *= Math.exp(-Math.pow(Math.log2(3600 / lag / 122), 2) * .5); if (c > best) { best = c; bpm = 3600 / lag; }
      }
      if (a.bpm && Math.abs(a.bpm - bpm) < 4) a.bpm = a.bpm * .8 + bpm * .2;
      else if (bpm && Math.abs(guess - bpm) < 4) a.bpm = bpm; // two readings in a row agree
      guess = bpm;
    }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    function update(dt) {
      const playing = nodes && !element.paused && !element.ended; a.time += dt;
      a.live += ((playing ? 1 : .35) - a.live) * Math.min(1, dt * 2);
      a.progress = Number.isFinite(element.duration) && element.duration > 0 ? element.currentTime / element.duration : 0;
      if (playing) listen(); else idle(a.time);
      const rise = 1 - Math.exp(-dt * 34), fall = 1 - Math.exp(-dt * 7.5); let on = 0, sum = [0, 0, 0];
      for (let i = 0; i < N; i++) {
        const v = raw[i]; if (i < 44) on += Math.max(0, v - before[i]); before[i] = v;
        const l = a.levels[i] += (v - a.levels[i]) * (v > a.levels[i] ? rise : fall); sum[i < 26 ? 0 : i < 80 ? 1 : 2] += l;
        const p = a.spec[i * 2 + 1]; a.spec[i * 2] = l; a.spec[i * 2 + 1] = l > p ? l : Math.max(l, p - dt * .34);
      }
      a.bass = sum[0] / 26; a.mid = sum[1] / 54; a.treb = sum[2] / 48; a.vol = (a.bass + a.mid + a.treb) / 3;
      a.drive += dt * (.45 + a.vol * 1.9);
      a.beat *= Math.exp(-dt * 6.5); sinceBeat += dt;
      if (playing) {
        fluxHold = Math.max(fluxHold, on); fluxClock += dt * 60;
        while (fluxClock >= 1) { flux[fluxAt] = fluxHold; fluxAt = (fluxAt + 1) & 511; fluxHold *= .3; fluxClock--; }
        let mean = 0; for (let i = 1; i <= 72; i++) mean += flux[(fluxAt - i) & 511]; mean /= 72;
        if (on > mean * 1.9 + .55 && sinceBeat > .24) { a.beat = still.matches ? .15 : 1; sinceBeat = 0; }
        if ((bpmClock += dt) > .75) { bpmClock = 0; tempo(); }
      }
      return a;
    }
    return {
      start, update, response, data: a, EQ_BANDS, get context() { return ctx; },
      reset() { flux.fill(0); a.bpm = 0; gainMax = .6; },
      setLevel(v) { level = v; if (nodes) nodes.out.gain.setTargetAtTime(v, ctx.currentTime, .012); return !!nodes; },
      setTone(next) { ({ eq = eq, bassBoost = bassBoost, width = width } = next); apply(); }
    };
  };
})();
