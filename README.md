# Retro Media Player

The XP-era media player as you remember it, not as it was. The window is all glossy
Luna chrome and classic menus; inside it is a WebGL2 HDR visualization engine, a real
equalizer and a song that is synthesized from code. It plays your own files, and
nothing is ever uploaded. Packaged as a **native macOS app** with
[Tauri 2](https://tauri.app).

![Green Hill at night, with the song's spectrogram glowing in the grass](docs/screenshot.png)

No dependencies, no build step, no external requests, no image or audio assets: the
frontend is plain HTML, CSS and JavaScript.

## Visualizations

![Nine frames: Green Hill at noon, dusk and night, Lightning, Ink, Ferrofluid, Kaleidosphere, Stardust and Bars](docs/visualizations.jpg)

| Key | Name | What it does |
|---|---|---|
| 1 | Reverie : Green Hill | The hill from the old desktop, ray-marched. Sound travels away from you through the grass, and **the track's length is one day**: noon at the start, sunset, then stars, with the last 8 seconds of spectrogram glowing on the hill |
| 2 | Ambience : Lightning | The original preset, remade: 15 bolts, each tied to its own frequency band |
| 3 | Alchemy : Ink | A fluid simulation (vorticity confinement, 22 pressure iterations) stirred by the music, and by your mouse |
| 4 | Plenoptic : Ferrofluid | 210 chrome spikes on a Fibonacci sphere, one frequency band each |
| 5 | Battery : Kaleidosphere | A feedback field that warps itself, folded into mirrors |
| 6 | Cover : Stardust | The album cover as up to 176,000 grains |
| 7 | Bars and Waves : Bars | Falling peak caps, on a glossy floor |
| 8 | Bars and Waves : Scope | A phosphor tube: the faster the beam moves, the dimmer it gets. Splits into left and right for stereo |

## Run it

```bash
make dev      # cargo tauri dev — live window, hot-reloads the frontend
make build    # release .app + .dmg → src-tauri/target/release/bundle/
```

The frontend also opens directly in any browser (`open src/index.html`) — the
native window controls just no-op there.

## How it's wired

- **XP-style chrome**: the frameless Luna titlebar uses inline SVG window controls,
  supports dragging and double-click maximize, and shows the loaded track in both
  the player and native window title. Rounded top corners use a transparent Tauri
  window (`transparent: true`, `macOSPrivateApi: true` on macOS, which also needs the
  `macos-private-api` feature on the `tauri` crate in `Cargo.toml`); browser mode keeps
  a dark backdrop. No Microsoft or Windows logos are included.
- **Closing keeps playing**: the close button hides the window (`src-tauri/src/lib.rs`), a
  click on the Dock icon brings it back, and Cmd+Q or *File → Exit* quits.
- **`dragDropEnabled: false`**: lets HTML5 drag-and-drop load local audio files and folders.
- **Load music**: use the *Music Tasks* pane, *File → Open…*, Ctrl/Command+O, or drag
  files or folders in. It accepts mp3, m4a, aac, wav, flac, ogg and opus, but playback
  depends on the macOS WebView, so a format it can't decode is marked as failed and skipped.
- **Tags** (`js/tags.js`): title, artist, album and cover are read from ID3v2, FLAC and MP4.
  "Latin-1" ID3 tags that really hold UTF-8 or GBK are detected. A track without a cover
  gets a small landscape drawn from its title.
- **Sample music** (`js/sample.js`): *Green Hill, 2004* is stored as notes, and a small
  synthesizer in a worker renders it to a WAV on demand (about 3 s). It does its own DSP
  because an `OfflineAudioContext` took over a minute with this many notes.
- **Engine** (`js/viz.js`, `js/shaders.js`): scenes render in linear HDR, then get bloom,
  tone mapping and dither. Changing preset dissolves between two live scenes. Render
  scale drops when frames run long and creeps back; shaders compile in parallel right
  after launch; nothing playing means half the frame rate. Without WebGL2 it falls back
  to 2D bars.
- **Analysis** (`js/analysis.js`): 128 log-spaced bands with automatic gain, beats from
  spectral flux, and tempo by autocorrelation (shown once two readings agree).
- **Enhancements** (E): a ten-band equalizer you drag on its real response curve, bass
  boost, stereo width and play speed. The preamp makes room for the largest boost, so
  turning a band up can't clip.
- **Menus**: View has the visualizations, *Change with the Music* (D: cuts on a beat when
  the song lifts or drops), four skins, full screen and statistics.
- **Full screen** (F, or double-click the picture): controls fade out after two seconds.
- **Waveform**: decoded at 11 kHz for the seek bar. Files over 20 minutes or 90 MB keep
  the plain bar, since decoding them would take hundreds of MB.
- **Playlist**: single-click selects a row; double-click (or Enter) plays it.
  Drag rows to reorder them. The playing row scrolls into view. Hover to remove one,
  or use Clear. Failed files show a warning and are skipped automatically.
  Removing the current track preserves paused playback. The list toggle restores
  the exact native window width after hiding it and never resizes maximized windows.
- **Transport**: the seek bar and glossy playback controls span the full window.
  Drag either seek or volume knobs; hovering the seek bar previews the time.
  Previous restarts a track after three seconds. Volume and mute persist locally.
- **Volume goes through a Web Audio gain node**: the `<audio>` element feeds the
  visualizer's analyser, and WebKit ignores the element's own `volume` and `muted`
  once it does, so the slider and mute drive a `GainNode` placed after the analysers
  (the visualizer stays lively at low volume).
- **Shuffle / repeat**: Fisher–Yates shuffle creates an order that Next and Previous
  both follow. Shuffle stops at the end with repeat off; repeat-all reshuffles for
  the next pass. Repeat cycles off → all → one. Failed tracks cannot create a loop.
- **Keyboard**: Space plays/pauses. V or 1–8 changes visualization (Shift+V goes back). Ctrl/Command+L toggles the list; +S stops;
  +B/+F go previous/next; +H toggles shuffle; +T cycles repeat. F9/F8 adjust
  volume and F7 mutes (hold fn on a Mac keyboard, where those keys default to media
  controls). Focused sliders also accept arrow keys. Escape closes menus
  and leaves full screen;
  keyboard-focused buttons retain their normal Space activation.

## Project layout

```
src/                 the player: index.html, style.css and js/ (plain scripts, no modules,
                     so it also runs from file://)
docs/                README images
src-tauri/           the Tauri shell
  tauri.conf.json    window + bundle config
  src/               minimal Rust (hides the window on close, quits on Exit)
  capabilities/      window permissions (drag/minimize/maximize/close)
  icons/             app icon set (generated by `cargo tauri icon`)
.github/workflows/   CI: tag a release → build & publish the .dmg
```

## Releasing a `.dmg` via CI

Push a version tag and GitHub Actions builds the macOS `.dmg` and attaches it to
a public GitHub Release (`.github/workflows/release-macos.yml`):

```bash
git tag v0.1.0
git push origin v0.1.0
```

## Replacing the icon

```bash
make icon SRC=path/to/icon-1024.png   # regenerates the full icons/ set
```

## Who pays

Hobby: no buyer.

## License

MIT — see [LICENSE](LICENSE).
