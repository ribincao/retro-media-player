// "Green Hill, 2004": the sample music. There is no audio file. The piece is
// written below as notes, and a small synthesizer (oscillators, filters, FM piano,
// drums, echo, reverb, compressor) plays it into a WAV when you ask for it.
(() => {
  "use strict";
  const RMP = globalThis.RMP = globalThis.RMP || {};

  // Self-contained on purpose: this function is sent to a worker as source text.
  function perform() {
    const SR = 44100, BPM = 130, BEAT = 60 / BPM, S16 = BEAT / 4, BAR = BEAT * 4, BARS = 60, LEN = Math.ceil((BARS * BAR + 4.5) * SR);
    // One chord per bar: Bb  C  Dm  Am | Bb  C  F  A7
    const CHORDS = [[58, 62, 65, 69], [60, 64, 67, 74], [57, 62, 65, 69], [57, 60, 64, 67], [58, 62, 65, 69], [60, 64, 67, 70], [57, 60, 65, 69], [57, 61, 64, 67]];
    const ROOTS = [34, 36, 38, 33, 34, 36, 29, 33];
    // [sixteenth, note, length in sixteenths]
    const LEAD = [
      [[0, 74, 3], [3, 77, 3], [6, 81, 4], [10, 79, 2], [12, 77, 4]], [[0, 76, 3], [3, 79, 3], [6, 84, 4], [10, 82, 2], [12, 79, 4]],
      [[0, 81, 3], [3, 77, 3], [6, 74, 4], [10, 76, 2], [12, 77, 4]], [[0, 76, 6], [6, 72, 2], [8, 74, 4], [12, 76, 4]],
      [[0, 74, 3], [3, 77, 3], [6, 82, 4], [10, 81, 2], [12, 79, 4]], [[0, 79, 3], [3, 76, 3], [6, 84, 4], [10, 86, 2], [12, 84, 4]],
      [[0, 81, 3], [3, 84, 3], [6, 89, 4], [10, 88, 2], [12, 84, 4]], [[0, 85, 6], [6, 81, 2], [8, 79, 4], [12, 76, 4]]];
    const ARP = [0, 2, 1, 3, 2, 4, 3, 1, 0, 2, 4, 3, 5, 3, 2, 1];

    const bus = () => [new Float32Array(LEN), new Float32Array(LEN)], hz = m => 440 * Math.pow(2, (m - 69) / 12), at = n => .05 + n * BAR;
    const pad = bus(), arp = bus(), lead = bus(), bass = bus(), keys = bus(), drums = bus(), air = bus();
    let seed = 2004; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, TAU = Math.PI * 2;
    // Straight-line interpolation in pitch or loudness between [bar, value] points.
    const curve = pts => n => { let i = 1; while (i < pts.length - 1 && pts[i][0] < n) i++; const [a, x] = pts[i - 1], [b, y] = pts[i], k = Math.min(1, Math.max(0, (n - a) / (b - a))); return x * Math.pow(y / x, k); };

    // A sawtooth voice with a band-limited edge and two one-pole filters that close as it rings.
    function saw(out, t, len, f, vol, pan, attack, release, cut0 = 0, cut1 = 0, decay = 1) {
      const s = Math.floor(t * SR), n = Math.min(LEN - s, Math.floor((len + release) * SR)), hold = len * SR, inc = f / SR, gl = Math.cos((pan + 1) * Math.PI / 4) * vol, gr = Math.sin((pan + 1) * Math.PI / 4) * vol, L = out[0], R = out[1];
      let ph = rnd(), a = 0, b = 0, k = 1, rel = 1, drop = Math.exp(-1 / (decay * SR)), e = 1; const relK = Math.exp(-5 / (release * SR)), att = attack * SR;
      for (let i = 0; i < n; i++) {
        ph += inc; if (ph >= 1) ph -= 1; let v = 2 * ph - 1;
        if (ph < inc) { const x = ph / inc; v -= x + x - x * x - 1; } else if (ph > 1 - inc) { const x = (ph - 1) / inc; v -= x * x + x + x + 1; }
        if (cut0) { if (!(i & 15)) k = 1 - Math.exp(-TAU * (cut1 + (cut0 - cut1) * e) / SR); e *= drop; a += (v - a) * k; b += (a - b) * k; v = b; }
        const env = i < att ? i / att : i < hold ? 1 : (rel *= relK); v *= env; L[s + i] += v * gl; R[s + i] += v * gr;
      }
    }
    const table = Float32Array.from({ length: 8193 }, (_, i) => Math.sin(i / 8192 * TAU)), sine = x => { const j = Math.floor(x), k = j & 8191; return table[k] + (table[k + 1] - table[k]) * (x - j); };
    // Electric-grand tone: FM whose brightness fades faster than its volume.
    function piano(m, t, vel) {
      const f = hz(m), s = Math.floor((t + rnd() * .006) * SR), life = 3 - (m - 48) * .03, n = Math.min(LEN - s, Math.floor(life * SR)), pan = (m - 72) / 48, gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
      const w = 8192 * f / SR; let fast = 1, slow = 1, tick = 1; const kf = Math.exp(-1 / (.16 * SR)), ks = Math.exp(-1 / (life * .27 * SR)), kt = Math.exp(-1 / (.018 * SR));
      for (let i = 0; i < n; i++) {
        const mod = sine(w * 1.0009 * i) * (.25 + 1.9 * vel * fast) * slow, turn = mod * 1303.8, v = (sine(w * i + turn) + .30 * sine(w * 2.002 * i + turn * .6) * slow + .22 * sine(w * 7.03 * i) * tick) * (.38 * fast + .62 * slow) * vel * .20 * Math.min(1, i / 90) * Math.min(1, (n - i) / 900);
        fast *= kf; slow *= ks; tick *= kt; keys[0][s + i] += v * gl; keys[1][s + i] += v * gr;
      }
    }
    // Filtered noise: hats, claps, crashes, risers.
    function hiss(out, t, attack, tail, vol, type, f0, f1, q = .7, pan = 0) {
      const s = Math.floor(t * SR), n = Math.min(LEN - s, Math.floor((attack + tail * 5) * SR)), k = 1 / q; let a = 0, b = 0, g = 0;
      for (let i = 0; i < n; i++) {
        if (!(i & 31)) g = Math.tan(Math.PI * Math.min(.45, f0 * Math.pow(f1 / f0, Math.min(1, i / SR / (attack + tail))) / SR));
        const x = rnd() * 2 - 1, d = 1 / (1 + g * (g + k)), v3 = x - b, v1 = d * (a + g * v3), v2 = b + g * v1; a = 2 * v1 - a; b = 2 * v2 - b;
        const y = (type === "high" ? x - k * v1 - v2 : v1 * k) * vol * (i < attack * SR ? Math.pow(i / attack / SR, 2) : Math.exp(-(i / SR - attack) / tail)); out[0][s + i] += y * (1 - pan); out[1][s + i] += y * (1 + pan);
      }
    }
    function kick(t) { const s = Math.floor(t * SR); let ph = 0; for (let i = 0; i < SR * .42; i++) { const x = i / SR; ph += TAU * (46 + 150 * Math.exp(-x * 42) + 420 * Math.exp(-x * 260)) / SR; const v = Math.tanh(Math.sin(ph) * 1.7) * Math.exp(-x * 7.5) * Math.min(1, (.42 - x) * 40) * .62; drums[0][s + i] += v; drums[1][s + i] += v; } }

    // Form: piano alone, arp joins, beat, first theme, quiet middle, big theme, goodbye.
    const beatOn = n => n >= 12 && n < 28 || n >= 36 && n < 54, big = n => n >= 36 && n < 52;
    for (let n = 0; n < BARS - 1; n++) {
      const t = at(n), k = n % 8, chord = CHORDS[k], on = beatOn(n);
      if (n >= 2) chord.forEach(m => [-11, -3, 9].forEach(c => saw(pad, t, BAR * .97, hz(m + c / 100), big(n) ? .050 : .042, c / 13, .14, .5)));
      if (!on || n < 20) for (let i = 0; i < 16; i += 2) piano(chord[[0, 2, 1, 3, 2, 3, 1, 2][i / 2]] - (i ? 0 : 12), t + i * S16, (i % 8 ? .40 : .60) * (n >= 54 ? .8 : 1));
      if (n >= 4 && n < 12 || n >= 28 && n < 36 || n >= 52 && n < 58) for (const [p, m, l] of LEAD[k]) piano(m, t + p * S16, .78 + (l > 3 ? .14 : 0));
      if (n >= 6 && n < 30 || n >= 32 && n < 54) for (let i = 0; i < 16; i++) { const j = ARP[i], m = chord[j % 4] + 12 * Math.floor(j / 4) + 12, open = 700 + 3600 * Math.pow(n < 30 ? (n - 6) / 24 : Math.min(1, (n - 32) / 4), 1.3) * (n >= 52 ? .5 : 1); for (const c of [-7, 7]) saw(arp, t + i * S16, .03, hz(m + c / 100), i % 4 ? .13 : .18, (i % 2 ? .5 : -.5) + c / 40, .002, .22, open * 2, open * .16, .055); }
      if (n >= 20 && n < 28 || big(n)) for (const [p, m, l] of LEAD[k]) { for (const c of [-21, -12, -5, 0, 6, 13, 20]) saw(lead, t + p * S16, l * S16 * .86, hz(m + c / 100), big(n) ? .068 : .052, c / 26, .006, .17); for (const c of [-6, 6]) saw(lead, t + p * S16, l * S16 * .86, hz(m - 12 + c / 100), .055, c / 12, .006, .15); if (big(n) && l > 3) piano(m, t + p * S16, .55); }
      if (on) for (let b = 0; b < 4; b++) {
        const x = t + b * BEAT; kick(x); hiss(drums, x, .001, .004, .22, "high", 3000, 3000);
        for (const [q, v] of [[.25, .5], [.5, 1], [.75, .7]]) { saw(bass, x + q * BEAT, S16 * .72, hz(ROOTS[k]), .40 * v, 0, .003, .05, big(n) ? 2400 : 1500, 210, .06); saw(bass, x + q * BEAT, S16 * .78, hz(ROOTS[k]), .60 * v, 0, .004, .05, 150, 120, 1); }
        if (b % 2 && n >= 16) { for (const d of [0, .010, .021]) hiss(drums, x + d, .001, d > .02 ? .055 : .008, .34, "band", 1500, 1300, 1.1); hiss(air, x + .02, .002, .09, .16, "high", 2600, 2600); }
        hiss(drums, x + BEAT / 2, .001, .042, .17, "high", 8600, 8600, .9); if (n >= 20) for (const q of [0, .25, .75]) hiss(drums, x + q * BEAT, .001, .012, .085, "high", 10000, 10000, .9, q ? .35 : -.35);
      }
      if (n === 27 || n === 35 || n === 51) for (let i = 8; i < 16; i++) hiss(drums, t + i * S16, .001, .035, .12 + i * .018, "band", 1300 + i * 60, 1200, 1);
    }
    for (const n of [12, 20, 36, 44, 52]) { hiss(drums, at(n), .001, .55, .10, "high", 5200, 7000, .7, -.2); hiss(air, at(n), .001, .6, .12, "high", 4200, 6000); }
    for (const [n, l] of [[12, 2], [20, 1], [36, 4]]) hiss(air, at(n - l), l * BAR - .02, .02, .34, "band", 350, 9000, 1.3);
    [38, 50, 57, 62, 65, 69, 74].forEach((m, i) => piano(m, at(BARS - 1) + i * .035, .7));

    // ── Mix ──
    function lowpass(b, cutoff, q) { for (const d of b) { let a = 0, c = 0, g = 0; const k = 1 / q; for (let i = 0; i < LEN; i++) { if (!(i & 63)) g = Math.tan(Math.PI * Math.min(18000, cutoff((i / SR - .05) / BAR)) / SR); const z = 1 / (1 + g * (g + k)), v3 = d[i] - c, v1 = z * (a + g * v3), v2 = c + g * v1; a = 2 * v1 - a; c = 2 * v2 - c; d[i] = v2; } } }
    lowpass(pad, curve([[0, 420], [8, 1000], [12, 1500], [20, 2400], [27.9, 3000], [28.2, 800], [32, 900], [36, 4200], [52, 4600], [60, 320]]), .8);
    lowpass(lead, curve([[0, 3000], [20, 2600], [28, 4200], [36, 5200], [44, 8200], [52, 8200], [53, 3000]]), .75);
    const L = new Float32Array(LEN), R = new Float32Array(LEN), out = [L, R], echo = bus(), room = bus();
    for (let i = 0; i < LEN; i++) {
      const n = (i / SR - .05) / BAR, since = beatOn(Math.floor(n)) ? n * 4 % 1 : 1, pump = since < .02 ? 1 - since * 35 : Math.min(1, .30 + .70 * Math.pow(since / .62, 1.4));
      for (let c = 0; c < 2; c++) {
        const p = pad[c][i] * pump, a = arp[c][i] * (.35 + .65 * pump), l = lead[c][i] * (.45 + .55 * pump), k = keys[c][i];
        out[c][i] = p * 1.05 + a * .8 + l * .95 + bass[c][i] * pump * .66 + k * 1.15 + drums[c][i] * .92;
        echo[c][i] = a * .30 + l * .30 + k * .26; room[c][i] = p * .55 + a * .20 + l * .40 + k * .50 + air[c][i] * 1.1;
      }
    }
    // Ping-pong echo, a dotted eighth apart.
    const D = Math.round(BEAT * .75 * SR), eL = new Float32Array(D), eR = new Float32Array(D); let fl = 0;
    for (let i = 0, p = 0; i < LEN; i++, p = (p + 1) % D) { const l = eL[p], r = eR[p]; fl += (r - fl) * .38; eL[p] = (echo[0][i] + echo[1][i]) * .6 + fl * .46; eR[p] = l; L[i] += l * .75 + r * .15; R[i] += r * .75 + l * .15; room[0][i] += l * .3; room[1][i] += r * .3; }
    // Hall: eight delay lines feeding each other through a Hadamard matrix.
    const T = [1487, 1831, 2203, 2591, 3049, 3527, 4001, 4513], lines = T.map(n => new Float32Array(n)), damp = new Float32Array(8), pos = new Int32Array(8), fb = T.map(n => Math.pow(10, -3 * n / SR / 3.6)), y = new Float32Array(8); let hp0 = 0, hp1 = 0;
    for (let i = 0; i < LEN; i++) {
      for (let j = 0; j < 8; j++) { damp[j] += (lines[j][pos[j]] - damp[j]) * .42; y[j] = damp[j] * fb[j]; }
      const l = y[0] + y[2] * .9 - y[4] + y[6] * .8, r = y[1] + y[3] * .9 - y[5] + y[7] * .8; hp0 += (l - hp0) * .03; hp1 += (r - hp1) * .03; L[i] += (l - hp0) * .34; R[i] += (r - hp1) * .34;
      for (let s = 1; s < 8; s <<= 1) for (let j = 0; j < 8; j++) if (!(j & s)) { const a = y[j], b = y[j | s]; y[j] = a + b; y[j | s] = a - b; }
      const q = i > 900 ? i - 900 : 0; for (let j = 0; j < 8; j++) { lines[j][pos[j]] = y[j] * .35355 + room[j & 1][q] * .38; if (++pos[j] === T[j]) pos[j] = 0; }
    }
    // Rumble out, a little air in.
    for (const d of out) { let a = 0, b = 0, h = 0; for (let i = 0; i < LEN; i++) { a += (d[i] - a) * .0046; const x = d[i] - a; b += (x - b) * .0046; const v = x - b; h += (v - h) * .36; d[i] = v + (v - h) * .85; } }
    // Glue compressor, then a soft ceiling.
    let env = 0; const aK = 1 - Math.exp(-1 / (.012 * SR)), rK = 1 - Math.exp(-1 / (.18 * SR)); let top = 0;
    for (let i = 0; i < LEN; i++) { const e = Math.max(Math.abs(L[i]), Math.abs(R[i])); env += (e - env) * (e > env ? aK : rK); const g = env > .34 ? Math.pow(env / .34, -.5) : 1; L[i] *= g; R[i] *= g; top = Math.max(top, Math.abs(L[i]), Math.abs(R[i])); }
    const data = new DataView(new ArrayBuffer(44 + LEN * 4)), str = (p, s) => { for (let i = 0; i < 4; i++) data.setUint8(p + i, s.charCodeAt(i)); }, gain = 1.35 / top, ceil = 30500 / Math.tanh(1.35);
    str(0, "RIFF"); data.setUint32(4, 36 + LEN * 4, true); str(8, "WAVE"); str(12, "fmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 2, true); data.setUint32(24, SR, true); data.setUint32(28, SR * 4, true); data.setUint16(32, 4, true); data.setUint16(34, 16, true); str(36, "data"); data.setUint32(40, LEN * 4, true);
    for (let i = 0; i < LEN; i++) { const f = Math.min(1, (LEN - i) / SR); data.setInt16(44 + i * 4, Math.tanh(L[i] * gain) * ceil * f, true); data.setInt16(46 + i * 4, Math.tanh(R[i] * gain) * ceil * f, true); }
    return data.buffer;
  }

  let ready;
  RMP.perform = perform;
  RMP.composeSample = () => ready ||= new Promise((done, fail) => {
    const url = URL.createObjectURL(new Blob([`onmessage = () => { const b = (${perform})(); postMessage(b, [b]); }`], { type: "text/javascript" })), worker = new Worker(url);
    worker.onmessage = e => { done(new File([e.data], "Green Hill, 2004.wav", { type: "audio/wav" })); worker.terminate(); URL.revokeObjectURL(url); };
    worker.onerror = e => { ready = null; worker.terminate(); fail(e); }; worker.postMessage(0);
  });
  RMP.sampleTags = { title: "Green Hill, 2004", artist: "Sample Music", album: "Written in code" };
})();
