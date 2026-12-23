# AGENTS.md

Zero-build, single-file web app (`index.html`, WebGL 1.0 + Web Audio, no npm dependencies). Tests use Node 22+ built-ins.

## Context & Token Discipline
- **Never read large files wholesale.** Search by symbol (`Select-String`, first 20 matches by default). Read only the needed window of `index.html` (typically 50–200 lines).
- **Never print embedded audio or Base64** (`<script id="piano-samples">`), including in search results and diffs. Skip payloads before display. Cap other output lines at 500 characters.
- **Ignore unless explicitly asked:** `*.wav`, `tests/corpus/`, `intervalltrainer-testsuite-*.json`, `debug.html`, `corpus.html`.
- **Docs on demand only (progressive disclosure):** Only open `README.md`, `UMSETZUNGSPLAN.md`, `SPHAERENHARMONIE.md`, or `PRUEFPROTOKOLL.md` if the task specifically references them.
- Reuse current excerpts. Skip broad scans and repeated output. After edits, prefer `git diff --stat` followed by targeted diffs. Keep updates brief.
- **Minimal edits:** Use targeted replacements; keep zero-allocation patterns in audio/WebGL hot loops.

## `index.html` Map (search by `<script id="...">` or symbol)
- `<style>` / `<body>`: layout, theme CSS vars (`--paper`, `--accent`, `--glow`), dialogs.
- `training-model`: `STAGES`, `SCALE`, `curriculum`, `Training`, profile/history validation.
- `pitch-analysis`: `Yin`, `Spectrum`, `RoomFilter`, `SpectralOnsets`, `RingingSpectrum`, `CleanEchoCanceller`, `PitchTracker`.
- `browser-audio`: `renderReference`, `workletSource`, `PracticeAudio`.
- `flight-recorder`: diagnostic WAV encoding/export.
- `testsuite-engine`: in-browser audio test runner.
- `application`: UI wiring, `SPHERES` palette, `createArmillary3D` (raw WebGL 1.0 rings/sphere/glow).

## Verification (run proportionally)
- Report summaries and failures only. Preserve exit codes and failure details when filtering logs.
- **Single logic/audio test (fast):** `node --test --test-name-pattern="<pattern>" tests/check.mjs`
- **Full unit/DSP suite (~60 s):** `node tests/check.mjs` — only after changes to `training-model`, `pitch-analysis`, `browser-audio`, `flight-recorder`, or `testsuite-engine`.
- **Important:** `tests/check.mjs` skips `<script id="application">`. For UI/CSS/WebGL changes, do not run `check.mjs` as the sole check; verify with `node tests/browser.mjs` or a targeted headless Chrome CDP check (`--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader` for WebGL).
- **Heavy benchmarks** (`tests/analyze-corpus.mjs`, `tests/benchmark-variants.mjs`, `tests/real-stress.mjs`, `tests/audio-matrix.mjs`): run only on DSP changes or explicit request.

## Environment Gotchas
- Windows PowerShell 5.1: no `&&`, `grep`, `head`, `tail` — use `;`, `Select-String`, `Select-Object`.
- Do not add build tools, bundlers, or external dependencies without asking.
