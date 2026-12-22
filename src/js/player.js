// The player: playlist, transport, menus, enhancements and window chrome.
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const RMP = window.RMP, audio = $("audio"), fileInput = $("fileInput"), root = document.documentElement;
  const viz = RMP.createViz($("viz")), sound = RMP.createAudio(audio), PRESETS = viz.names;
  const icon = name => `<svg class="glyph" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  document.querySelectorAll("[data-icon]").forEach(el => el.innerHTML = icon(el.dataset.icon));
  const native = window.__TAURI__ && window.__TAURI__.window;
  if (native) document.documentElement.classList.add("native");
  const readSetting = (key, fallback) => {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  };
  function saveSetting(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Private browsing may deny storage. */ }
  }
  function fmt(s) {
    if (!Number.isFinite(s) || s < 0) s = 0;
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  }

  // Track objects keep shuffle history stable when rows are removed.
  let playlist = [], order = [], index = -1, selected = null;
  let shuffle = false, repeatMode = 0, stopped = false, seeking = false;
  let autoplayRequested = false;
  let plVisible = true, savedWidth = null, resizingPlaylist = false;
  const currentTrack = () => playlist[index];
  const label = tr => tr.artist ? `${tr.title} - ${tr.artist}` : tr.title;
  function updateStatus() {
    const tr = currentTrack();
    $("nowPlaying").textContent = !tr ? "Ready" : !audio.paused ? `Playing: ${label(tr)}` :
      stopped || audio.ended ? "Stopped" : "Paused";
    $("playBtn").innerHTML = icon(audio.paused ? "play" : "pause");
    $("playBtn").setAttribute("aria-label", audio.paused ? "Play" : "Pause");
    $("statusTri").style.opacity = audio.paused ? ".4" : "1";
  }
  function updateTitle() {
    const title = currentTrack() ? `${label(currentTrack())} - Windows Media Player` : "Windows Media Player";
    $("windowTitle").textContent = title;
    document.title = title;
    if (native) native.getCurrentWindow().setTitle(title).catch(() => {});
  }
  function shuffled(tracks) {
    const result = tracks.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }
  function rebuildOrder() {
    const tracks = playlist.filter(tr => !tr.failed);
    const tr = currentTrack();
    order = shuffle ? shuffled(tracks.filter(t => t !== tr)) : tracks;
    if (shuffle && tr && !tr.failed) order.unshift(tr);
  }
  const isAudio = f => f.type.startsWith("audio/") || /\.(mp3|m4a|aac|ogg|wav|flac|opus)$/i.test(f.name);
  function loadFiles(files, tags = null) {
    const added = [...files].filter(isAudio)
      .map(f => ({ file: f, title: f.name.replace(/\.[^.]+$/, ""), url: URL.createObjectURL(f), dur: 0, failed: false, ...tags }));
    if (!added.length) return;
    const fresh = !playlist.length;
    playlist.push(...added);
    rebuildOrder();
    added.forEach(probeDuration);
    if (!tags) readAllTags(added);
    renderPlaylist();
    if (fresh) playTrack(playlist.indexOf(order[0]));
    return added;
  }
  async function readAllTags(tracks) {
    for (const tr of tracks) {
      if (!playlist.includes(tr)) continue;
      const { cover, ...text } = await RMP.readTags(tr.file);
      Object.assign(tr, text, { picture: cover, tagged: true });
      renderPlaylist();
      if (tr === currentTrack()) { updateTitle(); updateStatus(); showTrack(tr); }
    }
  }
  // Folders arrive as entries, which must be collected before the event ends.
  async function loadDrop(data) {
    const entries = [...data.items || []].map(i => i.webkitGetAsEntry?.()).filter(Boolean);
    if (!entries.some(e => e.isDirectory)) return loadFiles(data.files);
    const found = [], walk = async entry => {
      if (entry.isFile) return found.push(await new Promise((ok, no) => entry.file(ok, no)));
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
        if (!batch.length) break;
        batch.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        for (const e of batch) await walk(e).catch(() => {});
      }
    };
    for (const e of entries) await walk(e).catch(() => {});
    loadFiles(found);
  }
  async function playSample() {
    const have = playlist.find(tr => tr.sample);
    if (have) return playTrack(playlist.indexOf(have));
    const note = $("sampleNote"), before = note.textContent;
    note.textContent = "Composing…"; $("welcomeSample").disabled = true; $("nowPlaying").textContent = "Composing the sample music…";
    sound.start(); // while the click still counts as permission to make sound
    try {
      const file = await RMP.composeSample();
      const [tr] = loadFiles([file], { ...RMP.sampleTags, sample: true, tagged: true });
      if (currentTrack() !== tr) playTrack(playlist.indexOf(tr));
    } catch { $("nowPlaying").textContent = "The sample music couldn't be made in this browser."; }
    note.textContent = before; $("welcomeSample").disabled = false;
  }

  // Cover, caption and system media controls for the current track.
  let artUrl = null, captionTimer = 0, artJob = 0;
  async function showTrack(tr) {
    const job = ++artJob, card = $("playlist").querySelector(".card");
    card.classList.toggle("empty", !tr); clearTimeout(captionTimer); $("caption").classList.remove("on");
    if (!tr) { $("cardArt").removeAttribute("src"); return; }
    $("cardTitle").textContent = $("capTitle").textContent = tr.title;
    $("cardArtist").textContent = $("capArtist").textContent = tr.artist || "";
    $("cardAlbum").textContent = tr.album || "";
    const canvas = document.createElement("canvas"), S = canvas.width = canvas.height = 1024;
    let blob = tr.picture;
    if (blob) try {
      const url = URL.createObjectURL(blob), img = new Image(); img.src = url; await img.decode(); URL.revokeObjectURL(url);
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      canvas.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, S, S);
    } catch { blob = null; }
    if (!blob) canvas.getContext("2d").drawImage(RMP.drawCover(tr.title), 0, 0, S, S);
    if (job !== artJob) return;
    viz.setCover(canvas);
    const small = document.createElement("canvas"); small.width = small.height = 256; small.getContext("2d").drawImage(canvas, 0, 0, 256, 256);
    const art = await RMP.toBlob(small); if (job !== artJob || !art) return;
    if (artUrl) URL.revokeObjectURL(artUrl);
    $("cardArt").src = artUrl = URL.createObjectURL(art);
    $("caption").classList.add("on"); captionTimer = setTimeout(() => $("caption").classList.remove("on"), 6000);
    if ("mediaSession" in navigator && window.MediaMetadata)
      navigator.mediaSession.metadata = new MediaMetadata({ title: tr.title, artist: tr.artist || "", album: tr.album || "", artwork: [{ src: artUrl, sizes: "256x256", type: "image/jpeg" }] });
  }
  function playTrack(i, autoplay = true) {
    const tr = playlist[i];
    if (!tr || tr.failed) return;
    audio.pause();
    index = i;
    stopped = false;
    autoplayRequested = autoplay;
    audio.src = tr.url;
    audio.load();
    $("welcome").hidden = true;
    audio.playbackRate = audio.defaultPlaybackRate = speed;
    sound.reset(); $("bpm").textContent = "";
    updateTitle();
    updateStatus();
    updateTime();
    renderPlaylist(true);
    showTrack(tr);
    if (autoplay) audio.play().catch(() => {});
  }
  function probeDuration(track) {
    const probe = new Audio();
    const cleanup = () => {
      probe.onloadedmetadata = probe.onerror = null;
      probe.removeAttribute("src");
      probe.load();
    };
    probe.preload = "metadata";
    probe.onloadedmetadata = () => {
      track.dur = Number.isFinite(probe.duration) ? probe.duration : 0;
      cleanup();
      if (playlist.includes(track)) renderPlaylist();
    };
    probe.onerror = cleanup;
    probe.src = track.url;
  }
  function stop() {
    stopped = true;
    autoplayRequested = false;
    audio.pause();
    if (currentTrack() && !currentTrack().failed) audio.currentTime = 0;
    updateTime();
    updateStatus();
  }
  function advance(auto = false, direction = 1, failed = false, autoplay = true) {
    if (!playlist.length) return;
    const route = shuffle ? order : playlist;
    const pos = route.indexOf(currentTrack());
    const tail = direction > 0 ? route.slice(pos + 1) : route.slice(0, Math.max(0, pos)).reverse();
    let next = tail.find(tr => !tr.failed);
    if (!next && (repeatMode === 1 || (!failed && !shuffle && !auto))) {
      if (shuffle) order = shuffled(playlist.filter(tr => !tr.failed));
      const cycle = shuffle ? order : direction > 0 ? playlist : playlist.slice().reverse();
      next = cycle.find(tr => !tr.failed);
    }
    if (next) playTrack(playlist.indexOf(next), autoplay);
    else stop();
  }
  function removeTrack(i) {
    const tr = playlist[i];
    const wasCurrent = tr === currentTrack(), wasPlaying = !audio.paused;
    const route = shuffle ? order : playlist;
    const pos = route.indexOf(tr);
    const successor = route.slice(pos + 1).concat(route.slice(0, pos)).find(t => t !== tr && !t.failed);
    if (wasCurrent) { audio.pause(); audio.removeAttribute("src"); audio.load(); }
    playlist.splice(i, 1);
    order = order.filter(t => t !== tr);
    URL.revokeObjectURL(tr.url);
    if (selected === tr) selected = null;
    if (!playlist.length) return clearPlaylist();
    if (wasCurrent) {
      index = -1;
      if (successor) return playTrack(playlist.indexOf(successor), wasPlaying);
    } else if (i < index) index--;
    updateTitle();
    updateStatus();
    renderPlaylist();
  }
  function clearPlaylist() {
    audio.pause(); audio.removeAttribute("src"); audio.load();
    playlist.forEach(tr => URL.revokeObjectURL(tr.url));
    playlist = []; order = []; index = -1; selected = null; stopped = false; autoplayRequested = false;
    $("welcome").hidden = false; $("bpm").textContent = ""; showTrack(null);
    updateTitle(); updateStatus(); updateTime(); renderPlaylist();
  }
  let dragged = null;
  function moveTrack(tr, before) {
    if (tr === before) return;
    const current = currentTrack(), down = playlist.indexOf(tr) < playlist.indexOf(before);
    playlist.splice(playlist.indexOf(tr), 1);
    playlist.splice(playlist.indexOf(before) + (down ? 1 : 0), 0, tr);
    index = playlist.indexOf(current);
    if (!shuffle) rebuildOrder();
    renderPlaylist();
  }
  function renderPlaylist(scroll = false) {
    const list = $("plList"), oldScroll = list.scrollTop;
    list.replaceChildren();
    if (!playlist.length) {
      const li = document.createElement("li");
      li.className = "pl-empty"; li.textContent = "No tracks. Open or drag in music.";
      list.appendChild(li);
    }
    playlist.forEach((tr, i) => {
      const li = document.createElement("li");
      li.className = "pl-item" + (i === index ? " current" : "") + (selected === tr ? " selected" : "") + (tr.failed ? " failed" : "");
      li.tabIndex = 0;
      li.title = tr.failed ? "Can't play this file" : label(tr);
      li.innerHTML = `<span class="pl-num">${tr.failed ? icon("warning") : i === index ? icon("play") : i + 1}</span>` +
        `<span class="pl-name"><b></b><small></small></span><span class="pl-dur">${tr.dur ? fmt(tr.dur) : "--:--"}</span>` +
        `<button class="pl-x" aria-label="Remove track" title="Remove">${icon("close")}</button>`;
      li.querySelector("b").textContent = tr.title; li.querySelector("small").textContent = tr.artist || "";
      li.draggable = true;
      li.ondragstart = e => { dragged = tr; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", label(tr)); };
      li.ondragend = () => { dragged = null; list.querySelectorAll(".drop").forEach(row => row.classList.remove("drop")); };
      li.ondragover = e => { if (dragged) { e.preventDefault(); list.querySelectorAll(".drop").forEach(row => row.classList.remove("drop")); li.classList.add("drop"); } };
      li.ondrop = e => { if (dragged) { e.preventDefault(); e.stopPropagation(); moveTrack(dragged, tr); dragged = null; } };
      li.onclick = e => {
        if (e.target.closest(".pl-x")) return removeTrack(i);
        selected = tr;
        list.querySelectorAll(".selected").forEach(row => row.classList.remove("selected"));
        li.classList.add("selected");
      };
      li.ondblclick = e => { if (!e.target.closest("button")) playTrack(i); };
      li.onkeydown = e => { if (e.key === "Enter" && !e.target.closest("button")) playTrack(i); };
      list.appendChild(li);
    });
    list.scrollTop = oldScroll;
    if (scroll) list.querySelector(".current")?.scrollIntoView({ block: "nearest" });
    const n = playlist.length, total = playlist.reduce((sum, tr) => sum + tr.dur, 0);
    $("plMeta").textContent = `${n} track${n === 1 ? "" : "s"}${n ? ` · ${fmt(total)}` : ""}`;
  }

  // A failed source is visited only once, even when repeat-all is enabled.
  audio.addEventListener("error", () => {
    const tr = currentTrack();
    if (!tr || audio.getAttribute("src") !== tr.url || tr.failed) return;
    tr.failed = true;
    renderPlaylist();
    advance(true, 1, true, autoplayRequested);
  });
  audio.addEventListener("play", () => { stopped = false; updateStatus(); sound.start(); scan(currentTrack()); });
  audio.addEventListener("pause", updateStatus);
  audio.addEventListener("loadedmetadata", () => {
    if (currentTrack()) currentTrack().dur = Number.isFinite(audio.duration) ? audio.duration : 0;
    updateStatus(); updateTime(); renderPlaylist();
  });
  audio.addEventListener("ended", () => {
    updateStatus();
    if (repeatMode === 2 && currentTrack() && !currentTrack().failed) {
      audio.currentTime = 0; audio.play().catch(() => {});
    } else advance(true);
  });

  // ── Visualization ──
  const screen = $("screen"), storedPreset = readSetting("retro.viz", 0);
  function resize() { const r = screen.getBoundingClientRect(); if (r.width) viz.resize(r.width, r.height, window.devicePixelRatio || 1); }
  new ResizeObserver(resize).observe(screen);
  let director = readSetting("retro.director", false) === true, sinceChange = 0, calmVol = 0;
  function setPreset(value, instant = false) {
    value = (value + PRESETS.length) % PRESETS.length; sinceChange = 0;
    viz.setPreset(value, instant);
    $("presetName").textContent = PRESETS[value] + (director ? " (auto)" : "");
    saveSetting("retro.viz", value); syncMenus();
  }
  function setDirector(on) { director = on; saveSetting("retro.director", on); setPreset(viz.preset); }
  // The director cuts on a beat, sooner when the song lifts or drops.
  function direct(a, dt) {
    sinceChange += dt; const lift = Math.abs(a.vol - calmVol); calmVol += (a.vol - calmVol) * Math.min(1, dt * .4);
    if (director && a.beat > .92 && (sinceChange > 44 || sinceChange > 15 && lift > .11)) {
      let next; do next = Math.floor(Math.random() * PRESETS.length); while (next === viz.preset); setPreset(next);
    }
  }
  let last = performance.now(), fps = 60, tick = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    // Half rate while nothing plays: an open window shouldn't cost a warm laptop.
    if (audio.paused && now - last < 26) return;
    const ms = now - last; last = now; fps += (1000 / Math.max(ms, 1) - fps) * .08;
    const a = sound.update(Math.min(ms / 1000, .1));
    direct(a, ms / 1000);
    viz.frame(ms, a, !audio.paused);
    if (++tick === 3) viz.warm?.();
    if (!seeking && !audio.paused && tick % 4 === 0) { updateTime(); drawWaveform(); }
    if (tick % 30 === 0) {
      $("bpm").textContent = a.bpm && !audio.paused && audio.currentTime > 6 ? `${Math.round(a.bpm)} BPM` : "";
      if (!$("stats").hidden) $("stats").textContent = `${Math.round(fps)} fps\n${viz.size ? viz.size.join(" × ") : "2D"}\nbass ${a.bass.toFixed(2)}\nmid  ${a.mid.toFixed(2)}\nhigh ${a.treb.toFixed(2)}`;
    }
    if (!$("enhance").hidden && tick % 2 === 0) drawEq(a);
  }
  let pointer = null;
  screen.addEventListener("pointermove", e => {
    wake();
    const r = screen.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = 1 - (e.clientY - r.top) / r.height;
    if (pointer) viz.pointer(x, y, x - pointer[0], y - pointer[1]); pointer = [x, y];
  });
  screen.addEventListener("pointerleave", () => pointer = null);

  // ── Full screen: the visualization, with controls that fade away ──
  let full = false, idleTimer = 0;
  function wake() {
    root.classList.remove("asleep"); clearTimeout(idleTimer);
    if (full) idleTimer = setTimeout(() => { if (!$("deck").matches(":hover, :focus-within") && !openMenu) root.classList.add("asleep"); }, 2200);
  }
  function showFull(on) { full = on; root.classList.toggle("full", on); wake(); syncMenus(); }
  async function toggleFull() {
    const on = !full;
    try {
      if (native) await native.getCurrentWindow().setFullscreen(on);
      else if (on) await root.requestFullscreen(); else if (document.fullscreenElement) await document.exitFullscreen();
    } catch { /* Fill the window instead. */ }
    showFull(on);
  }
  document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement && full) showFull(false); });
  document.addEventListener("pointermove", () => { if (full) wake(); });
  screen.addEventListener("dblclick", e => { if (!e.target.closest(".welcome")) toggleFull(); });

  // ── Waveform behind the seek bar ──
  async function scan(tr) {
    if (!tr || tr.wave !== undefined) return drawWaveform();
    tr.wave = null; drawWaveform();
    try { tr.wave = await RMP.scanWaveform(tr.file, tr.dur || audio.duration || 0); } catch { /* Playable but not decodable: keep the plain bar. */ }
    if (tr === currentTrack()) drawWaveform();
  }
  function drawWaveform() {
    const c = $("waveform"), r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (!W) return;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext("2d"), w = currentTrack()?.wave; x.clearRect(0, 0, W, H); if (!w) return;
    const step = 3 * dpr, n = Math.floor(W / step), done = (audio.duration ? audio.currentTime / audio.duration : 0) * n, css = getComputedStyle(root);
    const played = css.getPropertyValue("--wave-on"), ahead = css.getPropertyValue("--wave-off");
    for (let i = 0; i < n; i++) {
      let v = 0; for (let j = Math.floor(i / n * 900); j <= Math.min(899, (i + 1) / n * 900); j++) v = Math.max(v, w[j * 2]);
      const h = Math.max(dpr, Math.pow(v, 1.25) * H); x.fillStyle = i < done ? played : ahead; x.globalAlpha = .55 + .45 * w[Math.floor(i / n * 900) * 2 + 1];
      x.fillRect(i * step, H - h, 2 * dpr, h);
    }
  }

  // ── Enhancements: drag points on the curve, with the live spectrum behind ──
  const EQ_PRESETS = { Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], Rock: [5, 4, 2, -1, -2, -1, 1, 3, 4, 5], Dance: [6, 5, 2, 0, -1, -2, 0, 2, 4, 4], Jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3],
    Classical: [3, 2, 1, 0, 0, 0, -1, -1, 2, 3], Vocal: [-3, -2, -1, 1, 3, 4, 3, 2, 0, -1], "Small speakers": [-6, -2, 4, 4, 1, 0, 1, 2, 3, 2], "Late night": [-4, -2, 0, 1, 2, 2, 1, 0, -1, -3] };
  const savedTone = readSetting("retro.tone", {}), within = (v, lo, hi, d) => Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  let eq = Array.from({ length: 10 }, (_, i) => within(savedTone.eq?.[i], -12, 12, 0)), bassBoost = within(savedTone.bass, 0, 12, 0), width = within(savedTone.width, 0, 2, 1), speed = 1;
  const plot = $("eqPlot"), knobs = sound.EQ_BANDS.map((f, i) => {
    const k = document.createElement("div"), name = f < 1000 ? `${f}` : `${f / 1000}k`; k.className = "eq-knob"; k.tabIndex = 0; k.dataset.name = name;
    k.setAttribute("role", "slider"); k.setAttribute("aria-orientation", "vertical"); k.setAttribute("aria-label", `${name.replace("k", " kilo")}hertz`); k.setAttribute("aria-valuemin", -12); k.setAttribute("aria-valuemax", 12);
    const drag = e => { const r = plot.getBoundingClientRect(); setBand(i, 12 - (e.clientY - r.top - 10) / (r.height - 32) * 24); };
    k.onpointerdown = e => { k.setPointerCapture(e.pointerId); k.onpointermove = drag; e.stopPropagation(); };
    k.onpointerup = k.onpointercancel = () => k.onpointermove = null;
    k.ondblclick = () => setBand(i, 0);
    k.onkeydown = e => { const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); setBand(i, eq[i] + d); } };
    plot.append(k); return k;
  });
  Object.keys(EQ_PRESETS).concat("Custom").forEach(n => $("eqPreset").add(new Option(n)));
  function setBand(i, v) { v = Math.max(-12, Math.min(12, Math.round(v * 2) / 2)); eq = eq.map((x, j) => j === i ? Math.abs(v) < .75 ? 0 : v : x); applyTone(); }
  function applyTone() {
    sound.setTone({ eq, bassBoost, width }); saveSetting("retro.tone", { eq, bass: bassBoost, width });
    knobs.forEach((k, i) => { k.style.left = (i + .5) * 10 + "%"; k.style.top = `calc(10px + (100% - 32px) * ${(12 - eq[i]) / 24})`; k.setAttribute("aria-valuenow", eq[i]); k.title = `${eq[i] > 0 ? "+" : ""}${eq[i]} dB`; });
    $("eqPreset").value = Object.keys(EQ_PRESETS).find(n => EQ_PRESETS[n].every((v, i) => v === eq[i])) || "Custom";
    $("bassBoost").value = bassBoost; $("width").value = width;
  }
  $("eqPreset").onchange = e => { if (EQ_PRESETS[e.target.value]) eq = EQ_PRESETS[e.target.value].slice(); applyTone(); };
  $("bassBoost").oninput = e => { bassBoost = +e.target.value; applyTone(); };
  $("width").oninput = e => { width = +e.target.value; applyTone(); };
  $("speed").oninput = e => { speed = +e.target.value; audio.playbackRate = audio.defaultPlaybackRate = speed; $("speedOut").textContent = speed.toFixed(2) + "×"; };
  $("width").ondblclick = () => { width = 1; applyTone(); };
  $("speed").ondblclick = e => { e.target.value = 1; e.target.oninput(e); };
  const curveHz = Float32Array.from({ length: 160 }, (_, i) => 31 * Math.pow(2, ((i / 159 * 10) - .5) * Math.log2(16000 / 31) / 9));
  function drawEq(a) {
    const c = $("eqCanvas"), r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, W = Math.round(r.width * dpr), H = Math.round(r.height * dpr); if (!W) return;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const x = c.getContext("2d"), top = 10 * dpr, span = H - 32 * dpr, Y = db => top + (12 - db) / 24 * span; x.clearRect(0, 0, W, H);
    x.strokeStyle = "#9fd8ff1c"; x.lineWidth = dpr; x.beginPath(); for (const db of [-12, -6, 0, 6, 12]) { x.moveTo(0, Y(db)); x.lineTo(W, Y(db)); } for (let i = 0; i < 10; i++) { x.moveTo((i + .5) * W / 10, top); x.lineTo((i + .5) * W / 10, top + span); } x.stroke();
    const g = x.createLinearGradient(0, H, 0, 0); g.addColorStop(0, "#1fae5a10"); g.addColorStop(1, "#7cfc9a90"); x.fillStyle = g; x.beginPath(); x.moveTo(0, top + span);
    for (let i = 0; i < 128; i++) x.lineTo(i / 127 * W, top + span - Math.min(1, a.levels[i]) * span * .92); x.lineTo(W, top + span); x.fill();
    const curve = sound.response(curveHz); x.beginPath();
    for (let i = 0; i < 160; i++) { let db; if (curve) db = curve[i]; else { const p = Math.max(0, Math.min(8.999, i / 159 * 10 - .5)), j = Math.floor(p); db = eq[j] + (eq[j + 1] - eq[j]) * (p - j); } const y = Y(Math.max(-14, Math.min(14, db))); if (i) x.lineTo(i / 159 * W, y); else x.moveTo(0, y); }
    x.strokeStyle = "#ffd257"; x.lineWidth = 2 * dpr; x.shadowColor = "#ffb020"; x.shadowBlur = 6 * dpr; x.stroke(); x.shadowBlur = 0;
    x.fillStyle = "#b9cbe0"; x.font = `${9.5 * dpr}px Tahoma, Verdana, sans-serif`; x.textAlign = "center"; knobs.forEach((k, i) => (r.width > 270 || i % 2) && x.fillText(k.dataset.name, (i + .5) * W / 10, H - 6 * dpr));
  }
  function toggleEq() { const on = $("enhance").hidden; $("enhance").hidden = !on; $("eqToggle").classList.toggle("active", on); $("eqToggle").setAttribute("aria-pressed", on); syncMenus(); }
  $("eqToggle").onclick = toggleEq;

  // ── Skins ──
  const SKINS = { "Luna Blue": "blue", "Olive Green": "olive", Silver: "silver", Midnight: "midnight" };
  let skin = Object.values(SKINS).includes(readSetting("retro.skin", "blue")) ? readSetting("retro.skin", "blue") : "blue";
  function setSkin(name) { skin = name; root.dataset.skin = name; saveSetting("retro.skin", name); drawWaveform(); syncMenus(); }

  function updateTime(position = audio.currentTime || 0) {
    const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    const pct = duration ? position / duration * 100 : 0;
    $("seekFill").style.width = pct + "%"; $("seekKnob").style.left = pct + "%";
    $("seek").setAttribute("aria-valuenow", Math.round(pct));
    $("seek").setAttribute("aria-valuetext", fmt(position));
    $("timeText").textContent = `${fmt(position)} / ${fmt(duration)}`;
  }
  audio.addEventListener("timeupdate", () => { if (!seeking) updateTime(); });
  audio.addEventListener("seeked", drawWaveform);
  new ResizeObserver(drawWaveform).observe($("seek"));
  const seek = $("seek"), seekTip = $("seekTip");
  function seekPosition(e, apply = false) {
    const rect = seek.getBoundingClientRect();
    const p = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const position = p * (Number.isFinite(audio.duration) ? audio.duration : 0);
    seekTip.textContent = fmt(position); seekTip.hidden = false;
    seekTip.style.left = Math.max(18, Math.min(rect.width - 18, p * rect.width)) + "px";
    if (apply) {
      if (Number.isFinite(audio.duration)) audio.currentTime = position;
      updateTime(position);
    }
  }
  seek.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    seeking = true; seek.setPointerCapture(e.pointerId); seekPosition(e, true);
  });
  seek.addEventListener("pointermove", e => seekPosition(e, seeking));
  seek.addEventListener("pointerup", e => { if (seeking) seekPosition(e, true); seeking = false; });
  seek.addEventListener("pointercancel", () => { seeking = false; seekTip.hidden = true; updateTime(); });
  seek.addEventListener("pointerleave", () => { if (!seeking) seekTip.hidden = true; });
  seek.addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    if (Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + (e.key === "ArrowRight" ? 5 : -5)));
  });
  const storedVolume = readSetting("retro.volume", .8);
  let volume = typeof storedVolume === "number" && Number.isFinite(storedVolume) ? Math.min(1, Math.max(0, storedVolume)) : .8;
  let muted = readSetting("retro.muted", false) === true;
  audio.volume = volume; audio.muted = muted;
  function setVolume(level, mute) {
    volume = Math.min(1, Math.max(0, level)); muted = mute;
    // Until the graph exists (or if Web Audio is missing), the element is the only control.
    if (!sound.setLevel(muted ? 0 : volume)) { audio.volume = volume; audio.muted = muted; }
    updateVolume();
  }
  sound.setLevel(muted ? 0 : volume);
  function updateVolume() {
    const pct = volume * 100;
    $("vfill").style.width = pct + "%"; $("volKnob").style.left = pct + "%";
    $("volbar").setAttribute("aria-valuenow", Math.round(pct));
    $("muteBtn").innerHTML = icon(muted || !volume ? "mute" : "volume");
    $("muteBtn").setAttribute("aria-pressed", muted);
    $("muteBtn").setAttribute("aria-label", muted ? "Unmute" : "Mute");
    saveSetting("retro.volume", volume); saveSetting("retro.muted", muted);
  }
  function changeVolume(delta) { setVolume(volume + delta, false); }
  const volbar = $("volbar");
  let volDragging = false;
  function dragVolume(e) {
    const rect = volbar.getBoundingClientRect();
    setVolume((e.clientX - rect.left) / rect.width, false);
  }
  volbar.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    volDragging = true; volbar.setPointerCapture(e.pointerId); dragVolume(e);
  });
  volbar.addEventListener("pointermove", e => { if (volDragging) dragVolume(e); });
  volbar.addEventListener("pointerup", e => { if (volDragging) dragVolume(e); volDragging = false; });
  volbar.addEventListener("pointercancel", () => volDragging = false);
  volbar.addEventListener("keydown", e => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault(); changeVolume(["ArrowRight", "ArrowUp"].includes(e.key) ? .05 : -.05);
  });

  $("playBtn").onclick = () => {
    if (!playlist.length) return fileInput.click();
    if (audio.paused) {
      if (!currentTrack() || currentTrack().failed) {
        const next = (shuffle ? order : playlist).find(tr => !tr.failed);
        if (next) playTrack(playlist.indexOf(next));
      } else { autoplayRequested = true; audio.play().catch(() => {}); }
    } else { autoplayRequested = false; audio.pause(); }
  };
  $("stopBtn").onclick = stop;
  $("nextBtn").onclick = () => advance();
  $("prevBtn").onclick = () => {
    if (audio.currentTime > 3) { audio.currentTime = 0; updateTime(); }
    else advance(false, -1);
  };
  $("shuffleBtn").onclick = () => {
    shuffle = !shuffle; rebuildOrder();
    $("shuffleBtn").classList.toggle("active", shuffle);
    $("shuffleBtn").setAttribute("aria-pressed", shuffle);
    $("shuffleBtn").title = `Shuffle: ${shuffle ? "on" : "off"}`; syncMenus();
  };
  $("repeatBtn").onclick = () => {
    repeatMode = (repeatMode + 1) % 3;
    $("repeatBtn").innerHTML = icon(repeatMode === 2 ? "repeat-one" : "repeat");
    $("repeatBtn").classList.toggle("active", repeatMode !== 0);
    $("repeatBtn").setAttribute("aria-pressed", repeatMode !== 0);
    $("repeatBtn").title = `Repeat: ${["off", "all", "one"][repeatMode]}`;
    $("repeatBtn").setAttribute("aria-label", $("repeatBtn").title); syncMenus();
  };
  $("muteBtn").onclick = () => setVolume(volume, !muted);
  $("plClear").onclick = clearPlaylist;
  $("plToggle").onclick = async () => {
    if (resizingPlaylist) return;
    resizingPlaylist = true;
    const paneWidth = $("playlist").getBoundingClientRect().width + 4;
    plVisible = !plVisible;
    $("playlist").classList.toggle("hidden", !plVisible);
    $("plToggle").classList.toggle("active", plVisible);
    $("plToggle").setAttribute("aria-pressed", plVisible); syncMenus();
    try {
      if (!native) return;
      const win = native.getCurrentWindow();
      if (await win.isMaximized()) { savedWidth = null; return; }
      const scale = await win.scaleFactor(), size = await win.innerSize();
      const width = size.width / scale, height = size.height / scale;
      if (!plVisible) {
        savedWidth = width;
        await win.setSize(new native.LogicalSize(Math.max(360, width - paneWidth), height));
      } else if (savedWidth !== null) {
        await win.setSize(new native.LogicalSize(savedWidth, height)); savedWidth = null;
      }
    } catch { /* Browser mode and unavailable native controls leave the layout usable. */ }
    finally { resizingPlaylist = false; }
  };
  $("presetPrev").onclick = () => setPreset(viz.preset - 1);
  $("presetNext").onclick = () => setPreset(viz.preset + 1);
  fileInput.onchange = e => { loadFiles(e.target.files); fileInput.value = ""; };
  $("fullBtn").onclick = toggleFull;
  $("welcomeOpen").onclick = () => fileInput.click();
  $("welcomeSample").onclick = playSample;
  $("welcomeSample").onpointerenter = () => RMP.composeSample().catch(() => {}); // a head start
  ["dragover", "drop"].forEach(type => document.addEventListener(type, e => {
    e.preventDefault(); if (type === "drop") loadDrop(e.dataTransfer);
  }));

  const command = (label, action, shortcut = "", check = null) => ({ label, action, shortcut, check });
  const click = id => () => $(id).click();
  const menus = {
    File: [command("Open…", () => fileInput.click(), "Ctrl/⌘+O"), command("Play Sample Music", playSample), command("Clear Playlist", clearPlaylist), null,
      ...(native ? [command("Exit", () => window.__TAURI__.core.invoke("quit").catch(() => {}), "⌘Q")] : [])],
    View: [command("Now Playing List", click("plToggle"), "Ctrl/⌘+L", () => plVisible),
      { label: "Visualizations", children: PRESETS.map((name, i) => command(name, () => setPreset(i), String(i + 1), () => viz.preset === i)), radio: true },
      command("Change with the Music", () => setDirector(!director), "D", () => director),
      { label: "Skin Chooser", children: Object.entries(SKINS).map(([name, id]) => command(name, () => setSkin(id), "", () => skin === id)), radio: true }, null,
      command("Full Screen", toggleFull, "F", () => full),
      command("Statistics", () => { $("stats").hidden = !$("stats").hidden; syncMenus(); }, "", () => !$("stats").hidden)],
    Play: [command("Play/Pause", click("playBtn"), "Space"), command("Stop", stop, "Ctrl/⌘+S"),
      command("Previous", click("prevBtn"), "Ctrl/⌘+B"), command("Next", click("nextBtn"), "Ctrl/⌘+F"), null,
      command("Shuffle", click("shuffleBtn"), "Ctrl/⌘+H", () => shuffle),
      command("Repeat", click("repeatBtn"), "Ctrl/⌘+T", () => repeatMode !== 0), null,
      command("Volume Up", () => changeVolume(.05), "F9"), command("Volume Down", () => changeVolume(-.05), "F8"),
      command("Mute", click("muteBtn"), "F7", () => muted)],
    Tools: [command("Enhancements", toggleEq, "E", () => !$("enhance").hidden),
      command("Reset Enhancements", () => { eq = EQ_PRESETS.Flat.slice(); bassBoost = 0; width = 1; applyTone(); $("speed").value = 1; $("speed").oninput({ target: $("speed") }); })],
    Help: [command("About Retro Media Player", () => $("aboutDialog").showModal())]
  };
  let openMenu = null;
  const checks = [];
  function syncMenus() {
    checks.forEach(({ button, item }) => {
      const checked = !!item.check(); button.classList.toggle("checked", checked);
      button.setAttribute("aria-checked", checked);
    });
  }
  function closeMenus(focus = false) {
    if (!openMenu) return;
    const top = openMenu.querySelector(".menu-top");
    openMenu.classList.remove("open"); openMenu.querySelector(".dropdown").hidden = true;
    top.setAttribute("aria-expanded", "false"); openMenu = null;
    if (focus) top.focus();
  }
  function showMenu(menu, focus = false) {
    closeMenus(); openMenu = menu; menu.classList.add("open");
    menu.querySelector(".dropdown").hidden = false;
    menu.querySelector(".menu-top").setAttribute("aria-expanded", "true"); syncMenus();
    if (focus) menu.querySelector(".menu-item:not(:disabled)")?.focus();
  }
  function buildItems(items, radio = false) {
    const panel = document.createElement("div"); panel.className = "dropdown"; panel.setAttribute("role", "menu");
    items.forEach(item => {
      if (!item) { panel.appendChild(document.createElement("hr")); return; }
      const button = document.createElement("button"); button.className = "menu-item";
      button.setAttribute("role", item.check ? radio ? "menuitemradio" : "menuitemcheckbox" : "menuitem");
      const label = document.createElement("span"); label.textContent = item.label; button.appendChild(label);
      const shortcut = document.createElement("span"); shortcut.className = "shortcut";
      shortcut.textContent = item.children ? "" : item.shortcut; button.appendChild(shortcut);
      if (item.check) checks.push({ button, item });
      if (item.children) {
        shortcut.innerHTML = icon("right"); button.setAttribute("aria-haspopup", "menu");
        const wrap = document.createElement("div"); wrap.className = "submenu-wrap"; wrap.appendChild(button);
        const sub = buildItems(item.children, item.radio); sub.classList.add("submenu"); wrap.appendChild(sub); panel.appendChild(wrap);
        button.onclick = () => sub.querySelector("button")?.focus();
      } else {
        button.disabled = !item.action;
        button.onclick = () => { closeMenus(); item.action?.(); syncMenus(); };
        panel.appendChild(button);
      }
    });
    return panel;
  }
  Object.entries(menus).forEach(([name, items]) => {
    const menu = document.createElement("div"); menu.className = "menu";
    const top = document.createElement("button"); top.className = "menu-top"; top.textContent = name;
    top.setAttribute("aria-haspopup", "menu"); top.setAttribute("aria-expanded", "false");
    const panel = buildItems(items); panel.hidden = true; menu.append(top, panel); $("menubar").appendChild(menu);
    top.onclick = () => openMenu === menu ? closeMenus() : showMenu(menu);
    top.onpointerenter = () => { if (openMenu && openMenu !== menu) showMenu(menu); };
    top.onkeydown = e => { if (e.key === "ArrowDown") { e.preventDefault(); showMenu(menu, true); } };
  });
  document.addEventListener("pointerdown", e => { if (!e.target.closest(".menubar")) closeMenus(); });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") { if (full && !openMenu) toggleFull(); closeMenus(true); return; }
    if ($("aboutDialog").open || e.target.closest("input:not([type=range]), select, textarea, [contenteditable=true]")) return;
    if (openMenu && ["ArrowDown", "ArrowUp"].includes(e.key)) {
      const panel = e.target.closest(".dropdown");
      if (!panel) return;
      const buttons = [...panel.querySelectorAll(":scope > .menu-item:not(:disabled), :scope > .submenu-wrap > .menu-item")];
      const pos = buttons.indexOf(document.activeElement), delta = e.key === "ArrowDown" ? 1 : -1;
      buttons[(pos + delta + buttons.length) % buttons.length]?.focus(); e.preventDefault(); return;
    }
    if (e.repeat) return;
    if (e.code === "Space") {
      if (e.target.closest("button, input, [role=slider]")) return;
      e.preventDefault(); $("playBtn").click(); return;
    }
    const shortcuts = { o: () => fileInput.click(), l: click("plToggle"), s: stop, b: click("prevBtn"),
      f: click("nextBtn"), h: click("shuffleBtn"), t: click("repeatBtn") };
    const plain = { v: () => setPreset(viz.preset + (e.shiftKey ? -1 : 1)), f: toggleFull, e: toggleEq, d: () => setDirector(!director) };
    if (/^[1-8]$/.test(e.key) && PRESETS[e.key - 1]) plain[e.key] = () => setPreset(e.key - 1);
    const action = (e.ctrlKey || e.metaKey) ? shortcuts[e.key.toLowerCase()] : !e.altKey && plain[e.key.toLowerCase()] ||
      { F9: () => changeVolume(.05), F8: () => changeVolume(-.05), F7: click("muteBtn") }[e.key];
    if (action) { e.preventDefault(); closeMenus(); action(); }
  });
  // Mouse clicks should leave Space available for playback; keyboard focus stays visible.
  document.addEventListener("click", e => { if (e.detail && e.target.closest("button")) e.target.closest("button").blur(); });
  if ("mediaSession" in navigator) for (const [name, action] of Object.entries({
    play: () => { if (audio.paused) $("playBtn").click(); }, pause: () => { if (!audio.paused) $("playBtn").click(); },
    previoustrack: click("prevBtn"), nexttrack: click("nextBtn"), stop }))
    try { navigator.mediaSession.setActionHandler(name, action); } catch { /* Not every WebView knows every action. */ }
  setSkin(skin); applyTone(); showTrack(null);
  setPreset(Number.isInteger(storedPreset) && PRESETS[storedPreset] ? storedPreset : 0, true);
  updateVolume(); updateStatus(); updateTitle(); renderPlaylist(); resize();
  requestAnimationFrame(frame);
})();

// Native controls are optional so opening this file directly still works.
(() => {
  const tw = window.__TAURI__ && window.__TAURI__.window;
  if (!tw) return;
  const $ = id => document.getElementById(id);
  const win = tw.getCurrentWindow();
  async function updateMaximize() {
    try {
      const maximized = await win.isMaximized();
      $("maxBtn").innerHTML = `<svg class="glyph" aria-hidden="true"><use href="#i-${maximized ? "restore" : "max"}"/></svg>`;
      $("maxBtn").setAttribute("aria-label", maximized ? "Restore" : "Maximize");
    } catch { /* The web preview has no native window. */ }
  }
  async function toggleMaximize() {
    try { (await win.isMaximized()) ? await win.unmaximize() : await win.maximize(); await updateMaximize(); } catch {}
  }
  $("titlebar").addEventListener("mousedown", e => {
    if (e.button === 0 && !e.target.closest("button")) win.startDragging().catch(() => {});
  });
  $("titlebar").addEventListener("dblclick", e => { if (!e.target.closest("button")) toggleMaximize(); });
  $("minBtn").onclick = () => win.minimize().catch(() => {});
  $("maxBtn").onclick = toggleMaximize;
  $("closeBtn").title = "Close the window (music keeps playing)";
  $("closeBtn").onclick = () => win.close().catch(() => {});
  window.addEventListener("resize", updateMaximize);
  updateMaximize();
})();
