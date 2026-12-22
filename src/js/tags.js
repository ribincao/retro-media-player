// Reads title, artist, album and cover art straight from the file (ID3v2, FLAC,
// MP4), draws a cover when there isn't one, and scans the waveform.
(() => {
  "use strict";
  const RMP = window.RMP = window.RMP || {};
  const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
  const u32 = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
  const synchsafe = (b, at) => (b[at] & 127) << 21 | (b[at + 1] & 127) << 14 | (b[at + 2] & 127) << 7 | (b[at + 3] & 127);
  const decode = (bytes, enc, fatal = false) => new TextDecoder(enc, { fatal }).decode(bytes);
  const clean = s => s.replace(/^\0+/, "").split("\0")[0].trim();

  // "Latin-1" tags often hold UTF-8 or GBK bytes instead.
  function legacy(bytes) {
    if (!bytes.some(b => b > 127)) return decode(bytes, "latin1");
    try { return decode(bytes, "utf-8", true); } catch { /* not UTF-8 */ }
    let paired = true;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] > 127) { if (bytes[i] < 0xa1 || !(bytes[i + 1] >= 0xa1)) { paired = false; break; } i++; }
    if (paired) try { return decode(bytes, "gb18030", true); } catch { /* not GBK */ }
    return decode(bytes, "latin1");
  }
  function text(b) {
    const body = b.subarray(1);
    return clean(b[0] === 0 ? legacy(body) : b[0] === 3 ? decode(body, "utf-8") : b[0] === 2 ? decode(body, "utf-16be") :
      decode(body[0] === 0xfe ? body.subarray(2) : body[0] === 0xff ? body.subarray(2) : body, body[0] === 0xfe ? "utf-16be" : "utf-16le"));
  }
  const picture = (bytes, type) => new Blob([bytes], { type: /^image\//.test(type) ? type : bytes[0] === 0x89 ? "image/png" : "image/jpeg" });

  function id3(b) {
    const out = {}, ver = b[3], old = ver === 2; let at = 10, end = Math.min(b.length, 10 + synchsafe(b, 6));
    if (b[5] & 0x80 && ver < 4) { // whole-tag unsynchronisation
      const d = new Uint8Array(end); let n = 0; for (let i = 0; i < end; i++) { d[n++] = b[i]; if (i > 9 && b[i] === 0xff && b[i + 1] === 0) i++; } b = d.subarray(0, n); end = n;
    }
    if (b[5] & 0x40 && !old) at += ver === 4 ? synchsafe(b, 10) : u32(b, 10) + 4;
    while (at + (old ? 6 : 10) < end && b[at]) {
      const id = ascii(b, at, old ? 3 : 4), size = old ? b[at + 3] << 16 | b[at + 4] << 8 | b[at + 5] : ver === 4 ? synchsafe(b, at + 4) : u32(b, at + 4);
      const flags = old ? 0 : b[at + 9]; at += old ? 6 : 10; if (!size || at + size > end) break;
      let d = b.subarray(at, at + size); at += size;
      if (ver === 4 && flags & 1) d = d.subarray(4);
      const key = { TIT2: "title", TT2: "title", TPE1: "artist", TP1: "artist", TALB: "album", TAL: "album" }[id];
      if (key) out[key] = text(d);
      else if ((id === "APIC" || id === "PIC") && !out.cover) {
        let i = 1, type = ""; if (old) { type = ascii(d, 1, 3); i = 4; } else { while (d[i]) type += String.fromCharCode(d[i++]); i++; }
        i++; const wide = d[0] === 1 || d[0] === 2; // skip picture type, then the description
        if (wide) { while (i + 1 < d.length && (d[i] || d[i + 1])) i += 2; i += 2; } else { while (i < d.length && d[i]) i++; i++; }
        if (i < d.length) out.cover = picture(d.slice(i), type.toLowerCase());
      }
    }
    return out;
  }
  function flac(b) {
    const out = {}, le = at => b[at] | b[at + 1] << 8 | b[at + 2] << 16 | b[at + 3] << 24; let at = 4, last = false;
    while (!last && at + 4 < b.length) {
      last = !!(b[at] & 128); const type = b[at] & 127, size = b[at + 1] << 16 | b[at + 2] << 8 | b[at + 3]; at += 4; if (at + size > b.length) break;
      if (type === 4) {
        let p = at + 4 + le(at); const n = le(p); p += 4;
        for (let i = 0; i < n && p < at + size; i++) { const len = le(p), [k, ...v] = decode(b.subarray(p + 4, p + 4 + len), "utf-8").split("="); p += 4 + len; const key = k.toLowerCase(); if (["title", "artist", "album"].includes(key)) out[key] = v.join("="); }
      } else if (type === 6 && !out.cover) {
        let p = at + 4; const tl = u32(b, p), mime = ascii(b, p + 4, tl); p += 4 + tl; p += 4 + u32(b, p) + 16; out.cover = picture(b.slice(p + 4, p + 4 + u32(b, p)), mime);
      }
      at += size;
    }
    return out;
  }
  async function mp4(file) {
    const out = {}, read = async (at, n) => new Uint8Array(await file.slice(at, at + n).arrayBuffer()); let at = 0, moov;
    while (at + 8 <= file.size) {
      const h = await read(at, 16); if (h.length < 8) break;
      let size = u32(h, 0); if (size === 1) size = u32(h, 8) * 4294967296 + u32(h, 12); if (!size) size = file.size - at; if (size < 8) break;
      if (ascii(h, 4, 4) === "moov") { if (size < 4e7) moov = await read(at, size); break; } at += size;
    }
    if (!moov) return out;
    const find = (from, end, name) => { for (let p = from; p + 8 <= end;) { const s = u32(moov, p); if (s < 8) return; if (ascii(moov, p + 4, 4) === name) return [p + 8, p + s]; p += s; } };
    const udta = find(8, moov.length, "udta"), meta = udta && find(...udta, "meta"), ilst = meta && find(meta[0] + 4, meta[1], "ilst"); if (!ilst) return out;
    for (const [atom, key] of [["\xa9nam", "title"], ["\xa9ART", "artist"], ["\xa9alb", "album"], ["covr", "cover"]]) {
      const box = find(...ilst, atom), data = box && find(...box, "data"); if (!data) continue;
      const bytes = moov.slice(data[0] + 8, data[1]); out[key] = key === "cover" ? picture(bytes, "") : clean(decode(bytes, "utf-8"));
    }
    return out;
  }
  RMP.readTags = async file => {
    let tags = {};
    try {
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      if (ascii(head, 0, 3) === "ID3") tags = id3(new Uint8Array(await file.slice(0, Math.min(3e7, 10 + synchsafe(head, 6))).arrayBuffer()));
      else if (ascii(head, 0, 4) === "fLaC") tags = flac(new Uint8Array(await file.slice(0, 2e7).arrayBuffer()));
      else if (ascii(head, 4, 4) === "ftyp") tags = await mp4(file);
    } catch { /* A damaged tag must never stop the song. */ }
    const base = file.name.replace(/\.[^.]+$/, ""), cut = base.split(/\s+[-–—]\s+/);
    if (!tags.title) { tags.title = !tags.artist && cut.length > 1 ? cut.slice(1).join(" - ") : base; if (!tags.artist && cut.length > 1) tags.artist = cut[0]; }
    return tags;
  };

  // A quiet landscape, different for every title.
  RMP.drawCover = title => {
    const c = document.createElement("canvas"), x = c.getContext("2d"), S = c.width = c.height = 512;
    let seed = 7; for (const ch of title) seed = (seed * 31 + ch.codePointAt(0)) >>> 0;
    const r = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const h = [205, 215, 28, 335, 265, 165][Math.floor(r() * 6)], warm = h < 60 || h > 300;
    const g = x.createLinearGradient(0, 0, 0, S * .8); g.addColorStop(0, `hsl(${h} 75% ${warm ? 34 : 38}%)`); g.addColorStop(1, `hsl(${warm ? h + 25 : h - 12} 90% 82%)`); x.fillStyle = g; x.fillRect(0, 0, S, S);
    const sx = S * (.25 + r() * .5), sy = S * (.22 + r() * .25); const s = x.createRadialGradient(sx, sy, 0, sx, sy, 190); s.addColorStop(0, "#fffdf0"); s.addColorStop(.2, "#fff6d8"); s.addColorStop(.23, "#fff3"); s.addColorStop(1, "#fff0"); x.fillStyle = s; x.fillRect(0, 0, S, S);
    for (let i = 0; i < 4; i++) {
      const y = S * (.56 + i * .11), a = 60 - i * 8, p = r() * 7, f = .004 + r() * .006; x.beginPath(); x.moveTo(0, S);
      for (let q = 0; q <= S; q += 4) x.lineTo(q, y - Math.sin(q * f + p) * a - Math.sin(q * f * 2.3 + p * 2) * a * .25); x.lineTo(S, S);
      const k = x.createLinearGradient(0, y - a, 0, S); k.addColorStop(0, `hsl(${warm ? h - 20 : 96} ${46 + i * 5}% ${58 - i * 11}%)`); k.addColorStop(1, `hsl(${warm ? h - 40 : 108} 55% ${34 - i * 7}%)`); x.fillStyle = k; x.fill();
    }
    return c;
  };
  RMP.toBlob = canvas => new Promise(done => canvas.toBlob(done, "image/jpeg", .9));

  // Peaks plus a brightness value per slice, for the seek bar. Long mixes are
  // skipped: decoding them would take hundreds of MB.
  RMP.scanWaveform = async (file, seconds) => {
    if (file.size > 9e7 || seconds > 1200) return null;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext; if (!OAC) return null;
    const buf = await new OAC(1, 1, 11025).decodeAudioData(await file.arrayBuffer());
    const d = buf.getChannelData(0), e = buf.numberOfChannels > 1 ? buf.getChannelData(1) : d, n = 900, out = new Float32Array(n * 2), step = d.length / n; let top = .001, low = 0;
    for (let i = 0; i < n; i++) {
      let sum = 0, high = 0, c = 0;
      for (let j = Math.floor(i * step); j < (i + 1) * step && j < d.length; j++, c++) { const v = (d[j] + e[j]) / 2; low += (v - low) * .12; sum += v * v; high += (v - low) * (v - low); }
      out[i * 2] = Math.sqrt(sum / Math.max(1, c)); out[i * 2 + 1] = Math.min(1, Math.sqrt(high / Math.max(sum, 1e-9)) * 1.1); top = Math.max(top, out[i * 2]);
    }
    for (let i = 0; i < n; i++) out[i * 2] /= top; return out;
  };
})();
