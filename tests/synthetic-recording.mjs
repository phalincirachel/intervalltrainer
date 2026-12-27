export function syntheticRecording(E, {
  sequence = E.SUITE_CHECK_SEQ, pilotAlive = true, harshSpeaker = true,
  tuningCents = 11, pianoLevel = .09, preferences = null, baseVolume = 70,
} = {}) {
  function makePianoNote(midi, fs, { hold = .85, level = .09, tuningCents = 11, staccato = false } = {}) {
    const hz = E.midiToHz(midi) * 2 ** (tuningCents / 1200);
    const totalSec = staccato ? hold + .22 : hold + .55;
    const out = new Float32Array(Math.ceil(totalSec * fs));
    const partials = [[1, .58, .75], [2, .38, 1.05], [3, .22, 1.45], [4, .16, 1.9], [5, .10, 2.4], [6, .06, 3.0]];
    for (let i = 0; i < out.length; i++) {
      const t = i / fs;
      const attack = Math.min(1, t / .007);
      const dampr = t > hold ? Math.exp(-(t - hold) / (staccato ? .035 : .14)) : 1;
      let s = 0;
      for (const [m, a, d] of partials) {
        const f = hz * m * Math.sqrt(1 + .000055 * m * m);
        if (f >= fs * .45) break;
        const beat = .40 * Math.sin(2 * Math.PI * f * t) +
          .32 * Math.sin(2 * Math.PI * (f + 1.1 * m) * t) +
          .28 * Math.sin(2 * Math.PI * (f - .85 * m) * t);
        s += a * Math.exp(-t * d) * beat;
      }
      out[i] = level * attack * dampr * s;
    }
    return out;
  }

  const fs = 12000;
  const hopSamples = Math.round(fs * E.ANALYSIS_INTERVAL);
  const plan = E.buildPhase1Plan(baseVolume, sequence);
  const seq = plan.sequence;

  const legatoStartSec = plan.totalSec + 1.2;
  const legatoStepSec = .72;
  const legatoLenSec = seq.length * legatoStepSec + 1.0;
  const staccatoStartSec = legatoStartSec + legatoLenSec + 1.0;
  const staccatoStepSec = .52;
  const staccatoLenSec = seq.length * staccatoStepSec + .85;
  const totalSec = staccatoStartSec + staccatoLenSec + .5;
  const totalSamples = Math.ceil(totalSec * fs);

  const ref = new Float32Array(totalSamples);
  const mic = new Float32Array(totalSamples);
  const phase1StartSample = Math.round(.4 * fs);

  const pilotSchedule = [];
  for (const ev of plan.events) {
    const startIdx = phase1StartSample + Math.round(ev.startRel * fs);
    const g = E.volumeGain(ev.volume);
    let buf;
    if (ev.kind === 'sweep') buf = E.renderCalibration(fs);
    else if (ev.kind === 'anchors') buf = E.renderAnchorCalibration(fs, E.SOUND.pure, false);
    else buf = E.renderReference(E.midiToHz(ev.midi), E.SOUND[ev.timbre] || E.SOUND.pure, fs, ev.duration, ev.release, null);
    for (let i = 0; i < buf.length && startIdx + i < totalSamples; i++) {
      ref[startIdx + i] += buf[i] * g;
    }
    if (ev.kind === 'anchors') {
      pilotSchedule.push({ start: startIdx + Math.round(.12 * fs), end: startIdx + Math.round(.30 * fs), idx: 0, gain: g });
      pilotSchedule.push({ start: startIdx + Math.round(.46 * fs), end: startIdx + Math.round(.64 * fs), idx: 0, gain: g });
      pilotSchedule.push({ start: startIdx + Math.round(.80 * fs), end: startIdx + Math.round(.98 * fs), idx: 1, gain: g });
    } else if (ev.kind === 'cue' && ev.pilot) {
      pilotSchedule.push({ start: startIdx, end: startIdx + Math.round(ev.duration * fs), idx: 0, gain: g });
    }
  }

  const taps = harshSpeaker
    ? [[.135, .52], [.182, .26], [.255, -.14], [.340, .09], [.435, -.055], [.520, .035]]
    : [[.042, .38], [.105, .14], [.190, -.06]];
  const satW = harshSpeaker ? .022 : .18;
  const asym = harshSpeaker ? 3.8 : .2;

  let rng = 98765;
  const noise = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return (rng / 2 ** 32) * 2 - 1; };

  for (let i = 0; i < totalSamples; i++) {
    let echo = 0;
    for (const [dSec, gain] of taps) {
      const src = i - Math.round(dSec * fs);
      if (src >= 0) echo += gain * ref[src];
    }
    const clipped = satW * Math.tanh(echo / satW);
    const distorted = clipped + asym * clipped * clipped;
    mic[i] = distorted + .00028 * noise();
  }
  let dc = 0;
  for (let i = 0; i < totalSamples; i++) {
    dc += .002 * (mic[i] - dc);
    mic[i] -= dc;
  }

  const legatoStartSample = Math.round(legatoStartSec * fs);
  const trueLegatoOnsets = [];
  for (let n = 0; n < seq.length; n++) {
    const onset = legatoStartSample + Math.round((.42 + n * legatoStepSec) * fs);
    trueLegatoOnsets.push(onset);
    const clip = makePianoNote(seq[n], fs, { hold: legatoStepSec + .26, level: pianoLevel, tuningCents, staccato: false });
    for (let k = 0; k < clip.length && onset + k < totalSamples; k++) mic[onset + k] += clip[k];
  }
  const legatoEndSample = Math.round((legatoStartSec + legatoLenSec) * fs);

  const staccatoStartSample = Math.round(staccatoStartSec * fs);
  const trueStaccatoOnsets = [];
  const revSeq = [...seq].reverse();
  for (let n = 0; n < revSeq.length; n++) {
    const onset = staccatoStartSample + Math.round((.38 + n * staccatoStepSec) * fs);
    trueStaccatoOnsets.push(onset);
    const clip = makePianoNote(revSeq[n], fs, { hold: .16, level: pianoLevel * 1.04, tuningCents, staccato: true });
    for (let k = 0; k < clip.length && onset + k < totalSamples; k++) mic[onset + k] += clip[k];
  }
  const staccatoEndSample = Math.round((staccatoStartSec + staccatoLenSec) * fs);

  const delaySamples = Math.round((harshSpeaker ? .135 : .042) * fs);
  const pilotLen = Math.ceil(totalSamples / hopSamples) + 2;
  const pilotFrames = new Array(pilotLen);
  for (let f = 0; f < pilotLen; f++) {
    const pos = f * hopSamples;
    let m0 = 4e-6, g0 = 3.5e-6, m1 = 4e-6, g1 = 3.5e-6;
    if (pilotAlive) {
      for (const ps of pilotSchedule) {
        if (pos >= ps.start + delaySamples && pos <= ps.end + delaySamples + Math.round(.04 * fs)) {
          if (ps.idx === 0) m0 = Math.max(m0, .0016 * ps.gain);
          else m1 = Math.max(m1, .0012 * ps.gain);
        }
      }
    }
    pilotFrames[f] = { c0: { mag: m0, guard: g0 }, c1: { mag: m1, guard: g1 } };
  }

  return {
    recording: {
      mic, ref, pilotFrames, analysisRate: fs, hopSamples, plan,
      preferences: preferences ? { ...E.DEFAULT_PREFERENCES, ...preferences, volume: baseVolume } : { ...E.DEFAULT_PREFERENCES, volume: baseVolume },
      browserProcessing: false,
      phase1StartSample, legatoStartSample, legatoEndSample, staccatoStartSample, staccatoEndSample,
      meta: {
        deviceLabel: 'chromebook-sim', userAgent: 'CrOS-Test', contextSampleRate: 48000,
        analysisRate: fs, stride: 4, capturePath: 'AudioWorklet', reportedLatency: .045,
      },
    },
    trueLegatoOnsets,
    trueStaccatoOnsets,
  };
}
