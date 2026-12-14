import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const scripts = ['training-model', 'pitch-analysis', 'browser-audio'].map(id =>
  html.split('<script id="' + id + '">')[1].split('</script>')[0]);
const { PitchTracker, DEFAULT_PREFERENCES: prefs, ANALYSIS_INTERVAL, CAPTURE_SIZE, responseDecision, midiToHz, renderReference, SOUND } =
  vm.runInThisContext(['(() => {', ...scripts, 'return {PitchTracker,DEFAULT_PREFERENCES,ANALYSIS_INTERVAL,CAPTURE_SIZE,responseDecision,midiToHz,renderReference,SOUND}})()'].join('\n'));

// Approximate the Web Audio biquads and the worklet's group averaging at the native rate.
function filter(samples, rate, hz, high) {
  const angle = 2 * Math.PI * hz / rate;
  const c = Math.cos(angle), alpha = Math.sin(angle) / (2 * 10 ** (.707 / 20));
  const b = (1 + (high ? c : -c)) / 2;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = (b * (x + (high ? -2 : 2) * x1 + x2) + 2 * c * y1 - (1 - alpha) * y2) / (1 + alpha);
    samples[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
}

// Approximate onset markers from spectral flux. The legato turn repeats C6.
const up = [53, 57, 60, 64, 67, 71, 74, 77, 81, 84];
const down = up.toReversed();
const thirds = [...up, ...down, ...up, ...down.slice(1)];
const thirdTimes = [
  2.03, 4.81, 6.68, 8.63, 11.10, 12.87, 14.65, 16.33, 18.19, 19.85,
  21.94, 23.28, 24.72, 26.09, 27.41, 28.79, 30.10, 31.45, 32.92, 34.47,
  38.90, 40.06, 41.25, 42.35, 44.04, 45.44, 46.74, 48.02, 49.54, 51.20,
  53.30, 54.00, 54.74, 55.45, 56.26, 56.88, 57.80, 58.52, 60.21,
];

// Manual labels checked against the spectra. Never passed to the blind detector.
const series = process.argv.includes('--series');
const seriesTimes = [
  2.40, 3.65, 4.90, 6.05, 6.93, 7.61, 8.29, 8.91,
  10.40, 11.27, 12.13, 13.01, 13.52, 14.04, 14.58, 15.23,
  17.97, 19.15, 20.42, 21.89, 22.53, 23.12, 23.73, 24.36,
  25.86, 26.85, 27.78, 28.86, 29.37, 29.83, 30.39, 31.12,
  35.26, 36.88, 38.64, 40.09, 40.89, 41.57, 42.25, 42.97,
  44.68, 45.64, 46.59, 48.19, 48.76, 49.39, 50.01, 50.64,
  56.82, 58.43, 59.69, 61.10, 61.84, 62.44, 63.10, 63.74,
  65.60, 66.58, 67.54, 68.67, 69.31, 69.88, 70.48, 71.12,
  73.35, 74.57, 75.99, 77.36, 78.22, 78.98, 79.74, 80.59,
];
const times = series ? seriesTimes : thirdTimes;
const notes = series ? times.map((_, i) => [53, 60, 67, 71, 72, 74, 76, 77][i % 8]) : thirds;

function decode(path, rate) {
  const bytes = execFileSync(process.env.FFMPEG || 'ffmpeg', [
    '-v', 'error', '-i', path, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-',
  ], { maxBuffer: 32 << 20 });
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
}

function downsample(raw, rate, stride) {
  filter(raw, rate, 36, true);
  filter(raw, rate, 3900, false);
  const mic = new Float32Array(Math.floor(raw.length / stride));
  for (let i = 0; i < mic.length; i++) {
    let sum = 0;
    for (let j = 0; j < stride; j++) sum += raw[i * stride + j];
    mic[i] = sum / stride;
  }
  return mic;
}

function replay(mic, rate, offset, guided, echo, stride) {
  const tracker = new PitchTracker(rate);
  tracker.configure(prefs);
  const events = [];
  let index = 0;
  // Mix the app's actual cue with a direct path and five delayed reflections.
  function prompt(time) {
    const start = time + .012;
    const base = midiToHz(notes[index] ?? 60);
    const duration = prefs.cueDurationMs / 1000;
    tracker.cue({ start, end: start + duration, base, frequencies: [base], pureCue: true });
    if (!echo) return;
    const raw = renderReference(base, SOUND.pure, rate * stride, duration, prefs.cueReleaseMs / 1000);
    const samples = downsample(raw, rate * stride, stride);
    for (const [delay, gain] of [[.055, 1], [.073, .35], [.102, -.22], [.143, .12], [.195, -.06], [.24, .025]]) {
      const first = Math.round((start + delay) * rate);
      for (let j = 0; j < samples.length && first + j < mic.length; j++) {
        mic[first + j] += samples[j] * gain * echo;
      }
    }
  }
  if (guided) prompt(0);
  else tracker.cue({ start: 0 });
  for (let end = CAPTURE_SIZE + offset; end <= mic.length; end += Math.round(rate * ANALYSIS_INTERVAL)) {
    const time = end / rate;
    if (time < tracker.prompt.start) continue;
    const obs = tracker.process(mic.subarray(end - CAPTURE_SIZE, end), time);
    if (!tracker.prompt.gateOpen || obs.midi === undefined) continue;
    const midi = Math.round(obs.midi);
    // Blind replay gives every detected pitch the shorter correct-answer threshold.
    const target = guided ? notes[index] ?? 60 : midi;
    const decision = responseDecision(target, obs.midi, obs.stableFor, obs.strongAttack, prefs);
    if (decision !== 'correct' && decision !== 'wrong') continue;
    tracker.commit(obs.midi);
    events.push({ time, midi, decision });
    if (decision === 'correct') index++;
    if (guided) prompt(time);
  }
  return events;
}

const matrix = process.argv.includes('--matrix');
const path = process.argv.slice(2).find(arg => !arg.startsWith('--')) ||
  (series ? 'neue20261214_185255.m4a' : '20261214_144457.m4a');
const cases = [[false, 1, 0], [true, 1, 0]];
if (series) cases.push([true, 1, .02], [false, .1, 0], [false, 10, 0]);
if (series && matrix) cases.push([true, 1, .002], [true, 1, .1], [true, .1, .02], [true, 10, .02]);
for (const rate of matrix ? [48000, 44100] : [48000]) {
  const stride = Math.round(rate / 12000);
  const raw = decode(path, rate);
  const count = matrix ? (series ? 3 : 8) : 1;
  for (const [guided, gain, echo] of cases) {
    const mic = downsample(raw.map(x => Math.max(-1, Math.min(1, x * gain))), rate, stride);
    const label = rate + ' Hz ' + (guided ? 'mit Vorgaben' : 'blind') + ' ×' + gain + ' Echo ' + echo;
    let passed = 0;
    for (let i = 0; i < count; i++) {
      const offset = Math.round(i * rate / stride * ANALYSIS_INTERVAL / count);
      const events = replay(echo ? mic.slice() : mic, rate / stride, offset, guided, echo, stride);
      const missing = [];
      for (const [j, midi] of notes.entries()) {
        const hit = events.find(e => !e.used && e.decision === 'correct' && e.midi === midi && e.time >= times[j] &&
          e.time < Math.min(times[j] + .5, times[j + 1] ?? Infinity));
        if (hit) hit.used = true;
        else missing.push(midi + '@' + times[j]);
      }
      const extra = events.filter(e => !e.used).map(e => e.midi + '@' + e.time.toFixed(3));
      if (!missing.length && !extra.length) passed++;
      else {
        console.error(label, { offset, missing: missing.slice(0, 5), extra: extra.slice(0, 5) });
        process.exitCode = 1;
      }
    }
    console.log(label, passed + '/' + count, 'Durchläufe mit ' + notes.length + ' Treffern ohne Zusatzwertung');
  }
}
