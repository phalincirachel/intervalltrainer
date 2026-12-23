// Compare the DSP with pitches inferred from audio, including actual wrong
// keys. The clips have no MIDI ground truth. Limit the A/G trial to the
// first attempt so a later repeat cannot rescue a miss.
import { readDiagnosticWav } from './analyze-recording.mjs';
import { loadEngine } from './analyze-corpus.mjs';
import { replayIssue } from './replay-issues.mjs';

const cases = [
  ['16-10-29-102',21,[59,65]], ['16-11-33-221',49,[71,77]], ['16-11-49-783',56,[55,62]],
  ['16-12-38-394',77,[71,64]], ['16-13-54-988',114,[72,65]], ['16-13-54-988',115,[72,65]],
  ['16-14-12-553',121,[64,71]], ['16-14-50-044',136,[74]], ['16-14-50-044',137,[72,71]],
  ['16-15-19-755',148,[60,53]], ['16-17-00-137',32,[77,84]], ['16-17-11-140',35,[74,67]],
  ['16-19-05-451',88,[57,64]], ['16-26-24-427',11,[65,69]], ['16-26-42-617',19,[79]],
  ['16-26-42-617',20,[77,84]], ['16-30-03-810',117,[81,79],1.6], ['16-32-41-782',172,[69,72]],
  ['16-33-02-458',181,[74,83]], ['16-34-26-770',223,[72,76]],
];
const engine = loadEngine();
const stress = process.argv.includes('--stress');
const phases = stress ? Array.from({length:18},(_,k)=>k-9) : [0];
let complete=0, different=0, recorded=0;
console.log('UTC           cue   audio    DSP    complete    different');
for (const [stamp,id,expected,untilOffset] of cases) {
  const name = 'intervalltrainer-issue-2026-12-23T' + stamp + 'Z.wav';
  const data = readDiagnosticWav(new URL('../debugging/neu/'+name,import.meta.url));
  let original='', good=0,bad=0;
  for (const phase of phases) {
    const row = replayIssue(engine,data,{phase,untilOffset}).find(r=>r.id===id);
    const played = row?.played || [];
    if (!phase) original=played.join()||'-';
    if (played.join()===expected.join()) {good++; if (!phase) recorded++;}
    else if (played.some((m,k)=>m!==expected[k])) bad++;
  }
  complete+=good;
  different+=bad;
  console.log(stamp,id,expected.join(),original,good,bad);
}
console.log('Complete',recorded,'of',cases.length,'| across offsets',complete,'of',phases.length*cases.length,'| different',different);
if (recorded!==cases.length || stress && (complete<348 || different>11)) process.exitCode=1;
