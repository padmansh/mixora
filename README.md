# Mixora

Personal AI DJ for your own Bollywood and Hollywood library. Desktop only: macOS, with a Windows build.

## Stack

- Electron + electron-vite
- TypeScript throughout, React in the renderer
- Tailwind CSS v4
- Three.js (home record), Vitest (planner and pure modules)
- Web Audio with Signalsmith Stretch (MIT) for time-stretch; ffmpeg decodes songs
- electron-builder (ad-hoc signed macOS .dmg, unsigned Windows installer)

## Layout

```
src/
  main/       Electron main process (scanner, jobs, planner, store, file protocol)
  preload/    Typed bridge; the only place the renderer reaches Electron
  renderer/   React app (home record, DJ screen, library, audio engine)
  shared/     Types and pure code shared by all three; no Electron or Node imports
analysis/     Python: library index, cover atlas, per-song analysis
data/         Generated: library.json, atlas.jpg, songs/<id>/ (not in git)
docs/         mixing-logic.html
```

## Setup

Requires Node 22 (`nvm use`).

```bash
npm install
npm run dev        # run the app with HMR
npm test           # vitest
npm run typecheck
npm run build:dist # Mac .dmg (Apple Silicon and Intel) and Windows setup .exe in dist/
npm run build:mac  # just the Mac .dmg files
npm run build:win  # just the Windows installer
```

The icons come from the design canvas: `build/icon.icns` (Mac), `build/icon.ico`
(Windows, with the thicker-stroke favicon at 16-32 px) and `resources/icon.png`.

A packaged app reads its library from the app-data folder, not `data/`:
`~/Library/Application Support/Mixora/library` on a Mac,
`%APPDATA%\Mixora\library` on Windows (or wherever `MIXORA_DATA` points). On this
Mac that folder is a link to `data/`. Songs are played from the absolute
`audioPath` in `library.json`, through ffmpeg (Homebrew's, or `MIXORA_FFMPEG`, or
`ffmpeg` on the PATH).

## Library and analysis

Needs `brew install uv cmake ffmpeg`.

```bash
cd analysis
./setup.sh                                   # one-time: pinned Python 3.11 environment
uv run --no-project --with pillow python build_library.py   # index songs, build the cover atlas
.venv/bin/python analyze.py --all            # analyse every song not done yet (resumable)
.venv/bin/python analyze.py --ids 1529568809 # or just some
.venv/bin/python analyze.py --all --rederive  # re-run only the rules on analysed songs (minutes)
.venv/bin/python report.py                   # one line per analysed song
```

Songs are stored as FLAC, 44.1 kHz/16-bit (the downloader writes that format;
Mixora plays everything at 44.1 kHz anyway).

`build_library.py` reads the downloader's `cache.json` and `enriched.json` from
`~/Downloads/mds/music-meta` and writes `data/library.json` and `data/atlas.jpg`.
Songs and covers are read in place.

`analyze.py` writes `data/songs/<id>/analysis.json`, `waveform.bin` and four Opus
stems, then merges BPM, key and status into `library.json`. The app reloads
`library.json` whenever it changes.

## Another Mac

```bash
analysis/.venv/bin/python analysis/make_pack.py   # pack/library: library.json, atlas, covers,
                                                  # analysis, waveforms and the FLACs (~15 GB)
npm run build:mac                                 # the app, ~130 MB
```

Copy `pack/library` to the other Mac (or upload it), install the app, and put the
folder at `~/Library/Application Support/Mixora/library` (or link it there) before
opening Mixora. Paths inside a pack are relative, so it works wherever it sits.
ffmpeg is optional: without it the app decodes with macOS's built-in `afconvert`.
`npm run build:mac-library` builds a single .dmg with the pack inside instead.

## Mixing lab

Click **Lab** on the home screen. Pick the song playing (A) and the one coming
in (B), where A leaves, and a move, then **Play transition**. A starts a few
bars before the move so you hear it land. The panel shows B's speed change,
key relation, beat-fit error, bars where both sing, and every rule the pair
breaks; while it plays, `sync` is how far B's beats are from A's, in ms.

Audio is decoded by ffmpeg in the main process (`dj://song/<id>/pcm`, Chromium
cannot read AIFF) and time-stretched with Signalsmith Stretch in an AudioWorklet.
The transition plans are pure functions in `src/shared/mix`, covered by
`npm test`.

## Auto DJ

Open a song's card on the record and press **Start set here**, or go to the DJ
screen (click the now-playing bar) and **Start a random set**. The DJ screen
shows both songs' waveforms scrolling on the outgoing song's clock, what plays
now and next, and Stop, Skip (next bar line: a 4-bar blend if the pair allows
it, else an echo out), Shuffle (a brake or backspin into a random song) and
Reset played list. Played songs stay out until the app restarts.

The set session (`src/shared/mix/session.ts`, run in the main process by
`src/main/set.ts`) picks the next song, and the planner (`planner.ts`) the move; `src/renderer/src/audio/set.ts`
loads it and runs the move on the beat.

`npm run simulate [songs]` plays a set on paper over the real library and
prints which moves it chose, how long songs played, and how often it blended.
