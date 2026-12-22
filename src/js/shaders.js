// GLSL for every visualization. All scenes output linear HDR colour; viz.js adds
// bloom, tone mapping and gamma afterwards.
(() => {
  "use strict";
  const RMP = window.RMP = window.RMP || {};

  // Shared by every fragment shader: the frame, the music, and small helpers.
  const HEAD = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 R;            // target size in pixels
uniform float T, DT;       // seconds
uniform float P;           // position in the track, 0..1
uniform float bass, mid, treb, vol;
uniform float beat;        // 1 on a beat, then decays
uniform float drive;       // time that runs faster when the music is louder
uniform float head;        // newest row of the spectrogram history
uniform sampler2D spec;    // 128x1: r = level, g = falling peak
uniform sampler2D hist;    // 128x256: about 8 s of spectrogram
uniform sampler2D wave;    // 1024x1: r = left, g = right
#define PI 3.14159265
#define TAU 6.2831853
float band(float x) { return textureLod(spec, vec2(x, .5), 0.).r; }
float past(float f, float ago) { return textureLod(hist, vec2(f, head - ago), 0.).r; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float fbm(vec2 p) {
  float v = 0., a = .5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = rot(.6) * p * 2.03 + 11.7; a *= .5; }
  return v;
}
vec3 pal(float t, vec3 phase) { return .5 + .5 * cos(TAU * (t + phase)); }
`;
  const FRAG = HEAD + "out vec4 o;\n";

  const QUAD = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0, 1); }`;

  // ── Reverie : Green Hill ────────────────────────────────────────────────
  // The hill everyone remembers. Sound runs away from you through the grass, and
  // the track's own length is the day: noon at 0:00, stars by the end.
  const hill = FRAG + `
uniform float calm;
float ripple(vec2 p) {
  float a = p.x / (p.y * .95 + 3.);
  return past(clamp(abs(a) * .8 + .02, 0., .98), clamp((p.y - 2.) / 52., 0., .94));
}
float land(vec2 p) {
  vec2 a = (p - vec2(-13., 30.)) * vec2(.055, .062), b = (p - vec2(19., 47.)) * vec2(.045, .06);
  float h = 5.6 * exp(-dot(a, a)) + 3.6 * exp(-dot(b, b));
  h += .35 * sin(p.x * .16 + 1.) * sin(p.y * .13) + .1 * sin(p.x * .45 + p.y * .32);
  h += (1.6 * noise(p * .035 + 5.) - .8) * smoothstep(45., 80., p.y);
  return h - .00022 * p.y * p.y;
}
float ground(vec2 p) {
  float r = ripple(p);
  return land(p) + r * r * (.25 + .013 * p.y) * smoothstep(2., 9., p.y) * calm;
}
float cloudAt(vec2 p) {
  vec2 q = p + vec2(T * .012, T * .004);
  float n = fbm(q * vec2(.8, 1.35) + fbm(q * 2.1) * .55);
  return smoothstep(.47, .82, n);
}
vec3 sunDir() { float e = mix(.86, -.42, smoothstep(.04, .92, P)); return normalize(vec3(.42, e, .85)); }
vec3 sky(vec3 d, vec3 s, bool full) {
  float day = smoothstep(-.12, .3, s.y), dusk = exp(-pow((s.y - .03) * 5.2, 2.)), night = smoothstep(.02, -.24, s.y);
  float toSun = pow(max(dot(normalize(d.xz), normalize(s.xz)) * .5 + .5, 0.), 3.);
  float up = clamp(d.y, 0., 1.);
  vec3 zen = mix(vec3(.0025, .005, .021), vec3(.012, .085, .50), day);
  vec3 hor = mix(vec3(.010, .021, .062), vec3(.27, .53, .92), day);
  zen = mix(zen, vec3(.085, .055, .21), dusk * .75);
  hor = mix(hor, mix(vec3(.42, .13, .22), vec3(1.5, .40, .075), toSun), dusk * .92);
  vec3 c = mix(hor, zen, pow(up, .52) * 1.12);
  if (!full) return c;
  float sd = max(dot(d, s), 0.);
  c += vec3(1.5, .62, .2) * (pow(sd, 9.) * .24 + pow(sd, 90.) * .7) * (dusk + .15 * day);
  c += vec3(9., 4.8, 1.8) * smoothstep(.9993, .9997, sd) * smoothstep(-.05, .02, d.y);
  if (night > 0.) {
    vec2 g = vec2(atan(d.x, d.z), asin(d.y)) * 78.; vec2 id = floor(g), h = hash2(id);
    float rare = hash(id + 7.), star = smoothstep(.05 + .10 * h.y * h.y, 0., length(fract(g) - .2 - h * .6)) * step(.86, rare);
    float tw = .55 + .45 * sin(T * (1.5 + h.x * 4.) + h.y * 40.);
    float mw = fbm(rot(.75) * d.xy * 3.4 + 4.) * exp(-pow((d.y - .42 - d.x * .55) * 3.6, 2.));
    c += night * (vec3(.9, 1., 1.3) * star * tw * (.25 + h.y * h.y * 3.2) + vec3(.055, .06, .13) * mw * 1.7);
    vec3 m = normalize(vec3(-.36, .40, .85)); float md = dot(d, m);
    float disc = smoothstep(.0345, .0325, length(d.xy / d.z - m.xy / m.z)) * step(0., d.z);
    c = mix(c, vec3(1.5, 1.6, 1.75) * (.68 + .32 * fbm((d.xy - m.xy) * 55.)), disc * night);
    c += vec3(.10, .15, .28) * pow(max(md, 0.), 70.) * night;
  }
  if (d.y > .005) {
    vec2 u = d.xz / (d.y + .13);
    float k = cloudAt(u), lit = clamp(k - cloudAt(u + s.xz * .09) + .52, 0., 1.);
    vec3 cc = mix(vec3(.018, .025, .055), mix(vec3(.62, .74, .92), vec3(1.75), lit), day);
    cc = mix(cc, mix(vec3(.30, .11, .20), vec3(1.7, .55, .20), lit * (.35 + .65 * toSun)), dusk * .85);
    c = mix(c, cc, k * .9 * smoothstep(.0, .16, d.y));
  }
  return c;
}
void main() {
  vec2 uv = (gl_FragCoord.xy * 2. - R) / min(R.y, R.x * 1.25);
  vec3 ro = vec3(sin(T * .05) * .5, 0, 0); ro.y = land(ro.xz) + 2.15;
  vec3 rd = normalize(vec3(uv.x, uv.y + .16, 1.95));
  vec3 s = sunDir();
  float day = smoothstep(-.12, .3, s.y), dusk = exp(-pow((s.y - .03) * 5.2, 2.)), night = smoothstep(.02, -.24, s.y);
  float t = 1.5, y = 1.; bool hit = false;
  for (int i = 0; i < 100; i++) {
    vec3 p = ro + rd * t; y = p.y - ground(p.xz);
    if (y < .0015 * t) { hit = true; break; }
    t += max(y * .55, .011 * t); if (t > 170.) break;
  }
  hit = hit || t < 170.;
  vec3 col;
  if (hit) {
    vec3 p = ro + rd * t; float e = .012 * t;
    vec3 n = normalize(vec3(ground(p.xz - vec2(e, 0)) - ground(p.xz + vec2(e, 0)), 2. * e, ground(p.xz - vec2(0, e)) - ground(p.xz + vec2(0, e))));
    float near = exp(-t * .06);
    float tone = fbm(p.xz * .42), tuft = noise(p.xz * vec2(9., 3.4)), blade = noise(p.xz * vec2(46., 7.) + vec2(sin(T * 1.7 + p.z) * .35, 0));
    float sweep = noise(p.xz * vec2(.32, .5) - vec2(T * .55, T * .3));
    vec3 g = mix(vec3(.022, .105, .006), vec3(.095, .270, .012), tone * .75 + tuft * .3 * near + .1);
    g *= .72 + .56 * mix(.5, blade, near) + .15 * sweep;
    g = mix(g, vec3(.22, .33, .03), smoothstep(.55, .9, tone) * .35);
    g *= mix(1., .72, near);
    float r = ripple(p.xz), wind = r * r * smoothstep(2., 9., p.z) * calm;
    float dif = max(dot(n, s), 0.), wrap = max(dot(n, s) * .5 + .5, 0.);
    float cs = 1. - .62 * cloudAt(p.xz * .045 + 3.) * day;
    vec3 sunC = mix(vec3(2.5, 2.3, 1.85), vec3(2.9, 1.05, .33), dusk) * smoothstep(-.1, .12, s.y);
    vec3 amb = mix(vec3(.026, .045, .11), vec3(.36, .52, .74), day) + dusk * vec3(.16, .07, .11);
    float back = pow(max(dot(rd, s), 0.), 4.);
    col = g * (sunC * (dif * .75 + wrap * .22) * cs + amb * (.6 + .4 * n.y));
    col += g * sunC * back * .55 * cs + g * vec3(1.5, 1.7, .9) * wind * .75 * (day + dusk * .4);
    col += g * vec3(.22, .34, .62) * night * max(dot(n, normalize(vec3(-.36, .4, .85))), 0.);
    // After dark the same spectrogram lights the grass from inside.
    float f = abs(p.x / (p.z * .95 + 3.));
    float rows = pow(.5 + .5 * cos(p.z * 5.), 6.) * exp(-t * .045) + .10;
    vec2 fc = p.xz * vec2(5., 3.6), fi = floor(fc), fo = hash2(fi + 3.);
    float spark = smoothstep(.17, .0, length(fract(fc) - .25 - fo * .5)) * step(.45, hash(fi)) * exp(-t * .035) * 3.4;
    vec3 glow = mix(vec3(.05, 1.5, .62), mix(vec3(.10, .55, 2.), vec3(1.6, .25, 1.4), smoothstep(.3, .9, f)), smoothstep(.05, .45, f));
    col += glow * wind * (rows * 1.1 + spark + .16 * blade) * (night + dusk * .22);
    vec3 air = sky(normalize(vec3(rd.x, .03, rd.z)), s, false);
    col = mix(col, air, (1. - exp(-t * .0075)) * .85);
  } else col = sky(rd, s, true);
  if (night > .01) for (int i = 0; i < 26; i++) {
    float k = float(i); vec2 h = hash2(vec2(k, 3.7));
    vec2 q = vec2((h.x * 2. - 1.) * R.x / R.y * 1.1, -.92 + h.y * .95);
    q += vec2(sin(T * (.13 + h.y * .2) + k * 2.) * .22, sin(T * (.21 + h.x * .2) + k) * .09);
    float bl = pow(.5 + .5 * sin(T * (.9 + h.x) + k * 5.), 3.) * (.5 + 1.6 * band(h.x * .7)) + beat * step(.6, h.y) * .8;
    float d = length(uv - q); col += vec3(1.1, 1.25, .28) * night * bl * (.000055 / (d * d + .00005) * .32);
  }
  o = vec4(col, 1);
}`;

  // ── Ambience : Lightning ────────────────────────────────────────────────
  const lightning = FRAG + `
uniform sampler2D prev;
void main() {
  vec2 uv = gl_FragCoord.xy / R, p = (gl_FragCoord.xy * 2. - R) / min(R.x, R.y);
  float r = length(p), a = atan(p.y, p.x);
  float tick = floor(T * 22.), core = .17 + bass * .13 + beat * .035;
  vec3 c = vec3(0);
  for (int i = 0; i < 15; i++) {
    float k = float(i), e = band(.03 + k * .055);
    float ang = k / 15. * TAU + sin(T * .21 + k * 7.1) * .32 + drive * .06;
    float len = core + .14 + e * e * 1.05 + beat * .3 * hash(vec2(k, floor(T * 3.)));
    vec2 d = vec2(cos(ang), sin(ang)), q = vec2(dot(p, d), dot(p, vec2(-d.y, d.x)));
    if (q.x < 0. || q.x > len * 1.15) continue;
    float s = q.x / len, sway = (noise(vec2(q.x * 3.2 - T * 1.9, k * 9.)) - .5) * .34;
    float jag = (noise(vec2(q.x * 13. + tick * 3.1, k * 5. + tick)) - .5) * .115 + (noise(vec2(q.x * 41., k + tick * 2.)) - .5) * .034;
    float off = (sway + jag) * smoothstep(.04, .6, q.x);
    float w = (.0011 + e * .0020) * (1.2 - s);
    float fade = smoothstep(1.1, .55, s) * (.25 + e * 1.5);
    float b1 = w / (abs(q.y - off) + .0009);
    float fork = smoothstep(.34, .42, s) * (s - .34) * (hash(vec2(k, floor(tick / 5.))) > .5 ? .55 : -.55);
    float b2 = .5 * w / (abs(q.y - off - fork - jag * .7) + .0012) * smoothstep(.34, .42, s);
    c += (vec3(.10, 1., .26) * (b1 + b2) + vec3(.55, .9, .65) * (b1 * b1 + b2 * b2) * .22) * fade;
  }
  float n = fbm(vec2(a * 1.4 + sin(a * 2.), r * 5. - T * 1.4) + drive * .2), n2 = fbm(p * 3.4 - vec2(0, T * .35));
  c += vec3(.05, .95, .22) * exp(-max(r - core * .55, 0.) * (9.5 - bass * 3.)) * (.03 + n * n * .75) * (.4 + bass);
  float ball = smoothstep(core * 1.08, core * .35, r + (n - .5) * .09);
  c += mix(vec3(.25, 2.2, .7), vec3(2.6, 3.6, 2.8), ball) * ball * (.16 + bass * .26) * (.15 + 1.9 * fbm(p * 9. + vec2(drive * .5, -T * .6)));
  c += vec3(.004, .05, .025) * n2 * n2 * exp(-r * .9) * (1. + mid * 2.);
  // The last frame drifts outward like smoke off the ball.
  vec2 m = (p * (1. - .012 - .02 * bass) * rot(.006 * sin(T * .3)) + (n2 - .5) * .012) * min(R.x, R.y) / R * .5 + .5;
  vec3 old = texture(prev, m).rgb;
  o = vec4(min(c * .72 + old * vec3(.42, .70, .62) * step(0., m.x) * step(m.x, 1.), 24.), 1);
}`;

  // ── Plenoptic : Ferrofluid ──────────────────────────────────────────────
  const ferro = FRAG + `
const float N = 210.;
// Nearest point of a spherical Fibonacci lattice (Keinert et al. 2015).
vec2 lattice(vec3 p) {
  const float phi = 1.61803399;
  float k = max(2., floor(log2(N * PI * sqrt(5.) * (1. - p.z * p.z)) / log2(phi + 1.)));
  float fk = pow(phi, k) / sqrt(5.); vec2 F = vec2(round(fk), round(fk * phi));
  vec2 ka = 2. * F / N, kb = TAU * (fract((F + 1.) * phi) - (phi - 1.));
  mat2 iB = mat2(ka.y, -ka.x, kb.y, -kb.x) / (ka.y * kb.x - ka.x * kb.y);
  vec2 c = floor(iB * vec2(atan(p.y, p.x), p.z - 1. + 1. / N));
  float d = 8., j = 0.;
  for (int s = 0; s < 4; s++) {
    float id = clamp(dot(F, vec2(s & 1, s >> 1) + c), 0., N - 1.);
    float ph = TAU * fract(id * phi), ct = 1. - (2. * id + 1.) / N, st = sqrt(1. - ct * ct);
    vec3 q = vec3(cos(ph) * st, sin(ph) * st, ct); float t = dot(q - p, q - p);
    if (t < d) { d = t; j = id; }
  }
  return vec2(j, sqrt(d));
}
mat3 spin;
float map(vec3 p) {
  float r = length(p); if (r > 2.) return r - 1.75;
  vec3 q = spin * (p / max(r, 1e-4)); vec2 l = lattice(q);
  float e = band(.02 + .8 * fract(l.x * .61803));
  float patchy = .35 + .65 * smoothstep(-.35, .65, sin(q.x * 2.1 + drive * .7) + sin(q.y * 2.7 - drive * .5) * .6);
  float k = clamp(1. - l.y / .158, 0., 1.);
  float spike = k * k * (1.35 - .35 * k) * (.05 + .74 * e * e * patchy + .1 * beat);
  float swell = .035 * sin(q.x * 3. + T) * sin(q.y * 3. - T * .8);
  return (r - .86 - bass * .07 - swell - spike) * .42;
}
vec3 env(vec3 d) {
  vec3 c = mix(vec3(.010, .012, .022), vec3(.030, .036, .062), d.y * .5 + .5);
  float strip = smoothstep(.10, .03, abs(d.x + .42 + d.y * .15)) * smoothstep(-.1, .35, d.y) * step(d.z, .25);
  float top = smoothstep(.80, .93, d.y);
  float warm = pow(max(dot(d, normalize(vec3(.95, .15, .1))), 0.), 14.), cool = pow(max(dot(d, normalize(vec3(-.9, -.25, .35))), 0.), 10.);
  c += vec3(3.4, 3.6, 4.) * strip + vec3(2.6, 2.7, 2.9) * top;
  c += vec3(4.6, 1.25, .28) * warm * (.65 + bass * 1.6) + vec3(.18, .75, 3.6) * cool * (.65 + mid * 1.8);
  return c;
}
void main() {
  vec2 uv = (gl_FragCoord.xy * 2. - R) / min(R.x, R.y);
  spin = mat3(1); spin[0].xz = vec2(cos(drive * .16), sin(drive * .16)); spin[2].xz = vec2(-sin(drive * .16), cos(drive * .16));
  float cx = cos(.5), sx = sin(.5); spin = mat3(1, 0, 0, 0, cx, sx, 0, -sx, cx) * spin;
  vec3 ro = vec3(0, .25, -4.3), rd = normalize(vec3(uv, 2.35)); rd.yz = rot(-.055) * rd.yz;
  float glow = exp(-dot(uv, uv) * .9);
  vec3 col = vec3(.007, .009, .016) + glow * (vec3(.014, .018, .034) + vec3(.030, .008, .004) * bass);
  float b = dot(ro, rd), disc = b * b - dot(ro, ro) + 1.75 * 1.75;
  if (disc > 0.) {
    float t = -b - sqrt(disc), far = -b + sqrt(disc); bool hit = false; float close = 1.;
    for (int i = 0; i < 96; i++) {
      float d = map(ro + rd * t); close = min(close, d);
      if (d < .0012) { hit = true; break; }
      t += d; if (t > far) break;
    }
    if (hit) {
      vec3 p = ro + rd * t; vec2 e = vec2(.0028, -.0028);
      vec3 n = normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
      vec3 r = reflect(rd, n); float f = .32 + .68 * pow(1. - max(dot(-rd, n), 0.), 4.);
      float ao = clamp(.28 + (length(p) - .84) * 2.6, .22, 1.);
      vec3 film = mix(vec3(1), pal(dot(n, -rd) * 1.1 + length(p) * .5 + T * .02, vec3(0, .33, .67)) * 1.5, .22);
      col = env(r) * f * ao * film + vec3(.003, .004, .006);
      vec3 l = normalize(vec3(-.4, .8, -.55)); col += vec3(3.5) * pow(max(dot(r, l), 0.), 90.) * ao;
    } else col += vec3(.15, .35, .9) * exp(-close * 60.) * .10;
  }
  o = vec4(col, 1);
}`;

  // ── Battery : Kaleidosphere ─────────────────────────────────────────────
  // Two passes: a feedback field that warps itself, then a mirror-folded view of it.
  const warp = FRAG + `
uniform sampler2D prev;
void main() {
  float m = min(R.x, R.y); vec2 p = (gl_FragCoord.xy * 2. - R) / m; float r = length(p), a = atan(p.y, p.x);
  float e = .35; vec2 w = p * 1.7 + drive * .11;
  vec2 curl = vec2(noise(w + vec2(0, e)) - noise(w - vec2(0, e)), noise(w - vec2(e, 0)) - noise(w + vec2(e, 0)));
  vec2 q = p * rot(.012 * sin(T * .23) + .02 * (r - .5) * cos(T * .17)) * (.984 - .022 * bass - .012 * beat + .010 * sin(a * 3. + T * .5)) + curl * .013;
  vec2 u = q * m / R * .5 + .5;
  vec3 c = texture(prev, clamp(u, .001, .999)).rgb;
  float l = dot(c, vec3(.3, .6, .1));
  c = mix(vec3(l), c.gbr * .055 + c * .945, 1.06) * (.925 - .05 * min(l, 1.)) - .0012;
  float s = abs(a) / PI, wv = texture(wave, vec2(s, .5)).r, wr = texture(wave, vec2(s, .5)).g;
  float r1 = .20 + .12 * bass + band(s * .5) * .42 + wv * .05, r2 = .55 + .1 * mid + band(.95 - s * .6) * .5 + wr * .06;
  vec3 k1 = pal(T * .061 + s * .35, vec3(0, .30, .62)), k2 = pal(T * .047 + .45 - s * .4, vec3(.05, .38, .7));
  c += k1 * k1 * .00150 / (abs(r - r1) + .0028) * (.12 + vol * .9);
  c += k2 * k2 * .00120 / (abs(r - r2) + .0028) * (.08 + treb * 1.1);
  for (int i = 0; i < 7; i++) {
    float k = float(i), b = band(.06 + k * .12); float an = k * TAU / 7. + drive * .35;
    vec2 d = p - vec2(cos(an), sin(an)) * (.18 + b * .72);
    c += pal(k * .14 + T * .05, vec3(0, .33, .67)) * b * b * b * .00030 / (dot(d, d) + .0004);
  }
  o = vec4(clamp(c, 0., 9.), 1);
}`;
  const mirror = FRAG + `
uniform sampler2D field;
vec3 look(vec2 p, float seg, float spin) {
  float m = min(R.x, R.y), a = atan(p.y, p.x) + spin, r = length(p), w = TAU / seg;
  a = abs(mod(a, w) - w * .5);
  vec2 q = vec2(cos(a), sin(a)) * r; q = abs(mod(q + 1., 4.) - 2.) - 1.;
  return texture(field, q * m / R * .5 + .5).rgb;
}
void main() {
  vec2 p = (gl_FragCoord.xy * 2. - R) / min(R.x, R.y); float r = length(p);
  // Bulge the middle into a sphere.
  float z = sqrt(max(1. - r * r * .72, 0.)); vec2 q = p * mix(1., .62 + .38 * (1. - z), smoothstep(1.2, .0, r));
  vec3 a = look(q, 8., drive * .07), b = look(q * 1.75, 12., -drive * .05);
  vec3 c = a * a * .55 + a * .75 + b * b * .6; float g = dot(c, vec3(.3, .6, .1)); c = max(mix(vec3(g), c, 1.35), 0.);
  c += vec3(1.8, 1.6, 1.4) * exp(-r * (30. - bass * 10.)) * (.15 + bass * .8);
  o = vec4(c * smoothstep(2.1, .5, r), 1);
}`;

  // ── Cover : Stardust ────────────────────────────────────────────────────
  const dustVS = HEAD + `
uniform sampler2D cover; uniform float gather, flip, pr; uniform int side;
out vec4 tint;
void main() {
  ivec2 id = ivec2(gl_VertexID % side, gl_VertexID / side); vec2 u = (vec2(id) + .5) / float(side), q = u * 2. - 1.;
  vec3 c = textureLod(cover, vec2(u.x, 1. - u.y), 0.).rgb; c = pow(c, vec3(2.2));
  float l = dot(c, vec3(.3, .6, .1)), h = hash(vec2(id) + .5), r = length(q); vec2 h2 = hash2(vec2(id) * 1.7 + 9.);
  float ang = abs(atan(q.y, q.x)) / PI;
  float w = past(ang * .75 + .02, clamp(r * .16, 0., .9)); w *= w;
  vec3 p = vec3(q, -sqrt(l) * .2 - w * .62 * (.25 + l * 1.2) - .05 * beat * h);
  // Loose grains leave the picture and come back.
  float loose = step(.93, h), age = fract(T * (.045 + h2.x * .07) + h2.y), lift = loose * age * (.35 + vol);
  p += vec3(sin(age * 7. + h * 40.) * .35 + q.x * .7, age * .9 + q.y * .4, -h2.x * 1.3) * lift;
  float g = clamp(gather * 1.9 - h * .55 - r * .3, 0., 1.); g = 1. - pow(1. - g, 3.);
  vec3 far = vec3((h2 - .5) * 9., (h - .5) * 7.); far.xy = rot(2.5 * (1. - g)) * far.xy;
  p = mix(far, p, g);
  float ry = sin(T * .23) * .42, rx = sin(T * .31) * .13 - .06;
  p.xz = rot(ry) * p.xz; p.yz = rot(rx) * p.yz;
  if (flip > .5) p.y = -2.18 - p.y;
  p.y += .13; float z = p.z + 3.7;
  float s = min(R.y, R.x * 1.12) * .5; vec2 xy = p.xy * 2.75 / z * s / (R * .5);
  gl_Position = vec4(xy, z / 20. - .1, 1);
  gl_PointSize = max(1., s * 2.75 / z * 2. / float(side) * (1.42 - .6 * loose + w * .5) * pr);
  float fade = flip > .5 ? .16 * smoothstep(-2.4, -1.02, p.y) : 1.;
  tint = vec4(c * (.95 + w * 1.1 + beat * .08) * fade * (1. - loose * age * .7), 1);
  if (z < .3) gl_Position = vec4(9);
}`;
  const dustFS = `#version 300 es
precision highp float; in vec4 tint; out vec4 o;
void main() { vec2 d = gl_PointCoord - .5; if (dot(d, d) > .25) discard; o = tint; }`;
  const dustBG = FRAG + `uniform sampler2D cover;
void main() {
  vec2 u = gl_FragCoord.xy / R; vec3 c = vec3(0);
  for (int i = 0; i < 9; i++) c += pow(textureLod(cover, vec2(.2 + .3 * float(i % 3), .2 + .3 * float(i / 3)) + (u - .5) * .3, 5.).rgb, vec3(2.2));
  float d = length((u - vec2(.5, .55)) * vec2(1., 1.2));
  o = vec4(c / 9. * (.30 + bass * .22) * exp(-d * d * 5.) + .0015, 1);
}`;

  // ── Bars and Waves : Bars ───────────────────────────────────────────────
  const bars = FRAG + `
const float N = 40.;
vec3 ramp(float y) { return y < .55 ? mix(vec3(.015, .62, .09), vec3(.36, .90, .03), y / .55) : y < .8 ? mix(vec3(.36, .90, .03), vec3(1.25, .62, .01), (y - .55) / .25) : mix(vec3(1.25, .62, .01), vec3(1.5, .06, .02), (y - .8) / .2); }
vec3 bar(vec2 p, float px) {
  float x = p.x * N, i = floor(x), f = fract(x); if (i < 0. || i >= N || p.y < 0.) return vec3(0);
  vec2 s = textureLod(spec, vec2((i + .5) / N * .94, .5), 0.).rg; s = pow(s, vec2(1.35));
  float rows = 34., row = floor(p.y * rows), v = fract(p.y * rows), y = (row + .5) / rows;
  float body = smoothstep(.10, .10 + px * N, f) * smoothstep(.90, .90 - px * N, f);
  float led = smoothstep(.12, .3, v) * smoothstep(.96, .78, v);
  float on = step(y, s.r), gloss = .8 + .5 * smoothstep(.1, .35, f) * smoothstep(.65, .4, f);
  vec3 c = ramp(min(y, 1.)) * (on * gloss * (1. + .5 * smoothstep(s.r - .12, s.r, y)) + .022) * led * body * step(p.y, 1.);
  float cap = smoothstep(.009, .005, abs(p.y - s.g - .014));
  return c + vec3(.75, 1.05, .8) * cap * body * 1.15;
}
void main() {
  vec2 u = gl_FragCoord.xy / R; float px = 1.3 / R.x / .88, base = .215;
  vec2 p = vec2((u.x - .06) / .88, (u.y - base) / .69);
  vec3 c = vec3(.0015, .005, .006) + vec3(.004, .030, .026) * exp(-pow((u.y - base) * 3.2, 2.)) * (1. + bass * 2.5);
  if (p.y >= 0.) c += bar(p, px);
  else {
    float d = -p.y; vec3 r = vec3(0); // glossy floor, blurrier with depth
    for (int k = -3; k <= 3; k++) r += bar(vec2(p.x + float(k) * d * .012, d * 1.25 + abs(float(k)) * d * .02), px * (1. + d * 40.));
    c += r / 7. * .34 * exp(-d * 7.5);
  }
  c += vec3(.03, .22, .15) * exp(-abs(p.y) * 260.) * .6;
  o = vec4(c, 1);
}`;

  // ── Bars and Waves : Scope ──────────────────────────────────────────────
  // The beam is drawn as a phosphor tube would: the faster it moves, the dimmer it is.
  const beamVS = HEAD + `
uniform int chan; uniform float off, amp, pr;
out vec3 v; flat out float len;
vec2 at(int i) { vec2 s = texelFetch(wave, ivec2(clamp(i, 0, 511), 0), 0).rg; return vec2((float(i) / 511. * 2. - 1.) * .94 * R.x, ((chan == 0 ? s.r : s.g) * amp + off) * R.y) * .5; }
void main() {
  vec2 a = at(gl_InstanceID), b = at(gl_InstanceID + 1), d = b - a; len = length(d); d = len > .001 ? d / len : vec2(1, 0);
  float w = 5. * pr; vec2 k = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 p = mix(a - d * w, b + d * w, k.x) + vec2(-d.y, d.x) * (k.y * 2. - 1.) * w;
  v = vec3((k.x * (len + 2. * w) - w), (k.y * 2. - 1.) * w, w); gl_Position = vec4(p / R * 2., 0, 1);
}`;
  const beamFS = `#version 300 es
precision highp float; in vec3 v; flat in float len; uniform vec3 ink; uniform float pr; out vec4 o;
void main() {
  float d = length(vec2(v.x - clamp(v.x, 0., len), v.y)) / (1.15 * pr);
  o = vec4(ink * exp(-d * d) * .85 / (1. + len * .16 / pr), 1);
}`;
  const fade = FRAG + `uniform sampler2D prev; uniform vec3 keep;
void main() { o = vec4(max(texture(prev, gl_FragCoord.xy / R).rgb * keep - .0002, 0.), 1); }`;
  const tube = FRAG + `uniform sampler2D field;
void main() {
  vec2 p = gl_FragCoord.xy / R * 2. - 1.; vec2 q = p * (1. + .035 * dot(p.yx, p.yx)); vec2 u = q * .5 + .5;
  float in1 = smoothstep(1.005, .995, abs(q.x)) * smoothstep(1.005, .995, abs(q.y));
  vec3 c = texture(field, u).rgb;
  vec2 cell = vec2(R.x / R.y > 1.2 ? 10. : 8., 8.), g = abs(fract(q * cell * .5 + .5) - .5) / (cell * .5) * R * .5;
  float grid = max(smoothstep(1.4, .3, .5 * R.x / cell.x - g.x > 0. ? g.x : 9.), smoothstep(1.4, .3, g.y));
  vec2 tk = abs(fract(q * cell * 2.5 + .5) - .5) / (cell * 2.5) * R * .5;
  float tick = smoothstep(1.2, .3, tk.x) * step(abs(q.y), .018) + smoothstep(1.2, .3, tk.y) * step(abs(q.x), .012);
  vec3 bg = vec3(.0015, .012, .008) * (1.5 - .7 * dot(p, p)) + vec3(.004, .045, .028) * grid * .5 + vec3(.006, .07, .042) * tick;
  float line = .90 + .10 * sin(gl_FragCoord.y * PI * .66);
  float glare = smoothstep(.5, 0., length((p - vec2(-.62, .72)) * vec2(.7, 1.5))) * .009;
  o = vec4((bg + c * line) * in1 * (1. - .28 * dot(p, p) * .5) + glare, 1);
}`;

  // ── Alchemy : Ink (a real fluid solver) ─────────────────────────────────
  const inkAdvect = FRAG + `uniform sampler2D vel, src; uniform float keep; uniform vec2 grid;
void main() { vec2 u = gl_FragCoord.xy / R; vec2 b = u - texture(vel, u).xy * DT / vec2(grid.x / grid.y, 1.); o = texture(src, b) * keep; }`;
  const inkSplat = FRAG + `uniform sampler2D src; uniform int count, dye; uniform vec4 at[10]; uniform vec4 push[10];
void main() {
  vec2 u = gl_FragCoord.xy / R; vec4 c = texture(src, u); vec2 asp = vec2(R.x / R.y, 1);
  for (int i = 0; i < count; i++) {
    vec2 d = (u - at[i].xy) * asp; float g = exp(-dot(d, d) / at[i].z);
    if (dye == 1) c.rgb += push[i].rgb * g; else c.xy += (push[i].xy + normalize(d + 1e-5) * at[i].w * length(d) / sqrt(at[i].z)) * g;
  }
  o = dye == 1 ? min(c, vec4(5)) : clamp(c, vec4(-6), vec4(6));
}`;
  const inkCurl = FRAG + `uniform sampler2D vel;
void main() { vec2 u = gl_FragCoord.xy / R, e = 1. / R;
  o = vec4(texture(vel, u + vec2(e.x, 0)).y - texture(vel, u - vec2(e.x, 0)).y - texture(vel, u + vec2(0, e.y)).x + texture(vel, u - vec2(0, e.y)).x, 0, 0, 1); }`;
  const inkSwirl = FRAG + `uniform sampler2D vel, curl; uniform float amount;
void main() { vec2 u = gl_FragCoord.xy / R, e = 1. / R;
  float l = abs(texture(curl, u - vec2(e.x, 0)).x), r = abs(texture(curl, u + vec2(e.x, 0)).x), b = abs(texture(curl, u - vec2(0, e.y)).x), t = abs(texture(curl, u + vec2(0, e.y)).x), c = texture(curl, u).x;
  vec2 f = vec2(t - b, l - r); f = f / (length(f) + 1e-4) * c * amount;
  vec2 edge = smoothstep(vec2(0), vec2(.03), u) * smoothstep(vec2(0), vec2(.03), 1. - u);
  o = vec4((texture(vel, u).xy + f * DT) * edge.x * edge.y, 0, 1); }`;
  const inkDiv = FRAG + `uniform sampler2D vel;
void main() { vec2 u = gl_FragCoord.xy / R, e = 1. / R;
  o = vec4(.5 * (texture(vel, u + vec2(e.x, 0)).x - texture(vel, u - vec2(e.x, 0)).x + texture(vel, u + vec2(0, e.y)).y - texture(vel, u - vec2(0, e.y)).y), 0, 0, 1); }`;
  const inkPress = FRAG + `uniform sampler2D prs, div;
void main() { vec2 u = gl_FragCoord.xy / R, e = 1. / R;
  o = vec4((texture(prs, u + vec2(e.x, 0)).x + texture(prs, u - vec2(e.x, 0)).x + texture(prs, u + vec2(0, e.y)).x + texture(prs, u - vec2(0, e.y)).x - texture(div, u).x) * .25, 0, 0, 1); }`;
  const inkProject = FRAG + `uniform sampler2D vel, prs;
void main() { vec2 u = gl_FragCoord.xy / R, e = 1. / R;
  o = vec4(texture(vel, u).xy - .5 * vec2(texture(prs, u + vec2(e.x, 0)).x - texture(prs, u - vec2(e.x, 0)).x, texture(prs, u + vec2(0, e.y)).x - texture(prs, u - vec2(0, e.y)).x), 0, 1); }`;
  const inkShow = FRAG + `uniform sampler2D dye;
void main() {
  vec2 u = gl_FragCoord.xy / R, e = 1.6 / R; vec3 c = texture(dye, u).rgb;
  float l = length(texture(dye, u - vec2(e.x, 0)).rgb), r = length(texture(dye, u + vec2(e.x, 0)).rgb), b = length(texture(dye, u - vec2(0, e.y)).rgb), t = length(texture(dye, u + vec2(0, e.y)).rgb);
  vec3 n = normalize(vec3(l - r, b - t, .5)), h = normalize(vec3(-.4, .6, .9));
  float d = max(dot(n, normalize(vec3(-.5, .7, .8))), 0.), s = pow(max(dot(n, h), 0.), 46.);
  o = vec4(c * (.42 + .85 * d) + s * .12 * smoothstep(.02, .5, length(c)) + vec3(.002, .0025, .006), 1);
}`;

  // ── Post ────────────────────────────────────────────────────────────────
  const down = FRAG + `uniform sampler2D src; uniform float first;
vec3 s(vec2 u) { vec3 c = texture(src, u).rgb; if (first > .5) { c = min(max(c, 0.), 14.); float l = max(c.r, max(c.g, c.b)); c *= smoothstep(.55, 1.5, l); } return c; }
void main() { vec2 u = gl_FragCoord.xy / R, e = .5 / R;
  o = vec4(s(u) * .25 + (s(u + e * vec2(2, 0)) + s(u - e * vec2(2, 0)) + s(u + e * vec2(0, 2)) + s(u - e * vec2(0, 2))) * .1
    + (s(u + e * 2.) + s(u - e * 2.) + s(u + e * vec2(2, -2)) + s(u + e * vec2(-2, 2))) * .0875, 1); }`;
  const up = FRAG + `uniform sampler2D src;
void main() { vec2 u = gl_FragCoord.xy / R, e = 1. / R;
  vec3 c = texture(src, u).rgb * 4. + (texture(src, u + vec2(e.x, 0)).rgb + texture(src, u - vec2(e.x, 0)).rgb + texture(src, u + vec2(0, e.y)).rgb + texture(src, u - vec2(0, e.y)).rgb) * 2.
    + texture(src, u + e).rgb + texture(src, u - e).rgb + texture(src, u + vec2(e.x, -e.y)).rgb + texture(src, u + vec2(-e.x, e.y)).rgb;
  o = vec4(c / 16., 1); }`;
  const blend = FRAG + `uniform sampler2D a, b; uniform float k;
void main() { vec2 u = gl_FragCoord.xy / R; float n = fbm(u * vec2(R.x / R.y, 1.) * 4.), m = smoothstep(0., .28, k * 1.28 - n);
  float rim = m * (1. - m) * 4.; o = vec4(mix(texture(a, u).rgb, texture(b, u).rgb, m) + vec3(.35, .6, 1.) * rim * .35, 1); }`;
  const final = FRAG + `uniform sampler2D scene, glow; uniform float bloom, expo, lens;
vec3 aces(vec3 x) { return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
void main() {
  vec2 u = gl_FragCoord.xy / R, d = u - .5; float k = dot(d, d) * lens;
  vec3 c = vec3(texture(scene, u - d * k).r, texture(scene, u).g, texture(scene, u + d * k).b);
  c += texture(glow, u).rgb * bloom; c *= expo * (1. - .55 * dot(d, d));
  c = pow(aces(c), vec3(1. / 2.2)); c += (hash(gl_FragCoord.xy + fract(T) * 91.) - .5) / 160.;
  o = vec4(c, 1);
}`;

  RMP.shaders = { QUAD, hill, lightning, ferro, warp, mirror, dustVS, dustFS, dustBG, bars, beamVS, beamFS, fade, tube,
    inkAdvect, inkSplat, inkCurl, inkSwirl, inkDiv, inkPress, inkProject, inkShow, down, up, blend, final };
})();
