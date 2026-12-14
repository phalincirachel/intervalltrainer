import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const scripts = ['training-model', 'pitch-analysis'].map(id =>
  html.split('<script id="' + id + '">')[1].split('</script>')[0]);
const { PitchTracker, DEFAULT_PREFERENCES: prefs, ANALYSIS_INTERVAL, CAPTURE_SIZE, responseDecision, midiToHz } =
  vm.runInThisContext(['(() => {', ...scripts, 'return {PitchTracker,DEFAULT_PREFERENCES,ANALYSIS_INTERVAL,CAPTURE_SIZE,responseDecision,midiToHz}})()'].join('\n'));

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
const notes = [...up, ...down, ...up, ...down.slice(1)];
const times = [
  2.03, 4.81, 6.68, 8.63, 11.10, 12.87, 14.65, 16.33, 18.19, 19.85,
  21.94, 23.28, 24.72, 26.09, 27.41, 28.79, 30.10, 31.45, 32.92, 34.47,
  38.90, 40.06, 41.25, 42.35, 44.04, 45.44, 46.74, 48.02, 49.54, 51.20,
  53.30, 54.00, 54.74, 55.45, 56.26, 56.88, 57.80, 58.52, 60.21,
];

function decode(path, rate, stride) {
  const bytes = execFileSync(process.env.FFMPEG || 'ffmpeg', [
    '-v', 'error', '-i', path, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-',
  ], { maxBuffer: 32 << 20 });
  const raw = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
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

function replay(mic, rate, offset, guided) {
  const tracker = new PitchTracker(rate);
  tracker.configure(prefs);
  const events = [];
  let index = 0;
  // Cue metadata only. The phone recording contains no trainer playback.
  function prompt(time) {
    const start = time + .012;
    const base = midiToHz(notes[index] ?? 60);
    tracker.cue({ start, end: start + prefs.cueDurationMs / 1000, base, frequencies: [base], pureCue: true });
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
    events.push({ time, midi });
    if (decision === 'correct') index++;
    if (guided) prompt(time);
  }
  return events;
}

const matrix = process.argv.includes('--matrix');
const path = process.argv.slice(2).find(arg => !arg.startsWith('--')) || '20261214_144457.m4a';
for (const rate of matrix ? [48000, 44100] : [48000]) {
  const stride = Math.round(rate / 12000);
  const mic = decode(path, rate, stride);
  const count = matrix ? 8 : 1;
  for (const guided of [false, true]) {
    const label = rate + ' Hz ' + (guided ? 'mit Vorgaben' : 'blind');
    let passed = 0;
    for (let i = 0; i < count; i++) {
      const offset = Math.round(i * rate / stride * ANALYSIS_INTERVAL / count);
      const events = replay(mic, rate / stride, offset, guided);
      const missing = [];
      for (const [j, midi] of notes.entries()) {
        const hit = events.find(e => !e.used && e.midi === midi && e.time >= times[j] && e.time < times[j] + .5);
        if (hit) hit.used = true;
        else missing.push(midi + '@' + times[j]);
      }
      const extra = events.filter(e => !e.used).map(e => e.midi + '@' + e.time.toFixed(3));
      if (!missing.length && !extra.length) passed++;
      else {
        console.error(label, { offset, missing, extra });
        process.exitCode = 1;
      }
    }
    console.log(label, passed + '/' + count, 'Durchläufe mit 39 Treffern ohne Zusatzwertung');
  }
}
