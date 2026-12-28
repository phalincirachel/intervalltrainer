// Finds the notes of a scale that was played in a known order. Runs inside the
// trainer's context (see loadEngine), for the corpus analysis only.
function suiteAmpDb(a) {
  return Number((20 * Math.log10(Math.max(a || 0, 1e-7))).toFixed(1));
}

function suiteMedian(arr) {
  if (!arr || !arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function suiteRms(sig, start, end) {
  const a = clamp(Math.floor(start), 0, sig.length);
  const b = clamp(Math.floor(end), a, sig.length);
  if (b <= a) return 0;
  let sum = 0;
  for (let i = a; i < b; i++) sum += sig[i] * sig[i];
  return Math.sqrt(sum / (b - a));
}

function measureNoteHarmonics(sig, start, len, baseHz, fs) {
  const s0 = clamp(Math.floor(start), 0, Math.max(0, sig.length - 16));
  const n = Math.min(len, sig.length - s0);
  if (n < 32) return { h1: 0, h2: 0, h3: 0, h4: 0, h5: 0, h6: 0, h2Ratio: 0, h3Ratio: 0, h4Ratio: 0, upperRatio: 0, upperPeakRatio: 0, rms: 0 };
  const maxHz = Math.min(3700, fs * .45);
  const amps = [0, 0, 0, 0, 0, 0, 0];
  for (let h = 1; h <= 6; h++) {
    const fh = baseHz * h;
    if (fh >= maxHz) break;
    let best = goertzelAmplitude(sig, s0, n, fh, fs);
    if (h >= 3 && fh >= 550) {
      best = Math.max(best, goertzelAmplitude(sig, s0, n, fh * 1.006, fs), goertzelAmplitude(sig, s0, n, fh * .996, fs));
    }
    amps[h] = best;
  }
  const d = Math.max(amps[1], 1e-7);
  const upperSum = amps[3] + amps[4] + amps[5] + amps[6];
  const upperPeak = Math.max(amps[3], amps[4], amps[5], amps[6]);
  return {
    h1: amps[1], h2: amps[2], h3: amps[3], h4: amps[4], h5: amps[5], h6: amps[6],
    h2Ratio: amps[2] / d, h3Ratio: amps[3] / d, h4Ratio: amps[4] / d,
    upperRatio: upperSum / d, upperPeakRatio: upperPeak / d,
    rms: suiteRms(sig, s0, s0 + n),
  };
}

function segmentRecordedScale(mic, fs, startSample, endSample, mode = 'legato', ambientRms = MIN_SIGNAL, sequence, noteName = germanNote) {
  const pitches=unique(sequence).sort((a,b)=>a-b);
  const sStart = clamp(Math.floor(startSample), 0, mic.length);
  const sEnd = clamp(Math.floor(endSample), sStart, mic.length);
  const spanLen = sEnd - sStart;
  if (spanLen < Math.round(Math.min(1.5,sequence.length*.22) * fs)) {
    return { mode, validCount: 0, totalNotes: sequence.length, tuningCents: 0, notes: [], error: 'Aufnahme zu kurz' };
  }

  const hop = Math.max(48, Math.round(.012 * fs));
  const winLen = Math.min(1536, Math.max(512, Math.round(.128 * fs)));
  const rmsWin = Math.max(64, Math.round(.030 * fs));
  const nFrames = Math.max(1, Math.floor((spanLen - winLen) / hop));
  const rmsArr = new Float32Array(nFrames);
  let peakRms = 0;
  for (let t = 0; t < nFrames; t++) {
    const c = sStart + t * hop + (winLen >> 1);
    const r = suiteRms(mic, c - (rmsWin >> 1), c + (rmsWin >> 1));
    rmsArr[t] = r;
    if (r > peakRms) peakRms = r;
  }
  const sortedRms = Array.from(rmsArr).sort((a, b) => a - b);
  const localNoise = sortedRms[Math.floor(sortedRms.length * .12)] || ambientRms;
  const noiseFloor = Math.max(ambientRms, localNoise, MIN_SIGNAL);
  const activeThresh = Math.max(noiseFloor * 2.8, peakRms * .042);

  // First pass: estimate piano global tuning offset in cents using YIN on loud frames.
  const yin = new Yin(fs);
  const tuningSamples = [];
  const yinStep = Math.max(1, Math.floor(nFrames / 180));
  for (let t = 0; t < nFrames; t += yinStep) {
    if (rmsArr[t] < Math.max(activeThresh * 1.4, peakRms * .14)) continue;
    const pos = sStart + t * hop + (winLen >> 1) - (FRAME_SIZE >> 1);
    if (pos < 0 || pos + FRAME_SIZE > mic.length) continue;
    const est = yin.estimate(mic.subarray(pos, pos + FRAME_SIZE), true);
    if (!est || est.clarity < .90) continue;
    const rounded = Math.round(est.midi);
    if (pitches.includes(rounded)) {
      const cents = (est.midi - rounded) * 100;
      if (Math.abs(cents) <= 48) tuningSamples.push(cents);
    }
  }
  const tuningCents = tuningSamples.length >= 6 ? clamp(suiteMedian(tuningSamples), -45, 45) : 0;
  const tuningMul = 2 ** (tuningCents / 1200);

  // Compute multi-harmonic energy for the 8 scale notes at every frame (pre-windowed, zero cos in inner loop).
  const nPitches = pitches.length;
  const noteFreqs = pitches.map((m) => midiToHz(m) * tuningMul);
  const E = new Float32Array(nFrames * nPitches);
  const maxHz = Math.min(3650, fs * .45);
  const hann = new Float64Array(winLen);
  const winDen = Math.max(1, winLen - 1);
  for (let i = 0; i < winLen; i++) hann[i] = .5 - .5 * Math.cos(2 * Math.PI * i / winDen);
  const winBuf = new Float64Array(winLen);
  const scaleG = 4 / winLen;
  // Column of the lowest note's upper octave, if the sequence contains it.
  const octaveIdx = pitches.indexOf(pitches[0] + 12);
  const harmPlan = noteFreqs.map((f) => {
    const list = [];
    for (const [h, w] of [[1, 1], [2, .70], [3, .45], [4, .25]]) {
      if (f * h < maxHz) list.push([2 * Math.cos(2 * Math.PI * (f * h) / fs), w]);
    }
    return list;
  });
  const goertzelWin = (buf, coeff) => {
    let q1 = 0, q2 = 0;
    for (let i = 0; i < buf.length; i++) {
      const q0 = coeff * q1 - q2 + buf[i];
      q2 = q1;
      q1 = q0;
    }
    return scaleG * Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - coeff * q1 * q2));
  };
  for (let t = 0; t < nFrames; t++) {
    const wStart = sStart + t * hop;
    const baseOff = t * nPitches;
    if (rmsArr[t] < noiseFloor * 1.35) continue;
    for (let i = 0; i < winLen; i++) winBuf[i] = mic[wStart + i] * hann[i];
    for (let k = 0; k < nPitches; k++) {
      let sum = 0;
      const hp = harmPlan[k];
      for (let j = 0; j < hp.length; j++) sum += hp[j][1] * goertzelWin(winBuf, hp[j][0]);
      E[baseOff + k] = sum;
    }
    // Prevent the lowest note from boosting its upper octave via its 2nd harmonic.
    if (octaveIdx > 0 && E[baseOff] > E[baseOff + octaveIdx] * 1.12) {
      E[baseOff + octaveIdx] = Math.max(0, E[baseOff + octaveIdx] - .52 * E[baseOff]);
    }
  }

  // Build monotonic HMM with mandatory minimum attack duration per note:
  // 16 gap states (g0..g15) + 15 notes × (minDur substates + 1 hold state).
  const minDur = mode === 'staccato' ? 4 : 7;
  const perNote = minDur + 1;
  const N = sequence.length;
  const gapState = (i) => i; // 0..15
  const noteState = (i, sub) => (N + 1) + i * perNote + sub; // sub: 0..minDur (minDur = hold)
  const totalStates = (N + 1) + N * perNote;
  const seqPitchIdx = sequence.map((m) => pitches.indexOf(m));

  // Precompute transitions into each state: preds[s] = [{ from, penalty }]
  const preds = Array.from({ length: totalStates }, () => []);
  const gapPen = mode === 'staccato' ? .18 : .52;
  const enterPen = mode === 'staccato' ? .50 : .65;
  for (let g = 0; g <= N; g++) {
    preds[gapState(g)].push({ from: gapState(g), pen: 0 });
    if (g > 0) preds[gapState(g)].push({ from: noteState(g - 1, minDur), pen: gapPen });
  }
  for (let i = 0; i < N; i++) {
    const s0 = noteState(i, 0);
    preds[s0].push({ from: gapState(i), pen: enterPen });
    if (i > 0) preds[s0].push({ from: noteState(i - 1, minDur), pen: enterPen + (mode === 'staccato' ? .20 : .05) });
    for (let sub = 1; sub <= minDur; sub++) {
      preds[noteState(i, sub)].push({ from: noteState(i, sub - 1), pen: 0 });
    }
    preds[noteState(i, minDur)].push({ from: noteState(i, minDur), pen: 0 });
  }

  let prevDp = new Float64Array(totalStates).fill(-1e12);
  let currDp = new Float64Array(totalStates).fill(-1e12);
  const back = new Int16Array(nFrames * totalStates);
  prevDp[gapState(0)] = 0;
  prevDp[noteState(0, 0)] = -enterPen;

  const emitNote = new Float64Array(N);
  for (let t = 0; t < nFrames; t++) {
    const off = t * nPitches;
    const prevOff = Math.max(0, t - 4) * nPitches;
    let maxE = 1e-6;
    for (let k = 0; k < nPitches; k++) if (E[off + k] > maxE) maxE = E[off + k];
    const r = rmsArr[t];
    const gapEmit = r < activeThresh ? .60 : r < activeThresh * 1.9 ? -.15 : -1.15;

    for (let i = 0; i < N; i++) {
      const p = seqPitchIdx[i];
      const pPrev = i > 0 ? seqPitchIdx[i - 1] : -1;
      const eT = E[off + p];
      let eOther = 0;
      for (let k = 0; k < nPitches; k++) {
        if (k !== p && k !== pPrev && E[off + k] > eOther) eOther = E[off + k];
      }
      const denom = Math.max(maxE, activeThresh * .55, 1e-6);
      const prom = eT / denom;
      const rival = eOther / Math.max(eT, activeThresh * .55, 1e-6);
      const rise = Math.max(0, eT - E[prevOff + p]) / denom;
      if (r < activeThresh * .65 && eT < activeThresh * .45) {
        emitNote[i] = -1.25;
      } else {
        emitNote[i] = 1.48 * prom - .72 * Math.max(0, rival - .60) + .38 * rise - .26;
      }
    }

    currDp.fill(-1e12);
    const bRow = t * totalStates;
    for (let s = 0; s < totalStates; s++) {
      let bestVal = -1e12;
      let bestFrom = s;
      const ps = preds[s];
      for (let j = 0; j < ps.length; j++) {
        const cand = prevDp[ps[j].from] - ps[j].pen;
        if (cand > bestVal) { bestVal = cand; bestFrom = ps[j].from; }
      }
      const emit = s <= N ? gapEmit : emitNote[Math.floor((s - (N + 1)) / perNote)];
      currDp[s] = bestVal + emit;
      back[bRow + s] = bestFrom;
    }
    const tmp = prevDp;
    prevDp = currDp;
    currDp = tmp;
  }

  // Backtrack from best ending state (final note hold or trailing gap).
  const endCandidates = [gapState(N), noteState(N - 1, minDur)];
  let bestEnd = endCandidates[0];
  if (prevDp[endCandidates[1]] > prevDp[bestEnd]) bestEnd = endCandidates[1];
  const path = new Int16Array(nFrames);
  let cur = bestEnd;
  for (let t = nFrames - 1; t >= 0; t--) {
    path[t] = cur;
    cur = back[t * totalStates + cur];
  }

  // Extract rough [startFrame, endFrame] for each note 0..14.
  const bounds = Array.from({ length: N }, () => ({ startF: -1, endF: -1 }));
  for (let t = 0; t < nFrames; t++) {
    const s = path[t];
    if (s > N) {
      const i = Math.floor((s - (N + 1)) / perNote);
      if (bounds[i].startF < 0) bounds[i].startF = t;
      bounds[i].endF = t;
    }
  }

  // Fine onset refinement (±8ms) & full acoustic quality check per note.
  const fineWin = Math.max(64, Math.round(.028 * fs));
  const fineStep = Math.max(16, Math.round(.004 * fs));
  const notes = [];
  for (let i = 0; i < N; i++) {
    const midi = sequence[i];
    const hz = midiToHz(midi) * tuningMul;
    const b = bounds[i];
    if (b.startF < 0 || b.endF <= b.startF) {
      notes.push({ index: i, midi, label: noteName(midi), valid: false, reason: 'not-found' });
      continue;
    }
    const roughStart = sStart + b.startF * hop + (winLen >> 1);
    const roughEnd = sStart + b.endF * hop + (winLen >> 1);
    const prevHz = i > 0 ? midiToHz(sequence[i - 1]) * tuningMul : 0;
    const scanLo = Math.max(sStart, roughStart - Math.round(.11 * fs));
    const scanHi = Math.min(sEnd - fineWin, roughStart + Math.round(.09 * fs), roughEnd - fineWin);
    let localPeak = 0;
    const envPts = [];
    for (let pos = scanLo; pos <= scanHi; pos += fineStep) {
      let amp = goertzelAmplitude(mic, pos, fineWin, hz, fs);
      if (hz * 2 < maxHz && (!prevHz || Math.abs(hz * 2 - prevHz * 2) > 15)) {
        amp += .55 * goertzelAmplitude(mic, pos, fineWin, hz * 2, fs);
      }
      if (hz * 3 < maxHz) amp += .30 * goertzelAmplitude(mic, pos, fineWin, hz * 3, fs);
      envPts.push({ pos, amp });
      if (amp > localPeak) localPeak = amp;
    }
    let onsetSample = roughStart;
    if (envPts.length >= 3 && localPeak > noiseFloor) {
      const thresh = Math.max(noiseFloor * 1.8, localPeak * .22);
      let found = envPts.find((pt, idx) => pt.amp >= thresh && idx > 0 && pt.amp > envPts[idx - 1].amp);
      if (!found) found = envPts.find((pt) => pt.amp >= thresh);
      if (found) onsetSample = found.pos;
    }
    const nextRoughStart = i + 1 < N && bounds[i + 1].startF >= 0
      ? sStart + bounds[i + 1].startF * hop + (winLen >> 1)
      : sEnd;
    const bodyEnd = Math.min(sEnd, Math.max(roughEnd, onsetSample + Math.round(.08 * fs)), nextRoughStart);
    const durationMs = Math.round(((bodyEnd - onsetSample) / fs) * 1000);

    const attackRms = suiteRms(mic, onsetSample, Math.min(bodyEnd, onsetSample + Math.round(.09 * fs)));
    const peakNoteRms = Math.max(attackRms, suiteRms(mic, onsetSample + Math.round(.02 * fs), Math.min(bodyEnd, onsetSample + Math.round(.14 * fs))));
    const sustainRms = bodyEnd > onsetSample + Math.round(.22 * fs)
      ? suiteRms(mic, onsetSample + Math.round(.16 * fs), Math.min(bodyEnd, onsetSample + Math.round(.32 * fs)))
      : suiteRms(mic, onsetSample + Math.round(.05 * fs), bodyEnd);
    const snrDb = Number((20 * Math.log10(Math.max(peakNoteRms, 1e-7) / Math.max(noiseFloor, 1e-7))).toFixed(1));

    // Measure true note pitch cleanly using high-res harmonic Goertzel scan around expected MIDI
    // (immune to adjacent ringing notes during overlapping Legato transitions!).
    const bodyCenterStart = mode === 'legato' && bodyEnd - onsetSample > Math.round(.36 * fs)
      ? Math.min(bodyEnd - winLen, onsetSample + Math.round(.20 * fs))
      : onsetSample + Math.round(.035 * fs);
    const measStart = clamp(bodyCenterStart, sStart, Math.max(sStart, bodyEnd - 256));
    const measLen = Math.min(winLen, Math.max(256, bodyEnd - measStart));
    const mHann = new Float64Array(measLen);
    const mDen = Math.max(1, measLen - 1);
    for (let q = 0; q < measLen; q++) mHann[q] = mic[measStart + q] * (.5 - .5 * Math.cos(2 * Math.PI * q / mDen));
    const evalPitchScore = (centsOff) => {
      const f0 = midiToHz(midi) * (2 ** (centsOff / 1200));
      let sc = 0;
      for (const [h, w] of [[1, 1], [2, .65], [3, .40]]) {
        const fh = f0 * h;
        if (fh >= maxHz) break;
        const coeff = 2 * Math.cos(2 * Math.PI * fh / fs);
        let q1 = 0, q2 = 0;
        for (let q = 0; q < measLen; q++) {
          const q0 = coeff * q1 - q2 + mHann[q];
          q2 = q1; q1 = q0;
        }
        sc += w * (4 / measLen) * Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - coeff * q1 * q2));
      }
      return sc;
    };
    let bestCents = tuningCents;
    let bestScore = -1;
    for (let c = -55; c <= 55; c += 5) {
      const sc = evalPitchScore(c);
      if (sc > bestScore) { bestScore = sc; bestCents = c; }
    }
    // Parabolic 1-cent refinement around bestCents
    const sL = evalPitchScore(bestCents - 5);
    const sC = bestScore;
    const sR = evalPitchScore(bestCents + 5);
    const denomP = sL - 2 * sC + sR;
    const fineOffset = denomP < -1e-9 ? clamp(5 * (sL - sR) / (2 * denomP), -5, 5) : 0;
    const centsError = Number((bestCents + fineOffset).toFixed(1));
    const measuredMidi = Number((midi + centsError / 100).toFixed(3));

    const harmAttack = measureNoteHarmonics(mic, onsetSample + Math.round(.035 * fs), Math.round(.085 * fs), midiToHz(midi) * (2 ** (centsError / 1200)), fs);
    const harmSustain = bodyEnd > onsetSample + Math.round(.26 * fs)
      ? measureNoteHarmonics(mic, onsetSample + Math.round(.18 * fs), Math.round(.085 * fs), midiToHz(midi) * (2 ** (centsError / 1200)), fs)
      : harmAttack;

    const valid = snrDb >= 7.5 && durationMs >= 50 && Math.abs(centsError) <= 58 && bestScore > noiseFloor * 2.2;
    const preRoll = Math.round(.060 * fs);
    const clipStart = Math.max(sStart, onsetSample - preRoll);
    const actualPre = onsetSample - clipStart;
    const maxTail = mode === 'staccato' ? Math.round(1.15 * fs) : Math.round(1.45 * fs);
    const clipEnd = Math.min(sEnd, nextRoughStart, onsetSample + maxTail);
    const clip = mic.slice(clipStart, Math.max(clipStart + 64, clipEnd));
    // Gentle 6ms edge taper so mixing never adds digital clicks.
    const fade = Math.min(Math.round(.006 * fs), clip.length >> 2);
    for (let k = 0; k < fade; k++) {
      const g = .5 - .5 * Math.cos(Math.PI * k / fade);
      clip[k] *= g;
      clip[clip.length - 1 - k] *= g;
    }

    notes.push({
      index: i, midi, label: noteName(midi), valid,
      onsetSample, endSample: bodyEnd, onsetSec: Number(((onsetSample - sStart) / fs).toFixed(3)),
      durationMs, snrDb, attackDb: suiteAmpDb(attackRms), sustainDb: suiteAmpDb(sustainRms),
      attackRms, sustainRms, measuredMidi: Number(measuredMidi.toFixed(3)), centsError,
      attackUpperRatio: Number(harmAttack.upperRatio.toFixed(3)),
      attackH2Ratio: Number(harmAttack.h2Ratio.toFixed(3)),
      sustainUpperRatio: Number(harmSustain.upperRatio.toFixed(3)),
      sustainH2Ratio: Number(harmSustain.h2Ratio.toFixed(3)),
      clip, preRollSamples: actualPre, clipStartSample: clipStart,
    });
  }

  const validNotes = notes.filter((n) => n.valid);
  const refinedTuning = validNotes.length ? Number(suiteMedian(validNotes.map((n) => n.centsError)).toFixed(1)) : Number(tuningCents.toFixed(1));
  return {
    mode,
    startSample: sStart,
    endSample: sEnd,
    validCount: validNotes.length,
    totalNotes: N,
    tuningCents: refinedTuning,
    noiseFloorDb: suiteAmpDb(noiseFloor),
    medianAttackDb: validNotes.length ? Number(suiteMedian(validNotes.map((n) => n.attackDb)).toFixed(1)) : -99,
    medianSustainDb: validNotes.length ? Number(suiteMedian(validNotes.map((n) => n.sustainDb)).toFixed(1)) : -99,
    medianDurationMs: validNotes.length ? Math.round(suiteMedian(validNotes.map((n) => n.durationMs))) : 0,
    medianUpperAttack: validNotes.length ? Number(suiteMedian(validNotes.map((n) => n.attackUpperRatio)).toFixed(3)) : 0,
    medianH2Attack: validNotes.length ? Number(suiteMedian(validNotes.map((n) => n.attackH2Ratio)).toFixed(3)) : 0,
    medianUpperSustain: validNotes.length ? Number(suiteMedian(validNotes.map((n) => n.sustainUpperRatio)).toFixed(3)) : 0,
    notes,
  };
}
