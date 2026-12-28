// All times here are seconds on the shared microphone clock. Online AMT
// typically reports an attack about five 32 ms blocks after it starts.
// Align evidence backwards. Never add that offset to a successful answer.
export const ONSET = .160;
const BLOCK = .032;
export const MAX_EXTRA = 2 * BLOCK;

function line(s, bin, minimum, tolerance, interpolate) {
  let k = Math.round(bin);
  if (k < 2 || k >= s.length-2) return 0;
  if (s[k-1] > s[k]) k--;
  if (s[k+1] > s[k]) k++;
  if (s[k] < minimum || s[k] <= s[k-1] || s[k] <= s[k+1]) return 0;
  return Math.abs(1200*Math.log2(interpolate(s,k)/bin)) <= tolerance ? s[k] : 0;
}

// Independent check of a single neural onset. Never choose between several
// simultaneous neural pitches by looking up the exercise's expected note.
export class PianoJudge {
  constructor(interpolate) {
    this.interpolate = interpolate;
    this.frames = Array.from({length:24}, () => ({s:new Float32Array(513)}));
    this.reset();
  }
  reset() {
    this.count = 0;
    this.through = -Infinity;
    this.expectedEnd = -Infinity;
    this.hit = this.pending = null;
    this.start = Infinity;
  }
  frame(tracker, ob, time, allowed) {
    const f = this.frames[this.count++ % this.frames.length];
    f.time = time;
    f.midi = allowed ? ob.midi : undefined;
    f.floor = ob.floor;
    f.s.set(tracker.previousSpectrum);
    if (!allowed) {
      this.start = Infinity;
      this.hit = null;
    } else if (this.start === Infinity) this.start = time;
  }
  // Over the chord pad the model also reports pad notes. Only there it is given the asked
  // note, and the tracker must have seen that note rise by itself.
  block(end, notes, asked = null) {
    this.through = end;
    if (asked !== null) {
      if (notes.includes(asked)) this.hit = {end, onset:end-ONSET, midi:asked, pad:true};
    } else if (notes.length) this.hit = notes.length === 1 && end-ONSET >= this.start
      ? {end, onset:end-ONSET, midi:notes[0]} : null;
  }
  // Shared by real-time control and offline replay. The model may only
  // recover a single onset, supported by independent microphone evidence.
  verdict(now, tracker, options, matches, allowRepeat) {
    const p = this.pending, hit = this.hit;
    if (hit?.pad) {
      if (matches && now-hit.end <= ONSET && tracker.answersOverPad(hit.midi,hit.onset,now)) return 'supported';
    } else if (hit && (!p || hit.onset >= p.first-.10 && hit.onset <= p.first+.035)) {
      if (p && Math.round(p.ob.midi) === hit.midi) return 'original';
      if (matches && this.evidence(tracker,options,now)) {
        if (!p) return 'supported';
        if (allowRepeat) return 'repeat';
      }
    }
    return p && (this.through >= this.expectedEnd || p.expires === p.at) ? 'original' : null;
  }
  evidence(tracker, options, now) {
    const hit = this.hit;
    if (!hit || now - hit.end > 2*BLOCK || now < hit.end - BLOCK) return false;
    const onset = hit.onset;
    const m = hit.midi;
    const latest = this.frames[(this.count-1) % this.frames.length];
    if (!this.pending && Math.abs(latest?.midi-m) > .5) return false;
    // Leave repeats and possible harmonics of a held note to the tracker.
    const gap = m - Math.round(tracker.lastPlayed);
    if (tracker.lastPlayed != null && (gap === 0 || gap === 12 || gap === 19 || gap === 24)
        && !tracker.reattacked) return false;
    const bin = 440 * 2**((m-69)/12) / tracker.ringing.binHz;
    const tol = options.tuningToleranceCents;
    let before = Infinity, first = null, last = null, supported = false;
    const frames = this.frames;
    for (let i=Math.max(0,this.count-frames.length); i<this.count; i++) {
      const f = frames[i % frames.length];
      if (f.time < onset-.105) continue;
      if (f.time < onset-.012) {
        const k = Math.round(bin);
        before = Math.max(f.s[k-1], f.s[k], f.s[k+1]);
        continue;
      }
      if (f.time < this.start || f.time > onset+.155 || !Number.isFinite(f.floor)) continue;
      const minimum = f.floor * 256;
      const root = line(f.s,bin,Math.max(minimum, before*2),tol,this.interpolate);
      const measured = Math.abs(f.midi-m)*100 <= tol;
      const upper = root && (line(f.s,bin*2,minimum,tol,this.interpolate) ||
                             line(f.s,bin*3,minimum,tol,this.interpolate));
      if (!root || !(measured || upper)) continue;
      if (last === null || f.time-last > .039) first = f.time;
      last = f.time;
      if ((last-first)*1000 >= options.minStableCorrectMs) supported = true;
    }
    return supported;
  }
  // Wait only on a disputed error and only while a relevant block is
  // outstanding. A clear error, a slow worker or an old attack costs zero.
  deadline(ob, time, tracker) {
    if (time-this.through > 2*BLOCK) return time;
    const first = time-ob.stableFor;
    const end = this.expectedEnd = Math.min(first+ONSET-BLOCK, (ob.playerAt ?? first)+ONSET+BLOCK);
    if (this.through >= end || time >= end+BLOCK) return time;
    let conflict = tracker.sustainedAttack || ob.clarity < .85;
    for (let i=this.count-2; !conflict && i>=Math.max(0,this.count-this.frames.length); i--) {
      const f = this.frames[i % this.frames.length];
      if (f.time < Math.max(this.start,first-.09)) break;
      if (Math.abs(f.midi-ob.midi) > .65) conflict = true;
    }
    if (!conflict) {
      // A low piano fundamental can be masked by its second harmonic.
      const sub = 220 * 2**((ob.midi-69)/12) / tracker.ringing.binHz;
      conflict = sub > 6 && line(tracker.previousSpectrum,sub,ob.floor*256,42,this.interpolate) > 0;
    }
    return conflict ? Math.min(time+MAX_EXTRA, end+BLOCK) : time;
  }
}
